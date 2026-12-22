import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getAdminDashboard } from '../../lib/domains/admin/repositories/dashboardRepository'
import { createUserActivityRepository } from '../../lib/domains/admin/repositories/userActivityRepository'
import { createAuthService } from '../../lib/domains/auth'
import { listEvidences } from '../../lib/domains/progress/repositories/evidenceRepository'
import { PostgresDb } from '../../lib/persistence/postgresDb'

const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip

/**
 * Mentor M manages R1 and directly supervises D. M also mentors admin group G
 * (member S, roadmap R2). Authorized pairs: (D, R1) and (S, R2) only. Covers
 * the Postgres-only Kysely paths (evidence list, dashboard) of the pair rule.
 */
describeIfPostgres('mentor pair-based scope (real postgres)', () => {
  let db: PostgresDb
  let mentorId: number
  let directId: number
  let groupStudentId: number
  let r1: number
  let r2: number
  let groupId: number

  const marker = `pg-pairs-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const emails = ['mentor', 'direct', 'group'].map(role => `${marker}-${role}@example.test`)

  async function insertUser(email: string, role: string): Promise<number> {
    const res = await db.run(
      'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [email, email, role, 'hash', 0, 1]
    )
    return Number(res.lastID)
  }

  async function insertRoadmapWithModule(title: string): Promise<{ roadmapId: number; moduleId: number }> {
    const roadmap = await db.run(
      `INSERT INTO roadmaps (title, description, version, published_at)
       VALUES (?, 'Pair scope test', 'v1.0.0', ?)`,
      [title, new Date().toISOString()]
    )
    const roadmapId = Number(roadmap.lastID)
    const mod = await db.run('INSERT INTO modules (roadmap_id, position, title) VALUES (?, 1, ?)', [roadmapId, `${title} M1`])
    const moduleId = Number(mod.lastID)
    await db.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [moduleId, `${title} L1`])
    return { roadmapId, moduleId }
  }

  beforeAll(async () => {
    db = new PostgresDb(DATABASE_URL as string)
    await db.migrate()

    mentorId = await insertUser(emails[0], 'mentor')
    directId = await insertUser(emails[1], 'user')
    groupStudentId = await insertUser(emails[2], 'user')
    const roadmap1 = await insertRoadmapWithModule(`${marker} R1`)
    const roadmap2 = await insertRoadmapWithModule(`${marker} R2`)
    r1 = roadmap1.roadmapId
    r2 = roadmap2.roadmapId

    await db.run('INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id) VALUES (?, ?)', [mentorId, r1])
    await db.run('INSERT INTO mentor_students (mentor_user_id, student_user_id) VALUES (?, ?)', [mentorId, directId])

    const group = await db.run(
      "INSERT INTO user_groups (name, scope, created_by_user_id) VALUES (?, 'admin', NULL)",
      [`${marker} G`]
    )
    groupId = Number(group.lastID)
    await db.run('INSERT INTO user_group_mentors (group_id, mentor_user_id) VALUES (?, ?)', [groupId, mentorId])
    await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [groupId, groupStudentId])
    await db.run('INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)', [groupId, r2])

    const recent = new Date().toISOString()
    for (const userId of [directId, groupStudentId]) {
      for (const roadmap of [roadmap1, roadmap2]) {
        await db.run(
          `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, created_at, updated_at)
           VALUES (?, ?, 'link', 'https://example.com', ?, ?)`,
          [userId, roadmap.moduleId, recent, recent]
        )
        await db.run(
          'INSERT INTO user_roadmap_progress (user_id, roadmap_id, started_at, last_activity_at) VALUES (?, ?, ?, ?)',
          [userId, roadmap.roadmapId, recent, recent]
        )
      }
    }
  })

  afterAll(async () => {
    if (!db) return
    try {
      if (groupId) await db.run('DELETE FROM user_groups WHERE id = ?', [groupId])
      if (r1 || r2) await db.run('DELETE FROM roadmaps WHERE id IN (?, ?)', [r1, r2])
      await db.run('DELETE FROM users WHERE email IN (?, ?, ?)', emails)
    } finally {
      await db.close()
    }
  })

  it('derives only direct and group pairs, without cross products', async () => {
    const scope = await createAuthService(db).getMentorScope(mentorId)
    expect(scope.roadmapIdsByStudent).toEqual({ [directId]: [r1], [groupStudentId]: [r2] })
    expect(scope.pairRoadmapIds).toEqual([r1, r2].sort((a, b) => a - b))
  })

  it('filters evidences, activity and dashboard to authorized pairs', async () => {
    const options = {
      allowedUserIds: [directId, groupStudentId],
      allowedRoadmapIds: [r1, r2],
      pairScopeMentorId: mentorId
    }

    const evidences = await listEvidences(db, options)
    expect(evidences.map(e => `${Number(e.user_id)}:${Number(e.roadmap_id)}`).sort()).toEqual(
      [`${directId}:${r1}`, `${groupStudentId}:${r2}`].sort()
    )

    const activity = await createUserActivityRepository(db).list({ allowedRoles: ['user'], ...options })
    const byUser = new Map(activity.users.map(u => [u.user_id, u]))
    expect(byUser.get(directId)?.evidences_submitted_count).toBe(1)
    expect(byUser.get(groupStudentId)?.evidences_submitted_count).toBe(1)

    const detail = await createUserActivityRepository(db).getDetail(groupStudentId, {
      allowedRoadmapIds: [r2],
      pairScopeMentorId: mentorId
    })
    expect(detail?.roadmaps.map(r => r.roadmap_id)).toEqual([r2])

    const dashboard = await getAdminDashboard(db, options)
    expect(dashboard.overview.submitted_evidences).toBe(2)
    expect(dashboard.overview.started_roadmaps).toBe(2)
  })
})

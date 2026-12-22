import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const originalCwd = process.cwd()

async function withTempDb<T>(run: (db: any) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-mentor-pairs-'))
  process.chdir(tmp)
  const { openDb } = await import('../lib/persistence')
  const db = await openDb()
  try {
    return await run(db)
  } finally {
    await db.close()
    process.chdir(originalCwd)
    try {
      fs.rmSync(tmp, { recursive: true, force: true })
    } catch {
      // Windows SQLite WAL handle may stay locked briefly after db.close()
    }
  }
}

async function insertUser(db: any, email: string, role: 'admin' | 'mentor' | 'user'): Promise<number> {
  const res = await db.run(
    `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [email, email, role]
  )
  return Number(res.lastID)
}

async function insertRoadmapWithModule(db: any, title: string): Promise<{ roadmapId: number; moduleId: number }> {
  const roadmap = await db.run(
    `INSERT INTO roadmaps (title, description, version, published_at)
     VALUES (?, 'Roadmap de prueba', 'v1.0.0', '2026-01-01T00:00:00.000Z')`,
    [title]
  )
  const roadmapId = Number(roadmap.lastID)
  const mod = await db.run(`INSERT INTO modules (roadmap_id, position, title) VALUES (?, 1, 'Módulo 1')`, [roadmapId])
  const moduleId = Number(mod.lastID)
  await db.run(`INSERT INTO lessons (module_id, title, completed) VALUES (?, 'Lección 1', 0)`, [moduleId])
  return { roadmapId, moduleId }
}

async function insertEvidenceAndProgress(db: any, userId: number, roadmapId: number, moduleId: number) {
  const recent = new Date().toISOString()
  await db.run(
    `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, created_at, updated_at)
     VALUES (?, ?, 'link', 'https://example.com', ?, ?)`,
    [userId, moduleId, recent, recent]
  )
  await db.run(
    `INSERT INTO user_roadmap_progress (user_id, roadmap_id, started_at, last_activity_at)
     VALUES (?, ?, ?, ?)`,
    [userId, roadmapId, recent, recent]
  )
}

/**
 * Mentor M manages R1 and directly supervises D. M also mentors admin group G
 * (member S, roadmap R2). Authorized pairs: (D, R1) and (S, R2) only.
 * (S, R1) was the old cross-cohort leak; (S, R2) the old group gap.
 */
async function seedScenario(db: any) {
  const mentorId = await insertUser(db, 'mentor@example.com', 'mentor')
  const directId = await insertUser(db, 'direct@example.com', 'user')
  const groupStudentId = await insertUser(db, 'group@example.com', 'user')
  const r1 = await insertRoadmapWithModule(db, 'R1 Cohorte directa')
  const r2 = await insertRoadmapWithModule(db, 'R2 Roadmap del grupo')

  await db.run('INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id) VALUES (?, ?)', [mentorId, r1.roadmapId])
  await db.run('INSERT INTO mentor_students (mentor_user_id, student_user_id) VALUES (?, ?)', [mentorId, directId])

  const group = await db.run(
    `INSERT INTO user_groups (name, scope, created_by_user_id, created_at, updated_at)
     VALUES ('Grupo G', 'admin', NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
  )
  const groupId = Number(group.lastID)
  await db.run('INSERT INTO user_group_mentors (group_id, mentor_user_id) VALUES (?, ?)', [groupId, mentorId])
  await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [groupId, groupStudentId])
  await db.run('INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)', [groupId, r2.roadmapId])

  for (const userId of [directId, groupStudentId]) {
    for (const roadmap of [r1, r2]) {
      await insertEvidenceAndProgress(db, userId, roadmap.roadmapId, roadmap.moduleId)
    }
  }

  return { mentorId, directId, groupStudentId, r1: r1.roadmapId, r2: r2.roadmapId }
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
})

describe('mentor pair-based scope (sqlite backend)', () => {
  it('derives pairs from direct assignments and group membership, without cross products', async () => {
    await withTempDb(async (db) => {
      const s = await seedScenario(db)
      const { createAuthService } = await import('../lib/domains/auth')

      const scope = await createAuthService(db).getMentorScope(s.mentorId)

      expect(scope.roadmapIds).toEqual([s.r1])
      expect(scope.studentIds).toEqual([s.directId, s.groupStudentId])
      expect(scope.roadmapIdsByStudent).toEqual({
        [s.directId]: [s.r1],
        [s.groupStudentId]: [s.r2]
      })
      expect(scope.pairRoadmapIds).toEqual([s.r1, s.r2])
    })
  })

  it('filters evidences, activity and dashboard to authorized pairs only', async () => {
    await withTempDb(async (db) => {
      const s = await seedScenario(db)
      const { listEvidences } = await import('../lib/domains/progress/repositories/evidenceRepository')
      const { createUserActivityRepository } = await import('../lib/domains/admin/repositories/userActivityRepository')
      const { getAdminDashboard } = await import('../lib/domains/admin/repositories/dashboardRepository')

      const scopeOptions = {
        allowedUserIds: [s.directId, s.groupStudentId],
        allowedRoadmapIds: [s.r1, s.r2],
        pairScopeMentorId: s.mentorId
      }

      const evidences = await listEvidences(db, scopeOptions)
      expect(evidences.map(e => [e.user_id, e.roadmap_id]).sort()).toEqual(
        [[s.directId, s.r1], [s.groupStudentId, s.r2]].sort()
      )

      const activity = await createUserActivityRepository(db).list({
        allowedRoles: ['user'],
        ...scopeOptions
      })
      const byUser = new Map(activity.users.map(u => [u.user_id, u]))
      expect(byUser.get(s.directId)?.evidences_submitted_count).toBe(1)
      expect(byUser.get(s.groupStudentId)?.evidences_submitted_count).toBe(1)

      const detail = await createUserActivityRepository(db).getDetail(s.groupStudentId, {
        allowedRoadmapIds: [s.r2],
        pairScopeMentorId: s.mentorId
      })
      expect(detail?.roadmaps.map(r => r.roadmap_id)).toEqual([s.r2])
      expect(detail?.recent_advances.every(a => a.roadmap_id === s.r2)).toBe(true)

      const dashboard = await getAdminDashboard(db, scopeOptions)
      expect(dashboard.overview.submitted_evidences).toBe(2)
      expect(dashboard.overview.started_roadmaps).toBe(2)
    })
  })
})

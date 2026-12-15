import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const originalCwd = process.cwd()

async function withTempDb<T>(prefix: string, run: (db: any) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  process.chdir(tmp)
  const { openDb } = await import('../lib/persistence')
  const db = await openDb()
  try {
    return await run(db)
  } finally {
    await db.close()
  }
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
})

async function seedCatalogAndActivity(db: any) {
  const ts = '2026-10-01T10:00:00.000Z'

  const insertUser = async (email: string, name: string, role: string, isActive = 1) => {
    const res = await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
       VALUES (?, ?, ?, 'hash', 0, ?, ?, ?)`,
      [email, name, role, isActive, ts, ts]
    )
    return Number(res.lastID)
  }

  const adminId = await insertUser('admin@example.com', 'Admin', 'admin', 1)
  const mentorId = await insertUser('mentor@example.com', 'Mentor AWS', 'mentor', 1)
  const anaId = await insertUser('ana@example.com', 'Ana', 'user', 1)
  const luisId = await insertUser('luis@example.com', 'Luis', 'user', 0)

  const awsRes = await db.run(
    `INSERT INTO roadmaps (title, description)
     VALUES ('AWS', 'Cloud AWS')`
  )
  const awsId = Number(awsRes.lastID)

  const k8sRes = await db.run(
    `INSERT INTO roadmaps (title, description)
     VALUES ('Kubernetes', 'Contenedores')`
  )
  const k8sId = Number(k8sRes.lastID)

  const awsModRes = await db.run(
    `INSERT INTO modules (roadmap_id, title)
     VALUES (?, 'Redes')`,
    [awsId]
  )
  const awsModId = Number(awsModRes.lastID)

  const k8sModRes = await db.run(
    `INSERT INTO modules (roadmap_id, title)
     VALUES (?, 'Pods')`,
    [k8sId]
  )
  const k8sModId = Number(k8sModRes.lastID)

  const awsL1 = Number((await db.run(
    `INSERT INTO lessons (module_id, title)
     VALUES (?, 'VPC')`,
    [awsModId]
  )).lastID)
  const awsL2 = Number((await db.run(
    `INSERT INTO lessons (module_id, title)
     VALUES (?, 'Subnets')`,
    [awsModId]
  )).lastID)
  const k8sL1 = Number((await db.run(
    `INSERT INTO lessons (module_id, title)
     VALUES (?, 'Deployments')`,
    [k8sModId]
  )).lastID)

  // Connection sessions:
  // - Mentor: closed recent session
  // - Ana: active open session (within 120s) + older closed session inside 30d + stale session > 30d
  await db.run(
    `INSERT INTO user_connection_sessions (user_id, started_at, last_seen_at, ended_at, duration_seconds)
     VALUES
       (?, '2026-10-25T10:00:00.000Z', '2026-10-25T10:20:00.000Z', '2026-10-25T10:20:00.000Z', 1200),
       (?, '2026-10-26T09:50:00.000Z', '2026-10-26T09:59:10.000Z', NULL, 550),
       (?, '2026-10-10T09:00:00.000Z', '2026-10-10T09:10:00.000Z', '2026-10-10T09:10:00.000Z', 600),
       (?, '2026-08-01T09:00:00.000Z', '2026-08-01T09:15:00.000Z', '2026-08-01T09:15:00.000Z', 900)`,
    [mentorId, anaId, anaId, anaId]
  )

  // Ana's learning progress across AWS (enrolled, in progress: 1/2) and Kubernetes (no longer enrolled, completed: 1/1)
  await db.run(
    `INSERT INTO user_roadmap_access (user_id, roadmap_id, created_at)
     VALUES (?, ?, ?)`,
    [anaId, awsId, ts]
  )

  await db.run(
    `INSERT INTO user_roadmap_progress
       (user_id, roadmap_id, current_module_id, started_at, last_activity_at, completed_at, completed_lessons_count, time_spent_seconds, created_at, updated_at)
     VALUES
       (?, ?, ?, '2026-10-20T09:00:00.000Z', '2026-10-26T09:55:00.000Z', NULL, 1, 120, ?, ?),
       (?, ?, ?, '2026-10-21T09:00:00.000Z', '2026-10-24T12:00:00.000Z', '2026-10-24T12:00:00.000Z', 1, 180, ?, ?)`,
    [anaId, awsId, awsModId, ts, ts, anaId, k8sId, k8sModId, ts, ts]
  )

  await db.run(
    `INSERT INTO user_lesson_progress (user_id, lesson_id, completed_at, time_spent_seconds, updated_at)
     VALUES
       (?, ?, '2026-10-26T09:55:00.000Z', 120, '2026-10-26T09:55:00.000Z'),
       (?, ?, '2026-10-24T12:00:00.000Z', 180, '2026-10-24T12:00:00.000Z')`,
    [anaId, awsL1, anaId, k8sL1]
  )

  await db.run(
    `INSERT INTO user_quiz_attempts (user_id, roadmap_id, module_id, quiz_scope, score, max_score, answers, submitted_at, created_at, updated_at)
     VALUES
       (?, ?, ?, 'module', 3, 4, '{}', '2026-10-26T09:56:00.000Z', ?, ?),
       (?, ?, ?, 'module', 2, 4, '{}', '2026-10-24T11:30:00.000Z', ?, ?)`,
    [anaId, awsId, awsModId, ts, ts, anaId, k8sId, k8sModId, ts, ts]
  )

  await db.run(
    `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, note, review_status, created_at, updated_at)
     VALUES
       (?, ?, 'url', 'https://example.com/aws', 'ok', 'aprobado', '2026-10-26T09:57:00.000Z', '2026-10-26T09:57:00.000Z'),
       (?, ?, 'url', 'https://example.com/k8s', 'ok', 'pendiente', '2026-10-24T11:00:00.000Z', '2026-10-24T11:00:00.000Z')`,
    [anaId, awsModId, anaId, k8sModId]
  )

  return { adminId, mentorId, anaId, luisId, awsId, k8sId, awsL1, awsL2, k8sL1 }
}

describe('userActivityRepository (sqlite backend)', () => {
  it('computes online status, 30d connection durations, global learning metrics, and respects mentor scope', async () => {
    await withTempDb('moodle-user-activity-', async db => {
      const { createUserActivityRepository } = await import('../lib/domains/admin/repositories/userActivityRepository')
      const repo = createUserActivityRepository(db)
      const seeded = await seedCatalogAndActivity(db)
      const now = new Date('2026-10-26T10:00:00.000Z')

      // Global view (mentors + learners, never admins)
      const globalList = await repo.list({ now, allowedRoles: ['mentor', 'user'] })
      expect(globalList.online_window_seconds).toBe(120)
      expect(globalList.activity_window_days).toBe(30)
      expect(globalList.users.map(u => u.user_id)).toEqual([seeded.anaId, seeded.mentorId, seeded.luisId])

      const ana = globalList.users[0]
      expect(ana).toMatchObject({
        user_id: seeded.anaId,
        email: 'ana@example.com',
        role: 'user',
        is_active: true,
        is_online: true,
        last_connected_at: '2026-10-26T09:59:10.000Z',
        last_session_duration_seconds: 550,
        total_connected_seconds_30d: 1150,
        sessions_count_30d: 2,
        roadmaps_in_progress_count: 1,
        roadmaps_completed_count: 1,
        completed_lessons_count: 2,
        total_lessons_count: 3,
        quiz_attempts_count: 2,
        quiz_avg_percentage: 63,
        evidences_submitted_count: 2,
        last_learning_activity_at: '2026-10-26T09:57:00.000Z'
      })

      const luis = globalList.users[2]
      expect(luis).toMatchObject({
        user_id: seeded.luisId,
        is_active: false,
        is_online: false,
        last_connected_at: null,
        last_session_duration_seconds: null,
        total_connected_seconds_30d: 0,
        sessions_count_30d: 0,
        quiz_avg_percentage: null,
        last_learning_activity_at: null
      })

      // Mentor scoped view: only Ana + only AWS roadmap
      const mentorList = await repo.list({
        now,
        allowedRoles: ['user'],
        allowedUserIds: [seeded.anaId],
        allowedRoadmapIds: [seeded.awsId]
      })
      expect(mentorList.users).toHaveLength(1)
      expect(mentorList.users[0]).toMatchObject({
        user_id: seeded.anaId,
        is_online: true,
        total_connected_seconds_30d: 1150,
        roadmaps_in_progress_count: 1,
        roadmaps_completed_count: 0,
        completed_lessons_count: 1,
        total_lessons_count: 2,
        quiz_attempts_count: 1,
        quiz_avg_percentage: 75,
        evidences_submitted_count: 1
      })

      // Empty allowedUserIds short-circuits
      const emptyStudents = await repo.list({
        now,
        allowedRoles: ['user'],
        allowedUserIds: [],
        allowedRoadmapIds: [seeded.awsId]
      })
      expect(emptyStudents.users).toEqual([])
    })
  })

  it('builds detail view with ordered recent sessions, roadmaps, and recent advances scoped cleanly', async () => {
    await withTempDb('moodle-user-activity-detail-', async db => {
      const { createUserActivityRepository } = await import('../lib/domains/admin/repositories/userActivityRepository')
      const repo = createUserActivityRepository(db)
      const seeded = await seedCatalogAndActivity(db)
      const now = new Date('2026-10-26T10:00:00.000Z')

      expect(await repo.getDetail(999999, { now })).toBeNull()

      const globalDetail = await repo.getDetail(seeded.anaId, { now })
      expect(globalDetail).not.toBeNull()
      expect(globalDetail!.recent_sessions).toHaveLength(3)
      expect(globalDetail!.recent_sessions[0].is_open).toBe(true)
      expect(globalDetail!.roadmaps).toHaveLength(2)
      expect(globalDetail!.roadmaps.find(item => item.roadmap_id === seeded.awsId)?.has_access).toBe(true)
      expect(globalDetail!.roadmaps.find(item => item.roadmap_id === seeded.k8sId)?.has_access).toBe(false)
      expect(globalDetail!.recent_advances.map(a => a.kind)).toEqual([
        'evidence_submitted',
        'quiz_attempt',
        'lesson_completed',
        'lesson_completed',
        'quiz_attempt',
        'evidence_submitted'
      ])

      const mentorDetail = await repo.getDetail(seeded.anaId, {
        now,
        allowedRoadmapIds: [seeded.awsId]
      })
      expect(mentorDetail!.roadmaps).toHaveLength(1)
      expect(mentorDetail!.roadmaps[0].roadmap_title).toBe('AWS')
      expect(mentorDetail!.recent_advances).toHaveLength(3)
      expect(mentorDetail!.recent_advances.every(item => item.roadmap_id === seeded.awsId)).toBe(true)

      // Mentor with no roadmaps still sees connection sessions, with zero learning progress
      const noRoadmapsDetail = await repo.getDetail(seeded.anaId, { now, allowedRoadmapIds: [] })
      expect(noRoadmapsDetail!.recent_sessions).toHaveLength(3)
      expect(noRoadmapsDetail!.roadmaps).toEqual([])
      expect(noRoadmapsDetail!.recent_advances).toEqual([])
    })
  })
})

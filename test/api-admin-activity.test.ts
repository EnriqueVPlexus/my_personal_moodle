import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequest, createResponse } from './helpers/api'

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

describe('admin user activity endpoints', () => {
  it('enforces auth, role permissions, mentor scoping, and 404/400 handling', async () => {
    await withTempDb('moodle-api-activity-', async db => {
      const { createAuthService } = await import('../lib/domains/auth')
      const auth = createAuthService(db)
      const ts = '2026-10-01T10:00:00.000Z'

      const insertUser = async (email: string, name: string, role: string) => {
        const res = await db.run(
          `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
           VALUES (?, ?, ?, 'hash', 0, 1, ?, ?)`,
          [email, name, role, ts, ts]
        )
        return Number(res.lastID)
      }

      const adminId = await insertUser('admin@example.com', 'Admin', 'admin')
      const mentorId = await insertUser('mentor@example.com', 'Mentor', 'mentor')
      const peerMentorId = await insertUser('peer-mentor@example.com', 'Peer Mentor', 'mentor')
      const assignedId = await insertUser('assigned@example.com', 'Assigned', 'user')
      const otherId = await insertUser('other@example.com', 'Other', 'user')

      const awsId = Number((await db.run(
        `INSERT INTO roadmaps (title, description)
         VALUES ('AWS', 'Cloud')`
      )).lastID)
      const gcpId = Number((await db.run(
        `INSERT INTO roadmaps (title, description)
         VALUES ('GCP', 'Cloud')`
      )).lastID)

      await db.run(
        `INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id, created_at) VALUES (?, ?, ?)`,
        [mentorId, awsId, ts]
      )
      await db.run(
        `INSERT INTO mentor_students (mentor_user_id, student_user_id, created_at) VALUES (?, ?, ?), (?, ?, ?)`,
        [mentorId, assignedId, ts, mentorId, peerMentorId, ts]
      )
      await db.run(
        `INSERT INTO user_roadmap_progress
           (user_id, roadmap_id, started_at, last_activity_at, completed_lessons_count, time_spent_seconds, created_at, updated_at)
         VALUES
           (?, ?, ?, ?, 0, 0, ?, ?),
           (?, ?, ?, ?, 0, 0, ?, ?),
           (?, ?, ?, ?, 0, 0, ?, ?)`,
        [assignedId, awsId, ts, ts, ts, ts, assignedId, gcpId, ts, ts, ts, ts, peerMentorId, awsId, ts, ts, ts, ts]
      )

      const adminSession = await auth.startSession(adminId)
      const mentorSession = await auth.startSession(mentorId)
      const learnerSession = await auth.startSession(assignedId)

      const listHandler = (await import('../pages/api/admin/activity')).default
      const detailHandler = (await import('../pages/api/admin/users/[id]/activity')).default

      // 405 Method Not Allowed
      const methodRes = createResponse()
      await listHandler(createRequest({ method: 'POST', headers: { cookie: `moodle_session=${adminSession.token}` } }), methodRes)
      expect(methodRes.statusCode).toBe(405)

      // 401 unauthenticated
      const anonRes = createResponse()
      await listHandler(createRequest({ method: 'GET' }), anonRes)
      expect(anonRes.statusCode).toBe(401)

      // 403 learner
      const learnerRes = createResponse()
      await listHandler(createRequest({ method: 'GET', headers: { cookie: `moodle_session=${learnerSession.token}` } }), learnerRes)
      expect(learnerRes.statusCode).toBe(403)

      // 200 admin list includes mentors + both learners
      const adminListRes = createResponse()
      await listHandler(createRequest({ method: 'GET', headers: { cookie: `moodle_session=${adminSession.token}` } }), adminListRes)
      expect(adminListRes.statusCode).toBe(200)
      expect(adminListRes.body.users.map((u: any) => u.user_id).sort((a: number, b: number) => a - b)).toEqual([
        mentorId,
        peerMentorId,
        assignedId,
        otherId
      ])

      // 200 mentor list includes assigned student and assigned peer mentor, progress scoped to AWS only
      const mentorListRes = createResponse()
      await listHandler(createRequest({ method: 'GET', headers: { cookie: `moodle_session=${mentorSession.token}` } }), mentorListRes)
      expect(mentorListRes.statusCode).toBe(200)
      expect(mentorListRes.body.users.map((u: any) => u.user_id).sort((a: number, b: number) => a - b)).toEqual([
        peerMentorId,
        assignedId
      ])
      expect(mentorListRes.body.users.every((u: any) => u.roadmaps_in_progress_count === 1)).toBe(true)

      // Detail: 400 invalid id
      const badIdRes = createResponse()
      await detailHandler(createRequest({ method: 'GET', query: { id: 'abc' }, headers: { cookie: `moodle_session=${adminSession.token}` } }), badIdRes)
      expect(badIdRes.statusCode).toBe(400)

      // Detail: 404 missing user for admin
      const missingRes = createResponse()
      await detailHandler(createRequest({ method: 'GET', query: { id: '99999' }, headers: { cookie: `moodle_session=${adminSession.token}` } }), missingRes)
      expect(missingRes.statusCode).toBe(404)

      // Detail: admin sees both roadmaps of assigned student
      const adminDetailRes = createResponse()
      await detailHandler(createRequest({ method: 'GET', query: { id: String(assignedId) }, headers: { cookie: `moodle_session=${adminSession.token}` } }), adminDetailRes)
      expect(adminDetailRes.statusCode).toBe(200)
      expect(adminDetailRes.body.roadmaps).toHaveLength(2)

      // Detail: mentor sees only assigned roadmap for assigned student
      const mentorDetailRes = createResponse()
      await detailHandler(createRequest({ method: 'GET', query: { id: String(assignedId) }, headers: { cookie: `moodle_session=${mentorSession.token}` } }), mentorDetailRes)
      expect(mentorDetailRes.statusCode).toBe(200)
      expect(mentorDetailRes.body.roadmaps.map((r: any) => r.roadmap_id)).toEqual([awsId])

      // Detail: mentor gets 403 for unassigned student
      const forbiddenDetailRes = createResponse()
      await detailHandler(createRequest({ method: 'GET', query: { id: String(otherId) }, headers: { cookie: `moodle_session=${mentorSession.token}` } }), forbiddenDetailRes)
      expect(forbiddenDetailRes.statusCode).toBe(403)
    })
  })
})

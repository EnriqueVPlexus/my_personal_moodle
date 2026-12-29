import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createRequest, createResponse } from './helpers/api'

const originalCwd = process.cwd()

async function insertUser(
  db: any,
  email: string,
  name: string,
  role: 'admin' | 'mentor' | 'user'
): Promise<number> {
  const res = await db.run(
    `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [email, name, role]
  )
  return Number(res.lastID)
}

async function insertRoadmap(db: any, title: string): Promise<number> {
  const res = await db.run(
    `INSERT INTO roadmaps (title, description, version, published_at)
     VALUES (?, 'Roadmap de prueba', 'v1.0.0', '2026-01-01T00:00:00.000Z')`,
    [title]
  )
  return Number(res.lastID)
}

function isoOffsetDays(days: number): string {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('roadmap access windows APIs, mentor ceiling RBAC, auth/me and activity', () => {
  it('supports direct and group windows, enforces mentor ceiling, preserves out-of-scope windows, and exposes clean status', { timeout: 30000 }, async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'access-windows-api-'))
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const { createSession } = await import('../lib/http/auth')
    const db = await openDb()

    try {
      const adminId = await insertUser(db, 'admin@corp.test', 'Admin', 'admin')
      const mentorId = await insertUser(db, 'mentor@corp.test', 'Mentor', 'mentor')
      const studentId = await insertUser(db, 'student@corp.test', 'Alumno', 'user')

      const rActive = await insertRoadmap(db, 'Roadmap Activo')
      const rScheduled = await insertRoadmap(db, 'Roadmap Programado')
      const rExpired = await insertRoadmap(db, 'Roadmap Caducado')
      const rOther = await insertRoadmap(db, 'Roadmap Otro')

      await db.run(
        'INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id, created_at) VALUES (?, ?, ?)',
        [mentorId, rActive, '2026-01-01T00:00:00.000Z']
      )

      const cookieFor = async (userId: number) => {
        const res = createResponse()
        await createSession(res, userId, db)
        return String(res.headers['Set-Cookie']).split(';')[0]
      }
      const sameOriginHeaders = (cookie: string) => ({
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        cookie
      })

      const adminCookie = await cookieFor(adminId)
      const mentorCookie = await cookieFor(mentorId)
      const studentCookie = await cookieFor(studentId)

      const usersIdHandler = (await import('../pages/api/users/[id]')).default
      const groupsHandler = (await import('../pages/api/admin/groups/index')).default
      const groupIdHandler = (await import('../pages/api/admin/groups/[id]')).default
      const meHandler = (await import('../pages/api/auth/me')).default
      const activityDetailHandler = (await import('../pages/api/admin/users/[id]/activity')).default

      const startPast = isoOffsetDays(-10)
      const endFuture30 = isoOffsetDays(30)
      const endFuture20 = isoOffsetDays(20)
      const endFuture60 = isoOffsetDays(60)
      const startFuture10 = isoOffsetDays(10)
      const startFuture40 = isoOffsetDays(40)
      const startPast60 = isoOffsetDays(-60)
      const endPast10 = isoOffsetDays(-10)

      // 1. Admin rejects inverted window with 400
      {
        const req = createRequest({
          method: 'PATCH',
          query: { id: String(studentId) },
          body: {
            action: 'set_roadmap_access',
            roadmap_access: [{ roadmap_id: rActive, starts_at: endFuture30, expires_at: startPast }]
          },
          headers: sameOriginHeaders(adminCookie)
        })
        const res = createResponse()
        await usersIdHandler(req, res)
        expect(res.statusCode).toBe(400)
      }

      // 2. Admin sets timed direct access (scheduled + expired + other permanent)
      {
        const req = createRequest({
          method: 'PATCH',
          query: { id: String(studentId) },
          body: {
            action: 'set_roadmap_access',
            roadmap_access: [
              { roadmap_id: rScheduled, starts_at: startFuture10, expires_at: startFuture40 },
              { roadmap_id: rExpired, starts_at: startPast60, expires_at: endPast10 },
              { roadmap_id: rOther, starts_at: null, expires_at: null }
            ]
          },
          headers: sameOriginHeaders(adminCookie)
        })
        const res = createResponse()
        await usersIdHandler(req, res)
        expect(res.statusCode).toBe(200)
        expect(res.body.roadmap_access).toEqual(expect.arrayContaining([
          expect.objectContaining({
            roadmap_id: rScheduled,
            starts_at: `${startFuture10}T00:00:00.000Z`,
            expires_at: `${startFuture40}T23:59:59.999Z`,
            status: 'scheduled'
          }),
          expect.objectContaining({
            roadmap_id: rExpired,
            starts_at: `${startPast60}T00:00:00.000Z`,
            expires_at: `${endPast10}T23:59:59.999Z`,
            status: 'expired'
          }),
          expect.objectContaining({
            roadmap_id: rOther,
            starts_at: null,
            expires_at: null,
            status: 'active'
          })
        ]))
      }

      // 3. Admin creates base group with bounded window for rActive
      let baseGroupId = 0
      {
        const req = createRequest({
          method: 'POST',
          body: {
            name: 'Cohorte Base',
            member_ids: [studentId],
            mentor_ids: [mentorId],
            roadmap_assignments: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: endFuture30 }
            ]
          },
          headers: sameOriginHeaders(adminCookie)
        })
        const res = createResponse()
        await groupsHandler(req, res)
        expect(res.statusCode).toBe(201)
        baseGroupId = res.body.id
        expect(res.body.roadmaps).toEqual([
          expect.objectContaining({
            id: rActive,
            starts_at: `${startPast}T00:00:00.000Z`,
            expires_at: `${endFuture30}T23:59:59.999Z`
          })
        ])
      }

      // 4. Mentor tries to create subgroup extending past base group expiry -> 403
      {
        const req = createRequest({
          method: 'POST',
          body: {
            name: 'Subgrupo Ilegal',
            member_ids: [studentId],
            roadmap_assignments: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: endFuture60 }
            ]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const res = createResponse()
        await groupsHandler(req, res)
        expect(res.statusCode).toBe(403)
      }

      // 5. Mentor tries to create subgroup clearing expiry -> 403
      {
        const req = createRequest({
          method: 'POST',
          body: {
            name: 'Subgrupo Sin Limite',
            member_ids: [studentId],
            roadmap_assignments: [
              { roadmap_id: rActive, starts_at: null, expires_at: null }
            ]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const res = createResponse()
        await groupsHandler(req, res)
        expect(res.statusCode).toBe(403)
      }

      // 6. Mentor creates subgroup strictly inside base group window -> 201
      let subgroupId = 0
      {
        const req = createRequest({
          method: 'POST',
          body: {
            name: 'Subgrupo Valido',
            member_ids: [studentId],
            roadmap_assignments: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: endFuture20 }
            ]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const res = createResponse()
        await groupsHandler(req, res)
        expect(res.statusCode).toBe(201)
        subgroupId = res.body.id
      }

      // 7. Mentor tries to update subgroup beyond base ceiling -> 403
      {
        const req = createRequest({
          method: 'PATCH',
          query: { id: String(subgroupId) },
          body: {
            roadmap_assignments: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: endFuture60 }
            ]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const res = createResponse()
        await groupIdHandler(req, res)
        expect(res.statusCode).toBe(403)
      }

      // 8. Mentor tries to grant direct access beyond base ceiling -> 403
      {
        const req = createRequest({
          method: 'PATCH',
          query: { id: String(studentId) },
          body: {
            action: 'set_roadmap_access',
            roadmap_access: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: endFuture60 }
            ]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const res = createResponse()
        await usersIdHandler(req, res)
        expect(res.statusCode).toBe(403)
      }

      // 9. Mentor sets valid narrower direct access on rActive -> 200 and preserves out-of-scope windows!
      {
        const req = createRequest({
          method: 'PATCH',
          query: { id: String(studentId) },
          body: {
            action: 'set_roadmap_access',
            roadmap_access: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: endFuture20 }
            ]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const res = createResponse()
        await usersIdHandler(req, res)
        expect(res.statusCode).toBe(200)
      }
      const persistedRows = await db.all(
        'SELECT roadmap_id, starts_at, expires_at FROM user_roadmap_access WHERE user_id = ? ORDER BY roadmap_id',
        [studentId]
      )
      expect(persistedRows).toHaveLength(4)
      expect(persistedRows.find((r: any) => Number(r.roadmap_id) === rScheduled)?.starts_at).toBe(`${startFuture10}T00:00:00.000Z`)
      expect(persistedRows.find((r: any) => Number(r.roadmap_id) === rExpired)?.expires_at).toBe(`${endPast10}T23:59:59.999Z`)
      expect(persistedRows.find((r: any) => Number(r.roadmap_id) === rActive)?.expires_at).toBe(`${endFuture20}T23:59:59.999Z`)

      // 10. GET /api/auth/me exposes only active enrolled_roadmap_ids + effective windows without leaking group names
      {
        const req = createRequest({
          method: 'GET',
          headers: sameOriginHeaders(studentCookie)
        })
        const res = createResponse()
        await meHandler(req, res)
        expect(res.statusCode).toBe(200)
        expect(res.body.user.enrolled_roadmap_ids).toEqual([rActive, rOther].sort((a, b) => a - b))
        const bodyStr = JSON.stringify(res.body)
        expect(bodyStr).not.toContain('Cohorte Base')
        expect(bodyStr).not.toContain('Subgrupo Valido')
        expect(res.body.user.roadmap_access_windows).toEqual(expect.arrayContaining([
          expect.objectContaining({
            roadmap_id: rActive,
            status: 'active',
            active_expires_at: `${endFuture30}T23:59:59.999Z`
          }),
          expect.objectContaining({
            roadmap_id: rScheduled,
            status: 'scheduled',
            next_starts_at: `${startFuture10}T00:00:00.000Z`
          }),
          expect.objectContaining({
            roadmap_id: rExpired,
            status: 'expired',
            latest_expired_at: `${endPast10}T23:59:59.999Z`
          })
        ]))
      }

      // 11. Activity detail marks expired/scheduled roadmaps with has_access: false while preserving progress
      await db.run(
        `INSERT INTO user_roadmap_progress (user_id, roadmap_id, completed_lessons_count, time_spent_seconds)
         VALUES (?, ?, 3, 900), (?, ?, 1, 300)`,
        [studentId, rExpired, studentId, rScheduled]
      )
      {
        const req = createRequest({
          method: 'GET',
          query: { id: String(studentId) },
          headers: sameOriginHeaders(adminCookie)
        })
        const res = createResponse()
        await activityDetailHandler(req, res)
        expect(res.statusCode).toBe(200)
        const expiredEntry = res.body.roadmaps.find((r: any) => r.roadmap_id === rExpired)
        const scheduledEntry = res.body.roadmaps.find((r: any) => r.roadmap_id === rScheduled)
        expect(expiredEntry).toMatchObject({
          has_access: false,
          access_status: 'expired',
          access_expires_at: `${endPast10}T23:59:59.999Z`
        })
        expect(scheduledEntry).toMatchObject({
          has_access: false,
          access_status: 'scheduled',
          access_starts_at: `${startFuture10}T00:00:00.000Z`
        })
      }

      // 12. Mentor sending legacy roadmap_ids without window cannot bypass ceiling (403)
      {
        const req = createRequest({
          method: 'PATCH',
          query: { id: String(studentId) },
          body: {
            action: 'set_roadmap_access',
            roadmap_ids: [rActive]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const res = createResponse()
        await db.run('DELETE FROM user_roadmap_access WHERE user_id = ? AND roadmap_id = ?', [studentId, rActive])
        await usersIdHandler(req, res)
        expect(res.statusCode).toBe(403)
      }

      // 13. Mentor cannot add a bounded-group student to an unbounded subgroup without touching roadmaps (403)
      {
        const emptySubReq = createRequest({
          method: 'POST',
          body: {
            name: 'Subgrupo Vacio',
            member_ids: [],
            roadmap_assignments: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: endFuture20 }
            ]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const emptySubRes = createResponse()
        await groupsHandler(emptySubReq, emptySubRes)
        expect(emptySubRes.statusCode).toBe(201)
        const emptySubId = emptySubRes.body.id

        // Admin creates a second base group with unbounded rActive and mentor M (without studentId)
        const widenReq = createRequest({
          method: 'POST',
          body: {
            name: 'Base Amplia',
            member_ids: [],
            mentor_ids: [mentorId],
            roadmap_assignments: [{ roadmap_id: rActive, starts_at: null, expires_at: null }]
          },
          headers: sameOriginHeaders(adminCookie)
        })
        const widenRes = createResponse()
        await groupsHandler(widenReq, widenRes)
        expect(widenRes.statusCode).toBe(201)
        const widenGroupId = widenRes.body.id

        // Mentor widens empty subgroup to unbounded (allowed while empty)
        const patchWideReq = createRequest({
          method: 'PATCH',
          query: { id: String(emptySubId) },
          body: {
            roadmap_assignments: [{ roadmap_id: rActive, starts_at: null, expires_at: null }]
          },
          headers: sameOriginHeaders(mentorCookie)
        })
        const patchWideRes = createResponse()
        await groupIdHandler(patchWideReq, patchWideRes)
        expect(patchWideRes.statusCode).toBe(200)

        // Mentor tries to add studentId (who is bounded by Cohorte Base) via member_ids only -> 403
        const bypassReq = createRequest({
          method: 'PATCH',
          query: { id: String(emptySubId) },
          body: { member_ids: [studentId] },
          headers: sameOriginHeaders(mentorCookie)
        })
        const bypassRes = createResponse()
        await groupIdHandler(bypassReq, bypassRes)
        expect(bypassRes.statusCode).toBe(403)

        // Cleanup temporary Base Amplia group
        await db.run('DELETE FROM user_groups WHERE id = ?', [widenGroupId])
        await db.run('DELETE FROM user_groups WHERE id = ?', [emptySubId])
      }

      // 14. Admin tightening a base group clamps existing mentor subgroup windows automatically
      {
        const tightenReq = createRequest({
          method: 'PATCH',
          query: { id: String(baseGroupId) },
          body: {
            roadmap_assignments: [
              { roadmap_id: rActive, starts_at: startPast, expires_at: startFuture10 }
            ]
          },
          headers: sameOriginHeaders(adminCookie)
        })
        const tightenRes = createResponse()
        await groupIdHandler(tightenReq, tightenRes)
        expect(tightenRes.statusCode).toBe(200)

        const clampedRow = await db.get(
          'SELECT starts_at, expires_at FROM user_group_roadmaps WHERE group_id = ? AND roadmap_id = ?',
          [subgroupId, rActive]
        )
        expect(clampedRow?.expires_at).toBe(`${startFuture10}T23:59:59.999Z`)
      }

      // 15. Legacy PATCH with roadmap_ids preserves existing window on retained roadmaps
      {
        const req = createRequest({
          method: 'PATCH',
          query: { id: String(studentId) },
          body: {
            action: 'set_roadmap_access',
            roadmap_ids: [rScheduled, rOther]
          },
          headers: sameOriginHeaders(adminCookie)
        })
        const res = createResponse()
        await usersIdHandler(req, res)
        expect(res.statusCode).toBe(200)
        expect(res.body.roadmap_access).toEqual(expect.arrayContaining([
          expect.objectContaining({
            roadmap_id: rScheduled,
            starts_at: `${startFuture10}T00:00:00.000Z`,
            expires_at: `${startFuture40}T23:59:59.999Z`
          })
        ]))
      }

      expect(baseGroupId).toBeGreaterThan(0)
    } finally {
      await db.close()
      try {
        fs.rmSync(tmp, { recursive: true, force: true })
      } catch {
        // Windows SQLite WAL handle
      }
    }
  })
})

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

afterEach(() => {
  process.chdir(originalCwd)
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('/api/admin/groups & /api/admin/groups/[id] HTTP integration', () => {
  it('supports Admin AWS + DevOps groups, Mentor ConjuntoPracticas creation, RBAC guards, and audit logs', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'groups-api-e2e-'))
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const { createSession } = await import('../lib/http/auth')
    const db = await openDb()

    try {
      const adminId = await insertUser(db, 'admin@corp.test', 'Admin Root', 'admin')
      const mentor1Id = await insertUser(db, 'mentor1@corp.test', 'Mentor 1', 'mentor')
      const awsStudentId = await insertUser(db, 'aws.student@corp.test', 'Alumno AWS', 'user')
      const devopsStudentId = await insertUser(db, 'devops.student@corp.test', 'Alumno DevOps', 'user')
      const outsiderId = await insertUser(db, 'outsider@corp.test', 'Alumno Externo', 'user')

      const awsRoadmapId = await insertRoadmap(db, 'AWS Cloud')
      const devopsRoadmapId = await insertRoadmap(db, 'DevOps')
      await db.run(
        `INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id, created_at)
         VALUES (?, ?, '2026-01-01T00:00:00.000Z')`,
        [mentor1Id, awsRoadmapId]
      )
      const courseRes = await db.run(
        `INSERT INTO training_courses (
           title, category, scorm_version, launch_path, storage_key, package_size_bytes,
           is_mandatory, is_published, visibility, created_by_user_id, created_at, updated_at
         ) VALUES ('Seguridad Cloud', 'ciberseguridad', '1.2', 'index.html', 'scorm-api-groups-1', 1024, 0, 1, 'assigned', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
        [adminId]
      )
      const courseId = Number(courseRes.lastID)

      const cookieFor = async (userId: number) => {
        const res = createResponse()
        await createSession(res, userId, db)
        return String(res.headers['Set-Cookie']).split(';')[0]
      }

      const adminCookie = await cookieFor(adminId)
      const mentorCookie = await cookieFor(mentor1Id)
      const learnerCookie = await cookieFor(awsStudentId)

      const listCreateHandler = (await import('../pages/api/admin/groups/index')).default
      const detailHandler = (await import('../pages/api/admin/groups/[id]')).default

      const sameOriginHeaders = (cookie?: string) => ({
        host: 'localhost:3000',
        origin: 'http://localhost:3000',
        ...(cookie ? { cookie } : {})
      })

      // Unauthenticated -> 401; plain learner -> 403
      const unauthRes = createResponse()
      await listCreateHandler(createRequest({ method: 'GET', headers: { host: 'localhost:3000' } }), unauthRes)
      expect(unauthRes.statusCode).toBe(401)

      const learnerRes = createResponse()
      await listCreateHandler(
        createRequest({ method: 'GET', headers: { host: 'localhost:3000', cookie: learnerCookie } }),
        learnerRes
      )
      expect(learnerRes.statusCode).toBe(403)

      // Admin creates Grupo AWS and Grupo DevOps assigned to Mentor 1
      const createAwsRes = createResponse()
      await listCreateHandler(
        createRequest({
          method: 'POST',
          headers: sameOriginHeaders(adminCookie),
          body: {
            name: 'Grupo AWS',
            description: 'Cohorte AWS',
            member_ids: [awsStudentId],
            mentor_ids: [mentor1Id],
            roadmap_ids: [awsRoadmapId],
            course_ids: [courseId]
          }
        }),
        createAwsRes
      )
      expect(createAwsRes.statusCode).toBe(201)
      expect(createAwsRes.body.scope).toBe('admin')
      const awsGroupId = createAwsRes.body.id

      const createDevopsRes = createResponse()
      await listCreateHandler(
        createRequest({
          method: 'POST',
          headers: sameOriginHeaders(adminCookie),
          body: {
            name: 'Grupo DevOps',
            member_ids: [devopsStudentId],
            mentor_ids: [mentor1Id],
            roadmap_ids: [devopsRoadmapId]
          }
        }),
        createDevopsRes
      )
      expect(createDevopsRes.statusCode).toBe(201)

      // Mentor 1 lists both Admin groups as read-only
      const mentorListRes = createResponse()
      await listCreateHandler(
        createRequest({ method: 'GET', headers: { host: 'localhost:3000', cookie: mentorCookie } }),
        mentorListRes
      )
      expect(mentorListRes.statusCode).toBe(200)
      expect(mentorListRes.body).toHaveLength(2)
      expect(mentorListRes.body.every((g: any) => g.can_edit === false)).toBe(true)

      // Mentor 1 cannot edit Admin's Grupo AWS -> 403
      const forbiddenEditRes = createResponse()
      await detailHandler(
        createRequest({
          method: 'PATCH',
          headers: sameOriginHeaders(mentorCookie),
          query: { id: String(awsGroupId) },
          body: { name: 'Modificado por mentor' }
        }),
        forbiddenEditRes
      )
      expect(forbiddenEditRes.statusCode).toBe(403)

      // Mentor 1 cannot create a group with an unsupervised student -> 403
      const forbiddenMemberRes = createResponse()
      await listCreateHandler(
        createRequest({
          method: 'POST',
          headers: sameOriginHeaders(mentorCookie),
          body: {
            name: 'Grupo Ilegal',
            member_ids: [awsStudentId, outsiderId]
          }
        }),
        forbiddenMemberRes
      )
      expect(forbiddenMemberRes.statusCode).toBe(403)

      // Mentor 1 creates ConjuntoPracticas combining students from AWS + DevOps -> 201
      const createSubgroupRes = createResponse()
      await listCreateHandler(
        createRequest({
          method: 'POST',
          headers: sameOriginHeaders(mentorCookie),
          body: {
            name: 'ConjuntoPracticas',
            description: 'Mix AWS y DevOps',
            member_ids: [awsStudentId, devopsStudentId],
            roadmap_ids: [awsRoadmapId]
          }
        }),
        createSubgroupRes
      )
      expect(createSubgroupRes.statusCode).toBe(201)
      expect(createSubgroupRes.body).toMatchObject({
        name: 'ConjuntoPracticas',
        scope: 'mentor',
        can_edit: true,
        member_ids: [awsStudentId, devopsStudentId],
        mentor_ids: [mentor1Id],
        roadmap_ids: [awsRoadmapId]
      })
      const subgroupId = createSubgroupRes.body.id

      // Mentor 1 updates ConjuntoPracticas -> 200
      const updateSubgroupRes = createResponse()
      await detailHandler(
        createRequest({
          method: 'PATCH',
          headers: sameOriginHeaders(mentorCookie),
          query: { id: String(subgroupId) },
          body: { name: 'ConjuntoPracticas v2' }
        }),
        updateSubgroupRes
      )
      expect(updateSubgroupRes.statusCode).toBe(200)
      expect(updateSubgroupRes.body.name).toBe('ConjuntoPracticas v2')

      // Admin deletes ConjuntoPracticas -> 204
      const deleteRes = createResponse()
      await detailHandler(
        createRequest({
          method: 'DELETE',
          headers: sameOriginHeaders(adminCookie),
          query: { id: String(subgroupId) }
        }),
        deleteRes
      )
      expect(deleteRes.statusCode).toBe(204)

      const auditActions = await db.all<{ action: string }>(
        "SELECT action FROM audit_logs WHERE entity_type = 'group' ORDER BY id ASC"
      )
      expect(auditActions.map((row: { action: string }) => row.action)).toEqual([
        'group.create',
        'group.create',
        'group.create',
        'group.update',
        'group.delete'
      ])
    } finally {
      await db.close()
      process.chdir(originalCwd)
      try {
        fs.rmSync(tmp, { recursive: true, force: true })
      } catch {
        // Windows SQLite WAL handle may stay locked briefly after db.close()
      }
    }
  })
})

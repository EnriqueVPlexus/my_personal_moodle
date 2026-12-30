import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createSession } from '../lib/http/auth'
import { createRequest, createResponse } from './helpers/api'

const originalCwd = process.cwd()

const MANIFEST_12 = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="win-scorm-12"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schemaversion>1.2</schemaversion></metadata>
  <organizations default="ORG-1">
    <organization identifier="ORG-1">
      <title>Curso SCORM Vigencia</title>
      <item identifier="I1" identifierref="R1" />
    </organization>
  </organizations>
  <resources>
    <resource identifier="R1" type="webcontent" adlcp:scormtype="sco" href="index.html" />
  </resources>
</manifest>`

function sameOriginHeaders(cookie: string) {
  return {
    cookie,
    origin: 'http://localhost:3000',
    host: 'localhost:3000'
  }
}

async function withTempApp<T>(prefix: string, run: (ctx: { db: any; tmp: string; storageRoot: string }) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  const storageRoot = path.join(tmp, 'scorm-storage')
  process.chdir(tmp)
  vi.resetModules()
  const { openDb } = await import('../lib/persistence')
  const db = await openDb()
  try {
    return await run({ db, tmp, storageRoot })
  } finally {
    await db.close()
    process.chdir(originalCwd)
    try {
      fs.rmSync(tmp, { recursive: true, force: true })
    } catch {
      // Windows SQLite WAL handle may stay locked briefly
    }
  }
}

describe('SCORM course access windows', () => {
  it('enforces global, direct, and group windows with permissive union and preserves progress', { timeout: 30000 }, async () => {
    await withTempApp('scorm-windows-', async ({ db, storageRoot }) => {
      const adminId = Number((await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('admin@plexus.es', 'Admin', 'admin', 'hash', 1, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )).lastID)
      const studentId = Number((await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('alumno@plexus.es', 'Alumno', 'user', 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )).lastID)
      const otherStudentId = Number((await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('otro@plexus.es', 'Otro', 'user', 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )).lastID)

      const nowIso = '2026-06-15T12:00:00.000Z'
      const { buildZipBuffer, CourseAccessWindowError, createCourseService } = await import('../lib/domains/courses')
      const { createGroupService } = await import('../lib/domains/groups')
      const service = createCourseService(db, storageRoot)
      const fixedNow = () => new Date(nowIso)
      const timedService = (await import('../lib/domains/courses/service')).makeCourseService(
        {
          courses: (await import('../lib/domains/courses/repositories/courseRepository')).createCourseRepository(db),
          storage: (await import('../lib/domains/courses/storage')).createLocalCourseStorage(storageRoot),
          unitOfWork: {
            run: (work) => db.transaction(async (tx) => work({
              courses: (await import('../lib/domains/courses/repositories/courseRepository')).createCourseRepository(tx)
            }))
          }
        },
        { now: fixedNow }
      )
      const groupService = createGroupService(db)

      const zip = buildZipBuffer([
        { path: 'imsmanifest.xml', data: MANIFEST_12 },
        { path: 'index.html', data: '<h1>Hola SCORM</h1>' }
      ])

      // 1. Global course scheduled in future
      const scheduledCourse = await timedService.importScormPackage({
        zipBuffer: zip,
        title: 'Global Programado',
        visibility: 'all',
        startsAt: '2026-07-01',
        expiresAt: '2026-09-30',
        createdByUserId: adminId
      })
      // 2. Global course expired
      const expiredCourse = await timedService.importScormPackage({
        zipBuffer: zip,
        title: 'Global Caducado',
        visibility: 'all',
        startsAt: '2026-01-01',
        expiresAt: '2026-05-31',
        createdByUserId: adminId
      })
      // 3. Assigned course with expired direct grant + active group grant (permissive union)
      const unionCourse = await timedService.importScormPackage({
        zipBuffer: zip,
        title: 'Union Grupo Activo',
        visibility: 'assigned',
        assignedUserAccess: [
          { user_id: studentId, starts_at: '2026-01-01', expires_at: '2026-03-31' }
        ],
        createdByUserId: adminId
      })
      // 4. Assigned course inheriting global window when direct grant has null dates
      const inheritCourse = await timedService.importScormPackage({
        zipBuffer: zip,
        title: 'Hereda Global',
        visibility: 'assigned',
        startsAt: '2026-06-01',
        expiresAt: '2026-06-30',
        assignedUserAccess: [
          { user_id: studentId, starts_at: null, expires_at: null }
        ],
        createdByUserId: adminId
      })

      // Seed historical progress on expiredCourse before it expired
      await db.run(
        `INSERT INTO user_training_course_progress (user_id, course_id, status, completion_percent, score_raw, last_accessed_at, updated_at)
         VALUES (?, ?, 'incomplete', 60, 75, '2026-05-10T10:00:00.000Z', '2026-05-10T10:00:00.000Z')`,
        [studentId, expiredCourse.id]
      )

      // Group grants studentId active access to unionCourse AND extension on expiredCourse
      const group = await groupService.createGroup({ id: adminId, role: 'admin' }, {
        name: 'Cohorte SCORM',
        memberIds: [studentId],
        courseAssignments: [
          { course_id: unionCourse.id, starts_at: '2026-06-01', expires_at: '2026-08-31' },
          { course_id: expiredCourse.id, starts_at: '2026-06-10', expires_at: '2026-07-10' }
        ]
      })
      expect(group.courses).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: unionCourse.id, expires_at: '2026-08-31T23:59:59.999Z' }),
        expect.objectContaining({ id: expiredCourse.id, expires_at: '2026-07-10T23:59:59.999Z' })
      ]))

      // Legacy group update with course_ids preserves existing windows
      const patchedGroup = await groupService.updateGroup({ id: adminId, role: 'admin' }, group.id, {
        courseIds: [unionCourse.id, expiredCourse.id]
      })
      expect(patchedGroup?.courses.find(c => c.id === unionCourse.id)?.expires_at).toBe('2026-08-31T23:59:59.999Z')

      // Student list sees ALL courses including scheduled/expired with accurate access_status & preserved progress
      const studentList = await timedService.listCoursesForUser(studentId)
      expect(studentList.find(c => c.id === scheduledCourse.id)).toMatchObject({
        access_status: 'scheduled',
        access_starts_at: '2026-07-01T00:00:00.000Z'
      })
      expect(studentList.find(c => c.id === expiredCourse.id)).toMatchObject({
        access_status: 'active',
        access_expires_at: '2026-07-10T23:59:59.999Z',
        progress: expect.objectContaining({ completion_percent: 60, score_raw: 75 })
      })
      expect(studentList.find(c => c.id === unionCourse.id)).toMatchObject({
        access_status: 'active',
        access_expires_at: '2026-08-31T23:59:59.999Z'
      })
      expect(studentList.find(c => c.id === inheritCourse.id)).toMatchObject({
        access_status: 'active',
        access_expires_at: '2026-06-30T23:59:59.999Z'
      })

      // Other student (not in extension group) sees expiredCourse as expired
      const otherList = await timedService.listCoursesForUser(otherStudentId)
      expect(otherList.find(c => c.id === expiredCourse.id)).toMatchObject({
        access_status: 'expired',
        access_expires_at: '2026-05-31T23:59:59.999Z'
      })

      // Launching scheduled/expired course throws CourseAccessWindowError; admin is never blocked
      await expect(timedService.getCourseForUser(scheduledCourse.id, studentId)).rejects.toBeInstanceOf(CourseAccessWindowError)
      await expect(timedService.getCourseForUser(expiredCourse.id, otherStudentId)).rejects.toBeInstanceOf(CourseAccessWindowError)
      await expect(timedService.getUserProgress(expiredCourse.id, otherStudentId)).rejects.toBeInstanceOf(CourseAccessWindowError)
      await expect(timedService.saveUserProgress(expiredCourse.id, otherStudentId, { status: 'completed' })).rejects.toBeInstanceOf(CourseAccessWindowError)
      await expect(timedService.getCourseForUser(scheduledCourse.id, adminId, { isAdmin: true })).resolves.toMatchObject({ id: scheduledCourse.id })

      // API routes return 403 for expired/scheduled course
      const expiredApiCourse = await service.importScormPackage({
        zipBuffer: zip,
        title: 'API Caducado',
        visibility: 'all',
        startsAt: '2020-01-01',
        expiresAt: '2020-01-31',
        createdByUserId: adminId
      })
      const studentResInit = createResponse()
      await createSession(studentResInit, studentId, db)
      const setCookie = studentResInit.headers['Set-Cookie']
      const studentCookie = (Array.isArray(setCookie) ? setCookie[0] : String(setCookie)).split(';')[0]
      expect(studentCookie).toContain('moodle_session=')

      vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(db) }))
      vi.doMock('../lib/container', () => ({
        createServices: () => ({ courses: service, groups: groupService })
      }))

      const courseIdHandler = (await import('../pages/api/courses/[id]/index')).default
      const progressHandler = (await import('../pages/api/courses/[id]/progress')).default
      const contentHandler = (await import('../pages/api/courses/[id]/content/[...file]')).default

      const getRes = createResponse()
      await courseIdHandler(createRequest({
        method: 'GET',
        query: { id: String(expiredApiCourse.id) },
        headers: sameOriginHeaders(studentCookie)
      }), getRes)
      expect(getRes.statusCode).toBe(403)
      expect(getRes.body.error).toMatch(/caducó/i)

      const progGetRes = createResponse()
      await progressHandler(createRequest({
        method: 'GET',
        query: { id: String(expiredApiCourse.id) },
        headers: sameOriginHeaders(studentCookie)
      }), progGetRes)
      expect(progGetRes.statusCode).toBe(403)

      const progPutRes = createResponse()
      await progressHandler(createRequest({
        method: 'PUT',
        query: { id: String(expiredApiCourse.id) },
        body: { status: 'completed' },
        headers: sameOriginHeaders(studentCookie)
      }), progPutRes)
      expect(progPutRes.statusCode).toBe(403)

      const contentRes = createResponse()
      await contentHandler(createRequest({
        method: 'GET',
        query: { id: String(expiredApiCourse.id), file: ['index.html'] },
        headers: sameOriginHeaders(studentCookie)
      }), contentRes)
      expect(contentRes.statusCode).toBe(403)
    })
  })
})

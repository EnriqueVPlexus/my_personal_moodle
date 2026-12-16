import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildZipBuffer, createCourseService } from '../../lib/domains/courses'
import { PostgresDb } from '../../lib/persistence/postgresDb'

const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip

const MANIFEST_12 = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="pg-scorm-12"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schemaversion>1.2</schemaversion></metadata>
  <organizations default="ORG-1">
    <organization identifier="ORG-1">
      <title>Igualdad Corporativa PG</title>
      <item identifier="I1" identifierref="R1" />
    </organization>
  </organizations>
  <resources>
    <resource identifier="R1" type="webcontent" adlcp:scormtype="sco" href="index.html" />
  </resources>
</manifest>`

const MANIFEST_2004 = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="pg-scorm-2004"
  xmlns="http://www.imsglobal.org/xsd/imscp_v1p1"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_v1p3">
  <metadata><schemaversion>2004 4th Edition</schemaversion></metadata>
  <organizations default="ORG-2">
    <organization identifier="ORG-2">
      <title>Ciberseguridad 2004 PG</title>
      <item identifier="I1" identifierref="R1" />
    </organization>
  </organizations>
  <resources>
    <resource identifier="R1" type="webcontent" adlcp:scormtype="sco" href="scorm/launch.html" />
  </resources>
</manifest>`

describeIfPostgres('training_courses service & persistence (real postgres)', () => {
  let db: PostgresDb
  let storageRoot: string
  let adminId: number
  let userAId: number
  let userBId: number
  const createdCourseIds: number[] = []

  const marker = `pg-courses-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const adminEmail = `${marker}-admin@example.test`
  const userAEmail = `${marker}-usera@example.test`
  const userBEmail = `${marker}-userb@example.test`

  beforeAll(async () => {
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-scorm-storage-'))
    db = new PostgresDb(DATABASE_URL as string)
    await db.migrate()

    adminId = Number(
      (await db.run(
        'INSERT INTO users (email, name, role, password_hash, is_active) VALUES (?, ?, ?, ?, ?)',
        [adminEmail, `${marker} Admin`, 'admin', 'hash', 1]
      )).lastID
    )
    userAId = Number(
      (await db.run(
        'INSERT INTO users (email, name, role, password_hash, is_active) VALUES (?, ?, ?, ?, ?)',
        [userAEmail, `${marker} Ana`, 'user', 'hash', 1]
      )).lastID
    )
    userBId = Number(
      (await db.run(
        'INSERT INTO users (email, name, role, password_hash, is_active) VALUES (?, ?, ?, ?, ?)',
        [userBEmail, `${marker} Luis`, 'user', 'hash', 1]
      )).lastID
    )
  })

  afterAll(async () => {
    try {
      if (db) {
        if (createdCourseIds.length > 0) {
          for (const courseId of createdCourseIds) {
            await db.run('DELETE FROM training_courses WHERE id = ?', [courseId])
          }
        }
        await db.run('DELETE FROM users WHERE email IN (?, ?, ?)', [adminEmail, userAEmail, userBEmail])
        await db.close()
      }
    } finally {
      if (storageRoot) {
        fs.rmSync(storageRoot, { recursive: true, force: true })
      }
    }
  })

  it('imports SCORM 1.2/2004, enforces visibility, upserts progress, updates, serves content & cascades', async () => {
    const service = createCourseService(db, storageRoot)

    const zip12 = buildZipBuffer([
      { path: 'imsmanifest.xml', data: MANIFEST_12 },
      { path: 'index.html', data: '<h1>Igualdad</h1>' }
    ])
    const zip2004 = buildZipBuffer([
      { path: 'imsmanifest.xml', data: MANIFEST_2004 },
      { path: 'scorm/launch.html', data: '<h1>Ciber</h1>' }
    ])

    const courseAll = await service.importScormPackage({
      zipBuffer: zip12,
      title: `${marker} Igualdad`,
      category: 'igualdad',
      estimatedMinutes: 30,
      isMandatory: true,
      isPublished: true,
      visibility: 'all',
      createdByUserId: adminId
    })
    createdCourseIds.push(courseAll.id)

    const courseAssigned = await service.importScormPackage({
      zipBuffer: zip2004,
      title: `${marker} Ciber`,
      category: 'ciberseguridad',
      isMandatory: false,
      isPublished: true,
      visibility: 'assigned',
      assignedUserIds: [userAId],
      createdByUserId: adminId
    })
    createdCourseIds.push(courseAssigned.id)

    expect(courseAll.scorm_version).toBe('1.2')
    expect(courseAssigned.scorm_version).toBe('2004')
    expect(courseAssigned.assigned_user_ids).toEqual([userAId])

    // Visibility check
    const userAVisible = await service.listCoursesForUser(userAId)
    expect(userAVisible.filter((c) => c.title.startsWith(marker)).map((c) => c.id)).toEqual([
      courseAll.id,
      courseAssigned.id
    ])

    const userBVisible = await service.listCoursesForUser(userBId)
    expect(userBVisible.filter((c) => c.title.startsWith(marker)).map((c) => c.id)).toEqual([
      courseAll.id
    ])
    expect(await service.hasCourseAccess(courseAssigned.id, userBId)).toBe(false)

    // Progress upsert on Postgres ON CONFLICT (user_id, course_id)
    const p1 = await service.saveUserProgress(courseAll.id, userAId, {
      status: 'incomplete',
      completionPercent: 45,
      lessonLocation: 'slide-2',
      cmiData: { 'cmi.core.lesson_location': 'slide-2' },
      sessionTimeSeconds: 60
    })
    expect(p1?.status).toBe('incomplete')
    expect(p1?.total_time_seconds).toBe(60)
    const initialStartedAt = p1?.started_at
    expect(initialStartedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    const p2 = await service.saveUserProgress(courseAll.id, userAId, {
      status: 'passed',
      scoreRaw: 95,
      scoreMin: 0,
      scoreMax: 100,
      scoreScaled: 0.95,
      lessonLocation: 'slide-4',
      cmiData: { 'cmi.core.lesson_status': 'passed' },
      sessionTimeSeconds: 90
    })
    expect(p2?.status).toBe('passed')
    expect(p2?.completion_percent).toBe(100)
    expect(p2?.started_at).toBe(initialStartedAt)
    expect(p2?.completed_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    expect(p2?.total_time_seconds).toBe(150)
    expect(p2?.cmi_data).toEqual({
      'cmi.core.lesson_location': 'slide-2',
      'cmi.core.lesson_status': 'passed'
    })

    // Admin metrics & transactional user assignment update
    const adminSummary = await service.getCourseForAdmin(courseAll.id)
    expect(adminSummary?.learners_started).toBe(1)
    expect(adminSummary?.learners_completed).toBe(1)

    const updatedAssigned = await service.updateCourse(courseAssigned.id, {
      assignedUserIds: [userBId],
      isPublished: false
    })
    expect(updatedAssigned?.assigned_user_ids).toEqual([userBId])
    expect(updatedAssigned?.is_published).toBe(false)
    expect(await service.hasCourseAccess(courseAssigned.id, userBId)).toBe(false)
    expect(await service.hasCourseAccess(courseAssigned.id, adminId, { isAdmin: true })).toBe(true)

    // File reading & traversal protection
    const contentFile = await service.readContentFile(courseAll, ['index.html'])
    expect(contentFile?.buffer.toString('utf8')).toBe('<h1>Igualdad</h1>')
    expect(await service.readContentFile(courseAll, ['..', 'secret.txt'])).toBeNull()

    // Deleting creator sets created_by_user_id to NULL while keeping the course
    await db.run('DELETE FROM users WHERE id = ?', [adminId])
    const afterCreatorDelete = await service.getCourseForAdmin(courseAll.id)
    expect(afterCreatorDelete?.created_by_user_id).toBeNull()

    // Deleting user A cascades their progress rows
    await db.run('DELETE FROM users WHERE id = ?', [userAId])
    const afterUserDelete = await service.getCourseForAdmin(courseAll.id)
    expect(afterUserDelete?.learners_started).toBe(0)

    // Delete removes DB record and disk directory
    const storageDir = path.join(storageRoot, courseAll.storage_key)
    expect(fs.existsSync(storageDir)).toBe(true)
    const deleted = await service.deleteCourse(courseAll.id)
    expect(deleted?.id).toBe(courseAll.id)
    expect(fs.existsSync(storageDir)).toBe(false)
    expect(await service.getCourseForAdmin(courseAll.id)).toBeNull()
  })
})

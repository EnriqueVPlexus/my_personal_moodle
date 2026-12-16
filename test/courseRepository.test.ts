import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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

async function insertUser(db: any, email: string, name: string, role: 'admin' | 'user' = 'user'): Promise<number> {
  const res = await db.run(
    `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [email, name, role]
  )
  return Number(res.lastID)
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
})

describe('courseRepository (sqlite backend)', () => {
  it('manages courses, visibility assignments, progress upserts, and FK cascades', async () => {
    await withTempDb('moodle-courses-repo-', async (db) => {
      const { createCourseRepository } = await import('../lib/domains/courses/repositories/courseRepository')
      const repo = createCourseRepository(db)

      const adminId = await insertUser(db, 'admin@example.com', 'Admin Root', 'admin')
      const anaId = await insertUser(db, 'ana@example.com', 'Ana García')
      const luisId = await insertUser(db, 'luis@example.com', 'Luis Pérez')

      const allCourseId = await repo.create({
        title: 'Igualdad en la empresa',
        description: 'Formación anual obligatoria.',
        category: 'igualdad',
        scormVersion: '1.2',
        manifestIdentifier: 'org-igualdad',
        launchPath: 'index.html',
        launchParameters: null,
        storageKey: 'scorm-igualdad-01',
        packageSizeBytes: 2048,
        estimatedMinutes: 30,
        isMandatory: true,
        isPublished: true,
        visibility: 'all',
        createdByUserId: adminId,
        nowIso: '2026-03-01T09:00:00.000Z'
      })

      const assignedCourseId = await repo.create({
        title: 'Seguridad para Mentores',
        description: null,
        category: 'ciberseguridad',
        scormVersion: '2004',
        manifestIdentifier: 'org-sec',
        launchPath: 'scorm/launch.html',
        launchParameters: '?mode=norm',
        storageKey: 'scorm-sec-02',
        packageSizeBytes: 4096,
        estimatedMinutes: 45,
        isMandatory: false,
        isPublished: true,
        visibility: 'assigned',
        createdByUserId: adminId,
        nowIso: '2026-03-01T10:00:00.000Z'
      })

      const draftCourseId = await repo.create({
        title: 'Borrador compliance',
        description: null,
        category: 'compliance',
        scormVersion: '1.2',
        manifestIdentifier: null,
        launchPath: 'index.html',
        launchParameters: null,
        storageKey: 'scorm-draft-03',
        packageSizeBytes: 512,
        estimatedMinutes: null,
        isMandatory: false,
        isPublished: false,
        visibility: 'all',
        createdByUserId: adminId,
        nowIso: '2026-03-01T11:00:00.000Z'
      })

      await repo.replaceAssignedUsers(assignedCourseId, [anaId, anaId], '2026-03-01T10:05:00.000Z')
      expect(await repo.getAssignedUserIds(assignedCourseId)).toEqual([anaId])

      const anaVisible = await repo.listVisibleForUser(anaId)
      expect(anaVisible.map((c) => c.id)).toEqual([allCourseId, assignedCourseId])

      const luisVisible = await repo.listVisibleForUser(luisId)
      expect(luisVisible.map((c) => c.id)).toEqual([allCourseId])
      expect(await repo.hasUserAccess(assignedCourseId, luisId)).toBe(false)
      expect(await repo.hasUserAccess(draftCourseId, anaId)).toBe(false)
      expect(await repo.hasUserAccess(draftCourseId, adminId, { includeUnpublished: true })).toBe(true)

      // Progress create + idempotent upsert preserving first started_at & completed_at
      const started = await repo.upsertProgress({
        userId: anaId,
        courseId: allCourseId,
        status: 'incomplete',
        completionPercent: 40,
        scoreRaw: null,
        scoreMin: 0,
        scoreMax: 100,
        scoreScaled: null,
        lessonLocation: 'slide-4',
        suspendData: 'state=4',
        cmiDataJson: JSON.stringify({ 'cmi.core.lesson_location': 'slide-4' }),
        totalTimeSeconds: 120,
        startedAt: '2026-03-02T10:00:00.000Z',
        completedAt: null,
        nowIso: '2026-03-02T10:02:00.000Z'
      })
      expect(started.status).toBe('incomplete')
      expect(started.completion_percent).toBe(40)

      const passed = await repo.upsertProgress({
        userId: anaId,
        courseId: allCourseId,
        status: 'passed',
        completionPercent: 100,
        scoreRaw: 95,
        scoreMin: 0,
        scoreMax: 100,
        scoreScaled: 0.95,
        lessonLocation: 'slide-10',
        suspendData: 'state=10',
        cmiDataJson: JSON.stringify({ 'cmi.core.lesson_status': 'passed' }),
        totalTimeSeconds: 310,
        startedAt: '2026-03-03T12:00:00.000Z',
        completedAt: '2026-03-03T12:05:00.000Z',
        nowIso: '2026-03-03T12:05:00.000Z'
      })
      expect(passed.started_at).toBe('2026-03-02T10:00:00.000Z')
      expect(passed.completed_at).toBe('2026-03-03T12:05:00.000Z')
      expect(passed.score_raw).toBe(95)

      const adminList = await repo.listAllForAdmin()
      const igualdadAdmin = adminList.find((c) => c.id === allCourseId)!
      expect(igualdadAdmin.learners_started).toBe(1)
      expect(igualdadAdmin.learners_completed).toBe(1)

      const anaAfter = await repo.findVisibleForUser(allCourseId, anaId)
      expect(anaAfter?.progress?.status).toBe('passed')

      await repo.update(assignedCourseId, {
        visibility: 'all',
        isPublished: false,
        updatedAt: '2026-03-04T08:00:00.000Z'
      })
      expect(await repo.hasUserAccess(assignedCourseId, anaId)).toBe(false)

      expect(await repo.deleteById(allCourseId)).toBe(true)
      expect(await repo.findById(allCourseId)).toBeNull()
      expect(await repo.getProgress(anaId, allCourseId)).toBeNull()
    })
  })
})

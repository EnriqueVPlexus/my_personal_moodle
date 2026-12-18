import { describe, expect, it, vi } from 'vitest'
import {
  buildZipBuffer,
  makeCourseService,
  type CourseRepository,
  type CourseStoragePort,
  type TrainingCourse,
  type TrainingCourseAdminSummary,
  type UserCourseProgress
} from '../../lib/domains/courses'

const SAMPLE_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="manifest-prl"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schemaversion>1.2</schemaversion></metadata>
  <organizations default="ORG">
    <organization identifier="ORG">
      <title>Curso PRL Desde Manifiesto</title>
      <item identifier="I1" identifierref="R1" />
    </organization>
  </organizations>
  <resources>
    <resource identifier="R1" type="webcontent" adlcp:scormtype="sco" href="index.html" />
  </resources>
</manifest>`

function makeValidZip() {
  return buildZipBuffer([
    { path: 'imsmanifest.xml', data: SAMPLE_MANIFEST },
    { path: 'index.html', data: '<html><body>PRL</body></html>' }
  ])
}

function makeFakeDeps(options: { failCreate?: boolean } = {}) {
  let nextId = 1
  const courses = new Map<number, TrainingCourse>()
  const assignments = new Map<number, number[]>()
  const progresses = new Map<string, UserCourseProgress>()

  const savedPackages = new Map<string, number>()
  const deleteSpy = vi.fn(async (storageKey: string) => {
    savedPackages.delete(storageKey)
  })

  const savedManifestXmls = new Map<string, string>()

  const storage: CourseStoragePort = {
    async savePackageFiles(storageKey, entries) {
      savedPackages.set(storageKey, entries.length)
      const manifestEntry = entries.find((e) => e.path.toLowerCase() === 'imsmanifest.xml')
      if (manifestEntry) {
        savedManifestXmls.set(storageKey, manifestEntry.data.toString('utf8'))
      }
    },
    resolveFilePath(storageKey, segments) {
      return savedPackages.has(storageKey) ? `/tmp/${storageKey}/${segments.join('/')}` : null
    },
    readPackageFile: async (storageKey, segments) => {
      if (segments.length === 1 && segments[0] === 'imsmanifest.xml') {
        const xml = savedManifestXmls.get(storageKey)
        if (xml !== undefined) {
          return { buffer: Buffer.from(xml, 'utf8'), resolvedPath: `/tmp/${storageKey}/imsmanifest.xml` }
        }
      }
      return null
    },
    deletePackageFiles: deleteSpy
  }

  const repo: CourseRepository = {
    async create(input) {
      if (options.failCreate) throw new Error('DB failure')
      const id = nextId++
      courses.set(id, {
        id,
        title: input.title,
        description: input.description,
        category: input.category,
        scorm_version: input.scormVersion,
        manifest_identifier: input.manifestIdentifier,
        launch_path: input.launchPath,
        launch_parameters: input.launchParameters,
        storage_key: input.storageKey,
        package_size_bytes: input.packageSizeBytes,
        estimated_minutes: input.estimatedMinutes,
        is_mandatory: input.isMandatory,
        is_published: input.isPublished,
        visibility: input.visibility,
        created_by_user_id: input.createdByUserId,
        created_by_name: 'Admin',
        created_by_email: 'admin@example.com',
        created_at: input.nowIso,
        updated_at: input.nowIso
      })
      return id
    },
    async findById(id) {
      return courses.get(id) ?? null
    },
    async listAllForAdmin() {
      return [...courses.values()].map((c): TrainingCourseAdminSummary => ({
        ...c,
        assigned_user_ids: assignments.get(c.id) ?? [],
        learners_started: 0,
        learners_completed: 0
      }))
    },
    async findAdminById(id) {
      const c = courses.get(id)
      if (!c) return null
      return {
        ...c,
        assigned_user_ids: assignments.get(id) ?? [],
        learners_started: 0,
        learners_completed: 0
      }
    },
    async listVisibleForUser(userId, opts) {
      return [...courses.values()]
        .filter((c) => opts?.includeUnpublished || (c.is_published && (c.visibility === 'all' || (assignments.get(c.id) ?? []).includes(userId))))
        .map((c) => ({ ...c, progress: progresses.get(`${userId}:${c.id}`) ?? null }))
    },
    async findVisibleForUser(courseId, userId, opts) {
      const list = await this.listVisibleForUser(userId, opts)
      return list.find((c) => c.id === courseId) ?? null
    },
    async hasUserAccess(courseId, userId, opts) {
      return Boolean(await this.findVisibleForUser(courseId, userId, opts))
    },
    async update(id, input) {
      const c = courses.get(id)
      if (!c) return false
      courses.set(id, {
        ...c,
        title: input.title ?? c.title,
        description: input.description !== undefined ? input.description : c.description,
        category: input.category ?? c.category,
        estimated_minutes: input.estimatedMinutes !== undefined ? input.estimatedMinutes : c.estimated_minutes,
        is_mandatory: input.isMandatory ?? c.is_mandatory,
        is_published: input.isPublished ?? c.is_published,
        visibility: input.visibility ?? c.visibility,
        updated_at: input.updatedAt
      })
      return true
    },
    async replaceAssignedUsers(courseId, userIds) {
      assignments.set(courseId, [...userIds])
    },
    async getAssignedUserIds(courseId) {
      return assignments.get(courseId) ?? []
    },
    async deleteById(id) {
      return courses.delete(id)
    },
    async getProgress(userId, courseId) {
      return progresses.get(`${userId}:${courseId}`) ?? null
    },
    async upsertProgress(input) {
      const key = `${input.userId}:${input.courseId}`
      const prev = progresses.get(key)
      const saved: UserCourseProgress = {
        id: prev?.id ?? 1,
        user_id: input.userId,
        course_id: input.courseId,
        status: input.status,
        completion_percent: input.completionPercent,
        score_raw: input.scoreRaw,
        score_min: input.scoreMin,
        score_max: input.scoreMax,
        score_scaled: input.scoreScaled,
        lesson_location: input.lessonLocation,
        suspend_data: input.suspendData,
        cmi_data: JSON.parse(input.cmiDataJson),
        total_time_seconds: input.totalTimeSeconds,
        started_at: prev?.started_at ?? input.startedAt,
        completed_at: prev?.completed_at ?? input.completedAt,
        last_accessed_at: input.nowIso,
        updated_at: input.nowIso
      }
      progresses.set(key, saved)
      return saved
    }
  }

  return { repo, storage, savedPackages, deleteSpy }
}

describe('makeCourseService', () => {
  it('imports SCORM package using manifest title fallback and stores deduplicated assignments', async () => {
    const { repo, storage, savedPackages } = makeFakeDeps()
    const service = makeCourseService(
      {
        courses: repo,
        storage,
        unitOfWork: { run: (work) => work({ courses: repo }) }
      },
      {
        now: () => new Date('2026-03-10T09:00:00.000Z'),
        generateStorageKey: () => 'scorm-test-key'
      }
    )

    const imported = await service.importScormPackage({
      zipBuffer: makeValidZip(),
      category: 'prevencion',
      visibility: 'assigned',
      assignedUserIds: [5, 5, -1, 8],
      isMandatory: true,
      createdByUserId: 1
    })

    expect(imported.title).toBe('Curso PRL Desde Manifiesto')
    expect(imported.scorm_version).toBe('1.2')
    expect(imported.assigned_user_ids).toEqual([5, 8])
    expect(savedPackages.get('scorm-test-key')).toBe(2)

    const deleted = await service.deleteCourse(imported.id)
    expect(deleted?.id).toBe(imported.id)
    expect(savedPackages.has('scorm-test-key')).toBe(false)
  })

  it('cleans up extracted files from storage if DB insert fails', async () => {
    const { repo, storage, deleteSpy } = makeFakeDeps({ failCreate: true })
    const service = makeCourseService(
      {
        courses: repo,
        storage,
        unitOfWork: { run: (work) => work({ courses: repo }) }
      },
      { generateStorageKey: () => 'scorm-rollback-key' }
    )

    await expect(
      service.importScormPackage({
        zipBuffer: makeValidZip(),
        createdByUserId: 1
      })
    ).rejects.toThrow('DB failure')

    expect(deleteSpy).toHaveBeenCalledWith('scorm-rollback-key')
  })

  it('merges SCORM progress, keeps completion timestamps & accumulates time monotonically', async () => {
    const { repo, storage } = makeFakeDeps()
    let clock = '2026-03-10T10:00:00.000Z'
    const service = makeCourseService(
      {
        courses: repo,
        storage,
        unitOfWork: { run: (work) => work({ courses: repo }) }
      },
      {
        now: () => new Date(clock),
        generateStorageKey: () => 'scorm-prog-key'
      }
    )

    const course = await service.importScormPackage({
      zipBuffer: makeValidZip(),
      visibility: 'assigned',
      assignedUserIds: [2],
      createdByUserId: 1
    })

    // User 3 has no access -> returns null
    expect(await service.saveUserProgress(course.id, 3, { status: 'incomplete' })).toBeNull()

    const first = await service.saveUserProgress(course.id, 2, {
      status: 'incomplete',
      completionPercent: 50,
      lessonLocation: 'unit-2',
      cmiData: { 'cmi.core.lesson_location': 'unit-2' },
      sessionTimeSeconds: 90
    })
    expect(first).toMatchObject({
      status: 'incomplete',
      completion_percent: 50,
      total_time_seconds: 90,
      started_at: '2026-03-10T10:00:00.000Z',
      completed_at: null
    })

    clock = '2026-03-10T10:15:00.000Z'
    const second = await service.saveUserProgress(course.id, 2, {
      status: 'passed',
      scoreRaw: 88,
      cmiData: { 'cmi.core.score.raw': '88' },
      sessionTimeSeconds: 45
    })
    expect(second).toMatchObject({
      status: 'passed',
      completion_percent: 100,
      score_raw: 88,
      total_time_seconds: 135,
      started_at: '2026-03-10T10:00:00.000Z',
      completed_at: '2026-03-10T10:15:00.000Z',
      cmi_data: {
        'cmi.core.lesson_location': 'unit-2',
        'cmi.core.score.raw': '88'
      }
    })
  })

  it('supports custom categories and keeps 100/100 completed progress immutable', async () => {
    const { repo, storage } = makeFakeDeps()
    const service = makeCourseService(
      {
        courses: repo,
        storage,
        unitOfWork: { run: (work) => work({ courses: repo }) }
      },
      {
        now: () => new Date('2026-03-11T10:00:00.000Z'),
        generateStorageKey: () => 'scorm-lock-key'
      }
    )

    const course = await service.importScormPackage({
      zipBuffer: makeValidZip(),
      category: '  Sostenibilidad ESG  ',
      createdByUserId: 1
    })
    expect(course.category).toBe('Sostenibilidad ESG')

    const updated = await service.updateCourse(course.id, { category: 'Liderazgo' })
    expect(updated?.category).toBe('Liderazgo')

    const perfect = await service.saveUserProgress(course.id, 2, {
      status: 'passed',
      scoreRaw: 100,
      scoreMin: 0,
      scoreMax: 100,
      lessonLocation: '3',
      suspendData: 'locked=true',
      sessionTimeSeconds: 180
    })
    expect(perfect?.score_raw).toBe(100)
    expect(perfect?.status).toBe('passed')

    // Subsequent attempts to downgrade or mutate must leave the 100/100 progress intact
    const attemptAfterLock = await service.saveUserProgress(course.id, 2, {
      status: 'failed',
      scoreRaw: 33,
      lessonLocation: '0',
      suspendData: 'tampered',
      sessionTimeSeconds: 500
    })
    expect(attemptAfterLock).toEqual(perfect)
  })

  it('attaches mastery_score parsed from stored imsmanifest.xml on getCourseForUser', async () => {
    const { repo, storage } = makeFakeDeps()
    const service = makeCourseService(
      {
        courses: repo,
        storage,
        unitOfWork: { run: (work) => work({ courses: repo }) }
      },
      {
        now: () => new Date('2026-03-12T10:00:00.000Z'),
        generateStorageKey: () => 'scorm-mastery-key'
      }
    )

    const manifestWithMastery = SAMPLE_MANIFEST.replace(
      '<item identifier="I1" identifierref="R1" />',
      '<item identifier="I1" identifierref="R1"><adlcp:masteryscore>80</adlcp:masteryscore></item>'
    )
    const zipWithMastery = buildZipBuffer([
      { path: 'imsmanifest.xml', data: manifestWithMastery },
      { path: 'index.html', data: '<html><body>PRL</body></html>' }
    ])

    const withMastery = await service.importScormPackage({
      zipBuffer: zipWithMastery,
      createdByUserId: 1
    })
    const loadedWithMastery = await service.getCourseForUser(withMastery.id, 1, { isAdmin: true })
    expect(loadedWithMastery?.mastery_score).toBe(80)

    const withoutMastery = await service.importScormPackage({
      zipBuffer: makeValidZip(),
      createdByUserId: 1
    })
    const loadedWithoutMastery = await service.getCourseForUser(withoutMastery.id, 1, { isAdmin: true })
    expect(loadedWithoutMastery?.mastery_score).toBeNull()
  })
})

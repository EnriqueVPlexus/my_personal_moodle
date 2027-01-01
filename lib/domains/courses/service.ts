import crypto from 'node:crypto'
import { normalizeAccessWindow } from '../access/windows'
import { extractMasteryScoreFromManifestXml, parseScormPackage } from './manifest'
import type { CourseRepository, CourseStoragePort, CourseUnitOfWork } from './ports'
import {
  COURSE_OTHER_CATEGORY_VALUE,
  COURSE_PROGRESS_STATUSES,
  COURSE_VISIBILITIES,
  MAX_COURSE_CATEGORY_LENGTH,
  CourseAccessWindowError,
  CourseValidationError,
  isCourseProgressPerfectlyCompleted,
  type CourseCategory,
  type CourseProgressStatus,
  type CourseUserAccessInput,
  type CourseVisibility,
  type ImportCourseInput,
  type SaveCourseProgressInput,
  type TrainingCourse,
  type TrainingCourseAdminSummary,
  type TrainingCourseWithProgress,
  type UpdateCourseInput,
  type UserCourseProgress
} from './types'

const MAX_CMI_KEYS = 500
const MAX_CMI_JSON_BYTES = 64 * 1024
const COMPLETED_STATUSES = new Set<CourseProgressStatus>(['completed', 'passed'])

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

function normalizeCategory(value: CourseCategory | undefined): CourseCategory {
  if (typeof value !== 'string') return 'general'
  const trimmed = value.trim()
  if (!trimmed || trimmed === COURSE_OTHER_CATEGORY_VALUE) return 'general'
  return trimmed.slice(0, MAX_COURSE_CATEGORY_LENGTH)
}

function normalizeVisibility(value: CourseVisibility | undefined): CourseVisibility {
  return value && COURSE_VISIBILITIES.includes(value) ? value : 'all'
}

function normalizeEstimatedMinutes(value: number | null | undefined): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const rounded = Math.round(value)
  return rounded > 0 ? rounded : null
}

function normalizeAssignedUserIds(userIds: number[] | undefined): number[] {
  if (!Array.isArray(userIds)) return []
  return Array.from(new Set(userIds.filter((id) => Number.isInteger(id) && id > 0)))
}

function formatShortDateEs(iso: string | null | undefined): string | null {
  if (!iso || typeof iso !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim())
  return match ? `${match[3]}/${match[2]}/${match[1]}` : null
}

function buildBlockedWindowError(course: TrainingCourseWithProgress): CourseAccessWindowError {
  if (course.access_status === 'scheduled') {
    const startLabel = formatShortDateEs(course.access_starts_at)
    const message = startLabel
      ? `Este curso está programado y estará disponible a partir del ${startLabel}.`
      : 'Este curso está programado y todavía no está disponible.'
    return new CourseAccessWindowError('scheduled', message, {
      startsAt: course.access_starts_at ?? null,
      expiresAt: course.access_expires_at ?? null
    })
  }
  const endLabel = formatShortDateEs(course.access_expires_at)
  const message = endLabel
    ? `Tu acceso a este curso caducó el ${endLabel}. Tu progreso y puntuación se conservan en tu historial.`
    : 'Tu acceso a este curso ha caducado. Tu progreso y puntuación se conservan en tu historial.'
  return new CourseAccessWindowError('expired', message, {
    startsAt: course.access_starts_at ?? null,
    expiresAt: course.access_expires_at ?? null
  })
}

function normalizeAssignedUserAccess(
  rawAccess: CourseUserAccessInput[] | undefined,
  rawIds: number[] | undefined,
  existingAccess: CourseUserAccessInput[] = []
): { userIds: number[]; assignments: CourseUserAccessInput[] } {
  if (rawAccess !== undefined) {
    const byUser = new Map<number, CourseUserAccessInput>()
    for (const item of rawAccess) {
      if (!Number.isInteger(item.user_id) || item.user_id <= 0) continue
      const validated = normalizeAccessWindow({ starts_at: item.starts_at, expires_at: item.expires_at })
      if (!validated.ok) throw new CourseValidationError(validated.error)
      byUser.set(item.user_id, {
        user_id: item.user_id,
        starts_at: validated.value.starts_at,
        expires_at: validated.value.expires_at
      })
    }
    const assignments = Array.from(byUser.values())
    return {
      userIds: assignments.map((entry) => entry.user_id),
      assignments
    }
  }

  const prevByUser = new Map<number, { starts_at: string | null; expires_at: string | null }>()
  for (const prev of existingAccess) {
    prevByUser.set(prev.user_id, { starts_at: prev.starts_at ?? null, expires_at: prev.expires_at ?? null })
  }
  const userIds = normalizeAssignedUserIds(rawIds)
  return {
    userIds,
    assignments: userIds.map((user_id) => {
      const prev = prevByUser.get(user_id)
      return {
        user_id,
        starts_at: prev?.starts_at ?? null,
        expires_at: prev?.expires_at ?? null
      }
    })
  }
}

function sanitizeCmiData(
  existing: Record<string, string>,
  incoming: Record<string, string> | undefined
): Record<string, string> {
  const merged: Record<string, string> = { ...existing }
  if (incoming && typeof incoming === 'object') {
    for (const [key, value] of Object.entries(incoming)) {
      const cleanKey = key.trim()
      if (!cleanKey || cleanKey.length > 200) continue
      const cleanValue = typeof value === 'string' ? value : String(value ?? '')
      if (cleanValue.length > 16384) continue
      merged[cleanKey] = cleanValue
      if (Object.keys(merged).length >= MAX_CMI_KEYS) break
    }
  }
  const serialized = JSON.stringify(merged)
  if (Buffer.byteLength(serialized, 'utf8') <= MAX_CMI_JSON_BYTES) {
    return merged
  }
  // Fall back cleanly if incoming batch pushes serialized CMI over the budget
  return existing
}

function resolveCompletionPercent(
  status: CourseProgressStatus,
  inputPercent: number | null | undefined,
  existingPercent: number
): number {
  if (COMPLETED_STATUSES.has(status)) return 100
  if (inputPercent !== null && inputPercent !== undefined && Number.isFinite(inputPercent)) {
    return Math.max(0, Math.min(100, Math.round(inputPercent)))
  }
  if (existingPercent > 0) return existingPercent
  return status === 'not_started' ? 0 : 10
}

export type CourseServicePorts = {
  courses: CourseRepository
  storage: CourseStoragePort
  unitOfWork: CourseUnitOfWork
}

export type CourseServiceConfig = {
  now?: () => Date
  generateStorageKey?: () => string
}

export type CourseService = ReturnType<typeof makeCourseService>

/**
 * Application service coordinating SCORM package imports, course catalog
 * visibility, admin management, and learner progress persistence.
 */
export function makeCourseService(ports: CourseServicePorts, config: CourseServiceConfig = {}) {
  const { courses, storage, unitOfWork } = ports
  const now = config.now ?? (() => new Date())
  const generateStorageKey = config.generateStorageKey ?? (() => `scorm-${crypto.randomUUID()}`)

  return {
    async importScormPackage(input: ImportCourseInput): Promise<TrainingCourseAdminSummary> {
      const globalWindow = normalizeAccessWindow({
        starts_at: input.startsAt,
        expires_at: input.expiresAt
      })
      if (!globalWindow.ok) throw new CourseValidationError(globalWindow.error)
      const { userIds: assignedIds, assignments: assignedAccess } = normalizeAssignedUserAccess(
        input.assignedUserAccess,
        input.assignedUserIds
      )

      const { manifest, entries } = parseScormPackage(input.zipBuffer)
      const storageKey = generateStorageKey()
      const nowIso = now().toISOString()
      const resolvedTitle = normalizeOptionalText(input.title) ?? manifest.title ?? 'Curso SCORM sin título'

      await storage.savePackageFiles(storageKey, entries)

      let courseId: number
      try {
        courseId = await unitOfWork.run(async (repos) => {
          const createdId = await repos.courses.create({
            title: resolvedTitle,
            description: normalizeOptionalText(input.description),
            category: normalizeCategory(input.category),
            scormVersion: manifest.scormVersion,
            manifestIdentifier: manifest.identifier,
            launchPath: manifest.launchPath,
            launchParameters: manifest.launchParameters,
            storageKey,
            packageSizeBytes: input.zipBuffer.length,
            estimatedMinutes: normalizeEstimatedMinutes(input.estimatedMinutes),
            isMandatory: Boolean(input.isMandatory),
            isPublished: input.isPublished ?? true,
            visibility: normalizeVisibility(input.visibility),
            startsAt: globalWindow.value.starts_at,
            expiresAt: globalWindow.value.expires_at,
            createdByUserId: input.createdByUserId,
            nowIso
          })

          if (assignedIds.length > 0) {
            await repos.courses.replaceAssignedUsers(createdId, assignedIds, nowIso, assignedAccess)
          }

          return createdId
        })
      } catch (error) {
        await storage.deletePackageFiles(storageKey).catch(() => undefined)
        throw error
      }

      const created = await courses.findAdminById(courseId)
      if (!created) {
        throw new Error(`No se pudo recuperar el curso SCORM importado (${courseId}).`)
      }
      return created
    },

    listCoursesForUser(
      userId: number,
      options: { isAdmin?: boolean } = {}
    ): Promise<TrainingCourseWithProgress[]> {
      return courses.listVisibleForUser(userId, {
        includeUnpublished: Boolean(options.isAdmin),
        nowIso: now().toISOString()
      })
    },

    async getCourseForUser(
      courseId: number,
      userId: number,
      options: { isAdmin?: boolean } = {}
    ): Promise<TrainingCourseWithProgress | null> {
      const isAdmin = Boolean(options.isAdmin)
      const course = await courses.findVisibleForUser(courseId, userId, {
        includeUnpublished: isAdmin,
        nowIso: now().toISOString()
      })
      if (!course) return null
      if (!isAdmin && course.access_status && course.access_status !== 'active') {
        throw buildBlockedWindowError(course)
      }

      const manifestFile = await storage
        .readPackageFile(course.storage_key, ['imsmanifest.xml'])
        .catch(() => null)
      const masteryScore = manifestFile
        ? extractMasteryScoreFromManifestXml(manifestFile.buffer.toString('utf8'))
        : null

      return {
        ...course,
        mastery_score: masteryScore
      }
    },

    listCoursesForAdmin(): Promise<TrainingCourseAdminSummary[]> {
      return courses.listAllForAdmin()
    },

    getCourseForAdmin(courseId: number): Promise<TrainingCourseAdminSummary | null> {
      return courses.findAdminById(courseId)
    },

    hasCourseAccess(
      courseId: number,
      userId: number,
      options: { isAdmin?: boolean } = {}
    ): Promise<boolean> {
      return courses.hasUserAccess(courseId, userId, {
        includeUnpublished: Boolean(options.isAdmin),
        nowIso: now().toISOString()
      })
    },

    resolveContentFilePath(course: Pick<TrainingCourse, 'storage_key'>, relativeSegments: string[]): string | null {
      return storage.resolveFilePath(course.storage_key, relativeSegments)
    },

    readContentFile(
      course: Pick<TrainingCourse, 'storage_key'>,
      relativeSegments: string[]
    ): Promise<{ buffer: Buffer; resolvedPath: string } | null> {
      return storage.readPackageFile(course.storage_key, relativeSegments)
    },

    async updateCourse(courseId: number, input: UpdateCourseInput): Promise<TrainingCourseAdminSummary | null> {
      const existing = await courses.findById(courseId)
      if (!existing) return null

      const windowChanged = input.startsAt !== undefined || input.expiresAt !== undefined
      let nextStartsAt: string | null | undefined
      let nextExpiresAt: string | null | undefined
      if (windowChanged) {
        const merged = normalizeAccessWindow({
          starts_at: input.startsAt !== undefined ? input.startsAt : existing.starts_at,
          expires_at: input.expiresAt !== undefined ? input.expiresAt : existing.expires_at
        })
        if (!merged.ok) throw new CourseValidationError(merged.error)
        nextStartsAt = merged.value.starts_at
        nextExpiresAt = merged.value.expires_at
      }

      const assignedChanged = input.assignedUserAccess !== undefined || input.assignedUserIds !== undefined
      const existingAccess = assignedChanged && input.assignedUserAccess === undefined
        ? await (courses.getAssignedUserAccess?.(courseId) ?? Promise.resolve([]))
        : []
      const normalizedAssigned = assignedChanged
        ? normalizeAssignedUserAccess(input.assignedUserAccess, input.assignedUserIds, existingAccess)
        : null

      const nowIso = now().toISOString()
      const cleanTitle = input.title !== undefined ? normalizeOptionalText(input.title) ?? existing.title : undefined

      await unitOfWork.run(async (repos) => {
        await repos.courses.update(courseId, {
          title: cleanTitle,
          description: input.description !== undefined ? normalizeOptionalText(input.description) : undefined,
          category: input.category !== undefined ? normalizeCategory(input.category) : undefined,
          estimatedMinutes: input.estimatedMinutes !== undefined
            ? normalizeEstimatedMinutes(input.estimatedMinutes)
            : undefined,
          isMandatory: input.isMandatory,
          isPublished: input.isPublished,
          visibility: input.visibility !== undefined ? normalizeVisibility(input.visibility) : undefined,
          startsAt: nextStartsAt,
          expiresAt: nextExpiresAt,
          updatedAt: nowIso
        })

        if (normalizedAssigned !== null) {
          await repos.courses.replaceAssignedUsers(
            courseId,
            normalizedAssigned.userIds,
            nowIso,
            normalizedAssigned.assignments
          )
        }
      })

      return courses.findAdminById(courseId)
    },

    async deleteCourse(courseId: number): Promise<TrainingCourse | null> {
      const existing = await courses.findById(courseId)
      if (!existing) return null

      const deleted = await courses.deleteById(courseId)
      if (!deleted) return null

      await storage.deletePackageFiles(existing.storage_key)
      return existing
    },

    async getUserProgress(
      courseId: number,
      userId: number,
      options: { isAdmin?: boolean } = {}
    ): Promise<UserCourseProgress | null> {
      const isAdmin = Boolean(options.isAdmin)
      const course = await courses.findVisibleForUser(courseId, userId, {
        includeUnpublished: isAdmin,
        nowIso: now().toISOString()
      })
      if (!course) return null
      if (!isAdmin && course.access_status && course.access_status !== 'active') {
        throw buildBlockedWindowError(course)
      }
      return courses.getProgress(userId, courseId)
    },

    async saveUserProgress(
      courseId: number,
      userId: number,
      input: SaveCourseProgressInput,
      options: { isAdmin?: boolean } = {}
    ): Promise<UserCourseProgress | null> {
      const isAdmin = Boolean(options.isAdmin)
      const course = await courses.findVisibleForUser(courseId, userId, {
        includeUnpublished: isAdmin,
        nowIso: now().toISOString()
      })
      if (!course) return null
      if (!isAdmin && course.access_status && course.access_status !== 'active') {
        throw buildBlockedWindowError(course)
      }

      const existing = await courses.getProgress(userId, courseId)
      if (isCourseProgressPerfectlyCompleted(existing)) {
        return existing
      }
      const nowIso = now().toISOString()

      const nextStatus: CourseProgressStatus =
        input.status && COURSE_PROGRESS_STATUSES.includes(input.status)
          ? input.status
          : existing?.status && existing.status !== 'not_started'
            ? existing.status
            : 'incomplete'

      const nextCompletionPercent = resolveCompletionPercent(
        nextStatus,
        input.completionPercent,
        existing?.completion_percent ?? 0
      )

      const mergedCmi = sanitizeCmiData(existing?.cmi_data ?? {}, input.cmiData)
      const existingTotal = existing?.total_time_seconds ?? 0
      const deltaSeconds = Math.max(0, Math.trunc(input.sessionTimeSeconds ?? 0))
      const reportedTotal = Math.max(0, Math.trunc(input.totalTimeSeconds ?? 0))
      const nextTotalTime = Math.max(existingTotal, existingTotal + deltaSeconds, reportedTotal)

      const startedAt =
        existing?.started_at ?? (nextStatus !== 'not_started' ? nowIso : null)
      const completedAt =
        existing?.completed_at ?? (COMPLETED_STATUSES.has(nextStatus) ? nowIso : null)

      return courses.upsertProgress({
        userId,
        courseId,
        status: nextStatus,
        completionPercent: nextCompletionPercent,
        scoreRaw: input.scoreRaw !== undefined ? input.scoreRaw : (existing?.score_raw ?? null),
        scoreMin: input.scoreMin !== undefined ? input.scoreMin : (existing?.score_min ?? null),
        scoreMax: input.scoreMax !== undefined ? input.scoreMax : (existing?.score_max ?? null),
        scoreScaled: input.scoreScaled !== undefined ? input.scoreScaled : (existing?.score_scaled ?? null),
        lessonLocation: input.lessonLocation !== undefined
          ? input.lessonLocation
          : (existing?.lesson_location ?? null),
        suspendData: input.suspendData !== undefined
          ? input.suspendData
          : (existing?.suspend_data ?? null),
        cmiDataJson: JSON.stringify(mergedCmi),
        totalTimeSeconds: nextTotalTime,
        startedAt,
        completedAt,
        nowIso
      })
    }
  }
}

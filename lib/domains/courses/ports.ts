import type { ZipExtractedEntry } from './zip'
import type {
  CourseCategory,
  CourseProgressStatus,
  CourseUserAccessInput,
  CourseVisibility,
  ScormVersion,
  TrainingCourse,
  TrainingCourseAdminSummary,
  TrainingCourseWithProgress,
  UserCourseProgress
} from './types'

export type CreateCourseRecord = {
  title: string
  description: string | null
  category: CourseCategory
  scormVersion: ScormVersion
  manifestIdentifier: string | null
  launchPath: string
  launchParameters: string | null
  storageKey: string
  packageSizeBytes: number
  estimatedMinutes: number | null
  isMandatory: boolean
  isPublished: boolean
  visibility: CourseVisibility
  startsAt: string | null
  expiresAt: string | null
  createdByUserId: number
  nowIso: string
}

export type UpdateCourseRecord = {
  title?: string
  description?: string | null
  category?: CourseCategory
  estimatedMinutes?: number | null
  isMandatory?: boolean
  isPublished?: boolean
  visibility?: CourseVisibility
  startsAt?: string | null
  expiresAt?: string | null
  updatedAt: string
}

export type UpsertCourseProgressRecord = {
  userId: number
  courseId: number
  status: CourseProgressStatus
  completionPercent: number
  scoreRaw: number | null
  scoreMin: number | null
  scoreMax: number | null
  scoreScaled: number | null
  lessonLocation: string | null
  suspendData: string | null
  cmiDataJson: string
  totalTimeSeconds: number
  startedAt: string | null
  completedAt: string | null
  nowIso: string
}

export interface CourseStoragePort {
  savePackageFiles(storageKey: string, entries: ZipExtractedEntry[]): Promise<void>
  resolveFilePath(storageKey: string, relativeSegments: string[]): string | null
  readPackageFile(
    storageKey: string,
    relativeSegments: string[]
  ): Promise<{ buffer: Buffer; resolvedPath: string } | null>
  deletePackageFiles(storageKey: string): Promise<void>
}

export interface CourseRepository {
  create(input: CreateCourseRecord): Promise<number>
  findById(id: number): Promise<TrainingCourse | null>
  listAllForAdmin(): Promise<TrainingCourseAdminSummary[]>
  findAdminById(id: number): Promise<TrainingCourseAdminSummary | null>
  listVisibleForUser(
    userId: number,
    options?: { includeUnpublished?: boolean; nowIso?: string }
  ): Promise<TrainingCourseWithProgress[]>
  findVisibleForUser(
    courseId: number,
    userId: number,
    options?: { includeUnpublished?: boolean; nowIso?: string }
  ): Promise<TrainingCourseWithProgress | null>
  hasUserAccess(
    courseId: number,
    userId: number,
    options?: { includeUnpublished?: boolean; nowIso?: string }
  ): Promise<boolean>
  update(id: number, input: UpdateCourseRecord): Promise<boolean>
  replaceAssignedUsers(
    courseId: number,
    userIds: number[],
    assignedAtIso: string,
    assignments?: CourseUserAccessInput[]
  ): Promise<void>
  getAssignedUserIds(courseId: number): Promise<number[]>
  getAssignedUserAccess?(courseId: number): Promise<CourseUserAccessInput[]>
  deleteById(id: number): Promise<boolean>
  getProgress(userId: number, courseId: number): Promise<UserCourseProgress | null>
  upsertProgress(input: UpsertCourseProgressRecord): Promise<UserCourseProgress>
}

export interface CourseUnitOfWork {
  run<T>(work: (repos: { courses: CourseRepository }) => Promise<T>): Promise<T>
}

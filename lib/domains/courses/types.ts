export const SCORM_VERSIONS = ['1.2', '2004'] as const
export type ScormVersion = (typeof SCORM_VERSIONS)[number]

export const COURSE_VISIBILITIES = ['all', 'assigned'] as const
export type CourseVisibility = (typeof COURSE_VISIBILITIES)[number]

export const COURSE_PROGRESS_STATUSES = [
  'not_started',
  'incomplete',
  'completed',
  'passed',
  'failed'
] as const
export type CourseProgressStatus = (typeof COURSE_PROGRESS_STATUSES)[number]

export const COURSE_CATEGORIES = [
  'general',
  'igualdad',
  'ciberseguridad',
  'compliance',
  'prevencion',
  'habilidades',
  'tecnica',
  'onboarding'
] as const
export type PredefinedCourseCategory = (typeof COURSE_CATEGORIES)[number]
export type CourseCategory = PredefinedCourseCategory | (string & {})

export const MAX_COURSE_CATEGORY_LENGTH = 60
export const COURSE_OTHER_CATEGORY_VALUE = '__other__'

export type ScormPackageErrorCode =
  | 'INVALID_ZIP'
  | 'ZIP_SLIP'
  | 'ZIP_BOMB'
  | 'UNSUPPORTED_COMPRESSION'
  | 'INVALID_MANIFEST'
  | 'MISSING_LAUNCH_FILE'

/** Domain error raised when an uploaded SCORM archive is malformed or unsafe. */
export class ScormPackageError extends Error {
  readonly code: ScormPackageErrorCode

  constructor(code: ScormPackageErrorCode, message: string) {
    super(message)
    this.name = 'ScormPackageError'
    this.code = code
  }
}

export type TrainingCourse = {
  id: number
  title: string
  description: string | null
  category: CourseCategory
  scorm_version: ScormVersion
  manifest_identifier: string | null
  launch_path: string
  launch_parameters: string | null
  storage_key: string
  package_size_bytes: number
  estimated_minutes: number | null
  is_mandatory: boolean
  is_published: boolean
  visibility: CourseVisibility
  created_by_user_id: number | null
  created_by_name?: string | null
  created_by_email?: string | null
  created_at: string
  updated_at: string
}

export type UserCourseProgress = {
  id: number
  user_id: number
  course_id: number
  status: CourseProgressStatus
  completion_percent: number
  score_raw: number | null
  score_min: number | null
  score_max: number | null
  score_scaled: number | null
  lesson_location: string | null
  suspend_data: string | null
  cmi_data: Record<string, string>
  total_time_seconds: number
  started_at: string | null
  completed_at: string | null
  last_accessed_at: string
  updated_at: string
}

export type TrainingCourseWithProgress = TrainingCourse & {
  progress: UserCourseProgress | null
  mastery_score?: number | null
}

export type CourseAssignedGroupSummary = {
  id: number
  name: string
  member_count: number
}

export type TrainingCourseAdminSummary = TrainingCourse & {
  assigned_user_ids: number[]
  assigned_groups?: CourseAssignedGroupSummary[]
  learners_started: number
  learners_completed: number
}

export type ScormManifestInfo = {
  scormVersion: ScormVersion
  identifier: string | null
  title: string | null
  launchPath: string
  launchParameters: string | null
  masteryScore: number | null
}

export type ImportCourseInput = {
  zipBuffer: Buffer
  title?: string | null
  description?: string | null
  category?: CourseCategory
  estimatedMinutes?: number | null
  isMandatory?: boolean
  isPublished?: boolean
  visibility?: CourseVisibility
  assignedUserIds?: number[]
  createdByUserId: number
}

export type UpdateCourseInput = {
  title?: string
  description?: string | null
  category?: CourseCategory
  estimatedMinutes?: number | null
  isMandatory?: boolean
  isPublished?: boolean
  visibility?: CourseVisibility
  assignedUserIds?: number[]
}

export type SaveCourseProgressInput = {
  status?: CourseProgressStatus
  completionPercent?: number | null
  scoreRaw?: number | null
  scoreMin?: number | null
  scoreMax?: number | null
  scoreScaled?: number | null
  lessonLocation?: string | null
  suspendData?: string | null
  cmiData?: Record<string, string>
  sessionTimeSeconds?: number
  totalTimeSeconds?: number
}

/**
 * Returns true when a course attempt is already completed/passed with a 100%
 * score (`100/100`, `score_raw >= score_max`, or `score_scaled >= 1`), so it
 * should remain immutable in read-only review mode.
 */
export function isCourseProgressPerfectlyCompleted(
  progress: Pick<UserCourseProgress, 'status' | 'score_raw' | 'score_max' | 'score_scaled'> | null | undefined
): boolean {
  if (!progress) return false
  if (progress.status !== 'passed' && progress.status !== 'completed') {
    return false
  }
  if (
    progress.score_scaled !== null &&
    progress.score_scaled !== undefined &&
    Number.isFinite(progress.score_scaled) &&
    progress.score_scaled >= 1
  ) {
    return true
  }
  if (progress.score_raw !== null && progress.score_raw !== undefined && Number.isFinite(progress.score_raw)) {
    const max =
      progress.score_max !== null && progress.score_max !== undefined && Number.isFinite(progress.score_max) && progress.score_max > 0
        ? progress.score_max
        : 100
    return progress.score_raw >= max
  }
  return false
}

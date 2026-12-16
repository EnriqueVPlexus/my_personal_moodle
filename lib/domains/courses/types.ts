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
export type CourseCategory = (typeof COURSE_CATEGORIES)[number]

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
}

export type TrainingCourseAdminSummary = TrainingCourse & {
  assigned_user_ids: number[]
  learners_started: number
  learners_completed: number
}

export type ScormManifestInfo = {
  scormVersion: ScormVersion
  identifier: string | null
  title: string | null
  launchPath: string
  launchParameters: string | null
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

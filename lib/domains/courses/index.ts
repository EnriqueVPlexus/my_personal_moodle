import type { DatabaseClient } from '../../persistence/database'
import { createCourseRepository } from './repositories/courseRepository'
import { makeCourseService } from './service'
import { createLocalCourseStorage } from './storage'

export type { CourseService } from './service'
export type { CourseRepository, CourseStoragePort, CourseUnitOfWork } from './ports'
export {
  COURSE_CATEGORIES,
  COURSE_OTHER_CATEGORY_VALUE,
  COURSE_PROGRESS_STATUSES,
  COURSE_VISIBILITIES,
  MAX_COURSE_CATEGORY_LENGTH,
  SCORM_VERSIONS,
  CourseAccessWindowError,
  CourseValidationError,
  ScormPackageError,
  isCourseProgressPerfectlyCompleted,
  type CourseCategory,
  type CourseProgressStatus,
  type CourseUserAccessEntry,
  type CourseUserAccessInput,
  type CourseVisibility,
  type ImportCourseInput,
  type PredefinedCourseCategory,
  type SaveCourseProgressInput,
  type ScormManifestInfo,
  type ScormPackageErrorCode,
  type ScormVersion,
  type TrainingCourse,
  type TrainingCourseAdminSummary,
  type TrainingCourseWithProgress,
  type UpdateCourseInput,
  type UserCourseProgress
} from './types'
export {
  COURSE_CATEGORY_BADGE_CLASSES,
  COURSE_CATEGORY_LABELS,
  COURSE_PROGRESS_STATUS_BADGE_CLASSES,
  COURSE_PROGRESS_STATUS_LABELS,
  COURSE_VISIBILITY_BADGE_CLASSES,
  COURSE_VISIBILITY_LABELS,
  SCORM_VERSION_LABELS,
  buildCourseCategoryFilterOptions,
  formatCourseDuration,
  formatFileSize,
  formatTimeSpent,
  getCourseCategoryBadgeClass,
  getCourseCategoryLabel,
  isPredefinedCourseCategory
} from './presentation'
export {
  MAX_ZIP_ARCHIVE_BYTES,
  MAX_ZIP_COMPRESSION_RATIO,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_SINGLE_FILE_BYTES,
  MAX_ZIP_UNCOMPRESSED_BYTES,
  buildZipBuffer,
  crc32,
  extractZipBuffer,
  sanitizeZipEntryPath,
  type ZipExtractedEntry,
  type ZipLimits
} from './zip'
export { extractMasteryScoreFromManifestXml, parseScormPackage } from './manifest'
export { assertValidStorageKey, createLocalCourseStorage, getScormStorageRoot } from './storage'
export { createCourseRepository } from './repositories/courseRepository'
export { makeCourseService } from './service'

export function createCourseService(db: DatabaseClient, storageRoot?: string) {
  return makeCourseService({
    courses: createCourseRepository(db),
    storage: createLocalCourseStorage(storageRoot),
    unitOfWork: {
      run: (work) => db.transaction((tx) => work({ courses: createCourseRepository(tx) }))
    }
  })
}

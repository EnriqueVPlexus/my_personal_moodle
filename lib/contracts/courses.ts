import { z } from 'zod'
import { timestampSchema } from './common'
import {
  courseCategorySchema,
  courseProgressStatusSchema,
  courseVisibilitySchema,
  scormVersionSchema
} from '../validation/courses'

export const userCourseProgressSchema = z
  .object({
    id: z.number().int(),
    user_id: z.number().int(),
    course_id: z.number().int(),
    status: courseProgressStatusSchema,
    completion_percent: z.number().int().min(0).max(100),
    score_raw: z.number().nullable(),
    score_min: z.number().nullable(),
    score_max: z.number().nullable(),
    score_scaled: z.number().nullable(),
    lesson_location: z.string().nullable(),
    suspend_data: z.string().nullable(),
    cmi_data: z.record(z.string(), z.string()),
    total_time_seconds: z.number().int().min(0),
    started_at: timestampSchema.nullable(),
    completed_at: timestampSchema.nullable(),
    last_accessed_at: timestampSchema,
    updated_at: timestampSchema
  })
  .meta({ id: 'UserCourseProgress' })

export const trainingCourseSchema = z
  .object({
    id: z.number().int(),
    title: z.string(),
    description: z.string().nullable(),
    category: courseCategorySchema,
    scorm_version: scormVersionSchema,
    manifest_identifier: z.string().nullable(),
    launch_path: z.string(),
    launch_parameters: z.string().nullable(),
    storage_key: z.string(),
    package_size_bytes: z.number().int().min(0),
    estimated_minutes: z.number().int().nullable(),
    is_mandatory: z.boolean(),
    is_published: z.boolean(),
    visibility: courseVisibilitySchema,
    starts_at: timestampSchema.nullable().optional(),
    expires_at: timestampSchema.nullable().optional(),
    created_by_user_id: z.number().int().nullable(),
    created_by_name: z.string().nullable(),
    created_by_email: z.string().nullable(),
    created_at: timestampSchema,
    updated_at: timestampSchema
  })
  .meta({ id: 'TrainingCourse' })

export const trainingCourseWithProgressSchema = trainingCourseSchema
  .extend({
    progress: userCourseProgressSchema.nullable(),
    mastery_score: z.number().min(0).max(100).nullable().optional(),
    access_status: z.enum(['active', 'scheduled', 'expired']).optional(),
    access_starts_at: timestampSchema.nullable().optional(),
    access_expires_at: timestampSchema.nullable().optional()
  })
  .meta({ id: 'TrainingCourseWithProgress' })

export const courseAssignedGroupSummarySchema = z
  .object({
    id: z.number().int(),
    name: z.string(),
    member_count: z.number().int().min(0),
    starts_at: timestampSchema.nullable().optional(),
    expires_at: timestampSchema.nullable().optional()
  })
  .meta({ id: 'CourseAssignedGroupSummary' })

export const courseUserAccessEntrySchema = z
  .object({
    user_id: z.number().int(),
    starts_at: timestampSchema.nullable(),
    expires_at: timestampSchema.nullable(),
    status: z.enum(['active', 'scheduled', 'expired'])
  })
  .meta({ id: 'CourseUserAccessEntry' })

export const trainingCourseAdminSummarySchema = trainingCourseSchema
  .extend({
    assigned_user_ids: z.array(z.number().int()),
    assigned_user_access: z.array(courseUserAccessEntrySchema).optional(),
    assigned_groups: z.array(courseAssignedGroupSummarySchema).optional(),
    learners_started: z.number().int().min(0),
    learners_completed: z.number().int().min(0)
  })
  .meta({ id: 'TrainingCourseAdminSummary' })

export const courseListResponseSchema = z.array(trainingCourseWithProgressSchema)
export const adminCourseListResponseSchema = z.array(trainingCourseAdminSummarySchema)

export const courseProgressEnvelopeSchema = z
  .object({
    progress: userCourseProgressSchema.nullable()
  })
  .meta({ id: 'CourseProgressResponse' })

export const scormContentBinarySchema = z
  .custom<Buffer | string>((value) => Buffer.isBuffer(value) || typeof value === 'string')
  .meta({ type: 'string', format: 'binary', description: 'Contenido binario o textual del recurso SCORM.' })

export type UserCourseProgressContract = z.infer<typeof userCourseProgressSchema>
export type TrainingCourseContract = z.infer<typeof trainingCourseSchema>
export type TrainingCourseWithProgressContract = z.infer<typeof trainingCourseWithProgressSchema>
export type CourseAssignedGroupSummaryContract = z.infer<typeof courseAssignedGroupSummarySchema>
export type CourseUserAccessEntryContract = z.infer<typeof courseUserAccessEntrySchema>
export type TrainingCourseAdminSummaryContract = z.infer<typeof trainingCourseAdminSummarySchema>

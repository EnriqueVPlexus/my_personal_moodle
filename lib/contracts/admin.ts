import { z } from 'zod'
import { timestampSchema } from './common'

/** User row of the admin API (never includes the password hash). */
export const adminUserSchema = z.object({
  id: z.number().int(),
  email: z.string(),
  name: z.string().nullable(),
  role: z.string().nullable(),
  is_active: z.number().nullable(),
  can_view_all_roadmaps: z.number().nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema
})

export const userGroupMembershipSummarySchema = z.object({
  id: z.number().int(),
  name: z.string(),
  scope: z.enum(['admin', 'mentor']),
  membership: z.enum(['member', 'mentor'])
})

/** A group an access comes from, so staff can jump to it (`/admin/groups?group=<id>`). */
export const groupOriginRefSchema = z.object({
  id: z.number().int(),
  name: z.string()
})

export const inheritedRoadmapGroupRefSchema = groupOriginRefSchema.extend({
  starts_at: timestampSchema.nullable().optional(),
  expires_at: timestampSchema.nullable().optional()
})

export const directRoadmapAccessSchema = z.object({
  roadmap_id: z.number().int(),
  starts_at: timestampSchema.nullable(),
  expires_at: timestampSchema.nullable(),
  status: z.enum(['active', 'scheduled', 'expired'])
})

export const inheritedRoadmapGrantSchema = z.object({
  roadmap_id: z.number().int(),
  group_names: z.array(z.string()),
  groups: z.array(inheritedRoadmapGroupRefSchema),
  effective_status: z.enum(['active', 'scheduled', 'expired']).optional(),
  active_expires_at: timestampSchema.nullable().optional(),
  next_starts_at: timestampSchema.nullable().optional(),
  latest_expired_at: timestampSchema.nullable().optional()
})

export const inheritedStudentGrantSchema = z.object({
  student_user_id: z.number().int(),
  group_names: z.array(z.string()),
  groups: z.array(groupOriginRefSchema)
})

export const userCourseAccessSchema = z.object({
  course_id: z.number().int(),
  course_title: z.string(),
  direct: z.boolean(),
  groups: z.array(groupOriginRefSchema)
})

export const groupSupervisedRoadmapSchema = z.object({
  roadmap_id: z.number().int(),
  groups: z.array(groupOriginRefSchema)
})

/** `GET /api/users` rows and user mutation responses: the user plus their roadmap and mentor assignments. */
export const adminUserWithAccessSchema = adminUserSchema.extend({
  roadmap_access_ids: z.array(z.number().int()),
  roadmap_access: z.array(directRoadmapAccessSchema).optional(),
  managed_roadmap_ids: z.array(z.number().int()),
  managed_student_ids: z.array(z.number().int()),
  groups: z.array(userGroupMembershipSummarySchema).optional(),
  inherited_roadmap_access: z.array(inheritedRoadmapGrantSchema).optional(),
  inherited_managed_students: z.array(inheritedStudentGrantSchema).optional(),
  course_access: z.array(userCourseAccessSchema).optional(),
  group_supervised_roadmaps: z.array(groupSupervisedRoadmapSchema).optional(),
  actionable_roadmap_ids: z.array(z.number().int()).optional()
})

export const adminUserListResponseSchema = z.array(adminUserWithAccessSchema)

export const dashboardResponseSchema = z.object({
  generated_at: z.string(),
  active_window_days: z.number(),
  paused_after_days: z.number(),
  overview: z.object({
    total_users: z.number(),
    active_users: z.number(),
    started_roadmaps: z.number(),
    completed_roadmaps: z.number(),
    submitted_evidences: z.number(),
    stalled_users: z.number()
  }),
  popular_roadmaps: z.array(z.object({
    roadmap_id: z.number().int(),
    title: z.string(),
    learners_count: z.number(),
    active_learners_count: z.number(),
    completed_learners_count: z.number()
  })),
  completed_modules: z.array(z.object({
    module_id: z.number().int(),
    title: z.string(),
    roadmap_id: z.number().int(),
    roadmap_title: z.string(),
    total_lessons: z.number(),
    learners_count: z.number(),
    completed_learners_count: z.number()
  })),
  stalled_learners: z.array(z.object({
    user_id: z.number().int(),
    email: z.string(),
    name: z.string().nullable().optional(),
    roadmap_id: z.number().int(),
    roadmap_title: z.string(),
    current_module_title: z.string().nullable().optional(),
    completed_lessons_count: z.number(),
    total_lessons: z.number(),
    progress_percentage: z.number(),
    last_activity_at: z.string(),
    inactivity_days: z.number()
  }))
})

/** Row of `GET /api/audit-logs` (newest first, paginated via `limit`/`offset`). `details` is a JSON document stored as text. */
export const auditLogEntrySchema = z.object({
  id: z.number().int(),
  actor_user_id: z.number().nullable(),
  actor_email: z.string().nullable(),
  action: z.string(),
  entity_type: z.string(),
  entity_id: z.string().nullable(),
  details: z.string().nullable(),
  ip_address: z.string().nullable(),
  user_agent: z.string().nullable(),
  created_at: timestampSchema
})

export type AdminUser = z.infer<typeof adminUserSchema>
export type AdminUserWithAccess = z.infer<typeof adminUserWithAccessSchema>
export type DashboardResponse = z.infer<typeof dashboardResponseSchema>
export type AuditLogEntryContract = z.infer<typeof auditLogEntrySchema>

export const userActivitySummarySchema = z.object({
  user_id: z.number().int(),
  email: z.string(),
  name: z.string().nullable(),
  role: z.enum(['admin', 'mentor', 'user']),
  is_active: z.boolean(),
  is_online: z.boolean(),
  last_connected_at: timestampSchema.nullable(),
  last_session_duration_seconds: z.number().int().nullable(),
  total_connected_seconds_30d: z.number().int(),
  sessions_count_30d: z.number().int(),
  roadmaps_in_progress_count: z.number().int(),
  roadmaps_completed_count: z.number().int(),
  completed_lessons_count: z.number().int(),
  total_lessons_count: z.number().int(),
  quiz_attempts_count: z.number().int(),
  quiz_avg_percentage: z.number().int().nullable(),
  evidences_submitted_count: z.number().int(),
  last_learning_activity_at: timestampSchema.nullable()
})

export const userActivityListResponseSchema = z.object({
  generated_at: timestampSchema,
  online_window_seconds: z.number().int(),
  activity_window_days: z.number().int(),
  users: z.array(userActivitySummarySchema)
})

export const userConnectionSessionSchema = z.object({
  id: z.number().int(),
  started_at: timestampSchema,
  last_seen_at: timestampSchema,
  ended_at: timestampSchema.nullable(),
  duration_seconds: z.number().int(),
  is_open: z.boolean()
})

export const userRoadmapActivitySchema = z.object({
  roadmap_id: z.number().int(),
  roadmap_title: z.string(),
  status: z.string(),
  has_access: z.boolean(),
  access_status: z.enum(['active', 'scheduled', 'expired', 'none']).optional(),
  access_starts_at: timestampSchema.nullable().optional(),
  access_expires_at: timestampSchema.nullable().optional(),
  access_origin: z.object({
    direct: z.boolean(),
    groups: z.array(groupOriginRefSchema)
  }),
  completed_lessons_count: z.number().int(),
  total_lessons_count: z.number().int(),
  progress_percentage: z.number().int(),
  started_at: timestampSchema,
  last_activity_at: timestampSchema,
  completed_at: timestampSchema.nullable()
})

export const userRecentAdvanceSchema = z.object({
  kind: z.enum(['lesson_completed', 'quiz_attempt', 'evidence_submitted']),
  occurred_at: timestampSchema,
  roadmap_id: z.number().int().nullable(),
  roadmap_title: z.string().nullable(),
  module_id: z.number().int().nullable(),
  module_title: z.string().nullable(),
  lesson_id: z.number().int().nullable(),
  lesson_title: z.string().nullable(),
  score: z.number().int().nullable(),
  max_score: z.number().int().nullable(),
  percentage: z.number().int().nullable(),
  review_status: z.string().nullable()
})

export const userActivityDetailResponseSchema = z.object({
  generated_at: timestampSchema,
  online_window_seconds: z.number().int(),
  activity_window_days: z.number().int(),
  user: userActivitySummarySchema,
  recent_sessions: z.array(userConnectionSessionSchema),
  roadmaps: z.array(userRoadmapActivitySchema),
  recent_advances: z.array(userRecentAdvanceSchema)
})

export type UserActivitySummaryContract = z.infer<typeof userActivitySummarySchema>
export type UserActivityListResponseContract = z.infer<typeof userActivityListResponseSchema>
export type UserActivityDetailResponseContract = z.infer<typeof userActivityDetailResponseSchema>

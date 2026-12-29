import type { UserRole } from '../auth/roles'

export type AdminDashboardData = {
  generated_at: string
  active_window_days: number
  paused_after_days: number
  overview: {
    total_users: number
    active_users: number
    started_roadmaps: number
    completed_roadmaps: number
    submitted_evidences: number
    stalled_users: number
  }
  popular_roadmaps: Array<{
    roadmap_id: number
    title: string
    learners_count: number
    active_learners_count: number
    completed_learners_count: number
  }>
  completed_modules: Array<{
    module_id: number
    title: string
    roadmap_id: number
    roadmap_title: string
    total_lessons: number
    learners_count: number
    completed_learners_count: number
  }>
  stalled_learners: Array<{
    user_id: number
    email: string
    name?: string | null
    roadmap_id: number
    roadmap_title: string
    current_module_title?: string | null
    completed_lessons_count: number
    total_lessons: number
    progress_percentage: number
    last_activity_at: string
    inactivity_days: number
  }>
}

export type AdminUserRecord = {
  id: number
  email: string
  name: string | null
  role: string | null
  is_active: number | null
  can_view_all_roadmaps: number | null
  created_at: Date | string
  updated_at: Date | string
}

export type UserRoadmapAccess = {
  user_id: number
  roadmap_id: number
  starts_at?: string | null
  expires_at?: string | null
}
export type DirectRoadmapAccessDetail = {
  roadmap_id: number
  starts_at: string | null
  expires_at: string | null
  status: 'active' | 'scheduled' | 'expired'
}
export type MentorRoadmapAssignment = { mentor_user_id: number; roadmap_id: number }
export type MentorStudentAssignment = { mentor_user_id: number; student_user_id: number }

export type UserGroupMembershipSummary = {
  id: number
  name: string
  scope: 'admin' | 'mentor'
  membership: 'member' | 'mentor'
}

/** A group something was inherited from (staff-only traceability). */
export type GroupOriginRef = {
  id: number
  name: string
}

export type InheritedRoadmapGroupRef = GroupOriginRef & {
  starts_at?: string | null
  expires_at?: string | null
}

export type InheritedRoadmapGrant = {
  roadmap_id: number
  group_names: string[]
  groups: InheritedRoadmapGroupRef[]
  effective_status?: 'active' | 'scheduled' | 'expired'
  active_expires_at?: string | null
  next_starts_at?: string | null
  latest_expired_at?: string | null
}

export type InheritedStudentGrant = {
  student_user_id: number
  group_names: string[]
  groups: GroupOriginRef[]
}

/** A SCORM course a user can open and where that access comes from. */
export type UserCourseAccess = {
  course_id: number
  course_title: string
  direct: boolean
  groups: GroupOriginRef[]
}

/** A roadmap a mentor supervises through the groups they mentor. */
export type GroupSupervisedRoadmap = {
  roadmap_id: number
  groups: GroupOriginRef[]
}

export type UserCoreInsert = {
  email: string
  name: string | null
  role: UserRole
  can_view_all_roadmaps: 0 | 1
  password_hash: string
  created_at: string
  updated_at: string
}

export type UserActivitySummaryRow = {
  user_id: number
  email: string
  name: string | null
  role: UserRole
  is_active: boolean
  is_online: boolean
  last_connected_at: string | null
  last_session_duration_seconds: number | null
  total_connected_seconds_30d: number
  sessions_count_30d: number
  roadmaps_in_progress_count: number
  roadmaps_completed_count: number
  completed_lessons_count: number
  total_lessons_count: number
  quiz_attempts_count: number
  quiz_avg_percentage: number | null
  evidences_submitted_count: number
  last_learning_activity_at: string | null
}

export type UserActivityListResponse = {
  generated_at: string
  online_window_seconds: number
  activity_window_days: number
  users: UserActivitySummaryRow[]
}

export type UserConnectionSessionEntry = {
  id: number
  started_at: string
  last_seen_at: string
  ended_at: string | null
  duration_seconds: number
  is_open: boolean
}

export type UserRoadmapActivityEntry = {
  roadmap_id: number
  roadmap_title: string
  status: string
  has_access: boolean
  access_status?: 'active' | 'scheduled' | 'expired' | 'none'
  access_starts_at?: string | null
  access_expires_at?: string | null
  /** Staff-only traceability: direct grant and/or the groups granting this roadmap. */
  access_origin: { direct: boolean; groups: GroupOriginRef[] }
  completed_lessons_count: number
  total_lessons_count: number
  progress_percentage: number
  started_at: string
  last_activity_at: string
  completed_at: string | null
}

export type UserRecentAdvanceEntry = {
  kind: 'lesson_completed' | 'quiz_attempt' | 'evidence_submitted'
  occurred_at: string
  roadmap_id: number | null
  roadmap_title: string | null
  module_id: number | null
  module_title: string | null
  lesson_id: number | null
  lesson_title: string | null
  score: number | null
  max_score: number | null
  percentage: number | null
  review_status: string | null
}

export type UserActivityDetailResponse = {
  generated_at: string
  online_window_seconds: number
  activity_window_days: number
  user: UserActivitySummaryRow
  recent_sessions: UserConnectionSessionEntry[]
  roadmaps: UserRoadmapActivityEntry[]
  recent_advances: UserRecentAdvanceEntry[]
}

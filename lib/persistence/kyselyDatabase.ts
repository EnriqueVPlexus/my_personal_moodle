import { Kysely, PostgresDialect, Generated, ColumnType } from 'kysely'
import type { Pool } from 'pg'

type OptionalOnInsert<T> = ColumnType<T | null, T | null | undefined, T | null | undefined>

export interface RoadmapsTable {
  id: Generated<number>
  title: string
  description: string | null
  duration: string | null
  objectives: string | null
  methodology: string | null
  evaluation_weights: string | null
  category_id: number | null
  duration_weeks_min: number | null
  duration_weeks_max: number | null
  version: string
  published_at: Date | string
}

export interface RoadmapCategoriesTable {
  id: Generated<number>
  key: string
  label: string
}

export interface ModulesTable {
  id: Generated<number>
  roadmap_id: number
  position: OptionalOnInsert<number>
  title: string
  duration: OptionalOnInsert<string>
  duration_weeks_min: OptionalOnInsert<number>
  duration_weeks_max: OptionalOnInsert<number>
  level: OptionalOnInsert<string>
  objective: OptionalOnInsert<string>
  contents: OptionalOnInsert<string>
  importance: OptionalOnInsert<string>
  official_resources: OptionalOnInsert<string>
  support_videos: OptionalOnInsert<string>
  practical_activity: OptionalOnInsert<string>
  deliverable_evidence: OptionalOnInsert<string>
  evaluation: OptionalOnInsert<string>
  quiz_bank: OptionalOnInsert<string>
  quiz_pass_percentage: OptionalOnInsert<number>
  quiz_max_attempts: OptionalOnInsert<number>
  quiz_cooldown_minutes: OptionalOnInsert<number>
}

export interface LessonsTable {
  id: Generated<number>
  module_id: number
  title: string
  description: OptionalOnInsert<string>
  content: OptionalOnInsert<string>
  completed: Generated<number>
}

export interface AuditLogsTable {
  id: Generated<number>
  actor_user_id: number | null
  actor_email: string | null
  action: string
  entity_type: string
  entity_id: string | null
  details: string | null
  ip_address: string | null
  user_agent: string | null
  created_at: Date | string
}

export interface UsersTable {
  id: Generated<number>
  email: string
  name: string | null
  role: OptionalOnInsert<string>
  password_hash: string
  can_view_all_roadmaps: OptionalOnInsert<number>
  is_active: OptionalOnInsert<number>
  created_at: Date | string
  updated_at: Date | string
}

export interface SessionsTable {
  id: Generated<number>
  user_id: number
  token_hash: string
  expires_at: Date | string
  created_at: Date | string
  last_seen_at: Date | string
}

export interface UserConnectionSessionsTable {
  id: Generated<number>
  user_id: number
  started_at: Date | string
  last_seen_at: Date | string
  ended_at: Date | string | null
  duration_seconds: OptionalOnInsert<number>
}

export interface UserRoadmapAccessTable {
  user_id: number
  roadmap_id: number
  starts_at: OptionalOnInsert<Date | string | null>
  expires_at: OptionalOnInsert<Date | string | null>
  created_at: OptionalOnInsert<Date | string>
}

export interface MentorRoadmapsTable {
  mentor_user_id: number
  roadmap_id: number
  created_at: OptionalOnInsert<Date | string>
}

export interface MentorStudentsTable {
  mentor_user_id: number
  student_user_id: number
  created_at: OptionalOnInsert<Date | string>
}

export interface UserLessonProgressTable {
  id: Generated<number>
  user_id: number
  lesson_id: number
  started_at: Date | string | null
  last_activity_at: OptionalOnInsert<Date | string>
  completed_at: Date | string | null
  time_spent_seconds: OptionalOnInsert<number>
  created_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface UserRoadmapProgressTable {
  id: Generated<number>
  user_id: number
  roadmap_id: number
  current_module_id: number | null
  current_lesson_id: number | null
  started_at: Date | string | null
  last_activity_at: OptionalOnInsert<Date | string>
  completed_at: Date | string | null
  completed_lessons_count: OptionalOnInsert<number>
  time_spent_seconds: OptionalOnInsert<number>
  created_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface UserQuizAttemptsTable {
  id: Generated<number>
  user_id: number
  roadmap_id: number | null
  module_id: number | null
  quiz_scope: OptionalOnInsert<string>
  score: number | null
  max_score: number | null
  answers: string | null
  submitted_at: OptionalOnInsert<Date | string>
  created_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface QuizAttemptSessionsTable {
  /** Random UUID handed to the client as `attempt_id`. */
  id: string
  user_id: number
  module_id: number
  /** JSON snapshot of the served questions, answers included. Never sent to clients. */
  questions: string
  created_at: Date | string
  expires_at: Date | string
  submitted_at: Date | string | null
}

export interface UserModuleEvidencesTable {
  id: Generated<number>
  user_id: number
  module_id: number
  evidence_type: string
  url: string | null
  note: string | null
  review_status: OptionalOnInsert<string>
  admin_comment: string | null
  reviewed_at: string | Date | null
  reviewed_by_user_id: number | null
  created_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface IssueReportsTable {
  id: Generated<number>
  reporter_user_id: number
  category: string
  title: string
  description: string
  page_path: string | null
  status: OptionalOnInsert<string>
  admin_note: string | null
  reviewed_by_user_id: number | null
  reviewed_at: string | Date | null
  created_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface TrainingCoursesTable {
  id: Generated<number>
  title: string
  description: string | null
  category: OptionalOnInsert<string>
  scorm_version: string
  manifest_identifier: string | null
  launch_path: string
  launch_parameters: string | null
  storage_key: string
  package_size_bytes: OptionalOnInsert<number>
  estimated_minutes: number | null
  is_mandatory: OptionalOnInsert<number>
  is_published: OptionalOnInsert<number>
  visibility: OptionalOnInsert<string>
  starts_at: OptionalOnInsert<Date | string | null>
  expires_at: OptionalOnInsert<Date | string | null>
  created_by_user_id: number | null
  created_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface TrainingCourseAccessTable {
  course_id: number
  user_id: number
  starts_at: OptionalOnInsert<Date | string | null>
  expires_at: OptionalOnInsert<Date | string | null>
  assigned_at: OptionalOnInsert<Date | string>
}

export interface UserTrainingCourseProgressTable {
  id: Generated<number>
  user_id: number
  course_id: number
  status: OptionalOnInsert<string>
  completion_percent: OptionalOnInsert<number>
  score_raw: number | null
  score_min: number | null
  score_max: number | null
  score_scaled: number | null
  lesson_location: string | null
  suspend_data: string | null
  cmi_data: string | null
  total_time_seconds: OptionalOnInsert<number>
  started_at: string | Date | null
  completed_at: string | Date | null
  last_accessed_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface UserGroupsTable {
  id: Generated<number>
  name: string
  description: string | null
  scope: OptionalOnInsert<string>
  created_by_user_id: number | null
  created_at: OptionalOnInsert<Date | string>
  updated_at: OptionalOnInsert<Date | string>
}

export interface UserGroupMembersTable {
  group_id: number
  user_id: number
  created_at: OptionalOnInsert<Date | string>
}

export interface UserGroupMentorsTable {
  group_id: number
  mentor_user_id: number
  created_at: OptionalOnInsert<Date | string>
}

export interface UserGroupRoadmapsTable {
  group_id: number
  roadmap_id: number
  starts_at: OptionalOnInsert<Date | string | null>
  expires_at: OptionalOnInsert<Date | string | null>
  created_at: OptionalOnInsert<Date | string>
}

export interface UserGroupCoursesTable {
  group_id: number
  course_id: number
  starts_at: OptionalOnInsert<Date | string | null>
  expires_at: OptionalOnInsert<Date | string | null>
  created_at: OptionalOnInsert<Date | string>
}

export interface BundledRoadmapSeedsTable {
  seed_key: string
  roadmap_id: number | null
  seeded_at: OptionalOnInsert<Date | string>
}

export interface Database {
  roadmaps: RoadmapsTable
  roadmap_categories: RoadmapCategoriesTable
  modules: ModulesTable
  lessons: LessonsTable
  audit_logs: AuditLogsTable
  users: UsersTable
  sessions: SessionsTable
  user_connection_sessions: UserConnectionSessionsTable
  user_roadmap_access: UserRoadmapAccessTable
  mentor_roadmaps: MentorRoadmapsTable
  mentor_students: MentorStudentsTable
  user_lesson_progress: UserLessonProgressTable
  user_roadmap_progress: UserRoadmapProgressTable
  user_quiz_attempts: UserQuizAttemptsTable
  quiz_attempt_sessions: QuizAttemptSessionsTable
  user_module_evidences: UserModuleEvidencesTable
  issue_reports: IssueReportsTable
  training_courses: TrainingCoursesTable
  training_course_access: TrainingCourseAccessTable
  user_training_course_progress: UserTrainingCourseProgressTable
  user_groups: UserGroupsTable
  user_group_members: UserGroupMembersTable
  user_group_mentors: UserGroupMentorsTable
  user_group_roadmaps: UserGroupRoadmapsTable
  user_group_courses: UserGroupCoursesTable
  bundled_roadmap_seeds: BundledRoadmapSeedsTable
}

const kyselyByPool = new WeakMap<Pool, Kysely<Database>>()

export function getQueryDatabase(pool: Pool): Kysely<Database> {
  let instance = kyselyByPool.get(pool)
  if (!instance) {
    instance = new Kysely<Database>({
      dialect: new PostgresDialect({ pool })
    })
    kyselyByPool.set(pool, instance)
  }
  return instance
}

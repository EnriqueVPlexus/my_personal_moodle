import type { MentorScope } from '../auth/types'

export const REPORT_TYPES = [
  'roadmap_progress',
  'user_summary',
  'module_detail',
  'course_compliance',
  'group_summary',
  'evaluations'
] as const
export type ReportType = (typeof REPORT_TYPES)[number]

export const REPORT_FORMATS = ['xlsx', 'csv', 'json'] as const
export type ReportFormat = (typeof REPORT_FORMATS)[number]

export const REPORT_PROGRESS_STATUSES = [
  'not_started',
  'in_progress',
  'inactive',
  'completed',
  'passed',
  'failed'
] as const
export type ReportProgressStatus = (typeof REPORT_PROGRESS_STATUSES)[number]

export const REPORT_COLUMN_GROUPS = [
  'identity',
  'groups_access',
  'progress',
  'activity_time',
  'quizzes',
  'evidences'
] as const
export type ReportColumnGroup = (typeof REPORT_COLUMN_GROUPS)[number]

export const REPORT_ACCOUNT_STATUSES = ['all', 'active', 'inactive'] as const
export type ReportAccountStatus = (typeof REPORT_ACCOUNT_STATUSES)[number]

export const REPORT_EVALUATION_KINDS = ['all', 'evidences', 'quizzes'] as const
export type ReportEvaluationKind = (typeof REPORT_EVALUATION_KINDS)[number]

export const DEFAULT_REPORT_INACTIVITY_DAYS = 14
export const DEFAULT_REPORT_PAGE_SIZE = 25
export const MAX_REPORT_PAGE_SIZE = 100

export type ReportQueryFilters = {
  type: ReportType
  roadmapIds?: number[]
  courseIds?: number[]
  groupIds?: number[]
  userIds?: number[]
  mentorIds?: number[]
  statuses?: ReportProgressStatus[]
  roles?: Array<'admin' | 'mentor' | 'user'>
  accountStatus?: ReportAccountStatus
  mandatoryOnly?: boolean
  evaluationKind?: ReportEvaluationKind
  inactivityDays?: number
  minProgress?: number
  maxProgress?: number
  dateFrom?: string
  dateTo?: string
  search?: string
  columnGroups?: ReportColumnGroup[]
  page?: number
  pageSize?: number
}

export type ReportActorContext = {
  userId: number
  role: 'admin' | 'mentor'
  email?: string
  name?: string | null
  mentorScope?: MentorScope
}

export type ReportColumnCellType = 'string' | 'number' | 'percent' | 'date' | 'boolean'

export type ReportColumnDefinition = {
  key: string
  label: string
  group: ReportColumnGroup
  type: ReportColumnCellType
}

export type ReportCellValue = string | number | boolean | null
export type ReportRow = Record<string, ReportCellValue>

export type ReportSummaryMetric = {
  key: string
  label: string
  value: number | string
  detail?: string
}

export type ReportMetadataDescriptor = {
  type: ReportType
  label: string
  description: string
  availableColumnGroups: ReportColumnGroup[]
}

export type ReportResult = {
  type: ReportType
  title: string
  generated_at: string
  scope: 'admin' | 'mentor'
  filters: Record<string, unknown>
  active_column_groups: ReportColumnGroup[]
  columns: ReportColumnDefinition[]
  summary: ReportSummaryMetric[]
  total_rows: number
  rows: ReportRow[]
}

export type ReportFilterOptions = {
  scope: 'admin' | 'mentor'
  report_types: ReportMetadataDescriptor[]
  column_groups: Array<{ key: ReportColumnGroup; label: string }>
  roadmaps: Array<{ id: number; title: string }>
  courses: Array<{
    id: number
    title: string
    category: string
    is_mandatory: boolean
    is_published: boolean
  }>
  groups: Array<{
    id: number
    name: string
    scope: string
    member_count: number
  }>
  users: Array<{
    id: number
    name: string | null
    email: string
    role: string
    is_active: boolean
  }>
  mentors: Array<{
    id: number
    name: string | null
    email: string
  }>
}

export type ExportedReportFile = {
  filename: string
  contentType: string
  body: Buffer | string
  totalRows: number
  summary: ReportSummaryMetric[]
  reportType: ReportType
}

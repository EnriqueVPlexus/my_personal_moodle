export const ISSUE_CATEGORIES = ['bug', 'content_errata', 'improvement'] as const
export type IssueCategory = (typeof ISSUE_CATEGORIES)[number]

export const ISSUE_STATUSES = ['open', 'in_review', 'resolved', 'dismissed'] as const
export type IssueStatus = (typeof ISSUE_STATUSES)[number]

export type IssueReport = {
  id: number
  reporter_user_id: number
  reporter_name: string | null
  reporter_email: string
  category: IssueCategory
  title: string
  description: string
  page_path: string | null
  status: IssueStatus
  admin_note: string | null
  reviewed_by_user_id: number | null
  reviewed_by_name: string | null
  reviewed_by_email: string | null
  reviewed_at: string | null
  created_at: string
  updated_at: string
}

export type IssueListFilter = {
  reporterUserId?: number
  status?: IssueStatus
  category?: IssueCategory
  search?: string
  limit?: number
  offset?: number
}

export type CreateIssueInput = {
  reporterUserId: number
  category: IssueCategory
  title: string
  description: string
  pagePath?: string | null
}

export type UpdateIssueInput = {
  status?: IssueStatus
  adminNote?: string | null
  reviewedByUserId: number
}

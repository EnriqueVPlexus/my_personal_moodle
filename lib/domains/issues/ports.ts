import type { IssueCategory, IssueListFilter, IssueReport, IssueStatus } from './types'

export interface IssueRepository {
  create(input: {
    reporterUserId: number
    category: IssueCategory
    title: string
    description: string
    pagePath: string | null
    nowIso: string
  }): Promise<number>
  findById(id: number): Promise<IssueReport | null>
  list(filter?: IssueListFilter): Promise<IssueReport[]>
  updateReview(
    id: number,
    patch: {
      status?: IssueStatus
      adminNote?: string | null
      hasAdminNote: boolean
      reviewedByUserId: number
      reviewedAt: string
      updatedAt: string
    }
  ): Promise<boolean>
}

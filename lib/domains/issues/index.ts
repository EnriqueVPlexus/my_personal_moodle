import type { DatabaseClient } from '../../persistence/database'
import { createIssueRepository } from './repositories/issueRepository'
import { makeIssueService } from './service'

export type { IssueService } from './service'
export type { IssueRepository } from './ports'
export {
  ISSUE_CATEGORIES,
  ISSUE_STATUSES,
  type CreateIssueInput,
  type IssueCategory,
  type IssueListFilter,
  type IssueReport,
  type IssueStatus,
  type UpdateIssueInput
} from './types'
export { createIssueRepository } from './repositories/issueRepository'
export { makeIssueService } from './service'

export function createIssueService(db: DatabaseClient) {
  return makeIssueService({
    issues: createIssueRepository(db)
  })
}

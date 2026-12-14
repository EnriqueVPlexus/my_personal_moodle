import type { IssueRepository } from './ports'
import type { CreateIssueInput, IssueListFilter, IssueReport, UpdateIssueInput } from './types'

function normalizeOptionalText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

export type IssueServicePorts = {
  issues: IssueRepository
}

export type IssueServiceConfig = {
  now?: () => Date
}

export type IssueService = ReturnType<typeof makeIssueService>

/** Application service for creating, listing, and reviewing internal issue reports. */
export function makeIssueService(ports: IssueServicePorts, config: IssueServiceConfig = {}) {
  const { issues } = ports
  const now = config.now ?? (() => new Date())

  return {
    async createIssue(input: CreateIssueInput): Promise<IssueReport> {
      const nowIso = now().toISOString()
      const id = await issues.create({
        reporterUserId: input.reporterUserId,
        category: input.category,
        title: input.title.trim(),
        description: input.description.trim(),
        pagePath: normalizeOptionalText(input.pagePath),
        nowIso
      })
      const created = await issues.findById(id)
      if (!created) {
        throw new Error(`No se pudo recuperar la incidencia creada (${id}).`)
      }
      return created
    },

    getIssueById(id: number): Promise<IssueReport | null> {
      return issues.findById(id)
    },

    listIssues(filter: IssueListFilter = {}): Promise<IssueReport[]> {
      const normalizedSearch = filter.search?.trim()
      return issues.list({
        ...filter,
        search: normalizedSearch ? normalizedSearch : undefined
      })
    },

    async updateIssue(id: number, input: UpdateIssueInput): Promise<IssueReport | null> {
      const existing = await issues.findById(id)
      if (!existing) return null

      const nowIso = now().toISOString()
      const hasAdminNote = input.adminNote !== undefined
      const updated = await issues.updateReview(id, {
        status: input.status,
        adminNote: hasAdminNote ? normalizeOptionalText(input.adminNote) : undefined,
        hasAdminNote,
        reviewedByUserId: input.reviewedByUserId,
        reviewedAt: nowIso,
        updatedAt: nowIso
      })
      if (!updated) return null

      return issues.findById(id)
    }
  }
}

import type { DatabaseClient } from '../../../persistence/database'
import type { IssueRepository } from '../ports'
import {
  ISSUE_CATEGORIES,
  ISSUE_STATUSES,
  type IssueCategory,
  type IssueListFilter,
  type IssueReport,
  type IssueStatus
} from '../types'

const DEFAULT_LIMIT = 200
const MAX_LIMIT = 500

const SELECT_ISSUE_SQL = `
  SELECT ir.id,
         ir.reporter_user_id,
         reporter.name AS reporter_name,
         reporter.email AS reporter_email,
         ir.category,
         ir.title,
         ir.description,
         ir.page_path,
         ir.status,
         ir.admin_note,
         ir.reviewed_by_user_id,
         reviewer.name AS reviewed_by_name,
         reviewer.email AS reviewed_by_email,
         ir.reviewed_at,
         ir.created_at,
         ir.updated_at
  FROM issue_reports ir
  INNER JOIN users reporter ON reporter.id = ir.reporter_user_id
  LEFT JOIN users reviewer ON reviewer.id = ir.reviewed_by_user_id
`

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  return String(value ?? '')
}

function toNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function normalizeCategory(value: unknown): IssueCategory {
  return ISSUE_CATEGORIES.includes(value as IssueCategory) ? (value as IssueCategory) : 'bug'
}

function normalizeStatus(value: unknown): IssueStatus {
  return ISSUE_STATUSES.includes(value as IssueStatus) ? (value as IssueStatus) : 'open'
}

function mapIssueRow(row: Record<string, unknown>): IssueReport {
  return {
    id: Number(row.id),
    reporter_user_id: Number(row.reporter_user_id),
    reporter_name: typeof row.reporter_name === 'string' ? row.reporter_name : null,
    reporter_email: String(row.reporter_email ?? ''),
    category: normalizeCategory(row.category),
    title: String(row.title ?? ''),
    description: String(row.description ?? ''),
    page_path: typeof row.page_path === 'string' ? row.page_path : null,
    status: normalizeStatus(row.status),
    admin_note: typeof row.admin_note === 'string' ? row.admin_note : null,
    reviewed_by_user_id: row.reviewed_by_user_id !== null && row.reviewed_by_user_id !== undefined
      ? Number(row.reviewed_by_user_id)
      : null,
    reviewed_by_name: typeof row.reviewed_by_name === 'string' ? row.reviewed_by_name : null,
    reviewed_by_email: typeof row.reviewed_by_email === 'string' ? row.reviewed_by_email : null,
    reviewed_at: toNullableIsoString(row.reviewed_at),
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at)
  }
}

function escapeLikePattern(term: string): string {
  return term.replace(/[!%_]/g, match => `!${match}`)
}

function clampLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return DEFAULT_LIMIT
  return Math.max(1, Math.min(MAX_LIMIT, Math.trunc(value)))
}

function clampOffset(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 0
  return Math.max(0, Math.trunc(value))
}

/**
 * Persistence repository for internal issue reports across SQLite and PostgreSQL.
 */
export function createIssueRepository(db: DatabaseClient): IssueRepository {
  return {
    async create({ reporterUserId, category, title, description, pagePath, nowIso }) {
      const result = await db.run(
        `INSERT INTO issue_reports (
           reporter_user_id, category, title, description, page_path, status, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)`,
        [reporterUserId, category, title, description, pagePath, nowIso, nowIso]
      )
      return Number(result.lastID)
    },

    async findById(id) {
      const row = await db.get<Record<string, unknown> | undefined>(
        `${SELECT_ISSUE_SQL} WHERE ir.id = ?`,
        [id]
      )
      return row ? mapIssueRow(row) : null
    },

    async list(filter: IssueListFilter = {}) {
      const conditions: string[] = []
      const params: unknown[] = []

      if (filter.reporterUserId !== undefined) {
        conditions.push('ir.reporter_user_id = ?')
        params.push(filter.reporterUserId)
      }
      if (filter.status) {
        conditions.push('ir.status = ?')
        params.push(filter.status)
      }
      if (filter.category) {
        conditions.push('ir.category = ?')
        params.push(filter.category)
      }
      const normalizedSearch = filter.search?.trim().toLowerCase()
      if (normalizedSearch) {
        const pattern = `%${escapeLikePattern(normalizedSearch)}%`
        conditions.push(
          `(lower(ir.title) LIKE ? ESCAPE '!'
            OR lower(ir.description) LIKE ? ESCAPE '!'
            OR lower(COALESCE(ir.page_path, '')) LIKE ? ESCAPE '!'
            OR lower(COALESCE(reporter.name, '')) LIKE ? ESCAPE '!'
            OR lower(reporter.email) LIKE ? ESCAPE '!')`
        )
        params.push(pattern, pattern, pattern, pattern, pattern)
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
      const limit = clampLimit(filter.limit)
      const offset = clampOffset(filter.offset)
      params.push(limit, offset)

      const rows = await db.all<Record<string, unknown>>(
        `${SELECT_ISSUE_SQL}
         ${whereClause}
         ORDER BY ir.created_at DESC, ir.id DESC
         LIMIT ? OFFSET ?`,
        params
      )
      return rows.map(mapIssueRow)
    },

    async updateReview(id, patch) {
      const sets: string[] = []
      const params: unknown[] = []

      if (patch.status !== undefined) {
        sets.push('status = ?')
        params.push(patch.status)
      }
      if (patch.hasAdminNote) {
        sets.push('admin_note = ?')
        params.push(patch.adminNote ?? null)
      }
      sets.push('reviewed_by_user_id = ?', 'reviewed_at = ?', 'updated_at = ?')
      params.push(patch.reviewedByUserId, patch.reviewedAt, patch.updatedAt, id)

      const result = await db.run(
        `UPDATE issue_reports SET ${sets.join(', ')} WHERE id = ?`,
        params
      )
      return Boolean(result.changes)
    }
  }
}

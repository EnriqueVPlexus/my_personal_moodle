import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { requireAdmin } from '../../../lib/http/auth'
import { openDb } from '../../../lib/persistence'
import { createAuditService } from '../../../lib/domains/audit'
import { methodNotAllowed } from '../../../lib/http/methods'
import { auditLogsQuerySchema, parseOrRespond } from '../../../lib/validation'

/**
 * Replaces the (potentially 50k chars) `previous_content` of an entry's details with a marker,
 * so the list stays light. Admins fetch it with `?include_previous_content=true`.
 */
function omitPreviousContent<T extends { details: string | null }>(row: T): T {
  if (!row.details || !row.details.includes('"previous_content"')) return row
  try {
    const parsed: unknown = JSON.parse(row.details)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return row
    const { previous_content: previous, ...rest } = parsed as Record<string, unknown>
    if (typeof previous !== 'string') return row
    return { ...row, details: JSON.stringify({ ...rest, previous_content_omitted: true }) }
  } catch {
    return row
  }
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()

  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  if (!(await requireAdmin(req, res, db))) return

  const query = parseOrRespond(auditLogsQuerySchema, req.query, res)
  if (!query) return

  const rows = await createAuditService(db).list({
    limit: query.limit + 1,
    offset: query.offset,
    from: query.from,
    to: query.to
  })

  const hasMore = rows.length > query.limit
  res.setHeader('X-Has-More', hasMore ? 'true' : 'false')

  const page = hasMore ? rows.slice(0, query.limit) : rows
  return res.status(200).json(query.include_previous_content ? page : page.map(omitPreviousContent))
}

export default withApiErrors(handler)

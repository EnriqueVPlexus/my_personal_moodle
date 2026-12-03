import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { requireAdmin } from '../../../lib/http/auth'
import { openDb } from '../../../lib/persistence'
import { createAuditService } from '../../../lib/domains/audit'
import { methodNotAllowed } from '../../../lib/http/methods'
import { auditLogsQuerySchema, parseOrRespond } from '../../../lib/validation'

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

  return res.status(200).json(hasMore ? rows.slice(0, query.limit) : rows)
}

export default withApiErrors(handler)

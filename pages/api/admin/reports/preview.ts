import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../lib/container'
import { DEFAULT_REPORT_PAGE_SIZE, type ReportActorContext } from '../../../../lib/domains/reports'
import { getMentorScope, requireMentorOrAdmin } from '../../../../lib/http/auth'
import { withApiErrors } from '../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../lib/http/methods'
import { openDb } from '../../../../lib/persistence'
import { parseOrRespond } from '../../../../lib/validation/http'
import { reportPreviewQuerySchema, toReportFilters } from '../../../../lib/validation/reports'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  const query = parseOrRespond(reportPreviewQuerySchema, req.query, res)
  if (!query) return

  const db = await openDb()
  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const actorContext: ReportActorContext =
    actor.role === 'mentor'
      ? {
          userId: actor.id,
          role: 'mentor',
          email: actor.email,
          name: actor.name,
          mentorScope: await getMentorScope(actor.id, db)
        }
      : {
          userId: actor.id,
          role: 'admin',
          email: actor.email,
          name: actor.name
        }

  const result = await createServices(db).reports.generateReport(actorContext, toReportFilters(query))
  const pageSize = query.pageSize ?? DEFAULT_REPORT_PAGE_SIZE
  const totalPages = Math.max(1, Math.ceil(result.total_rows / pageSize))
  const page = Math.min(query.page ?? 1, totalPages)
  const offset = (page - 1) * pageSize
  const pagedRows = result.rows.slice(offset, offset + pageSize)

  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).json({
    ...result,
    page,
    page_size: pageSize,
    total_pages: totalPages,
    rows: pagedRows
  })
}

export default withApiErrors(handler)

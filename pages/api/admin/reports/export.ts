import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../lib/container'
import type { ReportActorContext } from '../../../../lib/domains/reports'
import { writeAuditLog } from '../../../../lib/http/audit'
import { getMentorScope, requireMentorOrAdmin } from '../../../../lib/http/auth'
import { withApiErrors } from '../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../lib/http/methods'
import { openDb } from '../../../../lib/persistence'
import { parseOrRespond } from '../../../../lib/validation/http'
import { reportExportQuerySchema, toReportFilters } from '../../../../lib/validation/reports'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  const query = parseOrRespond(reportExportQuerySchema, req.query, res)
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

  const filters = toReportFilters(query)
  const exported = await createServices(db).reports.exportReport(actorContext, filters, query.format)

  await writeAuditLog({
    db,
    req,
    user: actor,
    action: 'report.export',
    entityType: 'report',
    entityId: exported.reportType,
    details: {
      report_type: exported.reportType,
      format: query.format,
      scope: actor.role,
      total_rows: exported.totalRows,
      filename: exported.filename,
      filters: {
        roadmap_ids: filters.roadmapIds,
        course_ids: filters.courseIds,
        group_ids: filters.groupIds,
        user_ids: filters.userIds,
        mentor_ids: filters.mentorIds,
        statuses: filters.statuses,
        roles: filters.roles,
        account_status: filters.accountStatus !== 'all' ? filters.accountStatus : undefined,
        mandatory_only: filters.mandatoryOnly || undefined,
        evaluation_kind: filters.evaluationKind !== 'all' ? filters.evaluationKind : undefined,
        date_from: filters.dateFrom,
        date_to: filters.dateTo,
        search: filters.search
      }
    }
  })

  res.setHeader('Content-Type', exported.contentType)
  res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`)
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Report-Total-Rows', String(exported.totalRows))

  return res.status(200).end(exported.body)
}

export default withApiErrors(handler)

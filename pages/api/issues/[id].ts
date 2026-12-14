import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../lib/container'
import { writeAuditLog } from '../../../lib/http/audit'
import { requireAdmin } from '../../../lib/http/auth'
import { withApiErrors } from '../../../lib/http/errors'
import { methodNotAllowed } from '../../../lib/http/methods'
import { openDb } from '../../../lib/persistence'
import { parseOrRespond } from '../../../lib/validation/http'
import { issueIdQuerySchema, updateIssueBodySchema } from '../../../lib/validation/issues'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PATCH') {
    return methodNotAllowed(res, 'PATCH')
  }

  const db = await openDb()
  const actor = await requireAdmin(req, res, db)
  if (!actor) return

  const params = parseOrRespond(issueIdQuerySchema, req.query, res)
  if (!params) return

  const body = parseOrRespond(updateIssueBodySchema, req.body, res)
  if (!body) return

  const { issues } = createServices(db)
  const existing = await issues.getIssueById(params.id)
  if (!existing) {
    return res.status(404).json({ error: 'Incidencia no encontrada.' })
  }

  const updated = await issues.updateIssue(params.id, {
    status: body.status,
    adminNote: body.admin_note,
    reviewedByUserId: actor.id
  })
  if (!updated) {
    return res.status(404).json({ error: 'Incidencia no encontrada.' })
  }

  await writeAuditLog({
    db,
    req,
    user: actor,
    action: 'issue.update',
    entityType: 'issue',
    entityId: updated.id,
    details: {
      title: updated.title,
      previous_status: existing.status,
      status: updated.status,
      admin_note: updated.admin_note
    }
  })

  return res.status(200).json(updated)
}

export default withApiErrors(handler)

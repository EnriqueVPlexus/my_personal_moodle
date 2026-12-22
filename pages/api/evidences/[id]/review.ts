import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../../lib/http/errors'
import { createServices } from '../../../../lib/container'
import { mentorScopeAllows } from '../../../../lib/domains/auth'
import { writeAuditLog } from '../../../../lib/http/audit'
import { getMentorScope, requireMentorOrAdmin } from '../../../../lib/http/auth'
import { openDb } from '../../../../lib/persistence'
import { evidenceReviewQuerySchema, reviewEvidenceBodySchema } from '../../../../lib/validation/evidences'
import { parseOrRespond } from '../../../../lib/validation/http'
import { methodNotAllowed } from '../../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'PUT') {
    return methodNotAllowed(res, 'PUT')
  }

  const db = await openDb()
  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const params = parseOrRespond(evidenceReviewQuerySchema, req.query, res)
  if (!params) return
  const evidenceId = params.id

  const body = parseOrRespond(reviewEvidenceBodySchema, req.body, res)
  if (!body) return

  const services = createServices(db)
  if (actor.role === 'mentor') {
    const ownership = await services.progress.findEvidenceOwnership(evidenceId)
    if (!ownership) {
      return res.status(404).json({ error: 'Evidencia no encontrada' })
    }
    if (ownership.evidence.user_id === actor.id) {
      return res.status(403).json({ error: 'No puedes revisar tus propias entregas.' })
    }
    const scope = await getMentorScope(actor.id, db)
    if (!mentorScopeAllows(scope, ownership.evidence.user_id, ownership.roadmapId)) {
      return res.status(403).json({ error: 'No tienes permisos para revisar esta evidencia.' })
    }
  }

  const reviewed = await services.progress.reviewEvidence(evidenceId, actor.id, {
    reviewStatus: body.review_status,
    adminComment: body.admin_comment
  })

  if (!reviewed) {
    return res.status(404).json({ error: 'Evidencia no encontrada' })
  }
  const { previous, updated } = reviewed

  await writeAuditLog({
    db,
    req,
    user: actor,
    action: 'evidence.review',
    entityType: 'evidence',
    entityId: evidenceId,
    details: {
      user_id: updated.user_id,
      module_id: updated.module_id,
      previous_review_status: previous?.review_status ?? null,
      review_status: updated.review_status,
      admin_comment: updated.admin_comment ?? null
    }
  })

  return res.status(200).json(updated)
}

export default withApiErrors(handler)

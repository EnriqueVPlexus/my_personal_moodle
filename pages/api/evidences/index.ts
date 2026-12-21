import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { createServices } from '../../../lib/container'
import { getMentorScope, requireMentorOrAdmin } from '../../../lib/http/auth'
import { openDb } from '../../../lib/persistence'
import { evidenceListQuerySchema } from '../../../lib/validation/evidences'
import { parseOrRespond } from '../../../lib/validation/http'
import { methodNotAllowed } from '../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()

  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const query = parseOrRespond(evidenceListQuerySchema, req.query, res)
  if (!query) return

  const mentorScope = actor.role === 'mentor' ? await getMentorScope(actor.id, db) : null

  const evidences = await createServices(db).progress.listEvidences({
    userId: query.user_id ?? null,
    moduleId: query.module_id ?? null,
    roadmapId: query.roadmap_id ?? null,
    status: query.status ?? null,
    allowedUserIds: mentorScope ? mentorScope.studentIds : null,
    allowedRoadmapIds: mentorScope ? mentorScope.pairRoadmapIds : null,
    pairScopeMentorId: mentorScope ? actor.id : null
  })

  return res.status(200).json(evidences)
}

export default withApiErrors(handler)

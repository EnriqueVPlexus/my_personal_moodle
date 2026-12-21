import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../../../lib/http/errors'
import { createServices } from '../../../../../lib/container'
import { getMentorScope, requireMentorOrAdmin } from '../../../../../lib/http/auth'
import { openDb } from '../../../../../lib/persistence'
import { parseOrRespond } from '../../../../../lib/validation/http'
import { userIdQuerySchema } from '../../../../../lib/validation/users'
import { methodNotAllowed } from '../../../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()

  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const params = parseOrRespond(userIdQuerySchema, req.query, res)
  if (!params) return
  const userId = params.id

  let allowedRoadmapIds: number[] | null = null
  let pairScopeMentorId: number | null = null
  if (actor.role === 'mentor') {
    const scope = await getMentorScope(actor.id, db)
    if (!scope.studentIds.includes(userId)) {
      return res.status(403).json({ error: 'No tienes permisos para consultar la actividad de este alumno.' })
    }
    allowedRoadmapIds = scope.roadmapIdsByStudent[userId] ?? []
    pairScopeMentorId = actor.id
  }

  const detail = await createServices(db).admin.getUserActivityDetail(userId, { allowedRoadmapIds, pairScopeMentorId })
  if (!detail) {
    return res.status(404).json({ error: 'Usuario no encontrado.' })
  }

  return res.status(200).json(detail)
}

export default withApiErrors(handler)

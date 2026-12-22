import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { createServices } from '../../../lib/container'
import { getMentorScope, requireMentorOrAdmin } from '../../../lib/http/auth'
import { openDb } from '../../../lib/persistence'
import { methodNotAllowed } from '../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()

  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const adminService = createServices(db).admin
  if (actor.role === 'mentor') {
    const scope = await getMentorScope(actor.id, db)
    return res.status(200).json(await adminService.listUserActivity({
      allowedRoles: ['user', 'mentor'],
      allowedUserIds: scope.studentIds,
      allowedRoadmapIds: scope.pairRoadmapIds,
      pairScopeMentorId: actor.id
    }))
  }

  return res.status(200).json(await adminService.listUserActivity({
    allowedRoles: ['mentor', 'user']
  }))
}

export default withApiErrors(handler)

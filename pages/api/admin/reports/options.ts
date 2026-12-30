import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../lib/container'
import type { ReportActorContext } from '../../../../lib/domains/reports'
import { getMentorScope, requireMentorOrAdmin } from '../../../../lib/http/auth'
import { withApiErrors } from '../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../lib/http/methods'
import { openDb } from '../../../../lib/persistence'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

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

  const options = await createServices(db).reports.getFilterOptions(actorContext)
  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).json(options)
}

export default withApiErrors(handler)

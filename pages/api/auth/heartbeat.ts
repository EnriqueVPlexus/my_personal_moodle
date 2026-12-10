import type { NextApiRequest, NextApiResponse } from 'next'
import { createAuthService } from '../../../lib/domains/auth'
import { requireSameOrigin, requireUser } from '../../../lib/http/auth'
import { withApiErrors } from '../../../lib/http/errors'
import { methodNotAllowed } from '../../../lib/http/methods'
import { openDb } from '../../../lib/persistence'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return methodNotAllowed(res, 'POST')
  }

  if (!requireSameOrigin(req, res)) return

  const db = await openDb()
  const user = await requireUser(req, res, db)
  if (!user) return

  await createAuthService(db).recordHeartbeat(user.id)
  return res.status(200).json({ ok: true })
}

export default withApiErrors(handler)

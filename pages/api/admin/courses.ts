import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../lib/container'
import { requireAdmin } from '../../../lib/http/auth'
import { withApiErrors } from '../../../lib/http/errors'
import { methodNotAllowed } from '../../../lib/http/methods'
import { openDb } from '../../../lib/persistence'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  const db = await openDb()
  const actor = await requireAdmin(req, res, db)
  if (!actor) return

  const { courses } = createServices(db)
  const items = await courses.listCoursesForAdmin()
  return res.status(200).json(items)
}

export default withApiErrors(handler)

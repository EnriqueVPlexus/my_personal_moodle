import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../lib/container'
import { writeAuditLog } from '../../../lib/http/audit'
import { requireUser } from '../../../lib/http/auth'
import { withApiErrors } from '../../../lib/http/errors'
import { methodNotAllowed } from '../../../lib/http/methods'
import { openDb } from '../../../lib/persistence'
import { parseOrRespond } from '../../../lib/validation/http'
import { createIssueBodySchema, issueListQuerySchema } from '../../../lib/validation/issues'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return methodNotAllowed(res, 'GET, POST')
  }

  const db = await openDb()
  const actor = await requireUser(req, res, db)
  if (!actor) return

  const { issues } = createServices(db)

  if (req.method === 'GET') {
    const query = parseOrRespond(issueListQuerySchema, req.query, res)
    if (!query) return

    const reporterUserId = actor.role === 'admin' && !query.mine ? undefined : actor.id
    const items = await issues.listIssues({
      reporterUserId,
      status: query.status,
      category: query.category,
      search: query.search,
      limit: query.limit,
      offset: query.offset
    })
    return res.status(200).json(items)
  }

  const body = parseOrRespond(createIssueBodySchema, req.body, res)
  if (!body) return

  const created = await issues.createIssue({
    reporterUserId: actor.id,
    category: body.category,
    title: body.title,
    description: body.description,
    pagePath: body.page_path
  })

  await writeAuditLog({
    db,
    req,
    user: actor,
    action: 'issue.create',
    entityType: 'issue',
    entityId: created.id,
    details: {
      title: created.title,
      category: created.category,
      page_path: created.page_path
    }
  })

  return res.status(201).json(created)
}

export default withApiErrors(handler)

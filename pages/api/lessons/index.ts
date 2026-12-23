import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { createServices } from '../../../lib/container'
import { writeAuditLog } from '../../../lib/http/audit'
import { getRoadmapReadScope, requireMentorOrAdmin, requireRoadmapManager } from '../../../lib/http/auth'
import { openDb } from '../../../lib/persistence'
import { createLessonBodySchema, lessonListQuerySchema } from '../../../lib/validation/lessons'
import { parseOrRespond } from '../../../lib/validation/http'
import { describeLessonContentChange } from '../../../lib/domains/content/lessonContent'
import { methodNotAllowed } from '../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()
  const { content } = createServices(db)

  if (req.method === 'GET') {
    const query = parseOrRespond(lessonListQuerySchema, req.query, res)
    if (!query) return
    const scope = await getRoadmapReadScope(req, res, db)
    if (!scope) return

    return res.status(200).json(await content.listLessons(scope, query.module_id))
  }

  if (req.method === 'POST') {
    const actor = await requireMentorOrAdmin(req, res, db)
    if (!actor) return
    const body = parseOrRespond(createLessonBodySchema, req.body, res)
    if (!body) return
    if (actor.role === 'mentor') {
      const roadmapId = await content.findModuleRoadmapId(body.module_id)
      if (roadmapId === null) return res.status(404).json({ error: 'Módulo no encontrado.' })
      if (!requireRoadmapManager(actor, roadmapId, res)) return
    }
    const { title, module_id, description, content: lessonContent } = body

    const created = await content.createLesson({
      module_id,
      title,
      ...(description !== undefined ? { description: description || null } : {}),
      ...(lessonContent !== undefined ? { content: lessonContent || null } : {})
    })
    await writeAuditLog({
      db,
      req,
      user: actor,
      action: 'lesson.create',
      entityType: 'lesson',
      entityId: created.id,
      details: { title, module_id }
    })
    const contentChange = describeLessonContentChange(null, lessonContent)
    if (contentChange) {
      await writeAuditLog({
        db,
        req,
        user: actor,
        action: 'lesson.content_update',
        entityType: 'lesson',
        entityId: created.id,
        details: { title, module_id, ...contentChange, previous_content: null }
      })
    }
    return res.status(201).json(created.lesson)
  }

  methodNotAllowed(res, 'GET, POST')
}

export default withApiErrors(handler)

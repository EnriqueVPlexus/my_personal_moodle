import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { createServices } from '../../../lib/container'
import { writeAuditLog } from '../../../lib/http/audit'
import { getRoadmapReadScope, requireMentorOrAdmin, requireRoadmapManager } from '../../../lib/http/auth'
import { openDb } from '../../../lib/persistence'
import { parseOrRespond } from '../../../lib/validation/http'
import { lessonIdQuerySchema, updateLessonBodySchema } from '../../../lib/validation/lessons'
import { describeLessonContentChange } from '../../../lib/domains/content/lessonContent'
import { methodNotAllowed } from '../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()
  const { content } = createServices(db)

  if (req.method !== 'GET' && req.method !== 'PUT' && req.method !== 'DELETE') {
    return methodNotAllowed(res, 'GET, PUT, DELETE')
  }

  const params = parseOrRespond(lessonIdQuerySchema, req.query, res)
  if (!params) return
  const { id } = params

  if (req.method === 'GET') {
    const scope = await getRoadmapReadScope(req, res, db)
    if (!scope) return
    const lesson = await content.getLesson(scope, id)
    if (!lesson) return res.status(404).json({ error: 'No encontrado.' })
    return res.status(200).json(lesson)
  }

  if (req.method === 'PUT') {
    const actor = await requireMentorOrAdmin(req, res, db)
    if (!actor) return
    const body = parseOrRespond(updateLessonBodySchema, req.body, res)
    if (!body) return
    if (actor.role === 'mentor') {
      const roadmapId = await content.findLessonRoadmapId(id)
      if (roadmapId === null) return res.status(404).json({ error: 'Lección no encontrada.' })
      if (!requireRoadmapManager(actor, roadmapId, res)) return
    }
    const { title, description, content: lessonContent } = body
    const completed = body.completed ?? false

    const updated = await content.updateLesson(id, {
      title,
      completed,
      ...(description !== undefined ? { description: description || null } : {}),
      ...(lessonContent !== undefined ? { content: lessonContent || null } : {})
    })
    if (!updated) return res.status(404).json({ error: 'Lección no encontrada.' })

    await writeAuditLog({
      db,
      req,
      user: actor,
      action: 'lesson.update',
      entityType: 'lesson',
      entityId: String(id),
      details: {
        title,
        completed,
        description_changed:
          description !== undefined && (description || null) !== (updated.previous.description || null)
      }
    })
    // Study material changes get their own entry, with the previous Markdown so it is recoverable.
    const contentChange =
      lessonContent === undefined ? null : describeLessonContentChange(updated.previous.content, lessonContent)
    if (contentChange) {
      await writeAuditLog({
        db,
        req,
        user: actor,
        action: 'lesson.content_update',
        entityType: 'lesson',
        entityId: String(id),
        details: {
          title,
          module_id: updated.previous.module_id ?? null,
          ...contentChange,
          previous_content: updated.previous.content || null
        }
      })
    }
    return res.status(200).json(updated.lesson)
  }

  if (req.method === 'DELETE') {
    const actor = await requireMentorOrAdmin(req, res, db)
    if (!actor) return
    if (actor.role === 'mentor') {
      const roadmapId = await content.findLessonRoadmapId(id)
      if (roadmapId === null) return res.status(404).json({ error: 'Lección no encontrada.' })
      if (!requireRoadmapManager(actor, roadmapId, res)) return
    }

    const lesson = await content.deleteLesson(id)
    if (!lesson) return res.status(404).json({ error: 'Lección no encontrada.' })

    await writeAuditLog({
      db,
      req,
      user: actor,
      action: 'lesson.delete',
      entityType: 'lesson',
      entityId: String(id),
      details: {
        title: lesson?.title || null,
        module_id: lesson?.module_id || null,
        chars: (lesson.content ?? '').trim().length,
        previous_content: lesson.content?.trim() ? lesson.content : null
      }
    })
    return res.status(204).end()
  }
}

export default withApiErrors(handler)

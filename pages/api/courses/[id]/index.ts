import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../lib/container'
import { CourseAccessWindowError, CourseValidationError } from '../../../../lib/domains/courses'
import { writeAuditLog } from '../../../../lib/http/audit'
import { requireAdmin, requireUser } from '../../../../lib/http/auth'
import { withApiErrors } from '../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../lib/http/methods'
import { openDb } from '../../../../lib/persistence'
import { courseIdQuerySchema, updateCourseBodySchema } from '../../../../lib/validation/courses'
import { parseOrRespond } from '../../../../lib/validation/http'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PATCH' && req.method !== 'DELETE') {
    return methodNotAllowed(res, 'GET, PATCH, DELETE')
  }

  const db = await openDb()
  const { courses } = createServices(db)

  if (req.method === 'GET') {
    const actor = await requireUser(req, res, db)
    if (!actor) return

    const params = parseOrRespond(courseIdQuerySchema, req.query, res)
    if (!params) return

    try {
      const course = await courses.getCourseForUser(params.id, actor.id, { isAdmin: actor.role === 'admin' })
      if (!course) {
        return res.status(404).json({ error: 'Curso no encontrado.' })
      }
      return res.status(200).json(course)
    } catch (error) {
      if (error instanceof CourseAccessWindowError) {
        return res.status(403).json({ error: error.message })
      }
      throw error
    }
  }

  const actor = await requireAdmin(req, res, db)
  if (!actor) return

  const params = parseOrRespond(courseIdQuerySchema, req.query, res)
  if (!params) return

  if (req.method === 'PATCH') {
    const body = parseOrRespond(updateCourseBodySchema, req.body, res)
    if (!body) return

    let updated
    try {
      updated = await courses.updateCourse(params.id, {
        title: body.title,
        description: body.description,
        category: body.category,
        estimatedMinutes: body.estimated_minutes,
        isMandatory: body.is_mandatory,
        isPublished: body.is_published,
        visibility: body.visibility,
        startsAt: body.starts_at,
        expiresAt: body.expires_at,
        assignedUserIds: body.assigned_user_ids,
        assignedUserAccess: body.assigned_user_access
      })
    } catch (error) {
      if (error instanceof CourseValidationError) {
        return res.status(400).json({ error: error.message })
      }
      throw error
    }
    if (!updated) {
      return res.status(404).json({ error: 'Curso no encontrado.' })
    }

    const timedAssignedUsers = (updated.assigned_user_access ?? []).filter((entry) => entry.starts_at || entry.expires_at)
    await writeAuditLog({
      db,
      req,
      user: actor,
      action: 'course.update',
      entityType: 'course',
      entityId: updated.id,
      details: {
        title: updated.title,
        category: updated.category,
        visibility: updated.visibility,
        is_mandatory: updated.is_mandatory,
        is_published: updated.is_published,
        ...(updated.starts_at ? { starts_at: updated.starts_at } : {}),
        ...(updated.expires_at ? { expires_at: updated.expires_at } : {}),
        assigned_user_ids: updated.assigned_user_ids,
        ...(timedAssignedUsers.length > 0 ? { assigned_user_access: timedAssignedUsers } : {})
      }
    })

    return res.status(200).json(updated)
  }

  const deleted = await courses.deleteCourse(params.id)
  if (!deleted) {
    return res.status(404).json({ error: 'Curso no encontrado.' })
  }

  await writeAuditLog({
    db,
    req,
    user: actor,
    action: 'course.delete',
    entityType: 'course',
    entityId: deleted.id,
    details: {
      title: deleted.title,
      category: deleted.category,
      scorm_version: deleted.scorm_version
    }
  })

  return res.status(204).end()
}

export default withApiErrors(handler)

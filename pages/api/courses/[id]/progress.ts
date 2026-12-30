import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../lib/container'
import { CourseAccessWindowError } from '../../../../lib/domains/courses'
import { requireUser } from '../../../../lib/http/auth'
import { withApiErrors } from '../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../lib/http/methods'
import { openDb } from '../../../../lib/persistence'
import { courseIdQuerySchema, saveCourseProgressBodySchema } from '../../../../lib/validation/courses'
import { parseOrRespond } from '../../../../lib/validation/http'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') {
    return methodNotAllowed(res, 'GET, PUT')
  }

  const db = await openDb()
  const actor = await requireUser(req, res, db)
  if (!actor) return

  const params = parseOrRespond(courseIdQuerySchema, req.query, res)
  if (!params) return

  const { courses } = createServices(db)
  const isAdmin = actor.role === 'admin'

  if (req.method === 'GET') {
    try {
      const progress = await courses.getUserProgress(params.id, actor.id, { isAdmin })
      if (progress === null) {
        const exists = await courses.hasCourseAccess(params.id, actor.id, { isAdmin })
        if (!exists) return res.status(404).json({ error: 'Curso no encontrado.' })
      }
      return res.status(200).json({ progress })
    } catch (error) {
      if (error instanceof CourseAccessWindowError) {
        return res.status(403).json({ error: error.message })
      }
      throw error
    }
  }

  const body = parseOrRespond(saveCourseProgressBodySchema, req.body, res)
  if (!body) return

  let saved
  try {
    saved = await courses.saveUserProgress(
      params.id,
      actor.id,
      {
        status: body.status,
        completionPercent: body.completion_percent,
        scoreRaw: body.score_raw,
        scoreMin: body.score_min,
        scoreMax: body.score_max,
        scoreScaled: body.score_scaled,
        lessonLocation: body.lesson_location,
        suspendData: body.suspend_data,
        cmiData: body.cmi_data,
        sessionTimeSeconds: body.session_time_seconds,
        totalTimeSeconds: body.total_time_seconds
      },
      { isAdmin }
    )
  } catch (error) {
    if (error instanceof CourseAccessWindowError) {
      return res.status(403).json({ error: error.message })
    }
    throw error
  }

  if (!saved) {
    return res.status(404).json({ error: 'Curso no encontrado.' })
  }
  return res.status(200).json({ progress: saved })
}

export default withApiErrors(handler)

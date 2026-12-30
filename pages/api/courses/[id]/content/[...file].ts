import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../../lib/container'
import { CourseAccessWindowError } from '../../../../../lib/domains/courses'
import { requireUser } from '../../../../../lib/http/auth'
import { withApiErrors } from '../../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../../lib/http/methods'
import { resolveScormMimeType, SCORM_CONTENT_CSP } from '../../../../../lib/http/scormHeaders'
import { openDb } from '../../../../../lib/persistence'
import { courseContentQuerySchema } from '../../../../../lib/validation/courses'
import { parseOrRespond } from '../../../../../lib/validation/http'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    return methodNotAllowed(res, 'GET')
  }

  const db = await openDb()
  const actor = await requireUser(req, res, db)
  if (!actor) return

  const params = parseOrRespond(courseContentQuerySchema, req.query, res)
  if (!params) return

  const { courses } = createServices(db)
  let course
  try {
    course = await courses.getCourseForUser(params.id, actor.id, { isAdmin: actor.role === 'admin' })
  } catch (error) {
    if (error instanceof CourseAccessWindowError) {
      return res.status(403).json({ error: error.message })
    }
    throw error
  }
  if (!course) {
    return res.status(404).json({ error: 'Archivo o curso no encontrado.' })
  }

  const contentFile = await courses.readContentFile(course, params.file)
  if (!contentFile) {
    return res.status(404).json({ error: 'Archivo o curso no encontrado.' })
  }

  res.setHeader('Content-Type', resolveScormMimeType(contentFile.resolvedPath))
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  res.setHeader('Content-Security-Policy', SCORM_CONTENT_CSP)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'private, max-age=300')

  return res.status(200).end(contentFile.buffer)
}

export default withApiErrors(handler)

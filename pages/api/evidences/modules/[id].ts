import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../../lib/http/errors'
import { createServices } from '../../../../lib/container'
import { getRoadmapReadScope, requireUser } from '../../../../lib/http/auth'
import { openDb } from '../../../../lib/persistence'
import { evidenceModuleQuerySchema, saveEvidenceBodySchema } from '../../../../lib/validation/evidences'
import { parseOrRespond } from '../../../../lib/validation/http'
import { methodNotAllowed } from '../../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()
  const params = parseOrRespond(evidenceModuleQuerySchema, req.query, res)
  if (!params) return
  const moduleId = params.id
  const { progress } = createServices(db)

  // The scope loader writes its own 401 when the scope cannot be resolved; remember
  // it so the handler does not add a second (404) response on top of it.
  let scopeRejected = false
  const loadScope = async () => {
    const scope = await getRoadmapReadScope(req, res, db)
    if (!scope) scopeRejected = true
    return scope
  }

  if (req.method === 'GET') {
    const scope = await getRoadmapReadScope(req, res, db)
    if (!scope) return
    if (!scope.user) return res.status(401).json({ error: 'Debes iniciar sesión.' })

    const result = await progress.getModuleEvidence(scope, scope.user.id, moduleId)
    if (!result) return res.status(404).json({ error: 'No encontrado.' })

    return res.status(200).json(result)
  }

  if (req.method === 'PUT') {
    const user = await requireUser(req, res, db)
    if (!user) return

    const body = parseOrRespond(saveEvidenceBodySchema, req.body, res)
    if (!body) return

    const result = await progress.saveModuleEvidence(user.id, moduleId, body, loadScope, user)
    if (scopeRejected) return
    if (!result) return res.status(404).json({ error: 'No encontrado.' })
    if ('forbidden' in result) {
      return res.status(403).json({ error: 'No estás matriculado como alumno en este roadmap.' })
    }
    if ('locked' in result) {
      return res.status(409).json({ error: 'No puedes modificar una entrega ya aprobada.' })
    }

    return res.status(200).json(result)
  }

  if (req.method === 'DELETE') {
    const user = await requireUser(req, res, db)
    if (!user) return

    const outcome = await progress.deleteModuleEvidence(user.id, moduleId, loadScope, user)
    if (scopeRejected) return
    if (outcome === 'forbidden') {
      return res.status(403).json({ error: 'No estás matriculado como alumno en este roadmap.' })
    }
    if (outcome === 'approved') {
      return res.status(409).json({ error: 'No puedes eliminar una entrega ya aprobada.' })
    }
    if (!outcome) return res.status(404).json({ error: 'No encontrado.' })
    return res.status(204).end()
  }

  return methodNotAllowed(res, 'GET, PUT, DELETE')
}

export default withApiErrors(handler)

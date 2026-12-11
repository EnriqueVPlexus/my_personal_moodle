import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../../../lib/http/errors'
import { createServices } from '../../../../../lib/container'
import { writeAuditLog } from '../../../../../lib/http/audit'
import { requireMentorOrAdmin, requireRoadmapManager } from '../../../../../lib/http/auth'
import { openDb } from '../../../../../lib/persistence'
import { parseOrRespond } from '../../../../../lib/validation/http'
import { quizModuleQuerySchema, updateModuleQuizBankBodySchema } from '../../../../../lib/validation/quizzes'
import { methodNotAllowed } from '../../../../../lib/http/methods'

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PUT') {
    return methodNotAllowed(res, 'GET, PUT')
  }

  const db = await openDb()
  const params = parseOrRespond(quizModuleQuerySchema, req.query, res)
  if (!params) return
  const moduleId = params.id

  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const { content, progress } = createServices(db)

  if (req.method === 'GET') {
    const bank = await content.getModuleQuizBank(moduleId)
    if (!bank) return res.status(404).json({ error: 'Módulo no encontrado.' })
    if (actor.role === 'mentor' && !requireRoadmapManager(actor, bank.roadmap_id, res)) return
    return res.status(200).json(bank)
  }

  const body = parseOrRespond(updateModuleQuizBankBodySchema, req.body, res)
  if (!body) return

  if (actor.role === 'mentor') {
    const roadmapId = await content.findModuleRoadmapId(moduleId)
    if (roadmapId === null) return res.status(404).json({ error: 'Módulo no encontrado.' })
    if (!requireRoadmapManager(actor, roadmapId, res)) return
  }

  const updated = await content.updateModuleQuizBank(moduleId, body)
  if (!updated) return res.status(404).json({ error: 'Módulo no encontrado.' })

  const clearedOpenSessions = await progress.resetOpenQuizSessions(moduleId)

  await writeAuditLog({
    db,
    req,
    user: actor,
    action: 'module.update_quiz',
    entityType: 'module',
    entityId: String(moduleId),
    details: {
      title: updated.title,
      roadmap_id: updated.roadmap_id,
      questions_count: updated.questions.length,
      pass_percentage: updated.pass_percentage,
      max_attempts: updated.max_attempts,
      cooldown_minutes: updated.cooldown_minutes,
      cleared_open_sessions: clearedOpenSessions
    }
  })

  return res.status(200).json(updated)
}

export default withApiErrors(handler)

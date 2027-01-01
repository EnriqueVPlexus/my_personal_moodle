import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { createServices } from '../../../lib/container'
import { writeAuditLog } from '../../../lib/http/audit'
import { getMentorScope, requireMentorOrAdmin } from '../../../lib/http/auth'
import { openDb } from '../../../lib/persistence'
import type { UserRuleViolation } from '../../../lib/domains/admin'
import { parseOrRespond } from '../../../lib/validation/http'
import { updateUserBodySchema, userIdQuerySchema } from '../../../lib/validation/users'
import { methodNotAllowed } from '../../../lib/http/methods'

const VIOLATION_MESSAGES: Record<UserRuleViolation, string> = {
  cannot_deactivate_self: 'No puedes desactivar tu propia cuenta.',
  cannot_change_own_role: 'No puedes cambiar tu propio rol de administrador.',
  last_active_admin: 'No se puede modificar ni desactivar al último administrador activo.',
  admin_has_full_access: 'Los administradores siempre tienen acceso a todos los roadmaps.',
  cannot_enroll_in_managed_roadmap: 'Un mentor no puede matricularse como alumno en un roadmap que ya mentoriza.',
  students_require_explicit_access: 'Los alumnos solo pueden acceder a los roadmaps asignados explícitamente.',
  target_not_mentor: 'Esta operación solo se puede aplicar a usuarios con rol mentor.',
  unknown_roadmaps: 'Algún roadmap indicado no existe.',
  invalid_students: 'Algún usuario indicado no existe o no puede asignarse como alumno de este mentor.',
  invalid_access_window: 'Alguna ventana de fechas de acceso no es válida.',
  window_exceeds_group_ceiling: 'Las fechas asignadas no pueden superar los límites del grupo base.'
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()

  if (req.method !== 'PATCH') {
    return methodNotAllowed(res, 'PATCH')
  }

  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const params = parseOrRespond(userIdQuerySchema, req.query, res)
  if (!params) return
  const userId = params.id

  const body = parseOrRespond(updateUserBodySchema, req.body, res)
  if (!body) return

  const services = createServices(db)
  let outcome
  if (actor.role === 'mentor') {
    if (body.action !== 'set_roadmap_access') {
      return res.status(403).json({ error: 'Solo los administradores pueden realizar esta operación.' })
    }
    const scope = await getMentorScope(actor.id, db)
    if (!scope.studentIds.includes(userId)) {
      return res.status(403).json({ error: 'No tienes permisos para gestionar a este alumno.' })
    }
    // Pair rule: only roadmaps the mentor is authorized for with this student.
    const studentRoadmapIds = scope.roadmapIdsByStudent[userId] ?? []
    const requestedRoadmapIds = body.roadmap_access
      ? body.roadmap_access.map(entry => entry.roadmap_id)
      : (body.roadmap_ids ?? [])
    if (requestedRoadmapIds.some(id => !studentRoadmapIds.includes(id))) {
      return res.status(403).json({ error: 'Solo puedes matricular o desmatricular a este alumno en los roadmaps que le supervisas.' })
    }
    outcome = await services.admin.updateUser(actor, userId, body, { mentorRoadmapIds: studentRoadmapIds })
  } else {
    outcome = await services.admin.updateUser(actor, userId, body)
  }

  if (outcome.status === 'not_found') return res.status(404).json({ error: 'Usuario no encontrado.' })

  if (outcome.status === 'rejected') {
    const error = VIOLATION_MESSAGES[outcome.violation]
    if (outcome.violation === 'window_exceeds_group_ceiling') {
      return res.status(403).json({ error })
    }
    if (outcome.violation === 'unknown_roadmaps') {
      return res.status(400).json({ error, issues: [{ path: 'roadmap_ids', message: error }] })
    }
    if (outcome.violation === 'invalid_students') {
      return res.status(400).json({ error, issues: [{ path: 'student_ids', message: error }] })
    }
    if (outcome.violation === 'invalid_access_window') {
      return res.status(400).json({ error, issues: [{ path: 'roadmap_access', message: error }] })
    }
    return res.status(400).json({ error })
  }

  await writeAuditLog({
    db,
    req,
    user: actor,
    action: outcome.audit.action,
    entityType: 'user',
    entityId: userId,
    details: outcome.audit.details
  })

  // Same shape for every action: the user with roadmap access fields.
  if (!outcome.user) return res.status(404).json({ error: 'Usuario no encontrado.' })
  return res.status(200).json(outcome.user)
}

export default withApiErrors(handler)

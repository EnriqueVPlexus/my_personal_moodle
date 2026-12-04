import type { NextApiRequest, NextApiResponse } from 'next'
import { withApiErrors } from '../../../lib/http/errors'
import { createServices } from '../../../lib/container'
import { writeAuditLog } from '../../../lib/http/audit'
import { requireAdmin } from '../../../lib/http/auth'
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
  mentor_has_full_access: 'Los mentores siempre tienen acceso de lectura a todos los roadmaps.',
  students_require_explicit_access: 'Los alumnos solo pueden acceder a los roadmaps asignados explícitamente.',
  target_not_mentor: 'Esta operación solo se puede aplicar a usuarios con rol mentor.',
  unknown_roadmaps: 'Algún roadmap indicado no existe.',
  invalid_students: 'Algún alumno indicado no existe o no tiene rol de alumno.'
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = await openDb()

  if (req.method !== 'PATCH') {
    return methodNotAllowed(res, 'PATCH')
  }

  const admin = await requireAdmin(req, res, db)
  if (!admin) return

  const params = parseOrRespond(userIdQuerySchema, req.query, res)
  if (!params) return
  const userId = params.id

  const body = parseOrRespond(updateUserBodySchema, req.body, res)
  if (!body) return

  const outcome = await createServices(db).admin.updateUser(admin, userId, body)

  if (outcome.status === 'not_found') return res.status(404).json({ error: 'Usuario no encontrado.' })

  if (outcome.status === 'rejected') {
    const error = VIOLATION_MESSAGES[outcome.violation]
    if (outcome.violation === 'unknown_roadmaps') {
      return res.status(400).json({ error, issues: [{ path: 'roadmap_ids', message: error }] })
    }
    if (outcome.violation === 'invalid_students') {
      return res.status(400).json({ error, issues: [{ path: 'student_ids', message: error }] })
    }
    return res.status(400).json({ error })
  }

  await writeAuditLog({
    db,
    req,
    user: admin,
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

import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../lib/container'
import { GroupDomainError } from '../../../../lib/domains/groups'
import { writeAuditLog } from '../../../../lib/http/audit'
import { requireMentorOrAdmin } from '../../../../lib/http/auth'
import { withApiErrors } from '../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../lib/http/methods'
import { openDb } from '../../../../lib/persistence'
import { groupIdQuerySchema, updateGroupBodySchema } from '../../../../lib/validation/groups'
import { parseOrRespond } from '../../../../lib/validation/http'

function groupStatusFromError(error: GroupDomainError): number {
  if (error.code === 'FORBIDDEN') return 403
  if (error.code === 'NOT_FOUND') return 404
  if (error.code === 'CONFLICT') return 409
  return 400
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'PATCH' && req.method !== 'DELETE') {
    return methodNotAllowed(res, 'GET, PATCH, DELETE')
  }

  const db = await openDb()
  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const params = parseOrRespond(groupIdQuerySchema, req.query, res)
  if (!params) return

  const groupActor = {
    id: actor.id,
    role: actor.role === 'admin' ? ('admin' as const) : ('mentor' as const)
  }
  const { groups } = createServices(db)

  if (req.method === 'GET') {
    const group = await groups.getGroup(groupActor, params.id)
    if (!group) {
      return res.status(404).json({ error: 'Grupo no encontrado.' })
    }
    return res.status(200).json(group)
  }

  if (req.method === 'PATCH') {
    const body = parseOrRespond(updateGroupBodySchema, req.body, res)
    if (!body) return

    try {
      const updated = await groups.updateGroup(groupActor, params.id, {
        name: body.name,
        description: body.description,
        memberIds: body.member_ids,
        mentorIds: body.mentor_ids,
        roadmapIds: body.roadmap_ids,
        roadmapAssignments: body.roadmap_assignments,
        courseIds: body.course_ids,
        courseAssignments: body.course_assignments
      })
      if (!updated) {
        return res.status(404).json({ error: 'Grupo no encontrado.' })
      }
      const { released_memberships: releasedMemberships, ...group } = updated
      const hasTimedRoadmaps = group.roadmaps.some((r) => r.starts_at || r.expires_at)
      const hasTimedCourses = group.courses.some((c) => c.starts_at || c.expires_at)

      await writeAuditLog({
        db,
        req,
        user: actor,
        action: 'group.update',
        entityType: 'group',
        entityId: group.id,
        details: {
          name: group.name,
          scope: group.scope,
          member_ids: group.member_ids,
          mentor_ids: group.mentor_ids,
          roadmap_ids: group.roadmap_ids,
          ...(hasTimedRoadmaps
            ? {
              roadmap_assignments: group.roadmaps
                .filter((r) => r.starts_at || r.expires_at)
                .map((r) => ({ roadmap_id: r.id, starts_at: r.starts_at ?? null, expires_at: r.expires_at ?? null }))
            }
            : {}),
          course_ids: group.course_ids,
          ...(hasTimedCourses
            ? {
              course_assignments: group.courses
                .filter((c) => c.starts_at || c.expires_at)
                .map((c) => ({ course_id: c.id, starts_at: c.starts_at ?? null, expires_at: c.expires_at ?? null }))
            }
            : {}),
          ...(releasedMemberships.length > 0 ? { released_subgroup_memberships: releasedMemberships } : {})
        }
      })

      return res.status(200).json(group)
    } catch (error) {
      if (error instanceof GroupDomainError) {
        return res.status(groupStatusFromError(error)).json({ error: error.message })
      }
      throw error
    }
  }

  try {
    const deleted = await groups.deleteGroup(groupActor, params.id)
    if (!deleted) {
      return res.status(404).json({ error: 'Grupo no encontrado.' })
    }

    await writeAuditLog({
      db,
      req,
      user: actor,
      action: 'group.delete',
      entityType: 'group',
      entityId: deleted.id,
      details: {
        name: deleted.name,
        scope: deleted.scope,
        member_ids: deleted.member_ids,
        mentor_ids: deleted.mentor_ids,
        roadmap_ids: deleted.roadmap_ids,
        course_ids: deleted.course_ids,
        ...(deleted.released_memberships.length > 0
          ? { released_subgroup_memberships: deleted.released_memberships }
          : {})
      }
    })

    return res.status(204).end()
  } catch (error) {
    if (error instanceof GroupDomainError) {
      return res.status(groupStatusFromError(error)).json({ error: error.message })
    }
    throw error
  }
}

export default withApiErrors(handler)

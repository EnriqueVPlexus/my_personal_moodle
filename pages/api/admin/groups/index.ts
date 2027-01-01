import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../../lib/container'
import { GroupDomainError } from '../../../../lib/domains/groups'
import { writeAuditLog } from '../../../../lib/http/audit'
import { requireMentorOrAdmin } from '../../../../lib/http/auth'
import { withApiErrors } from '../../../../lib/http/errors'
import { methodNotAllowed } from '../../../../lib/http/methods'
import { openDb } from '../../../../lib/persistence'
import { createGroupBodySchema } from '../../../../lib/validation/groups'
import { parseOrRespond } from '../../../../lib/validation/http'

function groupStatusFromError(error: GroupDomainError): number {
  if (error.code === 'FORBIDDEN') return 403
  if (error.code === 'NOT_FOUND') return 404
  if (error.code === 'CONFLICT') return 409
  return 400
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    return methodNotAllowed(res, 'GET, POST')
  }

  const db = await openDb()
  const actor = await requireMentorOrAdmin(req, res, db)
  if (!actor) return

  const groupActor = {
    id: actor.id,
    role: actor.role === 'admin' ? ('admin' as const) : ('mentor' as const)
  }
  const { groups } = createServices(db)

  if (req.method === 'GET') {
    const list = await groups.listGroups(groupActor)
    return res.status(200).json(list)
  }

  const body = parseOrRespond(createGroupBodySchema, req.body, res)
  if (!body) return

  try {
    const created = await groups.createGroup(groupActor, {
      name: body.name,
      description: body.description,
      memberIds: body.member_ids,
      mentorIds: body.mentor_ids,
      roadmapIds: body.roadmap_ids,
      roadmapAssignments: body.roadmap_assignments,
      courseIds: body.course_ids,
      courseAssignments: body.course_assignments
    })

    const hasTimedRoadmaps = created.roadmaps.some((r) => r.starts_at || r.expires_at)
    const hasTimedCourses = created.courses.some((c) => c.starts_at || c.expires_at)
    await writeAuditLog({
      db,
      req,
      user: actor,
      action: 'group.create',
      entityType: 'group',
      entityId: created.id,
      details: {
        name: created.name,
        scope: created.scope,
        member_ids: created.member_ids,
        mentor_ids: created.mentor_ids,
        roadmap_ids: created.roadmap_ids,
        ...(hasTimedRoadmaps
          ? {
            roadmap_assignments: created.roadmaps
              .filter((r) => r.starts_at || r.expires_at)
              .map((r) => ({ roadmap_id: r.id, starts_at: r.starts_at ?? null, expires_at: r.expires_at ?? null }))
          }
          : {}),
        course_ids: created.course_ids,
        ...(hasTimedCourses
          ? {
            course_assignments: created.courses
              .filter((c) => c.starts_at || c.expires_at)
              .map((c) => ({ course_id: c.id, starts_at: c.starts_at ?? null, expires_at: c.expires_at ?? null }))
          }
          : {})
      }
    })

    return res.status(201).json(created)
  } catch (error) {
    if (error instanceof GroupDomainError) {
      return res.status(groupStatusFromError(error)).json({ error: error.message })
    }
    throw error
  }
}

export default withApiErrors(handler)

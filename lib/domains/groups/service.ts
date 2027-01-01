import {
  computeCeilingWindow,
  isWindowWithinCeiling,
  normalizeAccessWindow
} from '../access/windows'
import type { GroupRecord, GroupRepository, GroupUnitOfWork } from './ports'
import type { ReleasedMembership } from './subgroupMaintenance'
import {
  GroupDomainError,
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_NAME_LENGTH,
  type CreateGroupInput,
  type GroupActor,
  type GroupCourseAssignmentInput,
  type GroupRoadmapAssignmentInput,
  type GroupScope,
  type UpdateGroupInput,
  type UserGroupDetail
} from './types'

export type GroupServicePorts = {
  groups: GroupRepository
  unitOfWork: GroupUnitOfWork
}

export type GroupServiceConfig = {
  now?: () => Date
}

export type GroupService = ReturnType<typeof makeGroupService>

/** A group mutation plus the mentor sub-group links it released, for auditing. */
export type GroupMutationResult = UserGroupDetail & {
  released_memberships: ReleasedMembership[]
}

function normalizeRequiredName(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new GroupDomainError('VALIDATION', 'El nombre del grupo es obligatorio.')
  }
  if (trimmed.length > MAX_GROUP_NAME_LENGTH) {
    throw new GroupDomainError(
      'VALIDATION',
      `El nombre del grupo no puede superar los ${MAX_GROUP_NAME_LENGTH} caracteres.`
    )
  }
  return trimmed
}

/** Comparison key for group names: case, accents and repeated spaces do not make two names different. */
export function groupNameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function normalizeOptionalDescription(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (trimmed.length > MAX_GROUP_DESCRIPTION_LENGTH) {
    throw new GroupDomainError(
      'VALIDATION',
      `La descripción del grupo no puede superar los ${MAX_GROUP_DESCRIPTION_LENGTH} caracteres.`
    )
  }
  return trimmed
}

function normalizeUniqueIds(ids: number[] | undefined): number[] {
  if (!Array.isArray(ids)) return []
  return Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0)))
}

/** Ids present in `next` but not in `previous`: only these need scope checks. */
function addedIds(next: number[], previous: number[]): number[] {
  const previousSet = new Set(previous)
  return next.filter((id) => !previousSet.has(id))
}

function normalizeRoadmapAssignments(
  rawAssignments: GroupRoadmapAssignmentInput[] | undefined,
  rawRoadmapIds: number[] | undefined,
  existingRoadmaps: GroupRecord['roadmaps'] = []
): { roadmapIds: number[]; assignments: GroupRoadmapAssignmentInput[] } {
  const existingWindowById = new Map<number, { starts_at: string | null; expires_at: string | null }>()
  for (const r of existingRoadmaps) {
    existingWindowById.set(r.id, {
      starts_at: r.starts_at ?? null,
      expires_at: r.expires_at ?? null
    })
  }

  if (rawAssignments !== undefined) {
    const byId = new Map<number, GroupRoadmapAssignmentInput>()
    for (const item of rawAssignments) {
      if (!Number.isInteger(item.roadmap_id) || item.roadmap_id <= 0) continue
      const validated = normalizeAccessWindow({ starts_at: item.starts_at, expires_at: item.expires_at })
      if (!validated.ok) {
        throw new GroupDomainError('VALIDATION', validated.error)
      }
      byId.set(item.roadmap_id, {
        roadmap_id: item.roadmap_id,
        starts_at: validated.value.starts_at,
        expires_at: validated.value.expires_at
      })
    }
    const assignments = Array.from(byId.values())
    return {
      roadmapIds: assignments.map((item) => item.roadmap_id),
      assignments
    }
  }

  const roadmapIds = normalizeUniqueIds(rawRoadmapIds)
  const assignments = roadmapIds.map((roadmap_id) => {
    const prev = existingWindowById.get(roadmap_id)
    return {
      roadmap_id,
      starts_at: prev?.starts_at ?? null,
      expires_at: prev?.expires_at ?? null
    }
  })
  return { roadmapIds, assignments }
}

function normalizeCourseAssignments(
  rawAssignments: GroupCourseAssignmentInput[] | undefined,
  rawCourseIds: number[] | undefined,
  existingCourses: GroupRecord['courses'] = []
): { courseIds: number[]; assignments: GroupCourseAssignmentInput[] } {
  const existingWindowById = new Map<number, { starts_at: string | null; expires_at: string | null }>()
  for (const c of existingCourses) {
    existingWindowById.set(c.id, {
      starts_at: c.starts_at ?? null,
      expires_at: c.expires_at ?? null
    })
  }

  if (rawAssignments !== undefined) {
    const byId = new Map<number, GroupCourseAssignmentInput>()
    for (const item of rawAssignments) {
      if (!Number.isInteger(item.course_id) || item.course_id <= 0) continue
      const validated = normalizeAccessWindow({ starts_at: item.starts_at, expires_at: item.expires_at })
      if (!validated.ok) {
        throw new GroupDomainError('VALIDATION', validated.error)
      }
      byId.set(item.course_id, {
        course_id: item.course_id,
        starts_at: validated.value.starts_at,
        expires_at: validated.value.expires_at
      })
    }
    const assignments = Array.from(byId.values())
    return {
      courseIds: assignments.map((item) => item.course_id),
      assignments
    }
  }

  const courseIds = normalizeUniqueIds(rawCourseIds)
  const assignments = courseIds.map((course_id) => {
    const prev = existingWindowById.get(course_id)
    return {
      course_id,
      starts_at: prev?.starts_at ?? null,
      expires_at: prev?.expires_at ?? null
    }
  })
  return { courseIds, assignments }
}

function canEditGroup(actor: GroupActor, group: GroupRecord): boolean {
  if (actor.role === 'admin') return true
  return group.scope === 'mentor' && group.created_by_user_id === actor.id
}

function toGroupDetail(actor: GroupActor, group: GroupRecord): UserGroupDetail {
  return {
    ...group,
    can_edit: canEditGroup(actor, group)
  }
}

/**
 * Application service coordinating user group management, cohort membership,
 * and RBAC-scoped mentor sub-group creation with inherited roadmap/course access.
 */
export function makeGroupService(ports: GroupServicePorts, config: GroupServiceConfig = {}) {
  const { groups, unitOfWork } = ports
  const now = config.now ?? (() => new Date())

  /** Names are unique across all groups, so "Heredado: X" always points to one group. */
  async function assertNameAvailable(name: string, ownId: number | null): Promise<void> {
    const key = groupNameKey(name)
    const clash = (await groups.listAll()).find((group) => group.id !== ownId && groupNameKey(group.name) === key)
    if (clash) {
      throw new GroupDomainError(
        'CONFLICT',
        `Ya existe un grupo llamado «${clash.name}». Elige otro nombre para poder distinguirlos.`
      )
    }
  }

  async function assertMentorRoadmapWindowsWithinCeiling(
    mentorUserId: number,
    memberIds: number[],
    assignments: GroupRoadmapAssignmentInput[]
  ): Promise<void> {
    if (assignments.length === 0 || !groups.listMentorBaseGroupRoadmapWindows) return
    const roadmapIds = assignments.map((a) => a.roadmap_id)
    const rows = await groups.listMentorBaseGroupRoadmapWindows(mentorUserId, memberIds, roadmapIds)
    if (rows.length === 0) return

    const targets: Array<number | null> = memberIds.length > 0 ? memberIds : [null]
    for (const assignment of assignments) {
      for (const memberId of targets) {
        const matching = rows.filter((row) => row.roadmap_id === assignment.roadmap_id && row.member_id === memberId)
        if (matching.length === 0) continue
        if (matching.some((row) => row.is_direct_pair)) continue
        const ceiling = computeCeilingWindow(matching)
        if (ceiling && !isWindowWithinCeiling(assignment, ceiling)) {
          throw new GroupDomainError(
            'FORBIDDEN',
            'Las fechas de un subgrupo no pueden superar los límites del grupo base.'
          )
        }
      }
    }
  }

  async function validateReferences(
    actor: GroupActor,
    targetScope: GroupScope,
    effective: {
      memberIds: number[]
      mentorIds: number[]
      roadmapIds: number[]
      courseIds: number[]
    },
    changed: {
      membersChanged: boolean
      mentorsChanged: boolean
      roadmapsChanged: boolean
      coursesChanged: boolean
    },
    previous: {
      memberIds: number[]
      roadmapIds: number[]
      /** Creator of a mentor-scoped group, whose scope bounds its members and roadmaps. */
      ownerMentorId: number | null
    } = { memberIds: [], roadmapIds: [], ownerMentorId: null }
  ): Promise<{ mentorIds: number[] }> {
    let resolvedMentorIds = effective.mentorIds
    // Only newly added members/roadmaps are scope-checked, so entries that were
    // already in the group (e.g. added by an admin) never block later edits.
    const addedMemberIds = addedIds(effective.memberIds, previous.memberIds)
    const addedRoadmapIds = addedIds(effective.roadmapIds, previous.roadmapIds)

    if (actor.role === 'mentor') {
      if (
        changed.mentorsChanged &&
        resolvedMentorIds.some((mentorId) => mentorId !== actor.id)
      ) {
        throw new GroupDomainError(
          'FORBIDDEN',
          'Un mentor solo puede crear grupos asignados a sí mismo.'
        )
      }
      resolvedMentorIds = [actor.id]

      if (changed.coursesChanged && effective.courseIds.length > 0) {
        throw new GroupDomainError(
          'FORBIDDEN',
          'Solo los administradores pueden asignar cursos SCORM a un grupo.'
        )
      }

      if (changed.membersChanged && addedMemberIds.length > 0) {
        const supervisableIds = new Set(await groups.listSupervisableStudentIdsForMentor(actor.id))
        const unauthorized = addedMemberIds.filter((id) => !supervisableIds.has(id))
        if (unauthorized.length > 0) {
          throw new GroupDomainError(
            'FORBIDDEN',
            'Solo puedes incluir alumnos que pertenezcan a tus grupos asignados o a tus alumnos supervisados.'
          )
        }
      }

      if (changed.roadmapsChanged && addedRoadmapIds.length > 0) {
        const managedRoadmapIds = new Set(await groups.listManagedRoadmapIdsForMentor(actor.id))
        const unauthorizedRoadmaps = addedRoadmapIds.filter((id) => !managedRoadmapIds.has(id))
        if (unauthorizedRoadmaps.length > 0) {
          throw new GroupDomainError(
            'FORBIDDEN',
            'Solo puedes asignar roadmaps que gestiones como mentor.'
          )
        }
      }

      return { mentorIds: resolvedMentorIds }
    }

    // Admin validation (applies cleanly when editing either admin or mentor-scoped groups)
    if (changed.membersChanged && effective.memberIds.length > 0) {
      const foundMembers = await groups.findUsersByIds(effective.memberIds)
      if (foundMembers.length !== effective.memberIds.length) {
        throw new GroupDomainError('VALIDATION', 'Uno o más alumnos seleccionados no existen.')
      }
      if (foundMembers.some((user) => user.role === 'admin')) {
        throw new GroupDomainError(
          'VALIDATION',
          'No se puede incluir a un administrador como miembro alumno del grupo.'
        )
      }
    }

    if (changed.mentorsChanged && resolvedMentorIds.length > 0) {
      const foundMentors = await groups.findUsersByIds(resolvedMentorIds)
      if (foundMentors.length !== resolvedMentorIds.length) {
        throw new GroupDomainError('VALIDATION', 'Uno o más mentores seleccionados no existen.')
      }
      if (foundMentors.some((user) => user.role !== 'mentor')) {
        throw new GroupDomainError(
          'VALIDATION',
          'Todos los responsables asignados al grupo deben tener rol de mentor.'
        )
      }
    }

    if (targetScope === 'mentor' && changed.mentorsChanged && resolvedMentorIds.length === 0) {
      throw new GroupDomainError(
        'VALIDATION',
        'Un grupo de mentor debe mantener al menos un mentor asignado.'
      )
    }

    const mentorSet = new Set(resolvedMentorIds)
    if (effective.memberIds.some((memberId) => mentorSet.has(memberId))) {
      throw new GroupDomainError(
        'VALIDATION',
        'Un usuario no puede ser mentor y alumno simultáneamente en el mismo grupo.'
      )
    }

    if (changed.roadmapsChanged && effective.roadmapIds.length > 0) {
      const existingRoadmaps = await groups.findExistingRoadmapIds(effective.roadmapIds)
      if (existingRoadmaps.length !== effective.roadmapIds.length) {
        throw new GroupDomainError('VALIDATION', 'Uno o más roadmaps seleccionados no existen.')
      }
    }

    // A mentor sub-group must stay within its owner's scope, or the owner could
    // no longer save it and the member prune would silently undo the change.
    if (targetScope === 'mentor' && previous.ownerMentorId !== null) {
      const ownerId = previous.ownerMentorId
      if (changed.membersChanged && addedMemberIds.length > 0) {
        const supervisableIds = new Set(await groups.listSupervisableStudentIdsForMentor(ownerId))
        if (addedMemberIds.some((id) => !supervisableIds.has(id))) {
          throw new GroupDomainError(
            'VALIDATION',
            'En un grupo de mentor solo puedes añadir alumnos que ese mentor supervise.'
          )
        }
      }
      if (changed.roadmapsChanged && addedRoadmapIds.length > 0) {
        const managedRoadmapIds = new Set(await groups.listManagedRoadmapIdsForMentor(ownerId))
        if (addedRoadmapIds.some((id) => !managedRoadmapIds.has(id))) {
          throw new GroupDomainError(
            'VALIDATION',
            'En un grupo de mentor solo puedes añadir roadmaps que ese mentor gestione.'
          )
        }
      }
    }

    if (changed.coursesChanged && effective.courseIds.length > 0) {
      const existingCourses = await groups.findExistingCourseIds(effective.courseIds)
      if (existingCourses.length !== effective.courseIds.length) {
        throw new GroupDomainError('VALIDATION', 'Uno o más cursos SCORM seleccionados no existen.')
      }
    }

    return { mentorIds: resolvedMentorIds }
  }

  return {
    async listGroups(actor: GroupActor): Promise<UserGroupDetail[]> {
      const rows =
        actor.role === 'admin'
          ? await groups.listAll()
          : await groups.listVisibleForMentor(actor.id)
      return rows.map((group) => toGroupDetail(actor, group))
    },

    async getGroup(actor: GroupActor, groupId: number): Promise<UserGroupDetail | null> {
      const group = await groups.findById(groupId)
      if (!group) return null
      if (
        actor.role === 'mentor' &&
        group.created_by_user_id !== actor.id &&
        !group.mentor_ids.includes(actor.id)
      ) {
        return null
      }
      return toGroupDetail(actor, group)
    },

    async createGroup(actor: GroupActor, input: CreateGroupInput): Promise<UserGroupDetail> {
      const name = normalizeRequiredName(input.name)
      const description = normalizeOptionalDescription(input.description)
      const scope: GroupScope = actor.role === 'admin' ? 'admin' : 'mentor'
      const memberIds = normalizeUniqueIds(input.memberIds)
      const requestedMentorIds = normalizeUniqueIds(input.mentorIds)
      const { roadmapIds, assignments: roadmapAssignments } = normalizeRoadmapAssignments(
        input.roadmapAssignments,
        input.roadmapIds
      )
      const { courseIds, assignments: courseAssignments } = normalizeCourseAssignments(
        input.courseAssignments,
        input.courseIds
      )

      const { mentorIds } = await validateReferences(
        actor,
        scope,
        { memberIds, mentorIds: requestedMentorIds, roadmapIds, courseIds },
        {
          membersChanged: true,
          mentorsChanged: true,
          roadmapsChanged: true,
          coursesChanged: true
        }
      )

      if (actor.role === 'mentor' && roadmapAssignments.length > 0) {
        await assertMentorRoadmapWindowsWithinCeiling(actor.id, memberIds, roadmapAssignments)
      }

      await assertNameAvailable(name, null)

      const nowIso = now().toISOString()
      const createdId = await unitOfWork.run(async (repos) => {
        const groupId = await repos.groups.create({
          name,
          description,
          scope,
          createdByUserId: actor.id,
          nowIso
        })
        await repos.groups.replaceMembers(groupId, memberIds, nowIso)
        await repos.groups.replaceMentors(groupId, mentorIds, nowIso)
        await repos.groups.replaceRoadmaps(groupId, roadmapIds, nowIso, roadmapAssignments)
        await repos.groups.replaceCourses(groupId, courseIds, nowIso, courseAssignments)
        return groupId
      })

      const created = await groups.findById(createdId)
      if (!created) {
        throw new Error(`No se pudo recuperar el grupo creado (${createdId}).`)
      }
      return toGroupDetail(actor, created)
    },

    async updateGroup(
      actor: GroupActor,
      groupId: number,
      input: UpdateGroupInput
    ): Promise<GroupMutationResult | null> {
      const existing = await groups.findById(groupId)
      if (!existing) return null

      if (!canEditGroup(actor, existing)) {
        throw new GroupDomainError('FORBIDDEN', 'No tienes permiso para modificar este grupo.')
      }

      const nextName = input.name !== undefined ? normalizeRequiredName(input.name) : undefined
      // Only a real rename is checked, so groups that already share a name stay editable.
      if (nextName !== undefined && groupNameKey(nextName) !== groupNameKey(existing.name)) {
        await assertNameAvailable(nextName, existing.id)
      }
      const nextDescription =
        input.description !== undefined ? normalizeOptionalDescription(input.description) : undefined

      const membersChanged = input.memberIds !== undefined
      const mentorsChanged = input.mentorIds !== undefined
      const roadmapsChanged = input.roadmapIds !== undefined || input.roadmapAssignments !== undefined
      const coursesChanged = input.courseIds !== undefined || input.courseAssignments !== undefined

      const effectiveMemberIds = membersChanged ? normalizeUniqueIds(input.memberIds) : existing.member_ids
      const requestedMentorIds = mentorsChanged ? normalizeUniqueIds(input.mentorIds) : existing.mentor_ids
      const normalizedRoadmaps = roadmapsChanged
        ? normalizeRoadmapAssignments(input.roadmapAssignments, input.roadmapIds, existing.roadmaps)
        : {
          roadmapIds: existing.roadmap_ids,
          assignments: existing.roadmaps.map((r) => ({
            roadmap_id: r.id,
            starts_at: r.starts_at ?? null,
            expires_at: r.expires_at ?? null
          }))
        }
      const effectiveRoadmapIds = normalizedRoadmaps.roadmapIds
      const effectiveRoadmapAssignments = normalizedRoadmaps.assignments
      const normalizedCourses = coursesChanged
        ? normalizeCourseAssignments(input.courseAssignments, input.courseIds, existing.courses)
        : {
          courseIds: existing.course_ids,
          assignments: existing.courses.map((c) => ({
            course_id: c.id,
            starts_at: c.starts_at ?? null,
            expires_at: c.expires_at ?? null
          }))
        }
      const effectiveCourseIds = normalizedCourses.courseIds
      const effectiveCourseAssignments = normalizedCourses.assignments

      const { mentorIds: resolvedMentorIds } = await validateReferences(
        actor,
        existing.scope,
        {
          memberIds: effectiveMemberIds,
          mentorIds: requestedMentorIds,
          roadmapIds: effectiveRoadmapIds,
          courseIds: effectiveCourseIds
        },
        { membersChanged, mentorsChanged, roadmapsChanged, coursesChanged },
        {
          memberIds: existing.member_ids,
          roadmapIds: existing.roadmap_ids,
          ownerMentorId: existing.scope === 'mentor' ? existing.created_by_user_id : null
        }
      )

      if (actor.role === 'mentor' && (roadmapsChanged || membersChanged) && effectiveRoadmapAssignments.length > 0) {
        await assertMentorRoadmapWindowsWithinCeiling(actor.id, effectiveMemberIds, effectiveRoadmapAssignments)
      }

      const nowIso = now().toISOString()
      const releasedMemberships = await unitOfWork.run(async (repos) => {
        await repos.groups.update(groupId, {
          name: nextName,
          description: nextDescription,
          updatedAt: nowIso
        })
        if (membersChanged) {
          await repos.groups.replaceMembers(groupId, effectiveMemberIds, nowIso)
        }
        if (mentorsChanged) {
          await repos.groups.replaceMentors(groupId, resolvedMentorIds, nowIso)
        }
        if (roadmapsChanged) {
          await repos.groups.replaceRoadmaps(groupId, effectiveRoadmapIds, nowIso, effectiveRoadmapAssignments)
        }
        if (coursesChanged) {
          await repos.groups.replaceCourses(groupId, effectiveCourseIds, nowIso, effectiveCourseAssignments)
        }
        if (existing.scope === 'admin' && (roadmapsChanged || membersChanged || mentorsChanged)) {
          const released = (membersChanged || mentorsChanged)
            ? ((await repos.groups.releaseStaleMentorSubgroupMembers?.(nowIso)) ?? [])
            : []
          await repos.groups.clampMentorSubgroupWindows?.()
          return released
        }
        return []
      })

      const updated = await groups.findById(groupId)
      if (!updated) return null
      return { ...toGroupDetail(actor, updated), released_memberships: releasedMemberships }
    },

    async deleteGroup(actor: GroupActor, groupId: number): Promise<GroupMutationResult | null> {
      const existing = await groups.findById(groupId)
      if (!existing) return null

      if (!canEditGroup(actor, existing)) {
        throw new GroupDomainError('FORBIDDEN', 'No tienes permiso para eliminar este grupo.')
      }

      const nowIso = now().toISOString()
      const outcome = await unitOfWork.run(async (repos) => {
        const removed = await repos.groups.deleteById(groupId)
        const released = removed && existing.scope === 'admin'
          ? (await repos.groups.releaseStaleMentorSubgroupMembers?.(nowIso)) ?? []
          : []
        return { removed, released }
      })
      if (!outcome.removed) return null
      return { ...toGroupDetail(actor, existing), released_memberships: outcome.released }
    }
  }
}

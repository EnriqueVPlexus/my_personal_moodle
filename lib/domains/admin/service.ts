import { hashPassword } from '../auth/password'
import type { UserRole } from '../auth/roles'
import { DuplicateEmailError } from './errors'
import type { UnitOfWork } from '../shared/unitOfWork'
import type {
  DashboardOptions,
  DashboardRepository,
  RoadmapExistenceReader,
  UserActivityDetailOptions,
  UserActivityListOptions,
  UserActivityRepository,
  UserAdminRepository
} from './ports'
import type { ConvertedGroup } from '../groups/subgroupMaintenance'
import type {
  AdminUserRecord,
  InheritedRoadmapGrant,
  InheritedStudentGrant,
  UserGroupMembershipSummary
} from './types'

export type AdminPorts = {
  users: UserAdminRepository
  dashboards: DashboardRepository
  userActivity: UserActivityRepository
  roadmaps: RoadmapExistenceReader
  /** Atomic multi-write operations on users (sessions, roadmap access, mentor assignments). */
  unitOfWork: UnitOfWork<{ users: UserAdminRepository }>
}

export type AdminActor = { id: number }

export type UserCommand =
  | { action: 'set_active'; is_active: boolean }
  | { action: 'reset_password'; password: string }
  | { action: 'set_role'; role: UserRole }
  | { action: 'set_roadmap_access'; can_view_all_roadmaps?: boolean; roadmap_ids?: number[] }
  | { action: 'set_mentor_roadmaps'; roadmap_ids: number[] }
  | { action: 'set_mentor_students'; student_ids: number[] }

/** Business rules that reject a command; the HTTP layer words the message. */
export type UserRuleViolation =
  | 'cannot_deactivate_self'
  | 'cannot_change_own_role'
  | 'last_active_admin'
  | 'admin_has_full_access'
  | 'cannot_enroll_in_managed_roadmap'
  | 'students_require_explicit_access'
  | 'target_not_mentor'
  | 'unknown_roadmaps'
  | 'invalid_students'

export type AuditDescriptor = { action: string; details: Record<string, unknown> }

export type UserWithAccess = AdminUserRecord & {
  roadmap_access_ids: number[]
  managed_roadmap_ids: number[]
  managed_student_ids: number[]
  groups?: UserGroupMembershipSummary[]
  inherited_roadmap_access?: InheritedRoadmapGrant[]
  inherited_managed_students?: InheritedStudentGrant[]
  /** Only when listed for a mentor: roadmaps that mentor may enroll this user in (pair rule). */
  actionable_roadmap_ids?: number[]
}

export type UpdateUserOutcome =
  | { status: 'not_found' }
  | { status: 'rejected'; violation: UserRuleViolation }
  | { status: 'ok'; user: UserWithAccess | null; audit: AuditDescriptor }

export type CreateUserOutcome =
  | { status: 'created'; id: number; user: UserWithAccess | undefined; role: UserRole }
  | { status: 'duplicate_email' }
  | { status: 'failed' }

/** Admins and mentors always see the full catalog; students only access assigned roadmaps. */
export function effectiveCanViewAll(user: Pick<AdminUserRecord, 'role' | 'can_view_all_roadmaps'>) {
  return user.role === 'admin' || user.role === 'mentor' ? 1 : 0
}

export type WithRoadmapAccessExtras = {
  groups?: UserGroupMembershipSummary[]
  inheritedRoadmapAccess?: InheritedRoadmapGrant[]
  inheritedManagedStudents?: InheritedStudentGrant[]
}

export function withRoadmapAccess(
  user: AdminUserRecord,
  roadmapAccessIds: number[],
  managedRoadmapIds: number[] = [],
  managedStudentIds: number[] = [],
  extras: WithRoadmapAccessExtras = {}
): UserWithAccess {
  const managedSet = user.role === 'mentor' ? new Set(managedRoadmapIds) : null
  const normalizedAccessIds = user.role === 'admin'
    ? []
    : managedSet
      ? roadmapAccessIds.filter(id => !managedSet.has(id))
      : roadmapAccessIds
  const normalizedInheritedRoadmaps = user.role === 'admin'
    ? []
    : managedSet
      ? (extras.inheritedRoadmapAccess ?? []).filter(grant => !managedSet.has(grant.roadmap_id))
      : (extras.inheritedRoadmapAccess ?? [])

  return {
    ...user,
    can_view_all_roadmaps: effectiveCanViewAll(user),
    roadmap_access_ids: normalizedAccessIds,
    managed_roadmap_ids: user.role === 'mentor' ? managedRoadmapIds : [],
    managed_student_ids: user.role === 'mentor' ? managedStudentIds : [],
    groups: extras.groups ?? [],
    inherited_roadmap_access: normalizedInheritedRoadmaps,
    inherited_managed_students: user.role === 'mentor' ? (extras.inheritedManagedStudents ?? []) : []
  }
}

export type AdminService = ReturnType<typeof makeAdminService>

function groupIdsByOwner<Row>(
  rows: Row[],
  getOwnerId: (row: Row) => number,
  getTargetId: (row: Row) => number
): Record<number, number[]> {
  return rows.reduce((acc: Record<number, number[]>, row) => {
    const ownerId = Number(getOwnerId(row))
    if (!acc[ownerId]) acc[ownerId] = []
    acc[ownerId].push(Number(getTargetId(row)))
    return acc
  }, {})
}

function aggregateGrantGroups<Row>(
  rows: Row[],
  getTargetId: (row: Row) => number,
  getGroupName: (row: Row) => string
): Array<{ targetId: number; group_names: string[] }> {
  const byTarget = new Map<number, Set<string>>()
  for (const row of rows) {
    const targetId = Number(getTargetId(row))
    const name = getGroupName(row).trim()
    if (!name) continue
    const set = byTarget.get(targetId) ?? new Set<string>()
    set.add(name)
    byTarget.set(targetId, set)
  }
  return Array.from(byTarget.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([targetId, names]) => ({
      targetId,
      group_names: Array.from(names).sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }))
    }))
}

export function makeAdminService(ports: AdminPorts, now: () => Date = () => new Date()) {
  const { users, dashboards, userActivity, roadmaps, unitOfWork } = ports

  async function userWithRoadmapAccess(userId: number) {
    const user = await users.findById(userId)
    if (!user) return null

    if (user.role === 'user') {
      const [roadmapAccess, groups, rawInheritedRoadmaps] = await Promise.all([
        users.findRoadmapAccessIds(userId),
        users.findGroupMembershipsForUser?.(userId) ?? Promise.resolve([]),
        users.findInheritedRoadmapAccessForUser?.(userId) ?? Promise.resolve([])
      ])
      const inheritedRoadmapAccess: InheritedRoadmapGrant[] = aggregateGrantGroups(
        rawInheritedRoadmaps,
        row => row.roadmap_id,
        row => row.group_name
      ).map(({ targetId, group_names }) => ({ roadmap_id: targetId, group_names }))
      return withRoadmapAccess(user, roadmapAccess, [], [], {
        groups,
        inheritedRoadmapAccess
      })
    }

    if (user.role === 'mentor') {
      const [roadmapAccess, managedRoadmaps, managedStudents, groups, rawInheritedRoadmaps, rawInheritedStudents] = await Promise.all([
        users.findRoadmapAccessIds(userId),
        users.findMentorRoadmapIds(userId),
        users.findMentorStudentIds(userId),
        users.findGroupMembershipsForUser?.(userId) ?? Promise.resolve([]),
        users.findInheritedRoadmapAccessForUser?.(userId) ?? Promise.resolve([]),
        users.findInheritedMentorStudentsForMentor?.(userId) ?? Promise.resolve([])
      ])
      const inheritedRoadmapAccess: InheritedRoadmapGrant[] = aggregateGrantGroups(
        rawInheritedRoadmaps,
        row => row.roadmap_id,
        row => row.group_name
      ).map(({ targetId, group_names }) => ({ roadmap_id: targetId, group_names }))
      const inheritedManagedStudents: InheritedStudentGrant[] = aggregateGrantGroups(
        rawInheritedStudents,
        row => row.student_user_id,
        row => row.group_name
      ).map(({ targetId, group_names }) => ({ student_user_id: targetId, group_names }))
      return withRoadmapAccess(user, roadmapAccess, managedRoadmaps, managedStudents, {
        groups,
        inheritedRoadmapAccess,
        inheritedManagedStudents
      })
    }

    return withRoadmapAccess(user, [])
  }

  return {
    getDashboard(options: Omit<DashboardOptions, 'now'> = {}) {
      return dashboards.get(options)
    },

    listUserActivity(options: Omit<UserActivityListOptions, 'now'> = {}) {
      return userActivity.list(options)
    },

    getUserActivityDetail(userId: number, options: Omit<UserActivityDetailOptions, 'now'> = {}) {
      return userActivity.getDetail(userId, options)
    },

    /**
     * Lists users with their access. `visibleRoadmapIdsByUser` (mentor viewers)
     * limits each user's roadmap data to the roadmaps authorized for that user.
     */
    async listUsers(filter?: {
      allowedUserIds?: number[]
      visibleRoadmapIdsByUser?: Record<number, number[]>
    }): Promise<UserWithAccess[]> {
      if (Array.isArray(filter?.allowedUserIds) && filter.allowedUserIds.length === 0) {
        return []
      }

      const [
        allUsers,
        accessRows,
        mentorRoadmapRows,
        mentorStudentRows,
        groupMembershipRows,
        inheritedRoadmapRows,
        inheritedMentorStudentRows
      ] = await Promise.all([
        users.findAll(),
        users.findAllRoadmapAccess(),
        users.findAllMentorRoadmaps(),
        users.findAllMentorStudents(),
        users.findAllGroupMemberships?.() ?? Promise.resolve([]),
        users.findAllInheritedRoadmapAccess?.() ?? Promise.resolve([]),
        users.findAllInheritedMentorStudents?.() ?? Promise.resolve([])
      ])

      const allowedUserSet = filter?.allowedUserIds ? new Set(filter.allowedUserIds) : null
      const visibleByUser = filter?.visibleRoadmapIdsByUser
      const visibleRoadmapSetFor = (userId: number): Set<number> | null =>
        visibleByUser ? new Set(visibleByUser[userId] ?? []) : null

      const filteredUsers = allowedUserSet
        ? allUsers.filter(user => (user.role === 'user' || user.role === 'mentor') && allowedUserSet.has(Number(user.id)))
        : allUsers

      const accessByUser = groupIdsByOwner(accessRows, row => row.user_id, row => row.roadmap_id)
      const managedRoadmapsByMentor = groupIdsByOwner(mentorRoadmapRows, row => row.mentor_user_id, row => row.roadmap_id)
      const managedStudentsByMentor = groupIdsByOwner(mentorStudentRows, row => row.mentor_user_id, row => row.student_user_id)

      const groupsByUser: Record<number, UserGroupMembershipSummary[]> = {}
      for (const row of groupMembershipRows) {
        const uid = Number(row.user_id)
        if (!groupsByUser[uid]) groupsByUser[uid] = []
        groupsByUser[uid].push({
          id: Number(row.id),
          name: row.name,
          scope: row.scope,
          membership: row.membership
        })
      }

      const rawInheritedRoadmapsByUser: Record<number, Array<{ roadmap_id: number; group_name: string }>> = {}
      for (const row of inheritedRoadmapRows) {
        const uid = Number(row.user_id)
        const rid = Number(row.roadmap_id)
        const visibleRoadmapSet = visibleRoadmapSetFor(uid)
        if (visibleRoadmapSet && !visibleRoadmapSet.has(rid)) continue
        if (!rawInheritedRoadmapsByUser[uid]) rawInheritedRoadmapsByUser[uid] = []
        rawInheritedRoadmapsByUser[uid].push({ roadmap_id: rid, group_name: row.group_name })
      }

      const rawInheritedStudentsByMentor: Record<number, Array<{ student_user_id: number; group_name: string }>> = {}
      for (const row of inheritedMentorStudentRows) {
        const mid = Number(row.mentor_user_id)
        if (!rawInheritedStudentsByMentor[mid]) rawInheritedStudentsByMentor[mid] = []
        rawInheritedStudentsByMentor[mid].push({
          student_user_id: Number(row.student_user_id),
          group_name: row.group_name
        })
      }

      return filteredUsers.map(user => {
        const id = Number(user.id)
        const rawAccess = accessByUser[id] || []
        const visibleRoadmapSet = visibleRoadmapSetFor(id)
        const scopedAccess = visibleRoadmapSet ? rawAccess.filter(rid => visibleRoadmapSet.has(rid)) : rawAccess
        const inheritedRoadmapAccess: InheritedRoadmapGrant[] = aggregateGrantGroups(
          rawInheritedRoadmapsByUser[id] || [],
          row => row.roadmap_id,
          row => row.group_name
        ).map(({ targetId, group_names }) => ({ roadmap_id: targetId, group_names }))
        const inheritedManagedStudents: InheritedStudentGrant[] = aggregateGrantGroups(
          rawInheritedStudentsByMentor[id] || [],
          row => row.student_user_id,
          row => row.group_name
        ).map(({ targetId, group_names }) => ({ student_user_id: targetId, group_names }))

        const withAccess = withRoadmapAccess(
          user,
          scopedAccess,
          managedRoadmapsByMentor[id] || [],
          managedStudentsByMentor[id] || [],
          {
            groups: user.role === 'admin' ? [] : (groupsByUser[id] || []),
            inheritedRoadmapAccess,
            inheritedManagedStudents
          }
        )
        return visibleByUser
          ? { ...withAccess, actionable_roadmap_ids: [...(visibleByUser[id] ?? [])] }
          : withAccess
      })
    },

    async createUser(input: { email: string; name?: string | null; password: string; role?: UserRole }): Promise<CreateUserOutcome> {
      const role = input.role ?? 'user'
      const timestamp = now().toISOString()

      try {
        const id = await users.insert({
          email: input.email,
          name: input.name || null,
          role,
          can_view_all_roadmaps: role === 'user' ? 0 : 1,
          password_hash: await hashPassword(input.password),
          created_at: timestamp,
          updated_at: timestamp
        })
        if (!id) return { status: 'failed' }

        // Same representation as the list and the update: a new user has no explicit roadmap/mentor grants.
        const created = await users.findById(id)
        return { status: 'created', id, user: created ? withRoadmapAccess(created, []) : undefined, role }
      } catch (error) {
        if (error instanceof DuplicateEmailError) return { status: 'duplicate_email' }
        throw error
      }
    },

    /**
     * Applies one administrative command to a user. The rules (self/last-admin
     * protection, role transitions, mentor assignments, explicit student roadmap
     * access) live here, independent of how the request arrived.
     */
    async updateUser(
      actor: AdminActor,
      userId: number,
      command: UserCommand,
      options?: { mentorRoadmapIds?: number[] }
    ): Promise<UpdateUserOutcome> {
      const target = await users.findById(userId)
      if (!target) return { status: 'not_found' }

      if (command.action === 'set_active') {
        const isActive = command.is_active

        if (!isActive && userId === actor.id) return { status: 'rejected', violation: 'cannot_deactivate_self' }

        if (!isActive && target.role === 'admin') {
          const otherActiveAdmins = await users.countActiveAdmins(userId)
          if (otherActiveAdmins === 0) return { status: 'rejected', violation: 'last_active_admin' }
        }

        // Deactivating must also revoke sessions: all or nothing.
        const changes = await unitOfWork.run(async ({ users: tx }) => {
          const updated = await tx.updateActive(userId, isActive, now().toISOString())
          if (updated && !isActive) await tx.deleteSessions(userId)
          return updated
        })
        if (!changes) return { status: 'not_found' }

        return {
          status: 'ok',
          user: await userWithRoadmapAccess(userId),
          audit: { action: isActive ? 'user.activate' : 'user.deactivate', details: { email: target.email } }
        }
      }

      if (command.action === 'reset_password') {
        const passwordHash = await hashPassword(command.password)
        // A new password must also revoke sessions: all or nothing.
        const changes = await unitOfWork.run(async ({ users: tx }) => {
          const updated = await tx.updatePassword(userId, passwordHash, now().toISOString())
          if (updated) await tx.deleteSessions(userId)
          return updated
        })
        if (!changes) return { status: 'not_found' }

        return {
          status: 'ok',
          user: await userWithRoadmapAccess(userId),
          audit: { action: 'user.reset_password', details: { email: target.email } }
        }
      }

      if (command.action === 'set_role') {
        const nextRole = command.role
        const previousRole = target.role

        if (userId === actor.id && nextRole !== 'admin') {
          return { status: 'rejected', violation: 'cannot_change_own_role' }
        }

        if (previousRole === 'admin' && nextRole !== 'admin') {
          const otherActiveAdmins = await users.countActiveAdmins(userId)
          if (otherActiveAdmins === 0) return { status: 'rejected', violation: 'last_active_admin' }
        }

        if (previousRole === nextRole) {
          return {
            status: 'ok',
            user: await userWithRoadmapAccess(userId),
            audit: {
              action: 'user.update_role',
              details: { email: target.email, previous_role: previousRole, role: nextRole }
            }
          }
        }

        const timestamp = now().toISOString()
        const cascade = await unitOfWork.run(async ({ users: tx }) => {
          const updated = await tx.updateRole(userId, nextRole, nextRole !== 'user', timestamp)
          if (!updated) return null
          let convertedGroups: ConvertedGroup[] = []
          if (previousRole === 'mentor') {
            await tx.deleteMentorRoadmaps(userId)
            await tx.deleteMentorStudents(userId)
            await tx.deleteGroupMentorLinks?.(userId)
            // Before the release below: the sub-groups must not be emptied as stale.
            convertedGroups = (await tx.convertMentorOwnedGroupsToAdmin?.(userId, timestamp)) ?? []
          }
          // Only admins drop learner links (they see everything anyway). A
          // student promoted to mentor keeps enrollments and group memberships.
          if (nextRole === 'admin') {
            await tx.deleteRoadmapAccess(userId)
            await tx.deleteMentorStudentLinksForStudent(userId)
            await tx.deleteGroupMemberLinks?.(userId)
          }
          const releasedMemberships = (await tx.releaseMentorSubgroupMembers?.(timestamp)) ?? []
          await tx.deleteSessions(userId)
          return { convertedGroups, releasedMemberships }
        })
        if (!cascade) return { status: 'not_found' }

        return {
          status: 'ok',
          user: await userWithRoadmapAccess(userId),
          audit: {
            action: 'user.update_role',
            details: {
              email: target.email,
              previous_role: previousRole,
              role: nextRole,
              ...(cascade.convertedGroups.length > 0 ? { converted_groups_to_admin: cascade.convertedGroups } : {}),
              ...(cascade.releasedMemberships.length > 0
                ? { released_subgroup_memberships: cascade.releasedMemberships }
                : {})
            }
          }
        }
      }

      if (command.action === 'set_mentor_roadmaps') {
        if (target.role !== 'mentor') return { status: 'rejected', violation: 'target_not_mentor' }

        const roadmapIds = command.roadmap_ids
        if (roadmapIds.length > 0) {
          const existingIds = await roadmaps.findExistingIds(roadmapIds)
          if (existingIds.length !== roadmapIds.length) return { status: 'rejected', violation: 'unknown_roadmaps' }
        }

        const timestamp = now().toISOString()
        const releasedRoadmaps = await unitOfWork.run(async ({ users: tx }) => {
          await tx.deleteMentorRoadmaps(userId)
          await tx.insertMentorRoadmapsMany(userId, roadmapIds, timestamp)
          const released = (await tx.releaseMentorSubgroupRoadmaps?.(userId, timestamp)) ?? []
          if (roadmapIds.length > 0) {
            const currentAccessIds = await tx.findRoadmapAccessIds(userId)
            const roadmapSet = new Set(roadmapIds)
            const remainingAccessIds = currentAccessIds.filter(id => !roadmapSet.has(id))
            if (remainingAccessIds.length !== currentAccessIds.length) {
              await tx.deleteRoadmapAccess(userId)
              await tx.insertRoadmapAccessMany(userId, remainingAccessIds, timestamp)
            }
          }
          return released
        })

        return {
          status: 'ok',
          user: await userWithRoadmapAccess(userId),
          audit: {
            action: 'mentor.update_roadmaps',
            details: {
              email: target.email,
              roadmap_ids: roadmapIds,
              ...(releasedRoadmaps.length > 0 ? { released_subgroup_roadmaps: releasedRoadmaps } : {})
            }
          }
        }
      }

      if (command.action === 'set_mentor_students') {
        if (target.role !== 'mentor') return { status: 'rejected', violation: 'target_not_mentor' }

        const studentIds = command.student_ids
        if (studentIds.includes(userId)) {
          return { status: 'rejected', violation: 'invalid_students' }
        }
        if (studentIds.length > 0) {
          const existingStudentIds = await users.findExistingStudentIds(studentIds)
          if (existingStudentIds.length !== studentIds.length) {
            return { status: 'rejected', violation: 'invalid_students' }
          }
        }

        const timestamp = now().toISOString()
        const releasedMemberships = await unitOfWork.run(async ({ users: tx }) => {
          await tx.deleteMentorStudents(userId)
          await tx.insertMentorStudentsMany(userId, studentIds, timestamp)
          return (await tx.releaseMentorSubgroupMembers?.(timestamp, userId)) ?? []
        })

        return {
          status: 'ok',
          user: await userWithRoadmapAccess(userId),
          audit: {
            action: 'mentor.update_students',
            details: {
              email: target.email,
              student_ids: studentIds,
              ...(releasedMemberships.length > 0 ? { released_subgroup_memberships: releasedMemberships } : {})
            }
          }
        }
      }

      // set_roadmap_access
      if (target.role === 'admin') return { status: 'rejected', violation: 'admin_has_full_access' }
      if (command.can_view_all_roadmaps === true && target.role === 'user') {
        return { status: 'rejected', violation: 'students_require_explicit_access' }
      }

      const roadmapIds = command.roadmap_ids ?? []

      if (roadmapIds.length > 0) {
        const existingIds = await roadmaps.findExistingIds(roadmapIds)
        if (existingIds.length !== roadmapIds.length) return { status: 'rejected', violation: 'unknown_roadmaps' }
      }

      if (target.role === 'mentor' && roadmapIds.length > 0) {
        const managedIds = await users.findMentorRoadmapIds(userId)
        const managedSet = new Set(managedIds)
        if (roadmapIds.some(id => managedSet.has(id))) {
          return { status: 'rejected', violation: 'cannot_enroll_in_managed_roadmap' }
        }
      }

      const keepViewAllFlag = target.role === 'mentor'
      const timestamp = now().toISOString()
      if (options?.mentorRoadmapIds !== undefined) {
        const allowedSet = new Set(options.mentorRoadmapIds)
        const nextRoadmapIds = await unitOfWork.run(async ({ users: tx }) => {
          const currentIds = await tx.findRoadmapAccessIds(userId)
          const preservedIds = currentIds.filter(id => !allowedSet.has(id))
          const mergedIds = Array.from(new Set([...preservedIds, ...roadmapIds]))
          await tx.updateRoadmapAccessFlag(userId, keepViewAllFlag, timestamp)
          await tx.deleteRoadmapAccess(userId)
          await tx.insertRoadmapAccessMany(userId, mergedIds, timestamp)
          return mergedIds
        })

        const updatedUser = await userWithRoadmapAccess(userId)
        const scopedUser = updatedUser
          ? {
            ...updatedUser,
            roadmap_access_ids: updatedUser.roadmap_access_ids.filter(id => allowedSet.has(id)),
            inherited_roadmap_access: (updatedUser.inherited_roadmap_access ?? []).filter(grant =>
              allowedSet.has(grant.roadmap_id)
            )
          }
          : null

        return {
          status: 'ok',
          user: scopedUser,
          audit: {
            action: 'user.update_roadmap_access',
            details: {
              email: target.email,
              can_view_all_roadmaps: keepViewAllFlag,
              roadmap_ids: nextRoadmapIds
            }
          }
        }
      }

      await unitOfWork.run(async ({ users: tx }) => {
        await tx.updateRoadmapAccessFlag(userId, keepViewAllFlag, timestamp)
        await tx.deleteRoadmapAccess(userId)
        await tx.insertRoadmapAccessMany(userId, roadmapIds, timestamp)
      })

      return {
        status: 'ok',
        user: await userWithRoadmapAccess(userId),
        audit: {
          action: 'user.update_roadmap_access',
          details: {
            email: target.email,
            can_view_all_roadmaps: keepViewAllFlag,
            roadmap_ids: roadmapIds
          }
        }
      }
    }
  }
}

import {
  computeCeilingWindow,
  getAccessWindowStatus,
  isWindowWithinCeiling,
  normalizeAccessWindow,
  resolveEffectiveAccessStatus
} from '../access/windows'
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
import type { CourseAccessRow, GroupSupervisedRoadmapRow } from './ports'
import type {
  AdminUserRecord,
  DirectRoadmapAccessDetail,
  GroupOriginRef,
  GroupSupervisedRoadmap,
  InheritedRoadmapGrant,
  InheritedRoadmapGroupRef,
  InheritedStudentGrant,
  UserCourseAccess,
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

export type RoadmapAccessWindowInput = {
  roadmap_id: number
  starts_at: string | null
  expires_at: string | null
}

export type UserCommand =
  | { action: 'set_active'; is_active: boolean }
  | { action: 'reset_password'; password: string }
  | { action: 'set_role'; role: UserRole }
  | {
    action: 'set_roadmap_access'
    can_view_all_roadmaps?: boolean
    roadmap_ids?: number[]
    roadmap_access?: RoadmapAccessWindowInput[]
  }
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
  | 'invalid_access_window'
  | 'window_exceeds_group_ceiling'

export type AuditDescriptor = { action: string; details: Record<string, unknown> }

export type UserWithAccess = AdminUserRecord & {
  roadmap_access_ids: number[]
  roadmap_access?: DirectRoadmapAccessDetail[]
  managed_roadmap_ids: number[]
  managed_student_ids: number[]
  groups?: UserGroupMembershipSummary[]
  inherited_roadmap_access?: InheritedRoadmapGrant[]
  inherited_managed_students?: InheritedStudentGrant[]
  /** SCORM courses the user can open and where each comes from (direct and/or groups). */
  course_access?: UserCourseAccess[]
  /** Mentors only: roadmaps supervised through the groups they mentor. */
  group_supervised_roadmaps?: GroupSupervisedRoadmap[]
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
  directRoadmapAccess?: DirectRoadmapAccessDetail[]
  groups?: UserGroupMembershipSummary[]
  inheritedRoadmapAccess?: InheritedRoadmapGrant[]
  inheritedManagedStudents?: InheritedStudentGrant[]
  courseAccess?: UserCourseAccess[]
  groupSupervisedRoadmaps?: GroupSupervisedRoadmap[]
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
  const normalizedDirectAccess = user.role === 'admin'
    ? []
    : managedSet
      ? (extras.directRoadmapAccess ?? []).filter(entry => !managedSet.has(entry.roadmap_id))
      : (extras.directRoadmapAccess ?? [])
  const normalizedInheritedRoadmaps = user.role === 'admin'
    ? []
    : managedSet
      ? (extras.inheritedRoadmapAccess ?? []).filter(grant => !managedSet.has(grant.roadmap_id))
      : (extras.inheritedRoadmapAccess ?? [])

  return {
    ...user,
    can_view_all_roadmaps: effectiveCanViewAll(user),
    roadmap_access_ids: normalizedAccessIds,
    roadmap_access: normalizedDirectAccess,
    managed_roadmap_ids: user.role === 'mentor' ? managedRoadmapIds : [],
    managed_student_ids: user.role === 'mentor' ? managedStudentIds : [],
    groups: extras.groups ?? [],
    inherited_roadmap_access: normalizedInheritedRoadmaps,
    inherited_managed_students: user.role === 'mentor' ? (extras.inheritedManagedStudents ?? []) : [],
    course_access: user.role === 'admin' ? [] : (extras.courseAccess ?? []),
    group_supervised_roadmaps: user.role === 'mentor' ? (extras.groupSupervisedRoadmaps ?? []) : []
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

type OriginRow = { group_id: number | null; group_name: string | null }

const byGroupName = (a: GroupOriginRef, b: GroupOriginRef) =>
  a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }) || a.id - b.id

/**
 * Groups rows by target, collecting whether any row is a direct grant
 * (group_id null) and the distinct origin groups, keyed by id so two groups
 * that share a name stay distinct.
 */
function collectOrigins<Row extends OriginRow>(rows: Row[], getTargetId: (row: Row) => number) {
  const byTarget = new Map<number, { direct: boolean; groups: Map<number, string>; first: Row }>()
  for (const row of rows) {
    const targetId = Number(getTargetId(row))
    const entry = byTarget.get(targetId) ?? { direct: false, groups: new Map<number, string>(), first: row }
    if (row.group_id == null) entry.direct = true
    else entry.groups.set(Number(row.group_id), String(row.group_name ?? ''))
    byTarget.set(targetId, entry)
  }
  return Array.from(byTarget.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([targetId, entry]) => {
      const groups = Array.from(entry.groups, ([id, name]) => ({ id, name })).sort(byGroupName)
      return { targetId, direct: entry.direct, groups, group_names: groups.map(g => g.name), first: entry.first }
    })
}

function toInheritedRoadmaps(
  rows: Array<{ roadmap_id: number; group_id: number; group_name: string; starts_at?: string | null; expires_at?: string | null }>,
  nowIso: string
): InheritedRoadmapGrant[] {
  const byRoadmap = new Map<number, Map<number, InheritedRoadmapGroupRef>>()
  for (const row of rows) {
    const rid = Number(row.roadmap_id)
    const gid = Number(row.group_id)
    const groups = byRoadmap.get(rid) ?? new Map<number, InheritedRoadmapGroupRef>()
    groups.set(gid, {
      id: gid,
      name: String(row.group_name ?? ''),
      starts_at: row.starts_at ?? null,
      expires_at: row.expires_at ?? null
    })
    byRoadmap.set(rid, groups)
  }

  return Array.from(byRoadmap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([roadmap_id, groupMap]) => {
      const groups = Array.from(groupMap.values()).sort(byGroupName)
      const effective = resolveEffectiveAccessStatus(
        groups.map(g => ({ starts_at: g.starts_at ?? null, expires_at: g.expires_at ?? null })),
        nowIso
      )
      return {
        roadmap_id,
        group_names: groups.map(g => g.name),
        groups,
        ...(effective.status !== 'none' ? {
          effective_status: effective.status,
          active_expires_at: effective.active_expires_at,
          next_starts_at: effective.next_starts_at,
          latest_expired_at: effective.latest_expired_at
        } : {})
      }
    })
}

function toDirectAccessDetails(
  rows: Array<{ roadmap_id: number; starts_at?: string | null; expires_at?: string | null }>,
  nowIso: string
): DirectRoadmapAccessDetail[] {
  return rows
    .map(row => {
      const starts_at = row.starts_at ?? null
      const expires_at = row.expires_at ?? null
      return {
        roadmap_id: Number(row.roadmap_id),
        starts_at,
        expires_at,
        status: getAccessWindowStatus({ starts_at, expires_at }, nowIso)
      }
    })
    .sort((a, b) => a.roadmap_id - b.roadmap_id)
}

function toInheritedStudents(rows: Array<{ student_user_id: number; group_id: number; group_name: string }>): InheritedStudentGrant[] {
  return collectOrigins(rows, row => row.student_user_id)
    .map(({ targetId, groups, group_names }) => ({ student_user_id: targetId, group_names, groups }))
}

function toCourseAccess(rows: CourseAccessRow[]): UserCourseAccess[] {
  return collectOrigins(rows, row => row.course_id)
    .map(({ targetId, direct, groups, first }) => ({
      course_id: targetId,
      course_title: first.course_title,
      direct,
      groups
    }))
    .sort((a, b) => a.course_title.localeCompare(b.course_title, 'es', { sensitivity: 'base' }))
}

function toGroupSupervisedRoadmaps(rows: GroupSupervisedRoadmapRow[]): GroupSupervisedRoadmap[] {
  return collectOrigins(rows, row => row.roadmap_id)
    .map(({ targetId, groups }) => ({ roadmap_id: targetId, groups }))
}

function groupRowsBy<Row>(rows: Row[], getKey: (row: Row) => number): Record<number, Row[]> {
  const out: Record<number, Row[]> = {}
  for (const row of rows) {
    const key = Number(getKey(row))
    if (!out[key]) out[key] = []
    out[key].push(row)
  }
  return out
}

export function makeAdminService(ports: AdminPorts, now: () => Date = () => new Date()) {
  const { users, dashboards, userActivity, roadmaps, unitOfWork } = ports

  async function userWithRoadmapAccess(userId: number) {
    const user = await users.findById(userId)
    if (!user) return null
    const nowIso = now().toISOString()

    if (user.role === 'user') {
      const [roadmapAccess, directAccessRows, groups, rawInheritedRoadmaps, courseRows] = await Promise.all([
        users.findRoadmapAccessIds(userId),
        users.findRoadmapAccess?.(userId) ?? Promise.resolve(null),
        users.findGroupMembershipsForUser?.(userId) ?? Promise.resolve([]),
        users.findInheritedRoadmapAccessForUser?.(userId) ?? Promise.resolve([]),
        users.findCourseAccessForUser?.(userId) ?? Promise.resolve([])
      ])
      const resolvedDirect = directAccessRows ?? roadmapAccess.map(id => ({ roadmap_id: id, starts_at: null, expires_at: null }))
      return withRoadmapAccess(user, roadmapAccess, [], [], {
        directRoadmapAccess: toDirectAccessDetails(resolvedDirect, nowIso),
        groups,
        inheritedRoadmapAccess: toInheritedRoadmaps(rawInheritedRoadmaps, nowIso),
        courseAccess: toCourseAccess(courseRows)
      })
    }

    if (user.role === 'mentor') {
      const [
        roadmapAccess,
        directAccessRows,
        managedRoadmaps,
        managedStudents,
        groups,
        rawInheritedRoadmaps,
        rawInheritedStudents,
        courseRows,
        supervisedRows
      ] = await Promise.all([
        users.findRoadmapAccessIds(userId),
        users.findRoadmapAccess?.(userId) ?? Promise.resolve(null),
        users.findMentorRoadmapIds(userId),
        users.findMentorStudentIds(userId),
        users.findGroupMembershipsForUser?.(userId) ?? Promise.resolve([]),
        users.findInheritedRoadmapAccessForUser?.(userId) ?? Promise.resolve([]),
        users.findInheritedMentorStudentsForMentor?.(userId) ?? Promise.resolve([]),
        users.findCourseAccessForUser?.(userId) ?? Promise.resolve([]),
        users.findGroupSupervisedRoadmapsForMentor?.(userId) ?? Promise.resolve([])
      ])
      const resolvedDirect = directAccessRows ?? roadmapAccess.map(id => ({ roadmap_id: id, starts_at: null, expires_at: null }))
      return withRoadmapAccess(user, roadmapAccess, managedRoadmaps, managedStudents, {
        directRoadmapAccess: toDirectAccessDetails(resolvedDirect, nowIso),
        groups,
        inheritedRoadmapAccess: toInheritedRoadmaps(rawInheritedRoadmaps, nowIso),
        inheritedManagedStudents: toInheritedStudents(rawInheritedStudents),
        courseAccess: toCourseAccess(courseRows),
        groupSupervisedRoadmaps: toGroupSupervisedRoadmaps(supervisedRows)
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
      viewerMentorId?: number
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
        inheritedMentorStudentRows,
        courseAccessRows,
        supervisedRoadmapRows
      ] = await Promise.all([
        users.findAll(),
        users.findAllRoadmapAccess(),
        users.findAllMentorRoadmaps(),
        users.findAllMentorStudents(),
        users.findAllGroupMemberships?.() ?? Promise.resolve([]),
        users.findAllInheritedRoadmapAccess?.() ?? Promise.resolve([]),
        users.findAllInheritedMentorStudents?.() ?? Promise.resolve([]),
        users.findAllCourseAccess?.() ?? Promise.resolve([]),
        users.findAllGroupSupervisedRoadmaps?.() ?? Promise.resolve([])
      ])

      const allowedUserSet = filter?.allowedUserIds ? new Set(filter.allowedUserIds) : null
      const visibleByUser = filter?.visibleRoadmapIdsByUser
      const visibleRoadmapSetFor = (userId: number): Set<number> | null =>
        visibleByUser ? new Set(visibleByUser[userId] ?? []) : null
      const isMentorViewer = filter?.viewerMentorId !== undefined
      const visibleGroupIdsForMentor = isMentorViewer
        ? new Set(
          groupMembershipRows
            .filter(row => Number(row.user_id) === filter.viewerMentorId && row.membership === 'mentor')
            .map(row => Number(row.id))
        )
        : null

      const filteredUsers = allowedUserSet
        ? allUsers.filter(user => (user.role === 'user' || user.role === 'mentor') && allowedUserSet.has(Number(user.id)))
        : allUsers

      const nowIso = now().toISOString()
      const accessByUser = groupIdsByOwner(accessRows, row => row.user_id, row => row.roadmap_id)
      const accessRowsByUser = groupRowsBy(accessRows, row => row.user_id)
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

      const rawInheritedRoadmapsByUser = groupRowsBy(
        inheritedRoadmapRows.filter(row => {
          const visibleRoadmapSet = visibleRoadmapSetFor(Number(row.user_id))
          return !visibleRoadmapSet || visibleRoadmapSet.has(Number(row.roadmap_id))
        }),
        row => row.user_id
      )
      const rawInheritedStudentsByMentor = groupRowsBy(inheritedMentorStudentRows, row => row.mentor_user_id)
      const courseAccessRowsByUser = groupRowsBy(courseAccessRows, row => row.user_id)
      const supervisedRowsByMentor = groupRowsBy(supervisedRoadmapRows, row => row.mentor_user_id)

      return filteredUsers.map(user => {
        const id = Number(user.id)
        const rawAccess = accessByUser[id] || []
        const visibleRoadmapSet = visibleRoadmapSetFor(id)
        const scopedAccess = visibleRoadmapSet ? rawAccess.filter(rid => visibleRoadmapSet.has(rid)) : rawAccess
        const rawUserAccessRows = accessRowsByUser[id] || []
        const scopedDirectAccessRows = visibleRoadmapSet
          ? rawUserAccessRows.filter(row => visibleRoadmapSet.has(Number(row.roadmap_id)))
          : rawUserAccessRows
        const visibleGroups = user.role === 'admin'
          ? []
          : visibleGroupIdsForMentor
            ? (groupsByUser[id] || []).filter(group => visibleGroupIdsForMentor.has(group.id))
            : (groupsByUser[id] || [])
        const withAccess = withRoadmapAccess(
          user,
          scopedAccess,
          managedRoadmapsByMentor[id] || [],
          managedStudentsByMentor[id] || [],
          {
            directRoadmapAccess: toDirectAccessDetails(scopedDirectAccessRows, nowIso),
            groups: visibleGroups,
            inheritedRoadmapAccess: toInheritedRoadmaps(rawInheritedRoadmapsByUser[id] || [], nowIso),
            inheritedManagedStudents: toInheritedStudents(rawInheritedStudentsByMentor[id] || []),
            courseAccess: isMentorViewer ? [] : toCourseAccess(courseAccessRowsByUser[id] || []),
            groupSupervisedRoadmaps: toGroupSupervisedRoadmaps(supervisedRowsByMentor[id] || [])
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
            const currentAccessRows = await (tx.findRoadmapAccess?.(userId) ?? Promise.resolve(null))
            const currentAccessIds = currentAccessRows
              ? currentAccessRows.map(row => row.roadmap_id)
              : await tx.findRoadmapAccessIds(userId)
            const windowsMap: Record<number, { starts_at: string | null; expires_at: string | null }> = {}
            if (currentAccessRows) {
              for (const row of currentAccessRows) {
                windowsMap[row.roadmap_id] = { starts_at: row.starts_at, expires_at: row.expires_at }
              }
            }
            const roadmapSet = new Set(roadmapIds)
            const remainingAccessIds = currentAccessIds.filter(id => !roadmapSet.has(id))
            if (remainingAccessIds.length !== currentAccessIds.length) {
              await tx.deleteRoadmapAccess(userId)
              await tx.insertRoadmapAccessMany(userId, remainingAccessIds, timestamp, windowsMap)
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

      const explicitAccess = command.roadmap_access
      const normalizedWindowMap: Record<number, { starts_at: string | null; expires_at: string | null }> = {}
      let roadmapIds: number[] = []
      if (explicitAccess !== undefined) {
        for (const entry of explicitAccess) {
          const validated = normalizeAccessWindow({ starts_at: entry.starts_at, expires_at: entry.expires_at })
          if (!validated.ok) return { status: 'rejected', violation: 'invalid_access_window' }
          normalizedWindowMap[entry.roadmap_id] = validated.value
        }
        roadmapIds = Array.from(new Set(explicitAccess.map(entry => entry.roadmap_id)))
      } else {
        roadmapIds = command.roadmap_ids ?? []
      }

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

      if (options?.mentorRoadmapIds !== undefined && roadmapIds.length > 0) {
        const currentRowsForCheck = explicitAccess === undefined
          ? await (users.findRoadmapAccess?.(userId) ?? Promise.resolve(null))
          : null
        const currentWindowById: Record<number, { starts_at: string | null; expires_at: string | null }> = {}
        if (currentRowsForCheck) {
          for (const row of currentRowsForCheck) {
            currentWindowById[row.roadmap_id] = { starts_at: row.starts_at, expires_at: row.expires_at }
          }
        }
        const baseRows = await (users.listMentorBaseGroupWindowsForStudent?.(actor.id, userId, roadmapIds) ?? Promise.resolve([]))
        for (const rid of roadmapIds) {
          const matching = baseRows.filter(row => row.roadmap_id === rid)
          if (matching.length === 0 || matching.some(row => row.is_direct_pair)) continue
          const ceiling = computeCeilingWindow(matching)
          const effectiveWindow = explicitAccess !== undefined
            ? normalizedWindowMap[rid]
            : (currentWindowById[rid] ?? { starts_at: null, expires_at: null })
          if (ceiling && !isWindowWithinCeiling(effectiveWindow, ceiling)) {
            return { status: 'rejected', violation: 'window_exceeds_group_ceiling' }
          }
        }
      }

      const keepViewAllFlag = target.role === 'mentor'
      const timestamp = now().toISOString()
      if (options?.mentorRoadmapIds !== undefined) {
        const allowedSet = new Set(options.mentorRoadmapIds)
        const { mergedIds, mergedWindows } = await unitOfWork.run(async ({ users: tx }) => {
          const currentRows = await (tx.findRoadmapAccess?.(userId) ?? Promise.resolve(null))
          const currentIds = currentRows ? currentRows.map(r => r.roadmap_id) : await tx.findRoadmapAccessIds(userId)
          const existingWindowById: Record<number, { starts_at: string | null; expires_at: string | null }> = {}
          if (currentRows) {
            for (const row of currentRows) {
              existingWindowById[row.roadmap_id] = { starts_at: row.starts_at, expires_at: row.expires_at }
            }
          }
          const preservedIds = currentIds.filter(id => !allowedSet.has(id))
          const nextIds = Array.from(new Set([...preservedIds, ...roadmapIds]))
          const nextWindows: Record<number, { starts_at: string | null; expires_at: string | null }> = {}
          for (const id of preservedIds) {
            nextWindows[id] = existingWindowById[id] ?? { starts_at: null, expires_at: null }
          }
          for (const id of roadmapIds) {
            nextWindows[id] = explicitAccess !== undefined
              ? normalizedWindowMap[id]
              : (existingWindowById[id] ?? { starts_at: null, expires_at: null })
          }
          await tx.updateRoadmapAccessFlag(userId, keepViewAllFlag, timestamp)
          await tx.deleteRoadmapAccess(userId)
          await tx.insertRoadmapAccessMany(userId, nextIds, timestamp, nextWindows)
          return { mergedIds: nextIds, mergedWindows: nextWindows }
        })

        const updatedUser = await userWithRoadmapAccess(userId)
        const mentorGroups = await (users.findGroupMembershipsForUser?.(actor.id) ?? Promise.resolve([]))
        const visibleGroupIds = new Set(
          mentorGroups.filter(group => group.membership === 'mentor').map(group => group.id)
        )
        const scopedUser = updatedUser
          ? {
            ...updatedUser,
            roadmap_access_ids: updatedUser.roadmap_access_ids.filter(id => allowedSet.has(id)),
            roadmap_access: (updatedUser.roadmap_access ?? []).filter(entry => allowedSet.has(entry.roadmap_id)),
            inherited_roadmap_access: (updatedUser.inherited_roadmap_access ?? []).filter(grant =>
              allowedSet.has(grant.roadmap_id)
            ),
            groups: (updatedUser.groups ?? []).filter(group => visibleGroupIds.has(group.id)),
            course_access: []
          }
          : null

        const timedAccess = mergedIds
          .filter(id => mergedWindows[id]?.starts_at || mergedWindows[id]?.expires_at)
          .map(id => ({ roadmap_id: id, starts_at: mergedWindows[id].starts_at, expires_at: mergedWindows[id].expires_at }))
        return {
          status: 'ok',
          user: scopedUser,
          audit: {
            action: 'user.update_roadmap_access',
            details: {
              email: target.email,
              can_view_all_roadmaps: keepViewAllFlag,
              roadmap_ids: mergedIds,
              ...(timedAccess.length > 0 ? { roadmap_access: timedAccess } : {})
            }
          }
        }
      }

      const savedWindows = await unitOfWork.run(async ({ users: tx }) => {
        const currentRows = explicitAccess === undefined
          ? await (tx.findRoadmapAccess?.(userId) ?? Promise.resolve(null))
          : null
        const nextWindows: Record<number, { starts_at: string | null; expires_at: string | null }> = {}
        if (explicitAccess !== undefined) {
          for (const id of roadmapIds) nextWindows[id] = normalizedWindowMap[id]
        } else if (currentRows) {
          const prevMap = new Map(currentRows.map(r => [r.roadmap_id, r]))
          for (const id of roadmapIds) {
            const prev = prevMap.get(id)
            nextWindows[id] = { starts_at: prev?.starts_at ?? null, expires_at: prev?.expires_at ?? null }
          }
        }
        await tx.updateRoadmapAccessFlag(userId, keepViewAllFlag, timestamp)
        await tx.deleteRoadmapAccess(userId)
        await tx.insertRoadmapAccessMany(userId, roadmapIds, timestamp, nextWindows)
        return nextWindows
      })

      const timedAccess = roadmapIds
        .filter(id => savedWindows[id]?.starts_at || savedWindows[id]?.expires_at)
        .map(id => ({ roadmap_id: id, starts_at: savedWindows[id].starts_at, expires_at: savedWindows[id].expires_at }))
      return {
        status: 'ok',
        user: await userWithRoadmapAccess(userId),
        audit: {
          action: 'user.update_roadmap_access',
          details: {
            email: target.email,
            can_view_all_roadmaps: keepViewAllFlag,
            roadmap_ids: roadmapIds,
            ...(timedAccess.length > 0 ? { roadmap_access: timedAccess } : {})
          }
        }
      }
    }
  }
}

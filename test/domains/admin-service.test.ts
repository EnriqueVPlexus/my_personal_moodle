import { describe, expect, it } from 'vitest'
import { DuplicateEmailError } from '../../lib/domains/admin/errors'
import type { DashboardRepository, UserAdminRepository } from '../../lib/domains/admin/ports'
import { effectiveCanViewAll, makeAdminService } from '../../lib/domains/admin/service'
import type { AdminDashboardData, AdminUserRecord, UserCoreInsert } from '../../lib/domains/admin/types'
import type { UserRole } from '../../lib/domains/auth/roles'

type State = {
  users: AdminUserRecord[]
  access: Array<{ user_id: number; roadmap_id: number }>
  mentorRoadmaps: Array<{ mentor_user_id: number; roadmap_id: number }>
  mentorStudents: Array<{ mentor_user_id: number; student_user_id: number }>
  sessions: number[]
  roadmaps: number[]
  calls: string[]
  /** Name of the repository method that must throw (failure injection). */
  failOn: string | null
  /** Number of units of work opened and how many were rolled back. */
  transactions: { started: number; rolledBack: number }
}

function user(id: number, role: UserRole, overrides: Partial<AdminUserRecord> = {}): AdminUserRecord {
  return {
    id, email: `user${id}@example.com`, name: null, role, is_active: 1,
    can_view_all_roadmaps: role === 'user' ? 0 : 1,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z', ...overrides
  }
}

function setup(users: AdminUserRecord[], roadmaps: number[] = [1, 2, 3]) {
  const state: State = {
    users,
    access: [],
    mentorRoadmaps: [],
    mentorStudents: [],
    sessions: users.map(item => item.id),
    roadmaps,
    calls: [],
    failOn: null,
    transactions: { started: 0, rolledBack: 0 }
  }

  const repository: UserAdminRepository = {
    async findAll() { return state.users },
    async findById(id) { return state.users.find(item => item.id === id) },
    async findAllRoadmapAccess() { return state.access },
    async findRoadmapAccessIds(userId) {
      return state.access.filter(row => row.user_id === userId).map(row => row.roadmap_id)
    },
    async insert(data: UserCoreInsert) {
      if (state.users.some(item => item.email === data.email)) throw new DuplicateEmailError()
      const id = state.users.length + 1
      state.users.push(user(id, data.role, {
        email: data.email,
        name: data.name,
        can_view_all_roadmaps: data.can_view_all_roadmaps
      }))
      return id
    },
    async updateActive(id, isActive) {
      state.calls.push('updateActive')
      const target = state.users.find(item => item.id === id)
      if (!target) return 0
      target.is_active = isActive ? 1 : 0
      return 1
    },
    async updatePassword(id) {
      state.calls.push('updatePassword')
      return state.users.some(item => item.id === id) ? 1 : 0
    },
    async updateRoadmapAccessFlag(id, canViewAll) {
      state.calls.push('updateFlag')
      const target = state.users.find(item => item.id === id)
      if (target) target.can_view_all_roadmaps = canViewAll ? 1 : 0
      return target ? 1 : 0
    },
    async updateRole(id, role, canViewAll) {
      state.calls.push('updateRole')
      const target = state.users.find(item => item.id === id)
      if (!target) return 0
      target.role = role
      target.can_view_all_roadmaps = canViewAll ? 1 : 0
      return 1
    },
    async findExistingStudentIds(ids) {
      return ids.filter(id => state.users.some(item => item.id === id && (item.role === 'user' || item.role === 'mentor')))
    },
    async countActiveAdmins(excludeUserId) {
      state.calls.push('countActiveAdmins')
      return state.users.filter(item => item.role === 'admin' && item.is_active === 1 && item.id !== excludeUserId).length
    },
    async deleteSessions(userId) {
      state.calls.push('deleteSessions')
      if (state.failOn === 'deleteSessions') throw new Error('deleteSessions failed')
      state.sessions = state.sessions.filter(id => id !== userId)
    },
    async deleteRoadmapAccess(userId) {
      state.access = state.access.filter(row => row.user_id !== userId)
    },
    async insertRoadmapAccessMany(userId, roadmapIds) {
      if (state.failOn === 'insertRoadmapAccessMany') throw new Error('insertRoadmapAccessMany failed')
      roadmapIds.forEach(roadmapId => state.access.push({ user_id: userId, roadmap_id: roadmapId }))
    },
    async findAllMentorRoadmaps() { return state.mentorRoadmaps },
    async findMentorRoadmapIds(mentorUserId) {
      return state.mentorRoadmaps.filter(row => row.mentor_user_id === mentorUserId).map(row => row.roadmap_id)
    },
    async deleteMentorRoadmaps(mentorUserId) {
      state.mentorRoadmaps = state.mentorRoadmaps.filter(row => row.mentor_user_id !== mentorUserId)
    },
    async insertMentorRoadmapsMany(mentorUserId, roadmapIds) {
      if (state.failOn === 'insertMentorRoadmapsMany') throw new Error('insertMentorRoadmapsMany failed')
      roadmapIds.forEach(roadmapId => state.mentorRoadmaps.push({ mentor_user_id: mentorUserId, roadmap_id: roadmapId }))
    },
    async findAllMentorStudents() { return state.mentorStudents },
    async findMentorStudentIds(mentorUserId) {
      return state.mentorStudents.filter(row => row.mentor_user_id === mentorUserId).map(row => row.student_user_id)
    },
    async deleteMentorStudents(mentorUserId) {
      state.mentorStudents = state.mentorStudents.filter(row => row.mentor_user_id !== mentorUserId)
    },
    async deleteMentorStudentLinksForStudent(studentUserId) {
      state.mentorStudents = state.mentorStudents.filter(row => row.student_user_id !== studentUserId)
    },
    async insertMentorStudentsMany(mentorUserId, studentIds) {
      if (state.failOn === 'insertMentorStudentsMany') throw new Error('insertMentorStudentsMany failed')
      studentIds.forEach(studentId => state.mentorStudents.push({ mentor_user_id: mentorUserId, student_user_id: studentId }))
    },
    async deleteGroupMemberLinks(userId) {
      state.calls.push(`deleteGroupMemberLinks:${userId}`)
    },
    async deleteGroupMentorLinks(userId) {
      state.calls.push(`deleteGroupMentorLinks:${userId}`)
    },
    async convertMentorOwnedGroupsToAdmin(mentorUserId) {
      state.calls.push(`convertMentorOwnedGroupsToAdmin:${mentorUserId}`)
      return []
    },
    async releaseMentorSubgroupMembers(_nowIso, mentorUserId) {
      state.calls.push(`releaseMentorSubgroupMembers:${mentorUserId ?? 'all'}`)
      return []
    },
    async releaseMentorSubgroupRoadmaps(mentorUserId) {
      state.calls.push(`releaseMentorSubgroupRoadmaps:${mentorUserId}`)
      return []
    }
  }

  const dashboards: DashboardRepository = {
    async get() { return { overview: { total_users: users.length } } as unknown as AdminDashboardData }
  }

  const userActivity = {
    async list() {
      return { generated_at: nowIso, online_window_seconds: 120, activity_window_days: 30, users: [] }
    },
    async getDetail() {
      return null
    }
  }

  const service = makeAdminService({
    users: repository,
    dashboards,
    userActivity,
    roadmaps: { findExistingIds: async ids => ids.filter(id => state.roadmaps.includes(id)) },
    // Fake unit of work with real rollback semantics over the in-memory state.
    unitOfWork: {
      async run(work) {
        state.transactions.started += 1
        const snapshot = structuredClone({
          users: state.users,
          access: state.access,
          mentorRoadmaps: state.mentorRoadmaps,
          mentorStudents: state.mentorStudents,
          sessions: state.sessions
        })
        try {
          return await work({ users: repository })
        } catch (error) {
          Object.assign(state, snapshot)
          state.transactions.rolledBack += 1
          throw error
        }
      }
    }
  }, () => new Date('2026-02-03T04:05:06.000Z'))

  return { state, service }
}

describe('admin rules: deactivating users', () => {
  it('does not allow an admin to deactivate their own account', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'admin')])

    expect(await service.updateUser({ id: 1 }, 1, { action: 'set_active', is_active: false }))
      .toEqual({ status: 'rejected', violation: 'cannot_deactivate_self' })
    expect(state.calls).not.toContain('updateActive')
  })

  it('does not allow deactivating the last active admin', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'admin', { is_active: 0 })])

    expect(await service.updateUser({ id: 3 }, 1, { action: 'set_active', is_active: false }))
      .toEqual({ status: 'rejected', violation: 'last_active_admin' })
    expect(state.calls.filter(call => call === 'countActiveAdmins')).toHaveLength(1)
    expect(state.users[0].is_active).toBe(1)
  })

  it('deactivates another admin when someone else remains active, revoking their sessions', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'admin')])

    const outcome = await service.updateUser({ id: 1 }, 2, { action: 'set_active', is_active: false })

    expect(outcome).toMatchObject({
      status: 'ok',
      audit: { action: 'user.deactivate', details: { email: 'user2@example.com' } }
    })
    expect(state.sessions).toEqual([1])
  })

  it('reactivating keeps sessions untouched and never needs the admin count', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'user', { is_active: 0 })])

    const outcome = await service.updateUser({ id: 1 }, 2, { action: 'set_active', is_active: true })

    expect(outcome).toMatchObject({ status: 'ok', audit: { action: 'user.activate' } })
    expect(state.calls).toEqual(['updateActive'])
  })

  it('reports an unknown target', async () => {
    const { service } = setup([user(1, 'admin')])
    expect(await service.updateUser({ id: 1 }, 99, { action: 'set_active', is_active: false })).toEqual({ status: 'not_found' })
  })
})

describe('admin rules: roadmap access', () => {
  it('admins keep full access without enrollment while mentors can enroll only in non-managed roadmaps', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'admin'), user(3, 'mentor')])
    state.mentorRoadmaps.push({ mentor_user_id: 3, roadmap_id: 1 })

    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1] }))
      .toEqual({ status: 'rejected', violation: 'admin_has_full_access' })
    expect(await service.updateUser({ id: 1 }, 3, { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1] }))
      .toEqual({ status: 'rejected', violation: 'cannot_enroll_in_managed_roadmap' })

    const mentorEnrolled = await service.updateUser({ id: 1 }, 3, { action: 'set_roadmap_access', roadmap_ids: [2] })
    expect(mentorEnrolled).toMatchObject({
      status: 'ok',
      user: {
        id: 3,
        role: 'mentor',
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [2],
        managed_roadmap_ids: [1]
      },
      audit: {
        action: 'user.update_roadmap_access',
        details: { can_view_all_roadmaps: true, roadmap_ids: [2] }
      }
    })
  })

  it('rejects unrestricted view_all access for students', async () => {
    const { service } = setup([user(1, 'admin'), user(2, 'user')])

    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_roadmap_access', can_view_all_roadmaps: true }))
      .toEqual({ status: 'rejected', violation: 'students_require_explicit_access' })
  })

  it('rejects grants that reference roadmaps that do not exist', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'user')])

    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1, 99] }))
      .toEqual({ status: 'rejected', violation: 'unknown_roadmaps' })
    expect(state.calls).not.toContain('updateFlag')
  })

  it('replaces the grants and returns the student with their explicit access ids', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'user', { can_view_all_roadmaps: 1 })])
    state.access.push({ user_id: 2, roadmap_id: 3 })

    const outcome = await service.updateUser({ id: 1 }, 2, { action: 'set_roadmap_access', roadmap_ids: [1, 2] })

    expect(outcome).toMatchObject({
      status: 'ok',
      user: {
        id: 2,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [1, 2],
        managed_roadmap_ids: [],
        managed_student_ids: []
      },
      audit: { action: 'user.update_roadmap_access', details: { can_view_all_roadmaps: false, roadmap_ids: [1, 2] } }
    })
  })

  it('exposes the effective visibility flag derived from role', () => {
    expect(effectiveCanViewAll({ role: 'admin', can_view_all_roadmaps: 0 })).toBe(1)
    expect(effectiveCanViewAll({ role: 'mentor', can_view_all_roadmaps: 0 })).toBe(1)
    expect(effectiveCanViewAll({ role: 'user', can_view_all_roadmaps: 0 })).toBe(0)
    expect(effectiveCanViewAll({ role: 'user', can_view_all_roadmaps: 1 })).toBe(0)
  })
})

describe('admin rules: role changes and mentor assignments', () => {
  it('prevents an admin from changing their own role or demoting the last active admin', async () => {
    const { service } = setup([user(1, 'admin'), user(2, 'admin', { is_active: 0 })])

    expect(await service.updateUser({ id: 1 }, 1, { action: 'set_role', role: 'mentor' }))
      .toEqual({ status: 'rejected', violation: 'cannot_change_own_role' })

    expect(await service.updateUser({ id: 99 }, 1, { action: 'set_role', role: 'user' }))
      .toEqual({ status: 'rejected', violation: 'last_active_admin' })
  })

  it('changes role atomically, cleans up previous role links and revokes sessions', async () => {
    const { service, state } = setup([
      user(1, 'admin'),
      user(2, 'mentor'),
      user(3, 'user')
    ])
    state.mentorRoadmaps.push({ mentor_user_id: 2, roadmap_id: 1 })
    state.mentorStudents.push({ mentor_user_id: 2, student_user_id: 3 })
    state.access.push({ user_id: 3, roadmap_id: 1 })

    const demotedMentor = await service.updateUser({ id: 1 }, 2, { action: 'set_role', role: 'user' })
    expect(demotedMentor).toMatchObject({
      status: 'ok',
      user: { id: 2, role: 'user', can_view_all_roadmaps: 0, managed_roadmap_ids: [], managed_student_ids: [] },
      audit: { action: 'user.update_role', details: { previous_role: 'mentor', role: 'user' } }
    })
    expect(state.mentorRoadmaps).toEqual([])
    expect(state.mentorStudents).toEqual([])
    expect(state.sessions).toEqual([1, 3])

    // Re-attach student 3 to another mentor, then promote student 3 to mentor:
    // a promoted student keeps their enrollments and mentor-student links.
    state.mentorStudents.push({ mentor_user_id: 99, student_user_id: 3 })
    const promotedStudent = await service.updateUser({ id: 1 }, 3, { action: 'set_role', role: 'mentor' })
    expect(promotedStudent).toMatchObject({
      status: 'ok',
      user: { id: 3, role: 'mentor', can_view_all_roadmaps: 1, roadmap_access_ids: [1] },
      audit: { action: 'user.update_role', details: { previous_role: 'user', role: 'mentor' } }
    })
    expect(state.access).toEqual([{ user_id: 3, roadmap_id: 1 }])
    expect(state.mentorStudents).toEqual([{ mentor_user_id: 99, student_user_id: 3 }])
    // Promoting a mentor to admin also clears their learner enrollments and mentor-student links.
    state.access.push({ user_id: 3, roadmap_id: 2 })
    state.mentorRoadmaps.push({ mentor_user_id: 3, roadmap_id: 1 })
    state.mentorStudents.push({ mentor_user_id: 99, student_user_id: 3 })
    const promotedAdmin = await service.updateUser({ id: 1 }, 3, { action: 'set_role', role: 'admin' })
    expect(promotedAdmin).toMatchObject({
      status: 'ok',
      user: { id: 3, role: 'admin', can_view_all_roadmaps: 1, roadmap_access_ids: [], managed_roadmap_ids: [], managed_student_ids: [] }
    })
    expect(state.access).toEqual([])
    expect(state.mentorRoadmaps).toEqual([])
    expect(state.mentorStudents).toEqual([])
    expect(state.sessions).toEqual([1])
  })

  it('prunes overlapping learner enrollments when assigning managed roadmaps and allows peer mentors as students', async () => {
    const { service, state } = setup([
      user(1, 'admin'),
      user(2, 'mentor'),
      user(3, 'mentor'),
      user(4, 'user')
    ])
    state.access.push({ user_id: 2, roadmap_id: 1 }, { user_id: 2, roadmap_id: 3 })

    const mentorRoadmaps = await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_roadmaps', roadmap_ids: [1] })
    expect(mentorRoadmaps).toMatchObject({
      status: 'ok',
      user: { id: 2, managed_roadmap_ids: [1], roadmap_access_ids: [3] }
    })

    // Cannot assign self or admin as student, but can assign another mentor and a user.
    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [2] }))
      .toEqual({ status: 'rejected', violation: 'invalid_students' })
    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [1] }))
      .toEqual({ status: 'rejected', violation: 'invalid_students' })

    const peerStudents = await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [3, 4] })
    expect(peerStudents).toMatchObject({
      status: 'ok',
      user: { id: 2, managed_student_ids: [3, 4] }
    })
  })

  it('assigns managed roadmaps and students only to mentor accounts with validation and rollback', async () => {
    const { service, state } = setup([
      user(1, 'admin'),
      user(2, 'mentor'),
      user(3, 'user'),
      user(4, 'user')
    ])

    expect(await service.updateUser({ id: 1 }, 3, { action: 'set_mentor_roadmaps', roadmap_ids: [1] }))
      .toEqual({ status: 'rejected', violation: 'target_not_mentor' })
    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_roadmaps', roadmap_ids: [1, 99] }))
      .toEqual({ status: 'rejected', violation: 'unknown_roadmaps' })

    const roadmapsOutcome = await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_roadmaps', roadmap_ids: [1, 2] })
    expect(roadmapsOutcome).toMatchObject({
      status: 'ok',
      user: { id: 2, managed_roadmap_ids: [1, 2] },
      audit: { action: 'mentor.update_roadmaps', details: { email: 'user2@example.com', roadmap_ids: [1, 2] } }
    })

    expect(await service.updateUser({ id: 1 }, 3, { action: 'set_mentor_students', student_ids: [4] }))
      .toEqual({ status: 'rejected', violation: 'target_not_mentor' })
    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [2, 3] }))
      .toEqual({ status: 'rejected', violation: 'invalid_students' })
    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [1, 3] }))
      .toEqual({ status: 'rejected', violation: 'invalid_students' })
    expect(await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [3, 99] }))
      .toEqual({ status: 'rejected', violation: 'invalid_students' })

    const studentsOutcome = await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [3, 4] })
    expect(studentsOutcome).toMatchObject({
      status: 'ok',
      user: { id: 2, managed_roadmap_ids: [1, 2], managed_student_ids: [3, 4] },
      audit: { action: 'mentor.update_students', details: { email: 'user2@example.com', student_ids: [3, 4] } }
    })

    state.failOn = 'insertMentorStudentsMany'
    await expect(service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [3] }))
      .rejects.toThrow('insertMentorStudentsMany failed')
    expect(state.mentorStudents).toEqual([
      { mentor_user_id: 2, student_user_id: 3 },
      { mentor_user_id: 2, student_user_id: 4 }
    ])
  })
})

describe('admin use cases: users and passwords', () => {
  it('replaces the access inside one unit of work and rolls it back when a write fails', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'user', { can_view_all_roadmaps: 0 })])
    state.access.push({ user_id: 2, roadmap_id: 3 })
    state.failOn = 'insertRoadmapAccessMany'

    await expect(service.updateUser({ id: 1 }, 2, { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1] }))
      .rejects.toThrow('insertRoadmapAccessMany failed')

    expect(state.transactions).toEqual({ started: 1, rolledBack: 1 })
    expect(state.access).toEqual([{ user_id: 2, roadmap_id: 3 }])
  })

  it('opens one unit of work per write use case and none for rejected commands', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'user')])

    await service.updateUser({ id: 1 }, 2, { action: 'set_roadmap_access', roadmap_ids: [1] })
    await service.updateUser({ id: 1 }, 2, { action: 'set_active', is_active: false })
    await service.updateUser({ id: 1 }, 2, { action: 'reset_password', password: 'another-valid-password' })
    expect(state.transactions).toEqual({ started: 3, rolledBack: 0 })

    await service.updateUser({ id: 1 }, 1, { action: 'set_active', is_active: false })
    await service.updateUser({ id: 1 }, 99, { action: 'set_active', is_active: true })
    expect(state.transactions.started).toBe(3)
  })

  it('rolls the deactivation back when revoking sessions fails, and propagates the error', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'user')])
    state.failOn = 'deleteSessions'

    await expect(service.updateUser({ id: 1 }, 2, { action: 'set_active', is_active: false }))
      .rejects.toThrow('deleteSessions failed')

    expect(state.transactions.rolledBack).toBe(1)
    expect(state.users[1].is_active).toBe(1)
    expect(state.sessions).toEqual([1, 2])
  })

  it('lists users with their roadmap access, mentor assignments and effective visibility', async () => {
    const { service, state } = setup([
      user(1, 'admin', { can_view_all_roadmaps: 0 }),
      user(2, 'user', { can_view_all_roadmaps: 1 }),
      user(3, 'mentor', { can_view_all_roadmaps: 0 })
    ])
    state.access.push({ user_id: 2, roadmap_id: 2 }, { user_id: 2, roadmap_id: 1 })
    state.mentorRoadmaps.push({ mentor_user_id: 3, roadmap_id: 2 })
    state.mentorStudents.push({ mentor_user_id: 3, student_user_id: 2 })

    expect(await service.listUsers()).toMatchObject([
      { id: 1, can_view_all_roadmaps: 1, roadmap_access_ids: [], managed_roadmap_ids: [], managed_student_ids: [] },
      { id: 2, can_view_all_roadmaps: 0, roadmap_access_ids: [2, 1], managed_roadmap_ids: [], managed_student_ids: [] },
      { id: 3, can_view_all_roadmaps: 1, roadmap_access_ids: [], managed_roadmap_ids: [2], managed_student_ids: [2] }
    ])
  })

  it('creates users with role-appropriate visibility defaults and reports duplicated emails', async () => {
    const { service } = setup([user(1, 'admin')])

    expect(await service.createUser({ email: 'new@example.com', password: 'a-valid-password-1' }))
      .toMatchObject({
        status: 'created',
        role: 'user',
        id: 2,
        user: { id: 2, can_view_all_roadmaps: 0, roadmap_access_ids: [], managed_roadmap_ids: [], managed_student_ids: [] }
      })
    expect(await service.createUser({ email: 'mentor@example.com', role: 'mentor', password: 'a-valid-password-1' }))
      .toMatchObject({
        status: 'created',
        role: 'mentor',
        id: 3,
        user: { id: 3, role: 'mentor', can_view_all_roadmaps: 1, managed_roadmap_ids: [], managed_student_ids: [] }
      })
    expect(await service.createUser({ email: 'new@example.com', password: 'a-valid-password-1' }))
      .toEqual({ status: 'duplicate_email' })
  })

  it('resets the password and revokes every session of the user', async () => {
    const { service, state } = setup([user(1, 'admin'), user(2, 'user')])

    const outcome = await service.updateUser({ id: 1 }, 2, { action: 'reset_password', password: 'another-valid-password' })

    expect(outcome).toMatchObject({ status: 'ok', audit: { action: 'user.reset_password' } })
    expect(state.sessions).toEqual([1])
  })

  it('delegates the dashboard to its repository', async () => {
    const { service } = setup([user(1, 'admin')])
    expect(await service.getDashboard()).toMatchObject({ overview: { total_users: 1 } })
  })

  it('scopes listUsers to assigned students (including peer mentors) and visible roadmaps for mentors', async () => {
    const { service, state } = setup([
      user(1, 'admin'),
      user(2, 'mentor'),
      user(3, 'user'),
      user(4, 'mentor')
    ])
    state.access.push(
      { user_id: 3, roadmap_id: 1 },
      { user_id: 3, roadmap_id: 2 },
      { user_id: 4, roadmap_id: 1 }
    )

    expect(await service.listUsers({ allowedUserIds: [], visibleRoadmapIdsByUser: { 3: [1] } })).toEqual([])

    // Pair rule: roadmap 1 is authorized for student 3, roadmaps 1 and 2 are not for mentor 4
    const scoped = await service.listUsers({
      allowedUserIds: [1, 3, 4],
      visibleRoadmapIdsByUser: { 3: [1], 4: [] }
    })
    expect(scoped).toHaveLength(2)
    expect(scoped[0]).toMatchObject({
      id: 3,
      role: 'user',
      roadmap_access_ids: [1],
      actionable_roadmap_ids: [1]
    })
    expect(scoped[1]).toMatchObject({
      id: 4,
      role: 'mentor',
      roadmap_access_ids: [],
      actionable_roadmap_ids: []
    })
  })

  it('merges mentor roadmap enrollment updates while preserving enrollments outside mentor scope', async () => {
    const { service, state } = setup([
      user(1, 'admin'),
      user(2, 'mentor'),
      user(3, 'user')
    ], [1, 2, 3])
    state.access.push(
      { user_id: 3, roadmap_id: 1 },
      { user_id: 3, roadmap_id: 3 } // outside mentor's managed roadmaps [1, 2]
    )

    const outcome = await service.updateUser(
      { id: 2 },
      3,
      { action: 'set_roadmap_access', roadmap_ids: [2] },
      { mentorRoadmapIds: [1, 2] }
    )

    expect(outcome).toMatchObject({
      status: 'ok',
      user: {
        id: 3,
        roadmap_access_ids: [2]
      },
      audit: {
        action: 'user.update_roadmap_access',
        details: { email: 'user3@example.com', can_view_all_roadmaps: false, roadmap_ids: [3, 2] }
      }
    })
    expect(state.access).toEqual([
      { user_id: 3, roadmap_id: 3 },
      { user_id: 3, roadmap_id: 2 }
    ])
  })

  it('cleans up group links and releases mentor sub-groups on role, mentor roadmap and mentor student updates', async () => {
    const { service, state } = setup([
      user(1, 'admin'),
      user(2, 'mentor'),
      user(3, 'user')
    ], [1, 2])

    await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_roadmaps', roadmap_ids: [1] })
    await service.updateUser({ id: 1 }, 2, { action: 'set_mentor_students', student_ids: [3] })
    await service.updateUser({ id: 1 }, 2, { action: 'set_role', role: 'user' })
    await service.updateUser({ id: 1 }, 3, { action: 'set_role', role: 'admin' })

    expect(state.calls).toContain('releaseMentorSubgroupRoadmaps:2')
    expect(state.calls).toContain('releaseMentorSubgroupMembers:2')
    expect(state.calls).toContain('deleteGroupMentorLinks:2')
    expect(state.calls).toContain('convertMentorOwnedGroupsToAdmin:2')
    expect(state.calls).toContain('deleteGroupMemberLinks:3')
    expect(state.calls).toContain('releaseMentorSubgroupMembers:all')
    // Sub-groups are converted before the release so they are not emptied as stale
    expect(state.calls.indexOf('convertMentorOwnedGroupsToAdmin:2'))
      .toBeLessThan(state.calls.lastIndexOf('releaseMentorSubgroupMembers:all'))
  })
})

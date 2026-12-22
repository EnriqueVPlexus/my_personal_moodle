import { describe, expect, it } from 'vitest'
import { CONNECTION_INACTIVITY_GAP_SECONDS, makeAuthService } from '../../lib/domains/auth/service'
import {
  canUserManageRoadmap,
  canUserParticipateInRoadmap,
  hashToken,
  isSetupTokenValid,
  scopeAllowsRoadmap
} from '../../lib/domains/auth/policy'
import { hashPassword } from '../../lib/domains/auth/password'
import type {
  AccountRepository,
  ConnectionSessionRepository,
  ConnectionSessionRow,
  LoginUserRow,
  RateLimitRepository,
  RateLimitRow,
  SessionRepository,
  SessionUserRow
} from '../../lib/domains/auth/ports'

type FakeState = {
  sessions: Array<{ userId: number; tokenHash: string; expiresAt: string; lastSeen: string }>
  connectionSessions: ConnectionSessionRow[]
  users: Array<LoginUserRow & { is_active: number; can_view_all_roadmaps: number }>
  access: Array<{ user_id: number; roadmap_id: number }>
  mentorRoadmaps: Array<{ mentor_user_id: number; roadmap_id: number }>
  mentorStudents: Array<{ mentor_user_id: number; student_user_id: number }>
  limits: Map<string, RateLimitRow>
}

function createFakes(now: () => Date) {
  const state: FakeState = {
    sessions: [],
    connectionSessions: [],
    users: [],
    access: [],
    mentorRoadmaps: [],
    mentorStudents: [],
    limits: new Map()
  }

  const sessions: SessionRepository = {
    async deleteExpired(nowIso) {
      state.sessions = state.sessions.filter(session => session.expiresAt > nowIso)
    },
    async insert({ userId, tokenHash, expiresAt, nowIso }) {
      state.sessions.push({ userId, tokenHash, expiresAt, lastSeen: nowIso })
    },
    async findUserIdByTokenHash(tokenHash) {
      return state.sessions.find(session => session.tokenHash === tokenHash)?.userId
    },
    async deleteByTokenHash(tokenHash) {
      state.sessions = state.sessions.filter(session => session.tokenHash !== tokenHash)
    },
    async findActiveUser(tokenHash, nowIso): Promise<SessionUserRow | undefined> {
      const session = state.sessions.find(item => item.tokenHash === tokenHash && item.expiresAt > nowIso)
      const user = state.users.find(item => item.id === session?.userId && item.is_active === 1)
      return user ? { id: user.id, email: user.email, name: user.name, role: user.role } : undefined
    },
    async touch(tokenHash, nowIso) {
      const session = state.sessions.find(item => item.tokenHash === tokenHash)
      if (session) session.lastSeen = nowIso
    }
  }

  const connectionSessions: ConnectionSessionRepository = {
    async findLatestOpen(userId) {
      return [...state.connectionSessions]
        .reverse()
        .find(row => row.user_id === userId && row.ended_at === null)
    },
    async insert({ userId, startedAt, lastSeenAt, durationSeconds }) {
      const id = state.connectionSessions.length + 1
      state.connectionSessions.push({
        id,
        user_id: userId,
        started_at: startedAt,
        last_seen_at: lastSeenAt,
        ended_at: null,
        duration_seconds: durationSeconds
      })
      return id
    },
    async updateHeartbeat(id, { lastSeenAt, durationSeconds }) {
      const target = state.connectionSessions.find(row => row.id === id)
      if (target) {
        target.last_seen_at = lastSeenAt
        target.duration_seconds = durationSeconds
      }
    },
    async close(id, { lastSeenAt, endedAt, durationSeconds }) {
      const target = state.connectionSessions.find(row => row.id === id)
      if (target) {
        target.last_seen_at = lastSeenAt
        target.ended_at = endedAt
        target.duration_seconds = durationSeconds
      }
    }
  }

  const accounts: AccountRepository = {
    async findActiveLoginUser(email) {
      return state.users.find(user => user.email === email && user.is_active === 1)
    },
    async findReadSettings(userId) {
      const user = state.users.find(item => item.id === userId && item.is_active === 1)
      return user ? { can_view_all_roadmaps: user.can_view_all_roadmaps } : undefined
    },
    async listAccessibleRoadmapIds(userId) {
      return state.access.filter(row => row.user_id === userId).map(row => row.roadmap_id)
    },
    async listManagedRoadmapIds(mentorUserId) {
      return state.mentorRoadmaps
        .filter(row => row.mentor_user_id === mentorUserId)
        .map(row => row.roadmap_id)
        .sort((a, b) => a - b)
    },
    async listManagedStudentIds(mentorUserId) {
      return state.mentorStudents
        .filter(row => row.mentor_user_id === mentorUserId)
        .map(row => row.student_user_id)
        .sort((a, b) => a - b)
    },
    async listMentorStudentRoadmapPairs(mentorUserId) {
      // Direct pairs only: no groups in this in-memory fake
      const students = state.mentorStudents.filter(row => row.mentor_user_id === mentorUserId)
      const roadmaps = state.mentorRoadmaps.filter(row => row.mentor_user_id === mentorUserId)
      return students.flatMap(student =>
        roadmaps.map(roadmap => ({ student_user_id: student.student_user_id, roadmap_id: roadmap.roadmap_id }))
      )
    },
    async countUsers() {
      return state.users.length
    },
    async insertFirstAdmin({ email, name, passwordHash }) {
      if (state.users.length > 0) return { status: 'already_configured' }
      const id = state.users.length + 1
      state.users.push({
        id, email, name, role: 'admin', password_hash: passwordHash, is_active: 1, can_view_all_roadmaps: 1
      })
      return { status: 'created', userId: id }
    }
  }

  const rateLimits: RateLimitRepository = {
    async deleteExpired(nowIso) {
      for (const [key, row] of state.limits.entries()) {
        if (row.reset_at <= nowIso) state.limits.delete(key)
      }
    },
    async increment(key, nowIso, resetAt) {
      const existing = state.limits.get(key)
      const nextCount = !existing || existing.reset_at <= nowIso ? 1 : existing.attempt_count + 1
      const nextResetAt = !existing || existing.reset_at <= nowIso ? resetAt : existing.reset_at
      state.limits.set(key, { attempt_count: nextCount, reset_at: nextResetAt })
      return nextCount
    },
    async remove(key) {
      state.limits.delete(key)
    }
  }

  return { state, ports: { sessions, connectionSessions, accounts, rateLimits }, now }
}

function setup(options: { readAuthRequired?: boolean } = {}) {
  let current = new Date('2026-01-01T00:00:00.000Z')
  const fakes = createFakes(() => current)
  const service = makeAuthService(fakes.ports, {
    readAuthRequired: () => options.readAuthRequired ?? false,
    now: () => current
  })
  return {
    ...fakes,
    service,
    advance(ms: number) {
      current = new Date(current.getTime() + ms)
    }
  }
}

function addUser(
  state: FakeState,
  user: Partial<FakeState['users'][number]> & Pick<FakeState['users'][number], 'id' | 'role'>
) {
  state.users.push({
    email: `user${user.id}@example.com`,
    name: null,
    password_hash: '',
    is_active: 1,
    can_view_all_roadmaps: 1,
    ...user
  })
}

describe('auth service: sessions and authorization', () => {
  it('starts a session, authenticates with its token and ends it', async () => {
    const { service, state } = setup()
    addUser(state, { id: 1, role: 'admin' })

    const { token } = await service.startSession(1)
    expect(state.sessions[0].tokenHash).toBe(hashToken(token))
    expect(await service.authenticate(token)).toMatchObject({ id: 1, role: 'admin' })

    await service.endSession(token)
    expect(await service.authenticate(token)).toBeNull()
  })

  it('rejects missing tokens, expired sessions and unknown roles', async () => {
    const { service, state, advance } = setup()
    addUser(state, { id: 1, role: 'user' })
    addUser(state, { id: 2, role: 'owner' as never })

    expect(await service.authenticate(undefined)).toBeNull()

    const { token, maxAgeSeconds } = await service.startSession(1)
    advance((maxAgeSeconds + 1) * 1000)
    expect(await service.authenticate(token)).toBeNull()

    const { token: ownerToken } = await service.startSession(2)
    expect(await service.authenticate(ownerToken)).toBeNull()
  })

  it('distinguishes unauthenticated from forbidden when checking the admin role', async () => {
    const { service, state } = setup()
    addUser(state, { id: 1, role: 'admin' })
    addUser(state, { id: 2, role: 'user' })
    const admin = await service.startSession(1)
    const user = await service.startSession(2)

    expect(await service.authorize('missing', 'admin')).toEqual({ ok: false, reason: 'unauthenticated' })
    expect(await service.authorize(user.token, 'admin')).toEqual({ ok: false, reason: 'forbidden' })
    expect(await service.authorize(user.token, 'user')).toMatchObject({ ok: true })
    expect(await service.authorize(admin.token, 'admin')).toMatchObject({ ok: true })
  })

  it('authenticates mentors with managed_roadmap_ids, enforces mentor/admin boundaries and loads mentor scope', async () => {
    const { service, state } = setup()
    addUser(state, { id: 1, role: 'admin' })
    addUser(state, { id: 2, role: 'mentor' })
    addUser(state, { id: 3, role: 'user' })
    state.mentorRoadmaps.push({ mentor_user_id: 2, roadmap_id: 10 }, { mentor_user_id: 2, roadmap_id: 4 })
    state.mentorStudents.push({ mentor_user_id: 2, student_user_id: 3 })
    state.access.push(
      { user_id: 2, roadmap_id: 4 },
      { user_id: 2, roadmap_id: 7 },
      { user_id: 3, roadmap_id: 7 }
    )

    const admin = await service.startSession(1)
    const mentor = await service.startSession(2)
    const student = await service.startSession(3)

    const authMentor = await service.authenticate(mentor.token)
    expect(authMentor).toMatchObject({
      id: 2,
      role: 'mentor',
      managed_roadmap_ids: [4, 10],
      enrolled_roadmap_ids: [7]
    })
    const authStudent = await service.authenticate(student.token)
    expect(authStudent).toMatchObject({
      id: 3,
      role: 'user',
      enrolled_roadmap_ids: [7]
    })
    expect(await service.getMentorScope(2)).toEqual({
      roadmapIds: [4, 10],
      studentIds: [3],
      roadmapIdsByStudent: { 3: [4, 10] },
      pairRoadmapIds: [4, 10]
    })

    expect(await service.authorize(mentor.token, 'admin')).toEqual({ ok: false, reason: 'forbidden' })
    expect(await service.authorize(mentor.token, 'mentor')).toMatchObject({ ok: true, value: { id: 2, role: 'mentor' } })
    expect(await service.authorize(admin.token, 'mentor')).toMatchObject({ ok: true, value: { id: 1, role: 'admin' } })
    expect(await service.authorize(student.token, 'mentor')).toEqual({ ok: false, reason: 'forbidden' })
    expect(await service.authorize(mentor.token, 'user')).toMatchObject({ ok: true, value: { id: 2 } })

    expect(canUserManageRoadmap({ role: 'admin' }, 99)).toBe(true)
    expect(canUserManageRoadmap(authMentor, 4)).toBe(true)
    expect(canUserManageRoadmap(authMentor, '10')).toBe(true)
    expect(canUserManageRoadmap(authMentor, 99)).toBe(false)
    expect(canUserManageRoadmap({ role: 'user', managed_roadmap_ids: [4] }, 4)).toBe(false)
    expect(canUserManageRoadmap(null, 4)).toBe(false)

    expect(canUserParticipateInRoadmap({ role: 'admin' }, 99)).toBe(true)
    expect(canUserParticipateInRoadmap(authMentor, 4)).toBe(false)
    expect(canUserParticipateInRoadmap(authMentor, 10)).toBe(false)
    expect(canUserParticipateInRoadmap(authMentor, 7)).toBe(true)
    expect(canUserParticipateInRoadmap(authMentor, '7')).toBe(true)
    expect(canUserParticipateInRoadmap(authMentor, 99)).toBe(false)
    expect(canUserParticipateInRoadmap(authStudent, 7)).toBe(true)
    expect(canUserParticipateInRoadmap(authStudent, 4)).toBe(false)
    expect(canUserParticipateInRoadmap(null, 7)).toBe(false)
    expect(canUserParticipateInRoadmap({ role: 'mentor', managed_roadmap_ids: [7], enrolled_roadmap_ids: [7] }, 7)).toBe(false)
  })

  it('only requires a session for reads when configured', async () => {
    const open = setup()
    expect(await open.service.authorizeRead(undefined)).toEqual({ ok: true, value: null })

    const closed = setup({ readAuthRequired: true })
    expect(await closed.service.authorizeRead(undefined)).toEqual({ ok: false, reason: 'unauthenticated' })
  })
})

describe('auth service: roadmap read scope', () => {
  it('gives anonymous visitors full access unless reads require auth', async () => {
    const open = setup()
    expect(await open.service.resolveReadScope(undefined)).toEqual({
      ok: true,
      value: { user: null, allRoadmaps: true, roadmapIds: [] }
    })

    const closed = setup({ readAuthRequired: true })
    expect(await closed.service.resolveReadScope(undefined)).toEqual({ ok: false, reason: 'unauthenticated' })
  })

  it('always gives admins full access, even with restricted flags', async () => {
    const { service, state } = setup()
    addUser(state, { id: 1, role: 'admin', can_view_all_roadmaps: 0 })
    const { token } = await service.startSession(1)

    const result = await service.resolveReadScope(token)
    expect(result).toMatchObject({ ok: true, value: { allRoadmaps: true, roadmapIds: [] } })
  })

  it('always gives mentors full read access to the catalog', async () => {
    const { service, state } = setup()
    addUser(state, { id: 2, role: 'mentor', can_view_all_roadmaps: 0 })
    state.mentorRoadmaps.push({ mentor_user_id: 2, roadmap_id: 5 })
    const { token } = await service.startSession(2)

    const result = await service.resolveReadScope(token)
    expect(result).toMatchObject({
      ok: true,
      value: {
        user: { id: 2, role: 'mentor', managed_roadmap_ids: [5] },
        allRoadmaps: true,
        roadmapIds: []
      }
    })
  })

  it('restricts students strictly to user_roadmap_access even when can_view_all_roadmaps is set', async () => {
    const { service, state } = setup()
    addUser(state, { id: 2, role: 'user', can_view_all_roadmaps: 1 })
    state.access.push({ user_id: 2, roadmap_id: 7 }, { user_id: 2, roadmap_id: 8 }, { user_id: 3, roadmap_id: 9 })
    const { token } = await service.startSession(2)

    const result = await service.resolveReadScope(token)
    if (!result.ok) throw new Error('expected a scope')
    expect(result.value).toMatchObject({ allRoadmaps: false, roadmapIds: [7, 8] })
    expect(scopeAllowsRoadmap(result.value, '7')).toBe(true)
    expect(scopeAllowsRoadmap(result.value, ['8'])).toBe(true)
    expect(scopeAllowsRoadmap(result.value, '9')).toBe(false)
  })
})

describe('auth service: login and first-run setup', () => {
  it('logs in with a normalized email and a valid password only', async () => {
    const { service, state } = setup()
    addUser(state, {
      id: 1,
      role: 'user',
      email: 'ana@example.com',
      name: 'Ana',
      password_hash: await hashPassword('correct-horse-battery')
    })

    expect(await service.login('  ANA@example.com ', 'correct-horse-battery')).toEqual({
      ok: true,
      user: { id: 1, email: 'ana@example.com', name: 'Ana', role: 'user' }
    })
    expect(await service.login('ana@example.com', 'wrong-password-123')).toEqual({ ok: false })
    expect(await service.login('nobody@example.com', 'correct-horse-battery')).toEqual({ ok: false })
  })

  it('creates the first admin once and refuses afterwards', async () => {
    const { service, state } = setup()
    expect(await service.needsSetup()).toBe(true)

    const created = await service.createFirstAdmin({ email: 'root@example.com', name: 'Root', password: 'a-valid-password-1' })
    expect(created).toEqual({ status: 'created', userId: 1 })
    expect(state.users[0]).toMatchObject({ role: 'admin', email: 'root@example.com' })
    expect(await service.needsSetup()).toBe(false)

    expect(await service.createFirstAdmin({ email: 'other@example.com', password: 'a-valid-password-1' }))
      .toEqual({ status: 'already_configured' })
  })

  it('validates setup tokens in constant time and defaults by environment', () => {
    expect(isSetupTokenValid('secret', 'secret', true)).toBe(true)
    expect(isSetupTokenValid('Secret', 'secret', true)).toBe(false)
    expect(isSetupTokenValid(undefined, 'secret', false)).toBe(false)
    expect(isSetupTokenValid(undefined, undefined, false)).toBe(true)
    expect(isSetupTokenValid(undefined, undefined, true)).toBe(false)
  })
})

describe('auth service: rate limiting', () => {
  it('blocks after the maximum attempts and resets after the window', async () => {
    const { service, advance } = setup()
    const policy = { maxAttempts: 2, windowMs: 60_000 }

    expect((await service.registerAttempt('login:1.1.1.1', policy)).allowed).toBe(true)
    expect((await service.registerAttempt('login:1.1.1.1', policy)).allowed).toBe(true)
    expect((await service.registerAttempt('login:1.1.1.1', policy)).allowed).toBe(false)
    expect((await service.registerAttempt('login:2.2.2.2', policy)).allowed).toBe(true)

    advance(61_000)
    expect((await service.registerAttempt('login:1.1.1.1', policy)).allowed).toBe(true)
  })

  it('clears a bucket after a successful authentication', async () => {
    const { service } = setup()
    const policy = { maxAttempts: 1, windowMs: 60_000 }
    await service.registerAttempt('setup:ip', policy)
    await service.clearAttempts('setup:ip')

    expect((await service.registerAttempt('setup:ip', policy)).allowed).toBe(true)
  })
})

describe('auth service: connection sessions and heartbeat', () => {
  it('opens a visit on startSession, extends within 15 min, splits after inactivity and closes on endSession', async () => {
    const { service, state, advance } = setup()
    addUser(state, { id: 7, role: 'user' })

    const { token } = await service.startSession(7)
    expect(state.connectionSessions).toHaveLength(1)
    expect(state.connectionSessions[0]).toMatchObject({
      user_id: 7,
      started_at: '2026-01-01T00:00:00.000Z',
      last_seen_at: '2026-01-01T00:00:00.000Z',
      ended_at: null,
      duration_seconds: 0
    })

    // Within 15 min gap -> extends current visit
    advance(5 * 60 * 1000)
    await service.recordHeartbeat(7)
    expect(state.connectionSessions).toHaveLength(1)
    expect(state.connectionSessions[0]).toMatchObject({
      last_seen_at: '2026-01-01T00:05:00.000Z',
      ended_at: null,
      duration_seconds: 300
    })

    // Exceeding 15 min inactivity -> closes previous at lastSeen (300s) and opens a new one
    advance((CONNECTION_INACTIVITY_GAP_SECONDS + 120) * 1000)
    await service.recordHeartbeat(7)
    expect(state.connectionSessions).toHaveLength(2)
    expect(state.connectionSessions[0]).toMatchObject({
      last_seen_at: '2026-01-01T00:05:00.000Z',
      ended_at: '2026-01-01T00:05:00.000Z',
      duration_seconds: 300
    })
    expect(state.connectionSessions[1]).toMatchObject({
      started_at: '2026-01-01T00:22:00.000Z',
      ended_at: null,
      duration_seconds: 0
    })

    // Active logout within gap closes the second visit with elapsed duration
    advance(4 * 60 * 1000)
    await service.endSession(token)
    expect(state.connectionSessions[1]).toMatchObject({
      last_seen_at: '2026-01-01T00:26:00.000Z',
      ended_at: '2026-01-01T00:26:00.000Z',
      duration_seconds: 240
    })
  })
})

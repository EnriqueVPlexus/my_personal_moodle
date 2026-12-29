import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequest, withFakeTransaction, createResponse } from './helpers/api'
import { mentorScopeFixture } from './helpers/mentorScope'

const admin = { id: 1, email: 'admin@example.com', role: 'admin' as const }

async function mockBase(db: any) {
  vi.resetModules()
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(withFakeTransaction(db)) }))
  vi.doMock('../lib/http/audit', () => ({ writeAuditLog: vi.fn().mockResolvedValue(undefined) }))
}

describe('auth API handlers', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
    delete process.env.AUTH_SETUP_TOKEN
  })

  it('logs users in and rejects invalid credentials', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1, email: 'admin@example.com', role: 'admin', password_hash: 'hash' })
        .mockResolvedValueOnce(null),
      run: vi.fn()
    }
    await mockBase(db)
    vi.doMock('../lib/domains/auth/password', () => ({
      normalizeEmail: (email: string) => email.toLowerCase(),
      verifyPassword: vi.fn().mockResolvedValue(true)
    }))
    vi.doMock('../lib/http/auth', async () => ({
      ...(await vi.importActual('../lib/http/auth') as any),
      createSession: vi.fn().mockImplementation((_res: any) => _res.setHeader('Set-Cookie', 'moodle_session=token')),
      requireSameOrigin: vi.fn().mockReturnValue(true)
    }))
    const handler = (await import('../pages/api/auth/login')).default

    const okRes = createResponse()
    await handler(createRequest({ method: 'POST', body: { email: 'ADMIN@EXAMPLE.COM', password: 'valid-password' } }), okRes)
    expect(okRes.statusCode).toBe(200)
    expect(okRes.body.user.email).toBe('admin@example.com')

    const badRes = createResponse()
    await handler(createRequest({ method: 'POST', body: { email: 'missing@example.com', password: 'bad' } }), badRes)
    expect(badRes.statusCode).toBe(401)
  })

  it('returns current session and logs out', async () => {
    const db = { run: vi.fn() }
    await mockBase(db)
    vi.doMock('../lib/http/auth', async () => ({
      ...(await vi.importActual('../lib/http/auth') as any),
      getUserFromRequest: vi.fn().mockResolvedValue(admin),
      clearSession: vi.fn().mockImplementation((_req: any, res: any) => res.setHeader('Set-Cookie', 'moodle_session=; Max-Age=0')),
      requireSameOrigin: vi.fn().mockReturnValue(true)
    }))

    const me = (await import('../pages/api/auth/me')).default
    const logout = (await import('../pages/api/auth/logout')).default

    const meRes = createResponse()
    await me(createRequest({ method: 'GET' }), meRes)
    expect(meRes.body.user).toEqual(admin)

    const logoutRes = createResponse()
    await logout(createRequest({ method: 'POST' }), logoutRes)
    expect(logoutRes.body).toEqual({ ok: true })
  })

  it('reports setup status and creates the first admin', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValueOnce({ count: 0 }),
      run: vi.fn().mockResolvedValue({ lastID: 1 })
    }
    await mockBase(db)
    vi.doMock('../lib/domains/auth/password', () => ({
      normalizeEmail: (email: string) => email.toLowerCase(),
      validatePassword: vi.fn().mockReturnValue(null),
      hashPassword: vi.fn().mockResolvedValue('hash')
    }))
    vi.doMock('../lib/http/auth', async () => ({
      ...(await vi.importActual('../lib/http/auth') as any),
      createSession: vi.fn().mockImplementation((_res: any) => _res.setHeader('Set-Cookie', 'moodle_session=token')),
      requireSameOrigin: vi.fn().mockReturnValue(true),
      validateSetupToken: vi.fn().mockReturnValue(true)
    }))

    const status = (await import('../pages/api/auth/setup-status')).default
    const setup = (await import('../pages/api/auth/setup')).default

    const statusRes = createResponse()
    await status(createRequest({ method: 'GET' }), statusRes)
    expect(statusRes.body.needsSetup).toBe(true)

    const setupRes = createResponse()
    await setup(createRequest({
      method: 'POST',
      body: { email: 'ADMIN@EXAMPLE.COM', name: 'Admin', password: 'valid-password-123' }
    }), setupRes)
    expect(setupRes.statusCode).toBe(201)
    expect(setupRes.body.user.role).toBe('admin')
  })

  it('records active connection heartbeat on POST /api/auth/heartbeat and validates method/session', async () => {
    const db = {
      get: vi.fn().mockResolvedValue(undefined),
      run: vi.fn().mockResolvedValue({ lastID: 1, changes: 1 })
    }
    await mockBase(db)
    const requireUser = vi.fn((_req: any, res: any) => {
      if (requireUser.mock.calls.length === 2) {
        res.status(401).json({ error: 'Debes iniciar sesión.' })
        return null
      }
      return { id: 2, email: 'ana@example.com', role: 'user' as const }
    })
    vi.doMock('../lib/http/auth', async () => ({
      ...(await vi.importActual('../lib/http/auth') as any),
      requireSameOrigin: vi.fn().mockReturnValue(true),
      requireUser
    }))

    const handler = (await import('../pages/api/auth/heartbeat')).default

    const methodRes = createResponse()
    await handler(createRequest({ method: 'GET' }), methodRes)
    expect(methodRes.statusCode).toBe(405)
    expect(methodRes.headers.Allow).toBe('POST')

    const okRes = createResponse()
    await handler(createRequest({ method: 'POST' }), okRes)
    expect(okRes.statusCode).toBe(200)
    expect(okRes.body).toEqual({ ok: true })
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO user_connection_sessions'),
      [2, expect.any(String), expect.any(String), 0]
    )

    const unauthRes = createResponse()
    await handler(createRequest({ method: 'POST' }), unauthRes)
    expect(unauthRes.statusCode).toBe(401)
  })
})

describe('users API handlers', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('lists and creates users as admin', async () => {
    const db = {
      all: vi.fn()
        .mockResolvedValue([])
        .mockResolvedValueOnce([{ id: 1, email: 'admin@example.com', role: 'admin', is_active: 1 }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
      run: vi.fn().mockResolvedValue({ lastID: 2 }),
      get: vi.fn().mockResolvedValue({ id: 2, email: 'user@example.com', role: 'user', is_active: 1, can_view_all_roadmaps: 0 })
    }
    await mockBase(db)
    vi.doMock('../lib/http/auth', () => ({
      isValidRole: (role: unknown) => role === 'admin' || role === 'mentor' || role === 'user',
      requireAdmin: vi.fn().mockResolvedValue(admin),
      requireMentorOrAdmin: vi.fn().mockResolvedValue(admin),
      getMentorScope: vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [], studentIds: [] }))
    }))
    vi.doMock('../lib/domains/auth/password', () => ({
      normalizeEmail: (email: string) => email.toLowerCase(),
      validatePassword: vi.fn().mockReturnValue(null),
      hashPassword: vi.fn().mockResolvedValue('hash')
    }))
    const handler = (await import('../pages/api/users/index')).default

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET' }), getRes)
    expect(getRes.body).toEqual([
      expect.objectContaining({
        id: 1,
        email: 'admin@example.com',
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: []
      })
    ])

    const postRes = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: { email: 'USER@EXAMPLE.COM', role: 'user', password: 'valid-password-123' }
    }), postRes)
    expect(postRes.statusCode).toBe(201)
    expect(postRes.body.email).toBe('user@example.com')
  })

  it('deactivates, reactivates and resets passwords', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 0 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 0 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1 }),
      run: vi.fn().mockResolvedValue({ changes: 1 }),
      all: vi.fn().mockResolvedValue([])
    }
    await mockBase(db)
    vi.doMock('../lib/http/auth', () => ({
      requireAdmin: vi.fn().mockResolvedValue(admin),
      requireMentorOrAdmin: vi.fn().mockResolvedValue(admin),
      getMentorScope: vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [], studentIds: [] }))
    }))
    vi.doMock('../lib/domains/auth/password', () => ({
      validatePassword: vi.fn().mockReturnValue(null),
      hashPassword: vi.fn().mockResolvedValue('hash')
    }))
    const handler = (await import('../pages/api/users/[id]')).default

    const deactivateRes = createResponse()
    await handler(createRequest({ method: 'PATCH', query: { id: '2' }, body: { action: 'set_active', is_active: false } }), deactivateRes)
    expect(deactivateRes.statusCode).toBe(200)

    const activateRes = createResponse()
    await handler(createRequest({ method: 'PATCH', query: { id: '2' }, body: { action: 'set_active', is_active: true } }), activateRes)
    expect(activateRes.statusCode).toBe(200)

    const resetRes = createResponse()
    await handler(createRequest({ method: 'PATCH', query: { id: '2' }, body: { action: 'reset_password', password: 'new-password-123' } }), resetRes)
    expect(resetRes.statusCode).toBe(200)
  })

  it('updates per-user roadmap access, allows enrolling mentors outside managed roadmaps and rejects view_all/managed roadmaps', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1, can_view_all_roadmaps: 0 })
        .mockResolvedValueOnce({ id: 3, email: 'mentor@example.com', role: 'mentor', is_active: 1, can_view_all_roadmaps: 1 })
        .mockResolvedValueOnce({ id: 3, email: 'mentor@example.com', role: 'mentor', is_active: 1, can_view_all_roadmaps: 1 })
        .mockResolvedValueOnce({ id: 3, email: 'mentor@example.com', role: 'mentor', is_active: 1, can_view_all_roadmaps: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1 }),
      all: vi.fn(async (sql: string, params: unknown[] = []) => {
        if (sql.includes('FROM roadmaps')) {
          return params.filter(id => id === 1 || id === 2).map(id => ({ id }))
        }
        if (sql.includes('FROM mentor_roadmaps')) return [{ roadmap_id: 1 }]
        if (sql.includes('FROM mentor_students')) return []
        if (sql.includes('FROM user_roadmap_access')) {
          return params[0] === 3 ? [{ roadmap_id: 2 }] : [{ roadmap_id: 1 }, { roadmap_id: 2 }]
        }
        return []
      }),
      run: vi.fn()
    }
    await mockBase(db)
    vi.doMock('../lib/http/auth', () => ({
      requireAdmin: vi.fn().mockResolvedValue(admin),
      requireMentorOrAdmin: vi.fn().mockResolvedValue(admin),
      getMentorScope: vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [], studentIds: [] }))
    }))
    const handler = (await import('../pages/api/users/[id]')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1, 2, 2] }
    }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body.roadmap_access_ids).toEqual([1, 2])
    expect(db.run).toHaveBeenCalledWith(
      'UPDATE users SET can_view_all_roadmaps = ?, updated_at = ? WHERE id = ?',
      [0, expect.any(String), 2]
    )
    expect(db.run).toHaveBeenCalledWith(
      'INSERT OR IGNORE INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      [2, 1, null, null, expect.any(String)]
    )

    const managedMentorRes = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '3' },
      body: { action: 'set_roadmap_access', roadmap_ids: [1] }
    }), managedMentorRes)
    expect(managedMentorRes.statusCode).toBe(400)
    expect(managedMentorRes.body.error).toContain('ya mentoriza')

    const enrolledMentorRes = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '3' },
      body: { action: 'set_roadmap_access', roadmap_ids: [2] }
    }), enrolledMentorRes)
    expect(enrolledMentorRes.statusCode).toBe(200)
    expect(enrolledMentorRes.body.can_view_all_roadmaps).toBe(1)
    expect(enrolledMentorRes.body.roadmap_access_ids).toEqual([2])

    const viewAllRes = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_roadmap_access', can_view_all_roadmaps: true }
    }), viewAllRes)
    expect(viewAllRes.statusCode).toBe(400)
    expect(viewAllRes.body.error).toContain('asignados explícitamente')
  })

  it('changes roles and assigns mentor roadmaps and students', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'user', is_active: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'mentor', is_active: 1, can_view_all_roadmaps: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'mentor', is_active: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'mentor', is_active: 1, can_view_all_roadmaps: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'mentor', is_active: 1 })
        .mockResolvedValueOnce({ id: 2, email: 'user@example.com', role: 'mentor', is_active: 1, can_view_all_roadmaps: 1 }),
      all: vi.fn(async (sql: string) => {
        if (sql.includes('FROM roadmaps')) return [{ id: 1 }]
        if (sql.includes('FROM mentor_roadmaps')) return [{ roadmap_id: 1 }]
        if (sql.includes('FROM users')) return [{ id: 5 }]
        if (sql.includes('FROM mentor_students')) return [{ student_user_id: 5 }]
        return []
      }),
      run: vi.fn().mockResolvedValue({ changes: 1 })
    }
    await mockBase(db)
    vi.doMock('../lib/http/auth', () => ({
      requireAdmin: vi.fn().mockResolvedValue(admin),
      requireMentorOrAdmin: vi.fn().mockResolvedValue(admin),
      getMentorScope: vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [], studentIds: [] }))
    }))
    const handler = (await import('../pages/api/users/[id]')).default

    const roleRes = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_role', role: 'mentor' }
    }), roleRes)
    expect(roleRes.statusCode).toBe(200)
    expect(roleRes.body.role).toBe('mentor')

    const roadmapsRes = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_mentor_roadmaps', roadmap_ids: [1] }
    }), roadmapsRes)
    expect(roadmapsRes.statusCode).toBe(200)
    expect(roadmapsRes.body.managed_roadmap_ids).toEqual([1])

    const studentsRes = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_mentor_students', student_ids: [5] }
    }), studentsRes)
    expect(studentsRes.statusCode).toBe(200)
    expect(studentsRes.body.managed_student_ids).toEqual([5])
  })

  it('protects the last active admin from deactivation', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 2, email: 'other@example.com', role: 'admin', is_active: 1 })
        .mockResolvedValueOnce({ count: 0 }),
      run: vi.fn()
    }
    await mockBase(db)
    vi.doMock('../lib/http/auth', () => ({
      requireAdmin: vi.fn().mockResolvedValue(admin),
      requireMentorOrAdmin: vi.fn().mockResolvedValue(admin),
      getMentorScope: vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [], studentIds: [] }))
    }))
    const handler = (await import('../pages/api/users/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'PATCH', query: { id: '2' }, body: { action: 'set_active', is_active: false } }), res)
    expect(res.statusCode).toBe(400)
    expect(res.body.error).toContain('último administrador activo')
  })

  it('scopes GET /api/users to assigned students and blocks POST /api/users for mentors', async () => {
    const mentor = { id: 10, email: 'mentor@example.com', role: 'mentor' as const, managed_roadmap_ids: [1] }
    const db = {
      all: vi.fn()
        .mockResolvedValue([])
        .mockResolvedValueOnce([
          { id: 1, email: 'admin@example.com', role: 'admin', is_active: 1, can_view_all_roadmaps: 1 },
          { id: 2, email: 'ana@example.com', role: 'user', is_active: 1, can_view_all_roadmaps: 0 },
          { id: 3, email: 'other@example.com', role: 'user', is_active: 1, can_view_all_roadmaps: 0 }
        ])
        .mockResolvedValueOnce([
          { user_id: 2, roadmap_id: 1 },
          { user_id: 2, roadmap_id: 99 },
          { user_id: 3, roadmap_id: 1 }
        ])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([]),
      run: vi.fn(),
      get: vi.fn()
    }
    await mockBase(db)
    vi.doMock('../lib/http/auth', () => ({
      isValidRole: (role: unknown) => role === 'admin' || role === 'mentor' || role === 'user',
      requireAdmin: vi.fn((_req: any, res: any) => {
        res.status(403).json({ error: 'Necesitas permisos de administrador.' })
        return null
      }),
      requireMentorOrAdmin: vi.fn().mockResolvedValue(mentor),
      getMentorScope: vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [1], studentIds: [2] }))
    }))
    const handler = (await import('../pages/api/users/index')).default

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET' }), getRes)
    expect(getRes.statusCode).toBe(200)
    expect(getRes.body).toEqual([
      expect.objectContaining({
        id: 2,
        email: 'ana@example.com',
        roadmap_access_ids: [1]
      })
    ])

    const postRes = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: { email: 'blocked@example.com', password: 'valid-password-123' }
    }), postRes)
    expect(postRes.statusCode).toBe(403)
  })

  it('allows mentors to update student enrollments within scope while preserving external enrollments and blocking forbidden actions', async () => {
    const mentor = { id: 10, email: 'mentor@example.com', role: 'mentor' as const, managed_roadmap_ids: [1] }
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 2, email: 'ana@example.com', role: 'user', is_active: 1 }) // findById target
        .mockResolvedValueOnce({ id: 2, email: 'ana@example.com', role: 'user', is_active: 1, can_view_all_roadmaps: 0 }), // userWithRoadmapAccess
      all: vi.fn()
        .mockResolvedValue([])
        .mockResolvedValueOnce([{ id: 1 }]) // roadmaps.findExistingIds
        .mockResolvedValueOnce([]) // currentRowsForCheck (findRoadmapAccess before ceiling check)
        .mockResolvedValueOnce([]) // listMentorBaseGroupWindowsForStudent (directRows)
        .mockResolvedValueOnce([]) // listMentorBaseGroupWindowsForStudent (baseGroupRows)
        .mockResolvedValueOnce([{ roadmap_id: 99 }]) // tx.findRoadmapAccessIds (existing outside mentor scope)
        .mockResolvedValueOnce([{ roadmap_id: 99 }, { roadmap_id: 1 }]), // userWithRoadmapAccess findRoadmapAccessIds
      run: vi.fn().mockResolvedValue({ changes: 1 })
    }
    await mockBase(db)
    vi.doMock('../lib/http/auth', () => ({
      requireAdmin: vi.fn(),
      requireMentorOrAdmin: vi.fn().mockResolvedValue(mentor),
      getMentorScope: vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [1], studentIds: [2] }))
    }))
    const handler = (await import('../pages/api/users/[id]')).default

    const okRes = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1] }
    }), okRes)
    expect(okRes.statusCode).toBe(200)
    expect(okRes.body.roadmap_access_ids).toEqual([1])
    expect(db.run).toHaveBeenCalledWith(
      'INSERT OR IGNORE INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      [2, 99, null, null, expect.any(String)]
    )
    expect(db.run).toHaveBeenCalledWith(
      'INSERT OR IGNORE INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
      [2, 1, null, null, expect.any(String)]
    )

    const forbiddenAction = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_active', is_active: false }
    }), forbiddenAction)
    expect(forbiddenAction.statusCode).toBe(403)
    expect(forbiddenAction.body.error).toBe('Solo los administradores pueden realizar esta operación.')

    const unassignedStudent = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '99' },
      body: { action: 'set_roadmap_access', roadmap_ids: [1] }
    }), unassignedStudent)
    expect(unassignedStudent.statusCode).toBe(403)
    expect(unassignedStudent.body.error).toBe('No tienes permisos para gestionar a este alumno.')

    const unassignedRoadmap = createResponse()
    await handler(createRequest({
      method: 'PATCH',
      query: { id: '2' },
      body: { action: 'set_roadmap_access', roadmap_ids: [88] }
    }), unassignedRoadmap)
    expect(unassignedRoadmap.statusCode).toBe(403)
    expect(unassignedRoadmap.body.error).toBe('Solo puedes matricular o desmatricular a este alumno en los roadmaps que le supervisas.')
  })
})

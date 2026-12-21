import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequest, createResponse, withFakeTransaction } from './helpers/api'
import { mentorScopeFixture } from './helpers/mentorScope'

const admin = { id: 1, email: 'admin@example.com', role: 'admin' as const }
const mentor = {
  id: 10,
  email: 'mentor@example.com',
  role: 'mentor' as const,
  managed_roadmap_ids: [7],
  enrolled_roadmap_ids: [8]
}
const user = { id: 2, email: 'user@example.com', role: 'user' as const, enrolled_roadmap_ids: [4] }

function denyMentorOrAdmin(res: any) {
  res.status(403).json({ error: 'Necesitas permisos de mentor o administrador.' })
  return null
}

function denyUser(res: any) {
  res.status(401).json({ error: 'Debes iniciar sesión.' })
  return null
}

async function mockIndexApi(
  db: any,
  options: { admin?: any; actor?: any; mentorScope?: Parameters<typeof mentorScopeFixture>[0] } = {}
) {
  vi.resetModules()
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(db) }))
  const getMentorScope = vi.fn().mockResolvedValue(mentorScopeFixture(options.mentorScope ?? { roadmapIds: [7], studentIds: [5] }))
  vi.doMock('../lib/http/auth', () => ({
    requireMentorOrAdmin: vi.fn((_req: any, res: any) => {
      if (options.admin === null || options.actor === null) return denyMentorOrAdmin(res)
      return options.actor ?? options.admin ?? admin
    }),
    getMentorScope
  }))
  return { getMentorScope }
}

async function mockModuleIdApi(
  db: any,
  options: { scope?: any; user?: any; scopeAllows?: boolean } = {}
) {
  vi.resetModules()
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(db) }))
  vi.doMock('../lib/http/auth', () => ({
    getRoadmapReadScope: vi.fn((_req: any, res: any) => {
      if (options.scope === null) {
        res.status(401).json({ error: 'Debes iniciar sesión.' })
        return null
      }
      // scopeAllows: false means the scope grants no roadmap (the real policy decides)
      return options.scope ?? { user, allRoadmaps: options.scopeAllows !== false, roadmapIds: [] }
    }),
    requireUser: vi.fn((_req: any, res: any) => {
      if (options.user === null) return denyUser(res)
      return options.user ?? user
    }),
    scopeAllowsRoadmap: vi.fn().mockReturnValue(options.scopeAllows ?? true)
  }))
  vi.doMock('../lib/domains/progress/repositories/progressRepository', () => ({
    createProgressRepository: () => ({ touchRoadmapProgress: vi.fn().mockResolvedValue(undefined) })
  }))
}

async function mockReviewApi(
  db: any,
  options: { admin?: any; actor?: any; mentorScope?: Parameters<typeof mentorScopeFixture>[0] } = {}
) {
  vi.resetModules()
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(db) }))
  const getMentorScope = vi.fn().mockResolvedValue(mentorScopeFixture(options.mentorScope ?? { roadmapIds: [7], studentIds: [5] }))
  vi.doMock('../lib/http/auth', () => ({
    requireMentorOrAdmin: vi.fn((_req: any, res: any) => {
      if (options.admin === null || options.actor === null) return denyMentorOrAdmin(res)
      return options.actor ?? options.admin ?? admin
    }),
    getMentorScope
  }))
  vi.doMock('../lib/http/audit', () => ({ writeAuditLog: vi.fn().mockResolvedValue(undefined) }))
  return { getMentorScope }
}

describe('GET/POST /api/evidences', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('rejects non-GET methods', async () => {
    const db = { all: vi.fn() }
    await mockIndexApi(db)
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'POST' }), res)

    expect(res.statusCode).toBe(405)
    expect(db.all).not.toHaveBeenCalled()
  })

  it('blocks non-admin users', async () => {
    const db = { all: vi.fn() }
    await mockIndexApi(db, { admin: null })
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET' }), res)

    expect(res.statusCode).toBe(403)
    expect(db.all).not.toHaveBeenCalled()
  })

  it('rejects invalid filter ids', async () => {
    const db = { all: vi.fn() }
    await mockIndexApi(db)
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { user_id: 'abc' } }), res)

    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({
      error: 'El campo «user_id» debe ser un número entero positivo.',
      issues: [{ path: 'user_id', message: 'El campo «user_id» debe ser un número entero positivo.' }]
    })
    expect(db.all).not.toHaveBeenCalled()
  })

  it('rejects non-positive filter ids provided as array query values', async () => {
    const db = { all: vi.fn() }
    await mockIndexApi(db)
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { module_id: ['0'] } }), res)

    expect(res.statusCode).toBe(400)
  })

  it('applies user, module, roadmap and status filters together', async () => {
    const db = { all: vi.fn().mockResolvedValue([{ id: 1 }]) }
    await mockIndexApi(db)
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'GET',
      query: { user_id: ['5'], module_id: '6', roadmap_id: '7', status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual([{ id: 1 }])
    const [sql, params] = db.all.mock.calls[0]
    expect(sql).toContain('WHERE e.user_id = ? AND e.module_id = ? AND m.roadmap_id = ? AND COALESCE')
    expect(params).toEqual([5, 6, 7, 'aprobado'])
  })

  it('ignores invalid status values and returns unfiltered results when no filters are given', async () => {
    const db = { all: vi.fn().mockResolvedValue([]) }
    const { getMentorScope } = await mockIndexApi(db)
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { status: 'weird' } }), res)

    expect(res.statusCode).toBe(200)
    const [sql, params] = db.all.mock.calls[0]
    expect(sql).not.toContain('WHERE')
    expect(params).toEqual([])
    expect(getMentorScope).not.toHaveBeenCalled()
  })

  it('scopes GET /api/evidences for mentors to assigned students and roadmaps intersection', async () => {
    const db = { all: vi.fn().mockResolvedValue([{ id: 12 }]) }
    const { getMentorScope } = await mockIndexApi(db, {
      actor: mentor,
      mentorScope: { studentIds: [5, 8], roadmapIds: [7] }
    })
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { status: 'pendiente' } }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual([{ id: 12 }])
    expect(getMentorScope).toHaveBeenCalledWith(mentor.id, db)
    const [sql, params] = db.all.mock.calls[0]
    expect(sql).toContain('e.user_id IN (?, ?)')
    expect(sql).toContain('m.roadmap_id IN (?)')
    // Pair rule predicate: both EXISTS branches are bound to the mentor id
    expect(sql).toContain('FROM user_group_mentors mp_gm')
    expect(params).toEqual(['pendiente', 5, 8, 7, mentor.id, mentor.id])
  })

  it('returns [] immediately when a mentor has no assigned students or roadmaps', async () => {
    const db = { all: vi.fn() }
    await mockIndexApi(db, {
      actor: mentor,
      mentorScope: { studentIds: [], roadmapIds: [7] }
    })
    const handler = (await import('../pages/api/evidences/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET' }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual([])
    expect(db.all).not.toHaveBeenCalled()
  })
})

describe('/api/evidences/modules/[id]', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('rejects invalid module ids', async () => {
    const db = { get: vi.fn(), run: vi.fn() }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: 'abc' } }), res)

    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({
      error: 'El campo «id» debe ser un número entero positivo.',
      issues: [{ path: 'id', message: 'El campo «id» debe ser un número entero positivo.' }]
    })
    expect(db.get).not.toHaveBeenCalled()
  })

  it('stops GET reads when the roadmap scope is unavailable', async () => {
    const db = { get: vi.fn(), run: vi.fn() }
    await mockModuleIdApi(db, { scope: null })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(401)
    expect(db.get).not.toHaveBeenCalled()
  })

  it('requires an authenticated user for GET evidence reads', async () => {
    const db = { get: vi.fn(), run: vi.fn() }
    await mockModuleIdApi(db, { scope: { user: null, allRoadmaps: true, roadmapIds: [] } })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(401)
    expect(res.body).toEqual({ error: 'Debes iniciar sesión.' })
  })

  it('returns 404 when the module does not exist on GET', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce(null), run: vi.fn() }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(404)
  })

  it('returns 404 when the scope forbids the module roadmap on GET', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 4 }), run: vi.fn() }
    await mockModuleIdApi(db, { scopeAllows: false })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(404)
  })

  it('requires an authenticated user for PUT', async () => {
    const db = { get: vi.fn(), run: vi.fn() }
    await mockModuleIdApi(db, { user: null })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'PUT', query: { id: '7' }, body: {} }), res)

    expect(res.statusCode).toBe(401)
    expect(db.get).not.toHaveBeenCalled()
  })

  it('returns 404 on PUT when the module does not exist', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce(null), run: vi.fn() }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'PUT', query: { id: '7' }, body: { evidence_type: 'note', note: 'Nota' } }), res)

    expect(res.statusCode).toBe(404)
  })

  it('writes a single 401 on PUT when the roadmap scope is unavailable', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 4 }), run: vi.fn() }
    await mockModuleIdApi(db, { scope: null })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    const status = vi.spyOn(res, 'status')
    const json = vi.spyOn(res, 'json')
    const end = vi.spyOn(res, 'end')
    await handler(createRequest({ method: 'PUT', query: { id: '7' }, body: { evidence_type: 'note', note: 'Nota' } }), res)

    expect(status).toHaveBeenCalledTimes(1)
    expect(status).toHaveBeenCalledWith(401)
    expect(json).toHaveBeenCalledTimes(1)
    expect(json).toHaveBeenCalledWith({ error: 'Debes iniciar sesión.' })
    expect(end).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(401)
    expect(db.run).not.toHaveBeenCalled()
  })

  it('returns 404 on PUT when the scope forbids the roadmap', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 4 }), run: vi.fn() }
    await mockModuleIdApi(db, { scopeAllows: false })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'PUT', query: { id: '7' }, body: { evidence_type: 'note', note: 'Nota' } }), res)

    expect(res.statusCode).toBe(404)
  })

  it('rejects invalid evidence payloads on PUT', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 4 }), run: vi.fn() }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '7' },
      body: { evidence_type: 'invalid' }
    }), res)

    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({
      error: 'El tipo de evidencia no es válido.',
      issues: [{ path: 'evidence_type', message: 'El tipo de evidencia no es válido.' }]
    })
    expect(db.get).not.toHaveBeenCalled()
  })

  it('returns 409 on PUT when existing evidence is already approved', async () => {
    const db = withFakeTransaction({
      get: vi.fn()
        .mockResolvedValueOnce({ id: 7, roadmap_id: 4 })
        .mockResolvedValueOnce({ id: 3, review_status: 'aprobado' }),
      run: vi.fn()
    })
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'PUT', query: { id: '7' }, body: { evidence_type: 'note', note: 'Nota' } }), res)

    expect(res.statusCode).toBe(409)
    expect(res.body).toEqual({ error: 'No puedes modificar una entrega ya aprobada.' })
    expect(db.run).not.toHaveBeenCalled()
  })

  it('requires an authenticated user for DELETE', async () => {
    const db = { get: vi.fn(), run: vi.fn() }
    await mockModuleIdApi(db, { user: null })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(401)
    expect(db.get).not.toHaveBeenCalled()
  })

  it('returns 404 on DELETE when the module does not exist', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce(null), run: vi.fn() }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(404)
  })

  it('writes a single 401 on DELETE when the roadmap scope is unavailable', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 4 }), run: vi.fn() }
    await mockModuleIdApi(db, { scope: null })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    const status = vi.spyOn(res, 'status')
    const json = vi.spyOn(res, 'json')
    const end = vi.spyOn(res, 'end')
    await handler(createRequest({ method: 'DELETE', query: { id: '7' } }), res)

    expect(status).toHaveBeenCalledTimes(1)
    expect(status).toHaveBeenCalledWith(401)
    expect(json).toHaveBeenCalledTimes(1)
    expect(json).toHaveBeenCalledWith({ error: 'Debes iniciar sesión.' })
    expect(end).not.toHaveBeenCalled()
    expect(res.statusCode).toBe(401)
    expect(db.run).not.toHaveBeenCalled()
  })

  it('returns 404 on DELETE when the scope forbids the roadmap', async () => {
    const db = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 4 }), run: vi.fn() }
    await mockModuleIdApi(db, { scopeAllows: false })
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(404)
    expect(db.run).not.toHaveBeenCalled()
  })

  it('returns 404 on DELETE when no evidence row was removed', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 7, roadmap_id: 4 })
        .mockResolvedValueOnce(null),
      run: vi.fn().mockResolvedValue({ changes: 0 })
    }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(404)
  })

  it('returns 409 on DELETE when existing evidence is already approved', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 7, roadmap_id: 4 })
        .mockResolvedValueOnce({ id: 3, review_status: 'aprobado' }),
      run: vi.fn()
    }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(409)
    expect(res.body).toEqual({ error: 'No puedes eliminar una entrega ya aprobada.' })
    expect(db.run).not.toHaveBeenCalled()
  })

  it('deletes evidence and returns 204', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 7, roadmap_id: 4 })
        .mockResolvedValueOnce({ id: 3, review_status: 'pendiente' }),
      run: vi.fn().mockResolvedValue({ changes: 1 })
    }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(204)
  })

  it('forbids mentors from saving or deleting evidences outside enrolled roadmaps, while allowing enrolled ones', async () => {
    const dbManaged = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 7 }), run: vi.fn() }
    await mockModuleIdApi(dbManaged, {
      user: mentor,
      scope: { user: mentor, allRoadmaps: true, roadmapIds: [] }
    })
    const managedHandler = (await import('../pages/api/evidences/modules/[id]')).default

    const putManaged = createResponse()
    await managedHandler(createRequest({ method: 'PUT', query: { id: '7' }, body: { evidence_type: 'note', note: 'Propia' } }), putManaged)
    expect(putManaged.statusCode).toBe(403)
    expect(putManaged.body.error).toContain('matriculado')
    expect(dbManaged.run).not.toHaveBeenCalled()

    const dbReadonly = { get: vi.fn().mockResolvedValueOnce({ id: 7, roadmap_id: 99 }), run: vi.fn() }
    await mockModuleIdApi(dbReadonly, {
      user: mentor,
      scope: { user: mentor, allRoadmaps: true, roadmapIds: [] }
    })
    const readonlyHandler = (await import('../pages/api/evidences/modules/[id]')).default

    const delReadonly = createResponse()
    await readonlyHandler(createRequest({ method: 'DELETE', query: { id: '7' } }), delReadonly)
    expect(delReadonly.statusCode).toBe(403)
    expect(dbReadonly.run).not.toHaveBeenCalled()

    const saved = { id: 12, user_id: mentor.id, module_id: 8, evidence_type: 'note', url: null, note: 'Alumno', review_status: 'pendiente' }
    const dbEnrolled = withFakeTransaction({
      get: vi.fn()
        .mockResolvedValueOnce({ id: 8, roadmap_id: 8 })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(saved),
      run: vi.fn().mockResolvedValue({ changes: 1 })
    })
    await mockModuleIdApi(dbEnrolled, {
      user: mentor,
      scope: { user: mentor, allRoadmaps: true, roadmapIds: [] }
    })
    const enrolledHandler = (await import('../pages/api/evidences/modules/[id]')).default

    const putEnrolled = createResponse()
    await enrolledHandler(createRequest({ method: 'PUT', query: { id: '8' }, body: { evidence_type: 'note', note: 'Alumno' } }), putEnrolled)
    expect(putEnrolled.statusCode).toBe(200)
    expect(putEnrolled.body).toEqual({ evidence: saved })
  })

  it('rejects unsupported methods', async () => {
    const db = { get: vi.fn(), run: vi.fn() }
    await mockModuleIdApi(db)
    const handler = (await import('../pages/api/evidences/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'PATCH', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(405)
  })
})

describe('PUT /api/evidences/[id]/review', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('rejects non-PUT methods', async () => {
    const db = { run: vi.fn(), get: vi.fn() }
    await mockReviewApi(db)
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '5' } }), res)

    expect(res.statusCode).toBe(405)
  })

  it('blocks non-admin users', async () => {
    const db = { run: vi.fn(), get: vi.fn() }
    await mockReviewApi(db, { admin: null })
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(403)
    expect(db.run).not.toHaveBeenCalled()
  })

  it('rejects a non-numeric evidence id', async () => {
    const db = { run: vi.fn(), get: vi.fn() }
    await mockReviewApi(db)
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: 'abc' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(400)
    expect(res.body.error).toBe('El campo «id» debe ser un número entero positivo.')
    expect(db.get).not.toHaveBeenCalled()
  })

  it('rejects a non-positive evidence id', async () => {
    const db = { run: vi.fn(), get: vi.fn() }
    await mockReviewApi(db)
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '0' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(400)
  })

  it('rejects an invalid review status', async () => {
    const db = { run: vi.fn(), get: vi.fn() }
    await mockReviewApi(db)
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'unknown_status' }
    }), res)

    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({
      error: 'El estado de revisión no es válido.',
      issues: [{ path: 'review_status', message: 'El estado de revisión no es válido.' }]
    })
    expect(db.get).not.toHaveBeenCalled()
  })

  it('rejects a non-string admin comment', async () => {
    const db = { run: vi.fn(), get: vi.fn() }
    await mockReviewApi(db)
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado', admin_comment: 12345 }
    }), res)

    expect(res.statusCode).toBe(400)
    expect(res.body).toEqual({
      error: 'El campo «comentario del administrador» debe ser un texto.',
      issues: [{ path: 'admin_comment', message: 'El campo «comentario del administrador» debe ser un texto.' }]
    })
  })

  it('returns 404 when the evidence to review does not exist', async () => {
    const db = { run: vi.fn().mockResolvedValue({ changes: 0 }), get: vi.fn().mockResolvedValue(undefined) }
    await mockReviewApi(db)
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(404)
    expect(res.body).toEqual({ error: 'Evidencia no encontrada' })
  })

  it('allows mentors to review evidences belonging to an assigned student and roadmap', async () => {
    const updatedRow = {
      id: 5,
      user_id: 2,
      module_id: 9,
      review_status: 'aprobado',
      admin_comment: 'Muy bien',
      reviewed_by_user_id: mentor.id
    }
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 5, user_id: 2, module_id: 9, review_status: 'pendiente' }) // ownership getById
        .mockResolvedValueOnce({ id: 9, roadmap_id: 7 }) // ownership findModule
        .mockResolvedValueOnce({ id: 5, user_id: 2, module_id: 9, review_status: 'pendiente' }) // reviewEvidence previous
        .mockResolvedValueOnce(updatedRow), // review return getById
      run: vi.fn().mockResolvedValue({ changes: 1 })
    }
    await mockReviewApi(db, {
      actor: mentor,
      mentorScope: { studentIds: [2], roadmapIds: [7] }
    })
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado', admin_comment: 'Muy bien' }
    }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual(updatedRow)
  })

  it('forbids mentors from reviewing an evidence when the student is not assigned to them', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 5, user_id: 99, module_id: 9, review_status: 'pendiente' })
        .mockResolvedValueOnce({ id: 9, roadmap_id: 7 }),
      run: vi.fn()
    }
    await mockReviewApi(db, {
      actor: mentor,
      mentorScope: { studentIds: [2], roadmapIds: [7] }
    })
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'No tienes permisos para revisar esta evidencia.' })
    expect(db.run).not.toHaveBeenCalled()
  })

  it('forbids mentors from reviewing an evidence when the roadmap is not assigned to them', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 5, user_id: 2, module_id: 9, review_status: 'pendiente' })
        .mockResolvedValueOnce({ id: 9, roadmap_id: 88 }),
      run: vi.fn()
    }
    await mockReviewApi(db, {
      actor: mentor,
      mentorScope: { studentIds: [2], roadmapIds: [7] }
    })
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'No tienes permisos para revisar esta evidencia.' })
    expect(db.run).not.toHaveBeenCalled()
  })

  it('forbids reviewing a group student in a managed roadmap outside that group (pair rule)', async () => {
    // Student 3 is supervised only through a group with roadmap 50; roadmap 7 is
    // managed by the mentor for other students, so (3, 7) is not an authorized pair.
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 5, user_id: 3, module_id: 9, review_status: 'pendiente' })
        .mockResolvedValueOnce({ id: 9, roadmap_id: 7 }),
      run: vi.fn()
    }
    await mockReviewApi(db, {
      actor: mentor,
      mentorScope: { studentIds: [2, 3], roadmapIds: [7], roadmapIdsByStudent: { 2: [7], 3: [50] } }
    })
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(403)
    expect(db.run).not.toHaveBeenCalled()
  })

  it('forbids mentors from reviewing their own submission even if in scope', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 5, user_id: mentor.id, module_id: 9, review_status: 'pendiente' })
        .mockResolvedValueOnce({ id: 9, roadmap_id: 7 }),
      run: vi.fn()
    }
    await mockReviewApi(db, {
      actor: mentor,
      mentorScope: { studentIds: [mentor.id, 2], roadmapIds: [7] }
    })
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(403)
    expect(res.body).toEqual({ error: 'No puedes revisar tus propias entregas.' })
    expect(db.run).not.toHaveBeenCalled()
  })

  it('returns 500 with a generic message when reviewing the evidence throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const db = { run: vi.fn().mockRejectedValue(new Error('boom')), get: vi.fn() }
    await mockReviewApi(db)
    const handler = (await import('../pages/api/evidences/[id]/review')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '5' },
      body: { review_status: 'aprobado' }
    }), res)

    expect(res.statusCode).toBe(500)
    expect(res.body).toEqual({ error: 'Error interno del servidor.' })
    expect(JSON.stringify(res.body)).not.toContain('boom')
    expect(consoleError).toHaveBeenCalled()
  })
})

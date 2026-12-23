import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canUserManageRoadmap, canUserParticipateInRoadmap } from '../lib/domains/auth/roles'
import { createRequest, withFakeTransaction, createResponse } from './helpers/api'

const admin = { id: 1, email: 'admin@example.com', role: 'admin' as const }
const user = { id: 2, email: 'user@example.com', role: 'user' as const, enrolled_roadmap_ids: [7] }
const mentor = {
  id: 3,
  email: 'mentor@example.com',
  role: 'mentor' as const,
  managed_roadmap_ids: [1],
  enrolled_roadmap_ids: [7]
}

async function mockApi(
  db: any,
  options: { admin?: any; staff?: any; read?: boolean; user?: any; scope?: any } = {}
) {
  vi.resetModules()
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(withFakeTransaction(db)) }))
  vi.doMock('../lib/http/auth', () => ({
    requireAdmin: vi.fn().mockResolvedValue(options.admin === undefined ? admin : options.admin),
    requireMentorOrAdmin: vi.fn().mockResolvedValue(
      options.staff !== undefined
        ? options.staff
        : (options.admin === undefined ? admin : options.admin)
    ),
    requireRoadmapManager: vi.fn((actor: any, roadmapId: number, res: any) => {
      if (canUserManageRoadmap(actor, roadmapId)) return true
      res.status(403).json({ error: 'No tienes permisos para gestionar este roadmap.' })
      return false
    }),
    requireRoadmapParticipant: vi.fn((actor: any, roadmapId: number, res: any) => {
      if (canUserParticipateInRoadmap(actor, roadmapId)) return true
      res.status(403).json({ error: 'No estás matriculado como alumno en este roadmap.' })
      return false
    }),
    requireReadAccess: vi.fn().mockResolvedValue(options.read !== false),
    getUserFromRequest: vi.fn().mockResolvedValue(options.user ?? null),
    requireUser: vi.fn().mockResolvedValue(options.user ?? null),
    getRoadmapReadScope: vi.fn().mockResolvedValue(options.read === false ? null : options.scope ?? {
      user: options.user ?? null,
      allRoadmaps: true,
      roadmapIds: []
    }),
    scopeAllowsRoadmap: vi.fn().mockReturnValue(true)
  }))
  vi.doMock('../lib/http/audit', () => ({ writeAuditLog: vi.fn().mockResolvedValue(undefined) }))
}

describe('content API handlers', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('lists and creates roadmaps with audit', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([{ id: 1, title: 'AWS' }]),
      run: vi.fn().mockResolvedValue({ lastID: 2 }),
      get: vi.fn().mockResolvedValue({ id: 2, title: 'New' })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/roadmaps/index')).default

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET' }), getRes)
    expect(getRes.body).toEqual([{ id: 1, title: 'AWS', category: null, topics: [] }])

    const postRes = createResponse()
    await handler(createRequest({ method: 'POST', body: { title: 'New', description: 'Desc' } }), postRes)
    expect(postRes.statusCode).toBe(201)
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO roadmaps'),
      ['New', 'Desc', null, null, null, 'v1.0.0', expect.any(String)]
    )
  })

  it('searches roadmaps by normalized module content and keeps private search text out of responses', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([
        {
          id: 2,
          title: 'AWS',
          description: 'Cloud',
          module_count: 2,
          module_search_text: 'Instancias EC2 y redes'
        },
        {
          id: 1,
          title: 'IA para DevOps',
          description: 'Automatizacion',
          module_count: 3,
          module_search_text: 'Evaluación de prompts'
        }
      ])
    }
    await mockApi(db)
    const handler = (await import('../pages/api/roadmaps/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { q: 'evaluacion' } }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual([{
      id: 1,
      title: 'IA para DevOps',
      description: 'Automatizacion',
      module_count: 3,
      category: null,
      topics: []
    }])
    expect(db.all).toHaveBeenCalledWith(expect.stringContaining('GROUP_CONCAT'))
  })

  it('combines catalog filters and ordering in the roadmaps API', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([
        {
          id: 1,
          title: 'AWS',
          category_key: 'cloud-y-devops',
          category_label: 'Cloud y DevOps',
          topics_metadata: 'aws\u001fAWS,devops\u001fDevOps',
          module_levels: 'beginner,intermediate',
          duration_weeks_min: 8,
          duration_weeks_max: 10,
          module_search_text: ''
        },
        {
          id: 2,
          title: 'IA',
          category_key: 'inteligencia-artificial',
          topics_metadata: 'devops\u001fDevOps',
          module_levels: 'advanced',
          duration_weeks_min: 20,
          duration_weeks_max: 24,
          module_search_text: ''
        }
      ])
    }
    await mockApi(db)
    const handler = (await import('../pages/api/roadmaps/index')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'GET',
      query: {
        category: 'cloud-y-devops',
        topic: ['aws', 'devops'],
        level: 'beginner',
        duration: '5-to-12',
        sort: 'duration'
      }
    }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toEqual([expect.objectContaining({ id: 1, title: 'AWS' })])
  })

  it('returns filter metadata derived from persisted catalog data', async () => {
    const db = {
      all: vi.fn()
        .mockResolvedValueOnce([{ key: 'cloud-y-devops', label: 'Cloud y DevOps', roadmap_count: 2 }])
        .mockResolvedValueOnce([{ key: 'aws', label: 'AWS', roadmap_count: 1 }])
        .mockResolvedValueOnce([{ key: 'beginner', roadmap_count: 2 }]),
      get: vi.fn()
        .mockResolvedValueOnce({
          min_weeks: 4,
          max_weeks: 24,
          up_to_4_count: 1,
          from_5_to_12_count: 2,
          over_12_count: 3
        })
        .mockResolvedValueOnce({ count: 1 })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/roadmaps/metadata')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET' }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toMatchObject({
      categories: [{ key: 'cloud-y-devops', label: 'Cloud y DevOps', roadmap_count: 2 }],
      topics: [{ key: 'aws', label: 'AWS', roadmap_count: 1 }],
      duration: { min_weeks: 4, max_weeks: 24 },
      duration_ranges: [
        { key: 'up-to-4', label: 'Hasta 4 semanas', roadmap_count: 1 },
        { key: '5-to-12', label: '5-12 semanas', roadmap_count: 2 },
        { key: 'over-12', label: 'Más de 12 semanas', roadmap_count: 3 }
      ],
      unclassified_roadmaps: 1
    })
    expect(res.body.levels).toEqual(expect.arrayContaining([
      { key: 'beginner', roadmap_count: 2 },
      { key: 'advanced', roadmap_count: 0 }
    ]))
  })

  it('returns empty catalog facets and collections for users without roadmap assignments', async () => {
    const db = { all: vi.fn(), get: vi.fn() }
    await mockApi(db, {
      user,
      scope: { user, allRoadmaps: false, roadmapIds: [] }
    })
    const roadmaps = (await import('../pages/api/roadmaps/index')).default
    const metadata = (await import('../pages/api/roadmaps/metadata')).default
    const modules = (await import('../pages/api/modules/index')).default

    const roadmapsRes = createResponse()
    await roadmaps(createRequest({ method: 'GET' }), roadmapsRes)
    expect(roadmapsRes.body).toEqual([])

    const metadataRes = createResponse()
    await metadata(createRequest({ method: 'GET' }), metadataRes)
    expect(metadataRes.body).toMatchObject({
      categories: [],
      topics: [],
      duration: { min_weeks: null, max_weeks: null },
      unclassified_roadmaps: 0
    })

    const modulesRes = createResponse()
    await modules(createRequest({ method: 'GET' }), modulesRes)
    expect(modulesRes.body).toEqual([])
    expect(db.all).not.toHaveBeenCalled()
  })

  it('validates and persists normalized roadmap metadata on create', async () => {
    const db = {
      all: vi.fn(),
      run: vi.fn()
        .mockResolvedValueOnce({ lastID: 12 })
        .mockResolvedValue({ changes: 1 }),
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1 })
        .mockResolvedValueOnce({ id: 2 })
        .mockResolvedValueOnce({ id: 3 })
        .mockResolvedValueOnce({ id: 12, title: 'Platform Engineering' })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/roadmaps/index')).default

    const invalid = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: { title: 'Invalid', duration_weeks_min: 8, duration_weeks_max: 2 }
    }), invalid)
    expect(invalid.statusCode).toBe(400)

    const res = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: {
        title: 'Platform Engineering',
        category: 'Cloud y DevOps',
        topics: ['Kubernetes', 'GitOps'],
        duration: '8-10 semanas',
        duration_weeks_min: 8,
        duration_weeks_max: 10
      }
    }), res)

    expect(res.statusCode).toBe(201)
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO roadmap_categories'),
      ['cloud-y-devops', 'Cloud y DevOps']
    )
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('INSERT OR IGNORE INTO roadmap_topics'),
      [12, 2]
    )
  })

  it('updates roadmap metadata without relying on display text parsing in the client', async () => {
    const db = {
      run: vi.fn()
        .mockResolvedValueOnce({ changes: 1 })
        .mockResolvedValue({ changes: 1 }),
      get: vi.fn()
        .mockResolvedValueOnce({ id: 4 })
        .mockResolvedValueOnce({ id: 8 })
        .mockResolvedValueOnce({ id: 7, title: 'IA actualizada' })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/roadmaps/[id]')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '7' },
      body: {
        title: 'IA actualizada',
        category: 'Inteligencia artificial',
        topics: ['RAG'],
        duration: '12 semanas',
        duration_weeks_min: 10,
        duration_weeks_max: 12
      }
    }), res)

    expect(res.statusCode).toBe(200)
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('duration_weeks_min = CASE'),
      expect.arrayContaining([10, 12, 7])
    )
  })

  it('reads, updates and deletes a roadmap', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1, title: 'AWS' })
        .mockResolvedValueOnce({ id: 1, title: 'AWS Updated' })
        .mockResolvedValueOnce({ title: 'AWS Updated' }),
      all: vi.fn().mockResolvedValue([{ id: 1, title: 'EC2' }]),
      run: vi.fn().mockResolvedValue({ changes: 1 })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/roadmaps/[id]')).default

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '1' } }), getRes)
    expect(getRes.body.modules).toEqual([{ id: 1, title: 'EC2' }])

    const putRes = createResponse()
    await handler(createRequest({ method: 'PUT', query: { id: '1' }, body: { title: 'AWS Updated' } }), putRes)
    expect(putRes.body.title).toBe('AWS Updated')

    const deleteRes = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '1' } }), deleteRes)
    expect(deleteRes.statusCode).toBe(204)
  })

  it('returns personal progress on roadmap detail reads', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 7, title: 'IA para DevOps' })
        .mockResolvedValueOnce({
          user_id: 2,
          roadmap_id: 7,
          current_module_id: 15,
          current_lesson_id: 42,
          completed_lessons_count: 1,
          time_spent_seconds: 1200,
          completed_at: null
        })
        .mockResolvedValueOnce({
          roadmap_id: 7,
          started_at: '2026-07-01T09:00:00.000Z',
          last_activity_at: '2026-07-16T08:30:00.000Z',
          completed_at: null,
          current_module_id: 15,
          current_module_title: 'Observabilidad',
          current_lesson_id: 42,
          current_lesson_title: 'Evaluacion de prompts'
        }),
      all: vi.fn()
        .mockResolvedValueOnce([
          {
            module_id: 15,
            title: 'Observabilidad',
            position: 1,
            total_lessons: 2,
            completed_lessons_count: 1,
            last_activity_at: '2026-07-06T08:30:00.000Z'
          }
        ])
        .mockResolvedValueOnce([
          {
            lesson_id: 42,
            lesson_title: 'Evaluacion de prompts',
            module_id: 15,
            completed: 1,
            time_spent_seconds: 1200
          },
          {
            lesson_id: 43,
            lesson_title: 'Alertas',
            module_id: 15,
            completed: 0,
            time_spent_seconds: 0
          }
        ])
        .mockResolvedValueOnce([{ id: 15, title: 'Observabilidad', has_evidence: 1 }]),
      run: vi.fn()
    }
    await mockApi(db, { user })
    const handler = (await import('../pages/api/roadmaps/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '7' } }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body.progress).toMatchObject({
      roadmap_id: 7,
      progress_percentage: 50,
      next_href: '/modules/15',
      next_step_label: 'Continuar con Alertas'
    })
    expect(res.body.modules[0].progress).toMatchObject({
      module_id: 15,
      status: 'in_progress',
      completed_lessons_count: 1
    })
    expect(res.body.modules[0].has_evidence).toBe(true)
  })

  it('lists and creates modules', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([{ id: 1, title: 'EC2' }]),
      run: vi.fn().mockResolvedValue({ lastID: 1 }),
      get: vi.fn().mockResolvedValue({ id: 1, title: 'EC2' })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/modules/index')).default

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET', query: { roadmap_id: '1' } }), getRes)
    expect(getRes.body).toEqual([{ id: 1, title: 'EC2' }])

    const postRes = createResponse()
    await handler(createRequest({ method: 'POST', body: { title: 'IAM', roadmap_id: 1 } }), postRes)
    expect(postRes.statusCode).toBe(201)
  })

  it('validates module levels and comparable durations', async () => {
    const db = {
      run: vi.fn().mockResolvedValue({ lastID: 5 }),
      get: vi.fn().mockResolvedValue({ id: 5, title: 'GitOps', level: 'advanced' })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/modules/index')).default

    const invalidLevel = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: { title: 'GitOps', roadmap_id: 1, level: 'expert' }
    }), invalidLevel)
    expect(invalidLevel.statusCode).toBe(400)

    const invalidDuration = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: {
        title: 'GitOps', roadmap_id: 1, level: 'advanced',
        duration_weeks_min: 4, duration_weeks_max: 2
      }
    }), invalidDuration)
    expect(invalidDuration.statusCode).toBe(400)

    const res = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: {
        title: 'GitOps', roadmap_id: 1, level: 'advanced', duration: '2 semanas',
        duration_weeks_min: 2, duration_weeks_max: 2
      }
    }), res)
    expect(res.statusCode).toBe(201)
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO modules'),
      [1, 'GitOps', 'advanced', '2 semanas', 2, 2]
    )
  })

  it('reads, updates and deletes modules', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1, title: 'EC2' })
        .mockResolvedValueOnce({ id: 1, title: 'EC2 Updated' })
        .mockResolvedValueOnce({ title: 'EC2 Updated', roadmap_id: 1 }),
      all: vi.fn().mockResolvedValue([{ id: 1, title: 'Lesson' }]),
      run: vi.fn().mockResolvedValue({ changes: 1 })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/modules/[id]')).default

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '1' } }), getRes)
    expect(getRes.body.lessons).toEqual([{ id: 1, title: 'Lesson' }])

    const putRes = createResponse()
    await handler(createRequest({ method: 'PUT', query: { id: '1' }, body: { title: 'EC2 Updated' } }), putRes)
    expect(putRes.body.title).toBe('EC2 Updated')

    const deleteRes = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '1' } }), deleteRes)
    expect(deleteRes.statusCode).toBe(204)
  })

  it('validates and persists module learning content on update', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([{ id: 10, module_id: 1, title: 'AMIs', completed: 0 }]),
      get: vi.fn().mockResolvedValue({
        id: 1,
        title: 'EC2',
        objective: 'Compute foundations',
        contents: '["AMIs","Security Groups"]',
        importance: 'Core AWS service',
        official_resources: '[{"label":"Docs","url":"https://docs.aws.amazon.com/"}]',
        support_videos: '[{"label":"Video"}]',
        practical_activity: '["Crear instancia"]',
        deliverable_evidence: '["README"]',
        evaluation: 'Quiz'
      }),
      run: vi.fn().mockResolvedValue({ changes: 1, lastID: 11 })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/modules/[id]')).default

    const badUrlRes = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '1' },
      body: {
        title: 'EC2',
        official_resources: [{ label: 'Bad', url: 'javascript:alert(1)' }]
      }
    }), badUrlRes)
    expect(badUrlRes.statusCode).toBe(400)
    expect(db.run).not.toHaveBeenCalled()

    const putRes = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '1' },
      body: {
        title: 'EC2',
        objective: 'Compute foundations',
        contents: ['AMIs', '', 'Security Groups'],
        importance: 'Core AWS service',
        official_resources: [{ label: 'Docs', url: 'https://docs.aws.amazon.com/' }],
        support_videos: [{ label: 'Video', url: '' }],
        practical_activity: ['Crear instancia'],
        deliverable_evidence: ['README'],
        evaluation: 'Quiz'
      }
    }), putRes)

    expect(putRes.statusCode).toBe(200)
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('objective = CASE WHEN ? = 1 THEN ? ELSE objective END'),
      expect.arrayContaining([
        'EC2',
        'Compute foundations',
        '["AMIs","Security Groups"]',
        'Core AWS service',
        '[{"label":"Docs","url":"https://docs.aws.amazon.com/"}]',
        '[{"label":"Video"}]',
        '["Crear instancia"]',
        '["README"]',
        'Quiz',
        1
      ])
    )
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO lessons'),
      [1, 'Security Groups', null, null, 0]
    )
    expect(db.run).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO lessons'),
      [1, 'AMIs', null, null, 0]
    )
  })

  it('returns personal progress on module detail reads', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 4, title: 'EC2', roadmap_id: 7 })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          attempts_count: 1,
          average_score_percentage: 75,
          best_score_percentage: 75
        })
        .mockResolvedValueOnce({
          score: 3,
          max_score: 4,
          submitted_at: '2026-07-12T08:00:00.000Z'
        }),
      all: vi.fn().mockResolvedValue([
        { id: 9, title: 'SSH basics', completed: 1, progress_time_spent_seconds: 1800 },
        { id: 10, title: 'Instance review', completed: 1, progress_time_spent_seconds: 1800 }
      ]),
      run: vi.fn()
    }
    await mockApi(db, { user })
    const handler = (await import('../pages/api/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '4' } }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body.progress).toMatchObject({
      total_lessons: 2,
      completed_lessons_count: 2,
      progress_percentage: 100,
      status: 'completed',
      next_lesson_id: null,
      time_spent_seconds: 3600
    })
    expect(res.body.quiz_summary).toMatchObject({
      attempts_count: 1,
      best_score_percentage: 75,
      latest_attempt: {
        percentage: 75
      }
    })
  })

  it('marks an authenticated module visit as in progress before any lesson is completed', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 5, title: 'IAM', roadmap_id: 7 })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null),
      all: vi.fn().mockResolvedValue([
        { id: 11, title: 'Policies', completed: 0, progress_time_spent_seconds: 0 }
      ]),
      run: vi.fn()
    }
    await mockApi(db, { user })
    const handler = (await import('../pages/api/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '5' } }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body.progress).toMatchObject({
      total_lessons: 1,
      completed_lessons_count: 0,
      progress_percentage: 0,
      status: 'in_progress',
      next_lesson_id: 11,
      next_lesson_title: 'Policies'
    })
  })

  it('submits module quiz attempts for authenticated users', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({
          id: 4,
          roadmap_id: 7,
          title: 'EC2',
          contents: '["AMI"]',
          practical_activity: '["Crear instancia"]',
          official_resources: '[{"label":"Amazon EC2"}]'
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          attempts_count: 1,
          average_score_percentage: 100,
          best_score_percentage: 100
        })
        .mockResolvedValueOnce({
          score: 3,
          max_score: 3,
          submitted_at: '2026-07-12T08:00:00.000Z'
        })
        .mockResolvedValueOnce(null),
      run: vi.fn()
    }
    await mockApi(db, { user })
    const handler = (await import('../pages/api/quizzes/modules/[id]')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'POST',
      query: { id: '4' },
      body: {
        answers: {
          'module-content': 1,
          'module-practice': 2,
          'module-resource': 3
        }
      }
    }), res)

    expect(res.statusCode).toBe(201)
    expect(res.body).toMatchObject({
      max_score: 3,
      summary: {
        attempts_count: 1,
        best_score_percentage: 100
      }
    })
    expect(db.run).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO user_quiz_attempts'), expect.any(Array))
  })

  it('writes lesson progress for authenticated users', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1, module_id: 4, roadmap_id: 7, title: 'SSH', completed: 0 })
        .mockResolvedValueOnce({ lesson_id: 1, title: 'SSH', module_id: 4, roadmap_id: 7 })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ time_spent_seconds: 900, completed_lessons_count: 1 })
        .mockResolvedValueOnce({ count: 3 })
        .mockResolvedValueOnce(null),
      run: vi.fn()
    }
    await mockApi(db, { user })
    const handler = (await import('../pages/api/progress/lessons/[id]')).default

    const res = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '1' },
      body: { completed: true, time_spent_seconds: 900 }
    }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toMatchObject({
      lesson_id: 1,
      module_id: 4,
      roadmap_id: 7,
      completed: 1,
      roadmap_completed_lessons_count: 1,
      roadmap_time_spent_seconds: 900
    })
  })

  it('blocks mentors from lesson progress and quiz attempts outside enrolled roadmaps while allowing enrolled ones', async () => {
    const blockedDb = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1, module_id: 4, roadmap_id: 1, title: 'VPC', completed: 0 })
        .mockResolvedValueOnce({ id: 4, roadmap_id: 1, title: 'EC2', contents: '["AMI"]', practical_activity: '["Crear"]' }),
      run: vi.fn()
    }
    await mockApi(blockedDb, { user: mentor })
    const lessonHandler = (await import('../pages/api/progress/lessons/[id]')).default
    const quizHandler = (await import('../pages/api/quizzes/modules/[id]')).default

    const blockedLessonRes = createResponse()
    await lessonHandler(createRequest({
      method: 'PUT',
      query: { id: '1' },
      body: { completed: true }
    }), blockedLessonRes)
    expect(blockedLessonRes.statusCode).toBe(403)
    expect(blockedLessonRes.body.error).toContain('matriculado')
    expect(blockedDb.run).not.toHaveBeenCalled()

    const blockedQuizRes = createResponse()
    await quizHandler(createRequest({
      method: 'POST',
      query: { id: '4' },
      body: { answers: { 'module-content': 1, 'module-practice': 2 } }
    }), blockedQuizRes)
    expect(blockedQuizRes.statusCode).toBe(403)
    expect(blockedQuizRes.body.error).toContain('matriculado')
    expect(blockedDb.run).not.toHaveBeenCalled()

    const enrolledDb = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1, module_id: 4, roadmap_id: 7, title: 'SSH', completed: 0 })
        .mockResolvedValueOnce({ lesson_id: 1, title: 'SSH', module_id: 4, roadmap_id: 7 })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ time_spent_seconds: 60, completed_lessons_count: 1 })
        .mockResolvedValueOnce({ count: 3 })
        .mockResolvedValueOnce(null),
      run: vi.fn()
    }
    await mockApi(enrolledDb, { user: mentor })
    const enrolledLessonHandler = (await import('../pages/api/progress/lessons/[id]')).default

    const enrolledRes = createResponse()
    await enrolledLessonHandler(createRequest({
      method: 'PUT',
      query: { id: '1' },
      body: { completed: true, time_spent_seconds: 60 }
    }), enrolledRes)
    expect(enrolledRes.statusCode).toBe(200)
  })

  it('returns roadmap progress summaries for authenticated users', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([
        {
          roadmap_id: 7,
          title: 'IA para DevOps',
          description: 'Ruta aplicada',
          duration: '8 semanas',
          started_at: new Date(Date.now() - 5 * 86400000).toISOString(),
          last_activity_at: new Date(Date.now() - 86400000).toISOString(),
          completed_at: null,
          completed_lessons_count: 3,
          time_spent_seconds: 4500,
          current_module_id: 15,
          current_module_title: 'Observabilidad',
          current_lesson_id: 42,
          current_lesson_title: 'Evaluacion de prompts',
          total_modules: 5,
          total_lessons: 8
        }
      ])
    }
    await mockApi(db, { user })
    const handler = (await import('../pages/api/progress/roadmaps')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET' }), res)

    expect(res.statusCode).toBe(200)
    expect(res.body).toMatchObject([
      {
        roadmap_id: 7,
        status: 'in_progress',
        progress_percentage: 38,
        next_href: '/modules/15'
      }
    ])
  })

  it('lists and creates lessons', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([{ id: 1, title: 'SSH' }]),
      run: vi.fn().mockResolvedValue({ lastID: 1 }),
      get: vi.fn().mockResolvedValue({ id: 1, title: 'SSH' })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/lessons/index')).default

    const badRes = createResponse()
    await handler(createRequest({ method: 'GET' }), badRes)
    expect(badRes.statusCode).toBe(400)

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET', query: { module_id: '1' } }), getRes)
    expect(getRes.body).toEqual([{ id: 1, title: 'SSH' }])

    const postRes = createResponse()
    await handler(createRequest({
      method: 'POST',
      body: { title: 'SSH', module_id: 1, description: 'Compara SSH por contraseña vs clave pública', content: '# SSH\n\nClaves **públicas**.' }
    }), postRes)
    expect(postRes.statusCode).toBe(201)
    expect(db.run).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO lessons'),
      [1, 'SSH', 'Compara SSH por contraseña vs clave pública', '# SSH\n\nClaves **públicas**.', 0]
    )
  })

  it('reads, updates and deletes lessons', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 1, title: 'SSH' })
        .mockResolvedValueOnce({ id: 1, title: 'SSH', completed: 1 })
        .mockResolvedValueOnce({ title: 'SSH', module_id: 1 }),
      run: vi.fn().mockResolvedValue({ changes: 1 })
    }
    await mockApi(db)
    const handler = (await import('../pages/api/lessons/[id]')).default

    const getRes = createResponse()
    await handler(createRequest({ method: 'GET', query: { id: '1' } }), getRes)
    expect(getRes.body.title).toBe('SSH')

    const putRes = createResponse()
    await handler(createRequest({
      method: 'PUT',
      query: { id: '1' },
      body: { title: 'SSH', description: 'Revisa ~/.ssh/authorized_keys', completed: true }
    }), putRes)
    expect(putRes.body.completed).toBe(1)
    expect(putRes.body.description).toBe('Revisa ~/.ssh/authorized_keys')

    const deleteRes = createResponse()
    await handler(createRequest({ method: 'DELETE', query: { id: '1' } }), deleteRes)
    expect(deleteRes.statusCode).toBe(204)
  })

  it('returns audit logs to admins', async () => {
    const db = {
      all: vi.fn().mockResolvedValue([{ id: 1, action: 'user.create' }])
    }
    await mockApi(db)
    const handler = (await import('../pages/api/audit-logs/index')).default

    const res = createResponse()
    await handler(createRequest({ method: 'GET' }), res)
    expect(res.body).toEqual([{ id: 1, action: 'user.create' }])
  })

  it('allows mentors to manage content only inside their assigned roadmaps', async () => {
    const db = {
      get: vi.fn()
        // updateRoadmap(1)
        .mockResolvedValueOnce({ id: 1, title: 'AWS Mentor' })
        // createModule(1)
        .mockResolvedValueOnce({ id: 11, roadmap_id: 1, title: 'M1' })
        // updateModule(10): findModuleRoadmapId -> findById
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10' })
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10 Updated' })
        // deleteModule(10): findModuleRoadmapId -> findById
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10 Updated' })
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10 Updated' })
        // createLesson(10): findModuleRoadmapId -> findById(insert) -> syncModuleContents
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10' })
        .mockResolvedValueOnce({ id: 21, module_id: 10, title: 'L21' })
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10', contents: '[]' })
        // updateLesson(20): findLessonRoadmapId -> findById(previous)
        .mockResolvedValueOnce({ id: 20, module_id: 10, roadmap_id: 1, title: 'L20' })
        .mockResolvedValueOnce({ id: 20, module_id: 10, title: 'L20' })
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10', contents: '["L20"]' })
        // deleteLesson(20): findLessonRoadmapId -> findById(previous)
        .mockResolvedValueOnce({ id: 20, module_id: 10, roadmap_id: 1, title: 'L20' })
        .mockResolvedValueOnce({ id: 20, module_id: 10, title: 'L20' })
        .mockResolvedValueOnce({ id: 10, roadmap_id: 1, title: 'M10', contents: '["L20"]' }),
      run: vi.fn().mockResolvedValue({ changes: 1, lastID: 11 })
    }
    await mockApi(db, { staff: mentor })

    const roadmapDetail = (await import('../pages/api/roadmaps/[id]')).default
    const modules = (await import('../pages/api/modules/index')).default
    const moduleDetail = (await import('../pages/api/modules/[id]')).default
    const lessons = (await import('../pages/api/lessons/index')).default
    const lessonDetail = (await import('../pages/api/lessons/[id]')).default

    const putRm = createResponse()
    await roadmapDetail(createRequest({ method: 'PUT', query: { id: '1' }, body: { title: 'AWS Mentor' } }), putRm)
    expect(putRm.statusCode).toBe(200)

    const postMod = createResponse()
    await modules(createRequest({ method: 'POST', body: { title: 'M1', roadmap_id: 1 } }), postMod)
    expect(postMod.statusCode).toBe(201)

    const putMod = createResponse()
    await moduleDetail(createRequest({ method: 'PUT', query: { id: '10' }, body: { title: 'M10 Updated' } }), putMod)
    expect(putMod.statusCode).toBe(200)

    const delMod = createResponse()
    await moduleDetail(createRequest({ method: 'DELETE', query: { id: '10' } }), delMod)
    expect(delMod.statusCode).toBe(204)

    const postLes = createResponse()
    await lessons(createRequest({ method: 'POST', body: { title: 'L21', module_id: 10 } }), postLes)
    expect(postLes.statusCode).toBe(201)

    const putLes = createResponse()
    await lessonDetail(createRequest({ method: 'PUT', query: { id: '20' }, body: { title: 'L20 Updated' } }), putLes)
    expect(putLes.statusCode).toBe(200)

    const delLes = createResponse()
    await lessonDetail(createRequest({ method: 'DELETE', query: { id: '20' } }), delLes)
    expect(delLes.statusCode).toBe(204)
  })

  it('forbids mentors from modifying unassigned roadmaps and returns 404 for missing modules/lessons', async () => {
    const db = {
      get: vi.fn()
        .mockResolvedValueOnce({ id: 50, roadmap_id: 2 }) // put module unassigned
        .mockResolvedValueOnce({ id: 50, roadmap_id: 2 }) // delete module unassigned
        .mockResolvedValueOnce({ id: 50, roadmap_id: 2 }) // post lesson unassigned
        .mockResolvedValueOnce(undefined) // post lesson missing module
        .mockResolvedValueOnce({ id: 80, roadmap_id: 2 }) // put lesson unassigned
        .mockResolvedValueOnce({ id: 80, roadmap_id: 2 }) // delete lesson unassigned
        .mockResolvedValueOnce(undefined), // delete lesson missing
      run: vi.fn()
    }
    await mockApi(db, { staff: mentor })

    const roadmapDetail = (await import('../pages/api/roadmaps/[id]')).default
    const modules = (await import('../pages/api/modules/index')).default
    const moduleDetail = (await import('../pages/api/modules/[id]')).default
    const lessons = (await import('../pages/api/lessons/index')).default
    const lessonDetail = (await import('../pages/api/lessons/[id]')).default

    const putRm = createResponse()
    await roadmapDetail(createRequest({ method: 'PUT', query: { id: '2' }, body: { title: 'No' } }), putRm)
    expect(putRm.statusCode).toBe(403)

    const postMod = createResponse()
    await modules(createRequest({ method: 'POST', body: { title: 'No', roadmap_id: 2 } }), postMod)
    expect(postMod.statusCode).toBe(403)

    const putMod = createResponse()
    await moduleDetail(createRequest({ method: 'PUT', query: { id: '50' }, body: { title: 'No' } }), putMod)
    expect(putMod.statusCode).toBe(403)

    const delMod = createResponse()
    await moduleDetail(createRequest({ method: 'DELETE', query: { id: '50' } }), delMod)
    expect(delMod.statusCode).toBe(403)

    const postLes = createResponse()
    await lessons(createRequest({ method: 'POST', body: { title: 'No', module_id: 50 } }), postLes)
    expect(postLes.statusCode).toBe(403)

    const postLesMissing = createResponse()
    await lessons(createRequest({ method: 'POST', body: { title: 'No', module_id: 999 } }), postLesMissing)
    expect(postLesMissing.statusCode).toBe(404)

    const putLes = createResponse()
    await lessonDetail(createRequest({ method: 'PUT', query: { id: '80' }, body: { title: 'No' } }), putLes)
    expect(putLes.statusCode).toBe(403)

    const delLes = createResponse()
    await lessonDetail(createRequest({ method: 'DELETE', query: { id: '80' } }), delLes)
    expect(delLes.statusCode).toBe(403)

    const delLesMissing = createResponse()
    await lessonDetail(createRequest({ method: 'DELETE', query: { id: '999' } }), delLesMissing)
    expect(delLesMissing.statusCode).toBe(404)

    expect(db.run).not.toHaveBeenCalled()
  })
})

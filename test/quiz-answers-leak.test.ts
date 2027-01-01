import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canUserManageRoadmap } from '../lib/domains/auth/roles'
import { openSqliteDb } from '../lib/persistence'
import type { DatabaseClient } from '../lib/persistence/database'
import { createRequest, createResponse } from './helpers/api'

/**
 * Security regression: the quiz answers (`quiz_bank`, `correct_option_index`)
 * must never reach an API response, for anonymous readers, learners and
 * admins alike. The only intended exception is the admin-only roadmap export
 * (a backup that round-trips quizzes), which is covered at the end.
 */

const QUIZ_BANK = JSON.stringify([
  { question: '¿Capital de Francia?', answer: 'París', options: ['París', 'Roma'], explanation: 'Es París' },
  { question: '¿2 + 2?', answer: '4', options: ['3', '4', '5'], explanation: 'Suma' }
])
// `explanation` and its texts: the explanation gives the answer away before the learner answers.
const FORBIDDEN = ['quiz_bank', 'correct_option_index', '"answer"', 'explanation', 'Es París', 'Suma', 'La respuesta correcta']

type Role = 'admin' | 'mentor' | 'unassigned_mentor' | 'user' | null
const admin = { id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' as const }
const mentor = { id: 3, email: 'mentor@example.com', name: 'Mentor', role: 'mentor' as const, managed_roadmap_ids: [1] }
const unassignedMentor = { id: 4, email: 'other@example.com', name: 'Other', role: 'mentor' as const, managed_roadmap_ids: [99] }
const learner = { id: 2, email: 'ana@example.com', name: 'Ana', role: 'user' as const, enrolled_roadmap_ids: [1] }

let db: DatabaseClient
let role: Role = null
let restrictedScope = false

async function seed() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-quiz-leak-'))
  db = await openSqliteDb(path.join(tmp, 'test.db'))
  await db.exec(`
    INSERT INTO users (id, email, name, role, password_hash, created_at, updated_at)
    VALUES (1, 'admin@example.com', 'Admin', 'admin', 'x', '2026-01-01', '2026-01-01'),
           (2, 'ana@example.com', 'Ana', 'user', 'x', '2026-01-01', '2026-01-01'),
           (3, 'mentor@example.com', 'Mentor', 'mentor', 'x', '2026-01-01', '2026-01-01'),
           (4, 'other@example.com', 'Other', 'mentor', 'x', '2026-01-01', '2026-01-01');
    INSERT INTO roadmaps (id, title, version, published_at) VALUES (1, 'AWS', 'v1.0.0', '2026-01-01T00:00:00.000Z');
  `)
  await db.run(
    `INSERT INTO modules (id, roadmap_id, position, title, level, quiz_bank) VALUES (3, 1, 1, 'Redes', 'beginner', ?)`,
    [QUIZ_BANK]
  )
  await db.exec(`INSERT INTO lessons (id, module_id, title) VALUES (7, 3, 'Subnets');`)
}

beforeEach(async () => {
  role = null
  restrictedScope = false
  vi.resetModules()
  await seed()
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn(async () => db) }))
  vi.doMock('../lib/http/audit', () => ({ writeAuditLog: vi.fn(async () => undefined) }))
  vi.doMock('../lib/http/auth', () => {
    const user = () => (
      role === 'admin'
        ? admin
        : role === 'mentor'
          ? mentor
          : role === 'unassigned_mentor'
            ? unassignedMentor
            : role === 'user'
              ? learner
              : null
    )
    const deny = (res: any, status: number) => {
      res.status(status).json({ error: 'denied' })
      return null
    }
    const isStaff = () => role === 'admin' || role === 'mentor' || role === 'unassigned_mentor'
    return {
      getRoadmapReadScope: vi.fn(async () => ({
        user: user(),
        allRoadmaps: !restrictedScope,
        roadmapIds: restrictedScope ? [99] : []
      })),
      getUserFromRequest: vi.fn(async () => user()),
      requireReadAccess: vi.fn(async () => true),
      requireUser: vi.fn(async (_req: unknown, res: any) => user() ?? deny(res, 401)),
      requireAdmin: vi.fn(async (_req: unknown, res: any) =>
        role === 'admin' ? admin : deny(res, role ? 403 : 401)),
      requireMentorOrAdmin: vi.fn(async (_req: unknown, res: any) =>
        isStaff() ? user() : deny(res, role ? 403 : 401)),
      requireRoadmapManager: vi.fn((actor: any, roadmapId: unknown, res: any) => {
        if (canUserManageRoadmap(actor, roadmapId)) return true
        res.status(403).json({ error: 'denied' })
        return false
      })
    }
  })
})

afterEach(async () => {
  await db.close()
  vi.doUnmock('../lib/persistence')
  vi.doUnmock('../lib/http/auth')
  vi.doUnmock('../lib/http/audit')
})

async function call(modulePath: string, req: Record<string, unknown>) {
  const handler = (await import(modulePath)).default
  const res = createResponse()
  await handler(createRequest(req), res)
  return res
}

function expectNoAnswers(res: any, status: number) {
  expect(res.statusCode).toBe(status)
  const text = JSON.stringify(res.body ?? '')
  for (const marker of FORBIDDEN) expect(text, `response leaks ${marker}`).not.toContain(marker)
}

describe.each<[string, Role]>([
  ['an anonymous reader', null],
  ['a learner', 'user'],
  ['an admin', 'admin']
])('quiz answers never leave the API for %s', (_label, who) => {
  beforeEach(() => { role = who })

  it('GET /api/modules', async () => {
    const res = await call('../pages/api/modules/index', { method: 'GET' })
    expectNoAnswers(res, 200)
    expect(res.body).toHaveLength(1)
  })

  it('GET /api/modules?roadmap_id', async () => {
    const res = await call('../pages/api/modules/index', { method: 'GET', query: { roadmap_id: '1' } })
    expectNoAnswers(res, 200)
    expect(res.body[0]).toMatchObject({ id: 3, title: 'Redes' })
  })

  it('GET /api/modules/{id} (keeps the public quiz without answers)', async () => {
    const res = await call('../pages/api/modules/[id]', { method: 'GET', query: { id: '3' } })
    expectNoAnswers(res, 200)
    expect(res.body.quiz.questions).toHaveLength(2)
    expect(res.body.quiz.questions[0]).not.toHaveProperty('correct_option_index')
  })

  it('GET /api/roadmaps/{id}', async () => {
    const res = await call('../pages/api/roadmaps/[id]', { method: 'GET', query: { id: '1' } })
    expectNoAnswers(res, 200)
    expect(res.body.modules).toHaveLength(1)
  })

  it('GET /api/quizzes/modules/{id}', async () => {
    const res = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })
    expectNoAnswers(res, 200)
    expect(res.body.quiz.questions).toHaveLength(2)
  })
})

describe('quiz attempt sessions never leak the stored snapshot', () => {
  beforeEach(() => { role = 'user' })

  it('GET /api/quizzes/modules/{id} returns an attempt_id and no answers, while the snapshot stays server side', async () => {
    const res = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })

    expectNoAnswers(res, 200)
    expect(res.body.attempt_id).toEqual(expect.any(String))
    const session = await db.get('SELECT questions FROM quiz_attempt_sessions WHERE id = ?', [res.body.attempt_id])
    expect(session.questions).toContain('correct_option_index')
  })

  it('an anonymous reader gets no attempt_id and creates no session', async () => {
    role = null
    const res = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })

    expectNoAnswers(res, 200)
    expect(res.body.attempt_id).toBeNull()
    expect((await db.get('SELECT COUNT(*) AS n FROM quiz_attempt_sessions')).n).toBe(0)
  })

  it('returns 404 without leaking quiz questions when the module roadmap is outside read scope', async () => {
    role = 'user'
    restrictedScope = true
    const res = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })

    expect(res.statusCode).toBe(404)
    expect(res.body).toEqual({ error: 'No encontrado.' })
    expect(res.body.quiz).toBeUndefined()
    expect((await db.get('SELECT COUNT(*) AS n FROM quiz_attempt_sessions')).n).toBe(0)
  })

  it('grades against the served session once, then answers 409 without leaking answers', async () => {
    const served = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })
    const snapshot = JSON.parse((await db.get('SELECT questions FROM quiz_attempt_sessions WHERE id = ?', [served.body.attempt_id])).questions)
    const answers = Object.fromEntries(snapshot.map((q: any) => [q.id, q.correct_option_index]))
    const body = { attempt_id: served.body.attempt_id, answers }

    const graded = await call('../pages/api/quizzes/modules/[id]', { method: 'POST', query: { id: '3' }, body })
    expect(graded.statusCode).toBe(201)
    expect(graded.body).toMatchObject({ score: 2, max_score: 2, attempt_id: served.body.attempt_id })
    const stored = await db.get('SELECT answers FROM user_quiz_attempts WHERE user_id = 2')
    expect(JSON.parse(stored.answers)).toMatchObject({ attempt_id: served.body.attempt_id, answers })

    const again = await call('../pages/api/quizzes/modules/[id]', { method: 'POST', query: { id: '3' }, body })
    expectNoAnswers(again, 409)
    expect(again.body.error).toBe('El intento ya se envió o ha caducado. Recarga el cuestionario para empezar uno nuevo.')
    expect((await db.get('SELECT COUNT(*) AS n FROM user_quiz_attempts')).n).toBe(1)

    // The next GET starts a new attempt.
    const next = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })
    expectNoAnswers(next, 200)
    expect(next.body.attempt_id).not.toBe(served.body.attempt_id)
  })
})

describe('quiz explanations', () => {
  it.each<Role>([null, 'user', 'mentor', 'admin'])('omits the explanation of generated and fallback bank questions for %s', async who => {
    role = who
    // Bank entries without an explanation get the "La respuesta correcta es: X" fallback.
    await db.run('UPDATE modules SET quiz_bank = ? WHERE id = 3', [
      JSON.stringify([{ question: '¿Capital de Italia?', answer: 'Roma', options: ['París', 'Roma'] }])
    ])

    const detail = await call('../pages/api/modules/[id]', { method: 'GET', query: { id: '3' } })
    const quiz = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })

    for (const res of [detail, quiz]) {
      expectNoAnswers(res, 200)
      expect(res.body.quiz.questions).toHaveLength(1)
    }
  })

  it('omits the explanation when an open session is served again', async () => {
    role = 'user'
    const first = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })
    const again = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })

    expect(again.body.attempt_id).toBe(first.body.attempt_id)
    expectNoAnswers(again, 200)
  })

  it('returns the explanations in the feedback once the learner answers', async () => {
    role = 'user'
    const served = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })
    const answers = Object.fromEntries(served.body.quiz.questions.map((question: any) => [question.id, 0]))
    const graded = await call('../pages/api/quizzes/modules/[id]', {
      method: 'POST',
      query: { id: '3' },
      body: { attempt_id: served.body.attempt_id, answers }
    })

    expect(graded.statusCode).toBe(201)
    expect(graded.body.feedback.map((item: any) => item.explanation).sort()).toEqual(['Es París', 'Suma'])
  })
})

describe('quiz answers on admin writes', () => {
  beforeEach(() => { role = 'admin' })

  it('POST /api/modules does not echo quiz_bank', async () => {
    const res = await call('../pages/api/modules/index', {
      method: 'POST',
      body: { title: 'Nuevo', roadmap_id: 1, level: 'beginner' }
    })
    expectNoAnswers(res, 201)
  })

  it('PUT /api/modules/{id} does not echo quiz_bank', async () => {
    const res = await call('../pages/api/modules/[id]', {
      method: 'PUT',
      query: { id: '3' },
      body: { title: 'Redes 2' }
    })
    expectNoAnswers(res, 200)
    expect(res.body.title).toBe('Redes 2')
    // The stored answers are untouched by the update.
    expect((await db.get('SELECT quiz_bank FROM modules WHERE id = 3')).quiz_bank).toBe(QUIZ_BANK)
  })
})

describe('GET /api/roadmaps/{id}/export (admin backup, keeps the quizzes)', () => {
  it('is admin-only', async () => {
    for (const who of [null, 'user'] as Role[]) {
      role = who
      const res = await call('../pages/api/roadmaps/[id]/export', { method: 'GET', query: { id: '1' } })
      expect(res.statusCode).toBe(who ? 403 : 401)
      expect(JSON.stringify(res.body)).not.toContain('París')
    }
  })

  it('still round-trips the quiz for an admin', async () => {
    role = 'admin'
    const res = await call('../pages/api/roadmaps/[id]/export', { method: 'GET', query: { id: '1' } })
    expect(res.statusCode).toBe(200)
    expect(res.body.modules[0].quiz).toHaveLength(2)
    expect(res.body.modules[0].quiz[0].answer).toBe('París')
  })
})

describe('/api/quizzes/modules/[id]/bank access, editing and session reset', () => {
  it('blocks anonymous readers, learners and unassigned mentors without leaking answers', async () => {
    for (const [who, expectedStatus] of [[null, 401], ['user', 403], ['unassigned_mentor', 403]] as const) {
      role = who
      const getRes = await call('../pages/api/quizzes/modules/[id]/bank', { method: 'GET', query: { id: '3' } })
      expect(getRes.statusCode).toBe(expectedStatus)
      expect(JSON.stringify(getRes.body)).not.toContain('París')

      const putRes = await call('../pages/api/quizzes/modules/[id]/bank', {
        method: 'PUT',
        query: { id: '3' },
        body: { questions: [] }
      })
      expect(putRes.statusCode).toBe(expectedStatus)
    }
  })

  it('lets assigned mentors and admins edit the quiz bank and clears open unsubmitted sessions', async () => {
    role = 'user'
    const served = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })
    const oldSessionId = served.body.attempt_id as string
    expect(oldSessionId).toEqual(expect.any(String))

    role = 'mentor'
    const current = await call('../pages/api/quizzes/modules/[id]/bank', { method: 'GET', query: { id: '3' } })
    expect(current.statusCode).toBe(200)
    expect(current.body.questions).toHaveLength(2)
    expect(current.body.questions[0].answer).toBe('París')

    const updatedPayload = {
      questions: [
        {
          type: 'multiple_choice',
          question: '¿Qué puerto usa HTTPS?',
          options: ['80', '443'],
          answer: '443',
          explanation: 'HTTPS utiliza el puerto 443.'
        }
      ],
      pass_percentage: 80,
      max_attempts: 2,
      cooldown_minutes: 15
    }
    const updated = await call('../pages/api/quizzes/modules/[id]/bank', {
      method: 'PUT',
      query: { id: '3' },
      body: updatedPayload
    })
    expect(updated.statusCode).toBe(200)
    expect(updated.body).toMatchObject({
      module_id: 3,
      roadmap_id: 1,
      pass_percentage: 80,
      max_attempts: 2,
      cooldown_minutes: 15,
      questions: updatedPayload.questions
    })

    // Previous open session was discarded so the next learner fetch generates a fresh session with the new bank.
    expect(await db.get('SELECT id FROM quiz_attempt_sessions WHERE id = ?', [oldSessionId])).toBeUndefined()

    role = 'user'
    const nextServed = await call('../pages/api/quizzes/modules/[id]', { method: 'GET', query: { id: '3' } })
    expectNoAnswers(nextServed, 200)
    expect(nextServed.body.attempt_id).not.toBe(oldSessionId)
    expect(nextServed.body.quiz.questions).toHaveLength(1)
    expect(nextServed.body.quiz.questions[0].prompt).toBe('¿Qué puerto usa HTTPS?')
  })
})

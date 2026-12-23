import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScormPackageError } from '../lib/domains/courses/types'
import { GroupDomainError } from '../lib/domains/groups/types'
import { methodsByPath, operations } from '../lib/contracts'
import { createRequest, createResponse } from './helpers/api'
import * as fx from './helpers/contractFixtures'
import { mentorScopeFixture } from './helpers/mentorScope'

/**
 * Contract tests: every handler runs with mocked services, and the body it
 * writes must parse against the schema the registry declares for that status.
 * Auth, origin and rate limit run for real (lib/http) over a mocked auth service.
 */

const state = vi.hoisted(() => ({
  auth: {} as Record<string, any>,
  audit: {} as Record<string, any>,
  services: {} as Record<string, any>
}))

vi.mock('../lib/persistence', () => ({ openDb: vi.fn(async () => ({})) }))
vi.mock('../lib/container', () => ({ createServices: () => state.services }))
vi.mock('../lib/domains/auth', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/domains/auth')>()),
  createAuthService: () => state.auth
}))
vi.mock('../lib/domains/audit', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/domains/audit')>()),
  createAuditService: () => state.audit
}))

const handlers: Record<string, () => Promise<{ default: (req: any, res: any) => unknown }>> = {
  '/api/admin/activity': () => import('../pages/api/admin/activity'),
  '/api/admin/courses': () => import('../pages/api/admin/courses'),
  '/api/admin/dashboard': () => import('../pages/api/admin/dashboard'),
  '/api/admin/groups': () => import('../pages/api/admin/groups'),
  '/api/admin/groups/{id}': () => import('../pages/api/admin/groups/[id]'),
  '/api/admin/reports/options': () => import('../pages/api/admin/reports/options'),
  '/api/admin/reports/preview': () => import('../pages/api/admin/reports/preview'),
  '/api/admin/reports/export': () => import('../pages/api/admin/reports/export'),
  '/api/admin/users/{id}/activity': () => import('../pages/api/admin/users/[id]/activity'),
  '/api/audit-logs': () => import('../pages/api/audit-logs/index'),
  '/api/auth/login': () => import('../pages/api/auth/login'),
  '/api/auth/logout': () => import('../pages/api/auth/logout'),
  '/api/auth/me': () => import('../pages/api/auth/me'),
  '/api/auth/heartbeat': () => import('../pages/api/auth/heartbeat'),
  '/api/auth/setup-status': () => import('../pages/api/auth/setup-status'),
  '/api/auth/setup': () => import('../pages/api/auth/setup'),
  '/api/courses': () => import('../pages/api/courses/index'),
  '/api/courses/import': () => import('../pages/api/courses/import'),
  '/api/courses/{id}': () => import('../pages/api/courses/[id]/index'),
  '/api/courses/{id}/progress': () => import('../pages/api/courses/[id]/progress'),
  '/api/courses/{id}/content/{file}': () => import('../pages/api/courses/[id]/content/[...file]'),
  '/api/evidences': () => import('../pages/api/evidences/index'),
  '/api/evidences/{id}/review': () => import('../pages/api/evidences/[id]/review'),
  '/api/evidences/modules/{id}': () => import('../pages/api/evidences/modules/[id]'),
  '/api/issues': () => import('../pages/api/issues/index'),
  '/api/issues/{id}': () => import('../pages/api/issues/[id]'),
  '/api/lessons': () => import('../pages/api/lessons/index'),
  '/api/lessons/{id}': () => import('../pages/api/lessons/[id]'),
  '/api/modules': () => import('../pages/api/modules/index'),
  '/api/modules/{id}': () => import('../pages/api/modules/[id]'),
  '/api/openapi.json': () => import('../pages/api/openapi.json'),
  '/api/portfolio': () => import('../pages/api/portfolio/index'),
  '/api/portfolio/export': () => import('../pages/api/portfolio/export'),
  '/api/progress/lessons/{id}': () => import('../pages/api/progress/lessons/[id]'),
  '/api/progress/quiz-attempts/export': () => import('../pages/api/progress/quiz-attempts/export'),
  '/api/progress/roadmaps': () => import('../pages/api/progress/roadmaps'),
  '/api/quizzes/modules/{id}': () => import('../pages/api/quizzes/modules/[id]'),
  '/api/quizzes/modules/{id}/bank': () => import('../pages/api/quizzes/modules/[id]/bank'),
  '/api/roadmaps': () => import('../pages/api/roadmaps/index'),
  '/api/roadmaps/{id}': () => import('../pages/api/roadmaps/[id]'),
  '/api/roadmaps/{id}/export': () => import('../pages/api/roadmaps/[id]/export'),
  '/api/roadmaps/import': () => import('../pages/api/roadmaps/import'),
  '/api/roadmaps/metadata': () => import('../pages/api/roadmaps/metadata'),
  '/api/users': () => import('../pages/api/users/index'),
  '/api/users/{id}': () => import('../pages/api/users/[id]')
}

type Role = 'admin' | 'mentor' | 'user' | null
const COOKIE = { cookie: 'moodle_session=test-token' }

function arrangeSession(
  role: Role,
  options: { readRequired?: boolean; restrictedScope?: boolean; managedRoadmapIds?: number[] } = {}
) {
  const user = role === 'admin'
    ? fx.admin
    : role === 'mentor'
      ? { ...fx.mentor, managed_roadmap_ids: options.managedRoadmapIds ?? fx.mentor.managed_roadmap_ids }
      : fx.learner
  const scope = options.restrictedScope
    ? { user, allRoadmaps: false, roadmapIds: [] as number[] }
    : { user: role ? user : null, allRoadmaps: true, roadmapIds: [] as number[] }

  const readRequired = options.readRequired ?? true
  state.auth = {
    authenticate: vi.fn(async () => (role ? user : null)),
    authorize: vi.fn(async (_token: string, required: 'admin' | 'mentor' | 'user') => {
      if (!role) return { ok: false, reason: 'unauthenticated' }
      if (required === 'admin' && role !== 'admin') return { ok: false, reason: 'forbidden' }
      if (required === 'mentor' && role !== 'admin' && role !== 'mentor') return { ok: false, reason: 'forbidden' }
      return { ok: true, value: user }
    }),
    authorizeRead: vi.fn(async () => (readRequired && !role ? { ok: false, reason: 'unauthenticated' } : { ok: true, value: null })),
    resolveReadScope: vi.fn(async () => (readRequired && !role ? { ok: false, reason: 'unauthenticated' } : { ok: true, value: scope })),
    getMentorScope: vi.fn(async () => mentorScopeFixture({ roadmapIds: [1], studentIds: [2] })),
    login: vi.fn(async () => ({ ok: true, user: { id: 2, email: 'ana@example.com', name: 'Ana', role: 'user' } })),
    needsSetup: vi.fn(async () => true),
    createFirstAdmin: vi.fn(async () => ({ status: 'created', userId: 1 })),
    startSession: vi.fn(async () => ({ token: 'new-token', maxAgeSeconds: 60 })),
    endSession: vi.fn(async () => undefined),
    recordHeartbeat: vi.fn(async () => undefined),
    registerAttempt: vi.fn(async () => ({ allowed: true })),
    clearAttempts: vi.fn(async () => undefined)
  }
  return role ? { headers: COOKIE } : { headers: {} }
}

function arrangeServices() {
  state.audit = { record: vi.fn(async () => undefined), list: vi.fn(async () => [fx.auditEntry]) }
  state.services = {
    content: {
      searchCatalog: vi.fn(async () => [fx.catalogRoadmap]),
      getCatalogMetadata: vi.fn(async () => fx.catalogMetadata),
      createRoadmap: vi.fn(async () => ({ id: 1, roadmap: fx.roadmapRecord, topics: ['AWS'] })),
      updateRoadmap: vi.fn(async () => ({ roadmap: fx.roadmapRecord, topics: ['AWS'] })),
      deleteRoadmap: vi.fn(async () => ({ deleted: true, title: 'AWS' })),
      listModules: vi.fn(async () => [fx.moduleRecord]),
      createModule: vi.fn(async () => ({ id: 3, module: fx.moduleRecord })),
      findModuleRoadmapId: vi.fn(async () => 1),
      findLessonRoadmapId: vi.fn(async () => 1),
      getModuleQuizBank: vi.fn(async () => fx.moduleQuizBank),
      updateModuleQuizBank: vi.fn(async () => fx.moduleQuizBank),
      updateModule: vi.fn(async () => ({ module: fx.moduleRecord })),
      deleteModule: vi.fn(async () => fx.moduleRecord),
      listLessons: vi.fn(async () => [fx.lessonRecord]),
      getLesson: vi.fn(async () => fx.lessonRecord),
      createLesson: vi.fn(async () => ({ id: 7, lesson: fx.lessonRecord })),
      updateLesson: vi.fn(async () => ({ lesson: fx.lessonRecord })),
      deleteLesson: vi.fn(async () => fx.lessonRecord),
      findImportTarget: vi.fn(async () => null),
      importRoadmap: vi.fn(async () => ({ status: 'ok', result: { roadmap_id: 1, created_modules: 1, updated_modules: 0 } })),
      exportRoadmap: vi.fn(async () => fx.roadmapDocument)
    },
    progress: {
      listRoadmapProgress: vi.fn(async () => [{
        roadmap_id: 1,
        title: 'AWS',
        description: 'Cloud',
        duration: '8 semanas',
        started_at: '2026-02-01T10:00:00.000Z',
        last_activity_at: '2026-02-02T10:00:00.000Z',
        completed_at: null,
        completed_lessons_count: 1,
        total_lessons: 4,
        total_modules: 1,
        time_spent_seconds: 120,
        current_module_id: 3,
        current_module_title: 'Redes',
        current_lesson_id: 7,
        current_lesson_title: 'Subnets',
        progress_percentage: 25,
        status: 'in_progress',
        next_href: '/modules/3',
        next_step_label: 'Continuar',
        quiz_attempts_count: 0,
        average_quiz_percentage: null,
        best_quiz_percentage: null,
        last_quiz_percentage: null
      }]),
      setLessonProgress: vi.fn(async () => fx.lessonProgressResult),
      getRoadmapDetail: vi.fn(async () => fx.roadmapDetail),
      getModuleDetail: vi.fn(async () => fx.moduleDetail),
      getModuleQuiz: vi.fn(async (userId: number | null) => ({
        attempt_id: userId === null ? null : '3f2b8c1e-9d4a-4c55-8a3e-0d7f6b2a1c90',
        quiz: fx.publicQuiz,
        summary: userId === null ? null : fx.quizSummary,
        eligibility: userId === null ? null : fx.eligibility
      })),
      resetOpenQuizSessions: vi.fn(async () => 0),
      submitQuizAttempt: vi.fn(async () => ({
        status: 'ok',
        attempt: fx.gradedAttempt,
        attemptId: '3f2b8c1e-9d4a-4c55-8a3e-0d7f6b2a1c90',
        summary: fx.quizSummary,
        eligibility: fx.eligibility
      })),
      listEvidences: vi.fn(async () => [fx.evidenceListItem]),
      findEvidenceOwnership: vi.fn(async () => ({ evidence: fx.evidence, roadmapId: 1 })),
      getModuleEvidence: vi.fn(async () => ({ evidence: fx.evidence })),
      saveModuleEvidence: vi.fn(async () => ({ evidence: fx.evidence })),
      deleteModuleEvidence: vi.fn(async () => true),
      reviewEvidence: vi.fn(async () => ({
        previous: fx.evidence,
        updated: { ...fx.evidence, review_status: 'aprobado', admin_comment: 'Bien', reviewed_at: '2026-02-03T10:00:00.000Z', reviewed_by_user_id: 1 }
      })),
      getPortfolio: vi.fn(async () => fx.portfolio),
      exportPortfolioMarkdown: vi.fn(() => '# Portfolio de Evidencias - Ana\n'),
      exportQuizResults: vi.fn(async () => fx.quizResultsExport),
      quizResultsToCsv: vi.fn(() => 'user_email\r\n'),
      quizResultsFilename: vi.fn((_date: Date, format: string) => `quiz-results-2026-10-26.${format}`)
    },
    admin: {
      getDashboard: vi.fn(async () => fx.dashboard),
      listUserActivity: vi.fn(async () => fx.userActivityList),
      getUserActivityDetail: vi.fn(async () => fx.userActivityDetail),
      listUsers: vi.fn(async () => [fx.adminUserWithAccess]),
      createUser: vi.fn(async () => ({ status: 'created', id: 2, user: fx.adminUserWithAccess, role: 'user' })),
      updateUser: vi.fn(async () => ({
        status: 'ok',
        user: fx.adminUserWithAccess,
        audit: { action: 'user.deactivate', details: { email: 'ana@example.com' } }
      }))
    },
    issues: {
      listIssues: vi.fn(async () => [fx.issueReport]),
      createIssue: vi.fn(async () => fx.issueReport),
      getIssueById: vi.fn(async () => fx.issueReport),
      updateIssue: vi.fn(async () => ({
        ...fx.issueReport,
        status: 'resolved',
        admin_note: 'Corregido',
        reviewed_by_user_id: 1,
        reviewed_by_name: 'Admin',
        reviewed_by_email: 'admin@example.com',
        reviewed_at: '2026-10-26T09:00:00.000Z',
        updated_at: '2026-10-26T09:00:00.000Z'
      }))
    },
    courses: {
      listCoursesForUser: vi.fn(async () => [fx.trainingCourseWithProgress]),
      listCoursesForAdmin: vi.fn(async () => [fx.trainingCourseAdminSummary]),
      importScormPackage: vi.fn(async () => fx.trainingCourseAdminSummary),
      getCourseForUser: vi.fn(async () => fx.trainingCourseWithProgress),
      updateCourse: vi.fn(async () => fx.trainingCourseAdminSummary),
      deleteCourse: vi.fn(async () => fx.trainingCourse),
      hasCourseAccess: vi.fn(async () => true),
      getUserProgress: vi.fn(async () => fx.userCourseProgress),
      saveUserProgress: vi.fn(async () => fx.userCourseProgress),
      readContentFile: vi.fn(async () => ({ buffer: Buffer.from('<h1>SCORM</h1>'), resolvedPath: 'index.html' }))
    },
    groups: {
      listGroups: vi.fn(async () => [fx.userGroupDetail]),
      createGroup: vi.fn(async () => fx.userGroupDetail),
      getGroup: vi.fn(async () => fx.userGroupDetail),
      updateGroup: vi.fn(async () => ({ ...fx.userGroupDetail, released_memberships: [] })),
      deleteGroup: vi.fn(async () => ({ ...fx.userGroupDetail, released_memberships: [] }))
    },
    reports: {
      getFilterOptions: vi.fn(async () => ({
        scope: 'admin',
        report_types: [{ type: 'roadmap_progress', label: 'Progreso por roadmap', description: 'Detalle', availableColumnGroups: ['identity', 'progress'] }],
        column_groups: [{ key: 'identity', label: 'Identificación' }, { key: 'progress', label: 'Progreso' }],
        roadmaps: [{ id: 1, title: 'AWS Cantera' }],
        courses: [{ id: 1, title: 'Igualdad', category: 'igualdad', is_mandatory: true, is_published: true }],
        groups: [{ id: 1, name: 'Grupo AWS', scope: 'admin', member_count: 1 }],
        users: [{ id: 2, name: 'Ana', email: 'ana@example.com', role: 'user', is_active: true }],
        mentors: [{ id: 3, name: 'Mentor', email: 'mentor@example.com' }]
      })),
      generateReport: vi.fn(async () => ({
        type: 'roadmap_progress',
        title: 'Progreso por roadmap',
        generated_at: '2026-12-23T10:00:00.000Z',
        scope: 'admin',
        filters: {},
        active_column_groups: ['identity', 'progress'],
        columns: [
          { key: 'user_name', label: 'Usuario', group: 'identity', type: 'string' },
          { key: 'progress_percent', label: 'Progreso (%)', group: 'progress', type: 'percent' }
        ],
        summary: [{ key: 'total', label: 'Total', value: 1 }],
        total_rows: 1,
        rows: [{ user_name: 'Ana', progress_percent: 50 }]
      })),
      exportReport: vi.fn(async () => ({
        filename: 'reporte-progreso-roadmaps-2026-12-23.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        body: Buffer.from('PK\x03\x04report'),
        totalRows: 1,
        summary: [{ key: 'total', label: 'Total', value: 1 }],
        reportType: 'roadmap_progress'
      }))
    }
  }
}

/** Makes `target[method]` reject with an error whose message must never reach the client. */
function throwFrom(target: Record<string, any>, method: string) {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  target[method] = vi.fn(async () => {
    throw new Error('secret SQL detail')
  })
}

function parseWire(body: unknown) {
  return JSON.parse(JSON.stringify(body))
}

/** Asserts the status is documented and the written body parses against its schema without losing fields. */
function expectContract(operationId: string, res: any, status: number) {
  const op = operations.find(candidate => candidate.operationId === operationId)
  if (!op) throw new Error(`Unknown operation ${operationId}`)

  expect(res.statusCode, `${operationId} status`).toBe(status)
  const spec = op.responses[status]
  expect(spec, `${operationId} documents ${status}`).toBeDefined()

  if (!spec.schema) {
    expect(res.body, `${operationId} ${status} has no body`).toBeUndefined()
    return
  }

  const wire = spec.contentType && !spec.contentType.includes('json') ? res.body : parseWire(res.body)
  const parsed = spec.schema.safeParse(wire)
  expect(parsed.success, `${operationId} ${status}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true)
  // Object schemas strip unknown keys: equality proves the body has no undocumented field.
  expect(parsed.data, `${operationId} ${status} has undocumented fields`).toEqual(wire)
}

type Call = {
  operationId: string
  status: number
  /** Overrides applied after `arrangeSession`/`arrangeServices`. */
  arrange?: () => void
  role?: Role
  session?: { readRequired?: boolean; restrictedScope?: boolean; managedRoadmapIds?: number[] }
  req?: Record<string, unknown>
}

const covered = new Set<string>()

async function run(call: Call) {
  const op = operations.find(candidate => candidate.operationId === call.operationId)
  if (!op) throw new Error(`Unknown operation ${call.operationId}`)

  arrangeServices()
  const session = arrangeSession(call.role === undefined ? 'admin' : call.role, call.session)
  call.arrange?.()

  const handler = (await handlers[op.path]()).default
  const res = createResponse()
  const query = { id: '1', ...((call.req?.query as object | undefined) ?? {}) }
  const request = createRequest({
    method: op.method.toUpperCase(),
    ...call.req,
    query: op.path.includes('{id}') ? query : (call.req?.query ?? {}),
    headers: { ...session.headers, ...((call.req?.headers as object | undefined) ?? {}) }
  })
  await handler(request, res)
  expectContract(call.operationId, res, call.status)
  covered.add(`${call.operationId} ${call.status}`)
  return res
}

const goodPassword = 'Correct-Horse-Battery-9'
const importDoc = fx.roadmapDocument

const calls: Array<[string, Call]> = [
  // Authentication
  ['setup status', { operationId: 'getSetupStatus', status: 200, role: null }],
  ['setup creates the first admin', { operationId: 'createFirstAdmin', status: 201, role: null, req: { body: { email: 'root@example.com', name: 'Root', password: goodPassword } } }],
  ['setup rejects an invalid body', { operationId: 'createFirstAdmin', status: 400, role: null, req: { body: {} } }],
  ['setup already configured', { operationId: 'createFirstAdmin', status: 409, role: null, arrange: () => { state.auth.createFirstAdmin = vi.fn(async () => ({ status: 'already_configured' })) }, req: { body: { email: 'root@example.com', password: goodPassword } } }],
  ['setup failure', { operationId: 'createFirstAdmin', status: 500, role: null, arrange: () => { state.auth.createFirstAdmin = vi.fn(async () => ({ status: 'failed' })) }, req: { body: { email: 'root@example.com', password: goodPassword } } }],
  ['setup without the token', { operationId: 'createFirstAdmin', status: 403, role: null, arrange: () => { vi.stubEnv('AUTH_SETUP_TOKEN', 's3cret') }, req: { body: { email: 'root@example.com', password: goodPassword } } }],
  ['setup rate limited', { operationId: 'createFirstAdmin', status: 429, role: null, arrange: () => { vi.stubEnv('NODE_ENV', 'production'); state.auth.registerAttempt = vi.fn(async () => ({ allowed: false })) }, req: { body: {} } }],
  ['login', { operationId: 'login', status: 200, role: null, req: { body: { email: 'ana@example.com', password: 'whatever' } } }],
  ['login invalid body', { operationId: 'login', status: 400, role: null, req: { body: {} } }],
  ['login wrong credentials', { operationId: 'login', status: 401, role: null, arrange: () => { state.auth.login = vi.fn(async () => ({ ok: false })) }, req: { body: { email: 'ana@example.com', password: 'bad' } } }],
  ['login from another origin', { operationId: 'login', status: 403, role: null, req: { body: { email: 'a@b.c', password: 'x' }, headers: { origin: 'https://evil.example', host: 'app.example' } } }],
  ['login rate limited', { operationId: 'login', status: 429, role: null, arrange: () => { vi.stubEnv('NODE_ENV', 'production'); state.auth.registerAttempt = vi.fn(async () => ({ allowed: false })) }, req: { body: {} } }],
  ['logout', { operationId: 'logout', status: 200, role: 'user' }],
  ['me with a session', { operationId: 'getCurrentUser', status: 200, role: 'user' }],
  ['me without a session', { operationId: 'getCurrentUser', status: 200, role: null }],
  ['heartbeat', { operationId: 'recordHeartbeat', status: 200, role: 'user' }],
  ['heartbeat without session', { operationId: 'recordHeartbeat', status: 401, role: null }],

  // Catalog
  ['list roadmaps', { operationId: 'listRoadmaps', status: 200, role: 'user' }],
  ['list roadmaps with an invalid filter', { operationId: 'listRoadmaps', status: 400, role: 'user', req: { query: { q: { nested: 'x' } } } }],
  ['list roadmaps without session', { operationId: 'listRoadmaps', status: 401, role: null }],
  ['list roadmaps for an anonymous visitor when public reads enabled', { operationId: 'listRoadmaps', status: 200, role: null, session: { readRequired: false } }],
  ['create roadmap', { operationId: 'createRoadmap', status: 201, req: { method: 'POST', body: { title: 'AWS', description: 'Cloud' } } }],
  ['create roadmap invalid body', { operationId: 'createRoadmap', status: 400, req: { body: {} } }],
  ['create roadmap without session', { operationId: 'createRoadmap', status: 401, role: null, req: { body: { title: 'AWS' } } }],
  ['create roadmap as learner', { operationId: 'createRoadmap', status: 403, role: 'user', req: { body: { title: 'AWS' } } }],
  ['create roadmap as mentor', { operationId: 'createRoadmap', status: 403, role: 'mentor', req: { body: { title: 'AWS' } } }],
  ['create roadmap fails', { operationId: 'createRoadmap', status: 500, arrange: () => { state.services.content.createRoadmap = vi.fn(async () => null) }, req: { body: { title: 'AWS' } } }],
  ['catalog metadata', { operationId: 'getCatalogMetadata', status: 200, role: 'user' }],
  ['catalog metadata without session', { operationId: 'getCatalogMetadata', status: 401, role: null }],
  ['catalog metadata with an invalid filter', { operationId: 'getCatalogMetadata', status: 400, role: 'user', req: { query: { q: { nested: 'x' } } } }],
  ['import preview', { operationId: 'importRoadmap', status: 200, req: { body: { action: 'preview', roadmap: importDoc } } }],
  ['import preview of an existing roadmap', { operationId: 'importRoadmap', status: 200, arrange: () => { state.services.content.findImportTarget = vi.fn(async () => ({ id: 1, title: 'AWS' })) }, req: { body: { action: 'preview', roadmap: importDoc } } }],
  ['import update', { operationId: 'importRoadmap', status: 200, req: { body: { action: 'publish', strategy: 'update', roadmap: importDoc } } }],
  ['import create', { operationId: 'importRoadmap', status: 201, req: { body: { action: 'publish', strategy: 'create', roadmap: importDoc } } }],
  ['import with document errors', { operationId: 'importRoadmap', status: 400, req: { body: { action: 'preview', roadmap: { title: '' } } } }],
  ['import conflict', { operationId: 'importRoadmap', status: 409, arrange: () => { state.services.content.importRoadmap = vi.fn(async () => ({ status: 'conflict', code: 'already_exists' })) }, req: { body: { action: 'publish', strategy: 'create', roadmap: importDoc } } }],
  ['import too large', { operationId: 'importRoadmap', status: 413, req: { body: { action: 'preview', roadmap: { title: 'x'.repeat(1024 * 1024 + 1) } } } }],
  ['roadmap detail', { operationId: 'getRoadmap', status: 200, role: 'user' }],
  ['roadmap detail without session', { operationId: 'getRoadmap', status: 401, role: null }],
  ['roadmap detail invalid id', { operationId: 'getRoadmap', status: 400, role: 'user', req: { query: { id: 'abc' } } }],
  ['roadmap detail missing', { operationId: 'getRoadmap', status: 404, role: 'user', arrange: () => { state.services.progress.getRoadmapDetail = vi.fn(async () => null) } }],
  ['update roadmap', { operationId: 'updateRoadmap', status: 200, req: { body: { title: 'AWS' } } }],
  ['update roadmap as assigned mentor', { operationId: 'updateRoadmap', status: 200, role: 'mentor', req: { body: { title: 'AWS' } } }],
  ['update roadmap as unassigned mentor', { operationId: 'updateRoadmap', status: 403, role: 'mentor', session: { managedRoadmapIds: [2] }, req: { body: { title: 'AWS' } } }],
  ['update roadmap missing', { operationId: 'updateRoadmap', status: 404, arrange: () => { state.services.content.updateRoadmap = vi.fn(async () => null) }, req: { body: { title: 'AWS' } } }],
  ['delete roadmap', { operationId: 'deleteRoadmap', status: 204 }],
  ['delete roadmap as mentor', { operationId: 'deleteRoadmap', status: 403, role: 'mentor' }],
  ['delete missing roadmap', { operationId: 'deleteRoadmap', status: 200, arrange: () => { state.services.content.deleteRoadmap = vi.fn(async () => ({ deleted: false, title: null })) } }],
  ['export roadmap', { operationId: 'exportRoadmap', status: 200 }],
  ['export roadmap without session', { operationId: 'exportRoadmap', status: 401, role: null }],
  ['export roadmap as learner', { operationId: 'exportRoadmap', status: 403, role: 'user' }],
  ['export roadmap missing', { operationId: 'exportRoadmap', status: 404, arrange: () => { state.services.content.exportRoadmap = vi.fn(async () => null) } }],
  ['list modules', { operationId: 'listModules', status: 200, role: 'user', req: { query: { roadmap_id: '1' } } }],
  ['list modules without session', { operationId: 'listModules', status: 401, role: null, req: { query: { roadmap_id: '1' } } }],
  ['create module', { operationId: 'createModule', status: 201, req: { body: { title: 'Redes', roadmap_id: 1 } } }],
  ['create module as assigned mentor', { operationId: 'createModule', status: 201, role: 'mentor', req: { body: { title: 'Redes', roadmap_id: 1 } } }],
  ['module detail', { operationId: 'getModule', status: 200, role: 'user' }],
  ['module detail without session', { operationId: 'getModule', status: 401, role: null }],
  ['module detail missing', { operationId: 'getModule', status: 404, role: 'user', arrange: () => { state.services.progress.getModuleDetail = vi.fn(async () => null) } }],
  ['update module', { operationId: 'updateModule', status: 200, req: { body: { title: 'Redes' } } }],
  ['update module missing', { operationId: 'updateModule', status: 404, arrange: () => { state.services.content.updateModule = vi.fn(async () => null) }, req: { body: { title: 'Redes' } } }],
  ['delete module', { operationId: 'deleteModule', status: 204 }],
  ['delete module missing', { operationId: 'deleteModule', status: 404, arrange: () => { state.services.content.deleteModule = vi.fn(async () => null) } }],
  ['list lessons', { operationId: 'listLessons', status: 200, role: 'user', req: { query: { module_id: '3' } } }],
  ['list lessons without session', { operationId: 'listLessons', status: 401, role: null, req: { query: { module_id: '3' } } }],
  ['list lessons without module_id', { operationId: 'listLessons', status: 400, role: 'user' }],
  ['create lesson', { operationId: 'createLesson', status: 201, req: { body: { title: 'Subnets', module_id: 3 } } }],
  ['create lesson as mentor when module is missing', { operationId: 'createLesson', status: 404, role: 'mentor', arrange: () => { state.services.content.findModuleRoadmapId = vi.fn(async () => null) }, req: { body: { title: 'Subnets', module_id: 3 } } }],
  ['lesson detail', { operationId: 'getLesson', status: 200, role: 'user' }],
  ['lesson detail without session', { operationId: 'getLesson', status: 401, role: null }],
  ['lesson detail missing', { operationId: 'getLesson', status: 404, role: 'user', arrange: () => { state.services.content.getLesson = vi.fn(async () => null) } }],
  ['update lesson', { operationId: 'updateLesson', status: 200, req: { body: { title: 'Subnets', completed: true } } }],
  ['update lesson missing', { operationId: 'updateLesson', status: 404, arrange: () => { state.services.content.updateLesson = vi.fn(async () => null) }, req: { body: { title: 'Subnets' } } }],
  ['delete lesson', { operationId: 'deleteLesson', status: 204 }],
  ['delete lesson missing', { operationId: 'deleteLesson', status: 404, arrange: () => { state.services.content.deleteLesson = vi.fn(async () => null) } }],

  // Progress and quizzes
  ['roadmap progress', { operationId: 'listRoadmapProgress', status: 200, role: 'user' }],
  ['roadmap progress without session', { operationId: 'listRoadmapProgress', status: 401, role: null }],
  ['lesson progress', { operationId: 'setLessonProgress', status: 200, role: 'user', req: { body: { completed: true, time_spent_seconds: 60 } } }],
  ['lesson progress as non-enrolled mentor', { operationId: 'setLessonProgress', status: 403, role: 'mentor', req: { body: { completed: true, time_spent_seconds: 60 } } }],
  ['lesson progress invalid body', { operationId: 'setLessonProgress', status: 400, role: 'user', req: { body: {} } }],
  ['lesson progress missing', { operationId: 'setLessonProgress', status: 404, role: 'user', arrange: () => { state.services.progress.setLessonProgress = vi.fn(async () => null) }, req: { body: { completed: true } } }],
  ['quiz requires a session by default', { operationId: 'getModuleQuiz', status: 401, role: null }],
  ['quiz for an anonymous reader when public reads enabled', { operationId: 'getModuleQuiz', status: 200, role: null, session: { readRequired: false }, arrange: () => { vi.stubEnv('REQUIRE_AUTH_FOR_READS', 'false') } }],
  ['quiz for a learner', { operationId: 'getModuleQuiz', status: 200, role: 'user' }],
  ['quiz missing', { operationId: 'getModuleQuiz', status: 404, role: 'user', arrange: () => { state.services.progress.getModuleQuiz = vi.fn(async () => null) } }],
  ['quiz attempt', { operationId: 'submitQuizAttempt', status: 201, role: 'user', req: { body: { answers: fx.quizAnswers() } } }],
  ['quiz attempt with attempt_id', { operationId: 'submitQuizAttempt', status: 201, role: 'user', req: { body: { attempt_id: '3f2b8c1e-9d4a-4c55-8a3e-0d7f6b2a1c90', answers: fx.quizAnswers() } } }],
  ['quiz attempt without attempt_id (legacy client)', { operationId: 'submitQuizAttempt', status: 201, role: 'user', arrange: () => { state.services.progress.submitQuizAttempt = vi.fn(async () => ({ status: 'ok', attempt: fx.gradedAttempt, attemptId: null, summary: fx.quizSummary, eligibility: fx.eligibility })) }, req: { body: { answers: fx.quizAnswers() } } }],
  ['quiz attempt with an invalid attempt_id', { operationId: 'submitQuizAttempt', status: 400, role: 'user', req: { body: { attempt_id: 'x'.repeat(65), answers: fx.quizAnswers() } } }],
  ['quiz attempt already submitted or expired', { operationId: 'submitQuizAttempt', status: 409, role: 'user', arrange: () => { state.services.progress.submitQuizAttempt = vi.fn(async () => ({ status: 'session_unavailable' })) }, req: { body: { attempt_id: '3f2b8c1e-9d4a-4c55-8a3e-0d7f6b2a1c90', answers: fx.quizAnswers() } } }],
  ['quiz attempt invalid body', { operationId: 'submitQuizAttempt', status: 400, role: 'user', req: { body: {} } }],
  ['quiz attempt with incomplete answers', { operationId: 'submitQuizAttempt', status: 400, role: 'user', arrange: () => { state.services.progress.submitQuizAttempt = vi.fn(async () => ({ status: 'invalid_answers' })) }, req: { body: { answers: {} } } }],
  ['quiz attempt missing module', { operationId: 'submitQuizAttempt', status: 404, role: 'user', arrange: () => { state.services.progress.submitQuizAttempt = vi.fn(async () => ({ status: 'not_found' })) }, req: { body: { answers: {} } } }],
  ['quiz attempt as non-enrolled mentor', { operationId: 'submitQuizAttempt', status: 403, role: 'mentor', arrange: () => { state.services.progress.submitQuizAttempt = vi.fn(async () => ({ status: 'forbidden' })) }, req: { body: { answers: fx.quizAnswers() } } }],
  ['quiz attempt without questions', { operationId: 'submitQuizAttempt', status: 422, role: 'user', arrange: () => { state.services.progress.submitQuizAttempt = vi.fn(async () => ({ status: 'no_questions' })) }, req: { body: { answers: {} } } }],
  ['quiz attempt in cooldown', { operationId: 'submitQuizAttempt', status: 429, role: 'user', arrange: () => { state.services.progress.submitQuizAttempt = vi.fn(async () => ({ status: 'not_eligible', eligibility: { allowed: false, remaining_attempts: 2, cooldown_ends_at: '2026-02-02T11:00:00.000Z', pass_percentage: 70 } })) }, req: { body: { answers: {} } } }],
  ['get quiz bank as admin', { operationId: 'getModuleQuizBank', status: 200 }],
  ['get quiz bank as assigned mentor', { operationId: 'getModuleQuizBank', status: 200, role: 'mentor' }],
  ['get quiz bank as unassigned mentor', { operationId: 'getModuleQuizBank', status: 403, role: 'mentor', session: { managedRoadmapIds: [99] } }],
  ['get quiz bank as learner', { operationId: 'getModuleQuizBank', status: 403, role: 'user' }],
  ['get quiz bank missing module', { operationId: 'getModuleQuizBank', status: 404, arrange: () => { state.services.content.getModuleQuizBank = vi.fn(async () => null) } }],
  ['update quiz bank as admin', { operationId: 'updateModuleQuizBank', status: 200, req: { body: { questions: fx.moduleQuizBank.questions, pass_percentage: 70 } } }],
  ['update quiz bank as assigned mentor', { operationId: 'updateModuleQuizBank', status: 200, role: 'mentor', req: { body: { questions: fx.moduleQuizBank.questions, pass_percentage: 80 } } }],
  ['update quiz bank as unassigned mentor', { operationId: 'updateModuleQuizBank', status: 403, role: 'mentor', session: { managedRoadmapIds: [99] }, req: { body: { questions: [] } } }],
  ['update quiz bank as learner', { operationId: 'updateModuleQuizBank', status: 403, role: 'user', req: { body: { questions: [] } } }],
  ['update quiz bank invalid body', { operationId: 'updateModuleQuizBank', status: 400, req: { body: { questions: [{ type: 'multiple_choice', question: 'Q?', options: ['A', 'B'], answer: 'C' }] } } }],
  ['update quiz bank missing module', { operationId: 'updateModuleQuizBank', status: 404, arrange: () => { state.services.content.updateModuleQuizBank = vi.fn(async () => null) }, req: { body: { questions: [] } } }],

  // Evidences and portfolio
  ['module evidence', { operationId: 'getModuleEvidence', status: 200, role: 'user' }],
  ['module evidence without evidence', { operationId: 'getModuleEvidence', status: 200, role: 'user', arrange: () => { state.services.progress.getModuleEvidence = vi.fn(async () => ({ evidence: null })) } }],
  ['module evidence for an anonymous reader', { operationId: 'getModuleEvidence', status: 401, role: null }],
  ['module evidence missing module', { operationId: 'getModuleEvidence', status: 404, role: 'user', arrange: () => { state.services.progress.getModuleEvidence = vi.fn(async () => null) } }],
  ['save evidence', { operationId: 'saveModuleEvidence', status: 200, role: 'user', req: { body: { evidence_type: 'github', url: 'https://github.com/ana/proyecto' } } }],
  ['save evidence as non-enrolled mentor', { operationId: 'saveModuleEvidence', status: 403, role: 'mentor', arrange: () => { state.services.progress.saveModuleEvidence = vi.fn(async () => ({ forbidden: 'not_enrolled' })) }, req: { body: { evidence_type: 'note', note: 'Hecho' } } }],
  ['save evidence invalid body', { operationId: 'saveModuleEvidence', status: 400, role: 'user', req: { body: { evidence_type: 'video' } } }],
  ['save evidence missing module', { operationId: 'saveModuleEvidence', status: 404, role: 'user', arrange: () => { state.services.progress.saveModuleEvidence = vi.fn(async () => null) }, req: { body: { evidence_type: 'note', note: 'Hecho' } } }],
  ['save evidence already approved', { operationId: 'saveModuleEvidence', status: 409, role: 'user', arrange: () => { state.services.progress.saveModuleEvidence = vi.fn(async () => ({ locked: 'approved' })) }, req: { body: { evidence_type: 'note', note: 'Cambio' } } }],
  ['delete evidence', { operationId: 'deleteModuleEvidence', status: 204, role: 'user' }],
  ['delete evidence as non-enrolled mentor', { operationId: 'deleteModuleEvidence', status: 403, role: 'mentor', arrange: () => { state.services.progress.deleteModuleEvidence = vi.fn(async () => 'forbidden') } }],
  ['delete evidence not found', { operationId: 'deleteModuleEvidence', status: 404, role: 'user', arrange: () => { state.services.progress.deleteModuleEvidence = vi.fn(async () => false) } }],
  ['delete evidence already approved', { operationId: 'deleteModuleEvidence', status: 409, role: 'user', arrange: () => { state.services.progress.deleteModuleEvidence = vi.fn(async () => 'approved') } }],
  ['list evidences', { operationId: 'listEvidences', status: 200, req: { query: { status: 'pendiente' } } }],
  ['list evidences as mentor', { operationId: 'listEvidences', status: 200, role: 'mentor' }],
  ['list evidences as learner', { operationId: 'listEvidences', status: 403, role: 'user' }],
  ['review evidence', { operationId: 'reviewEvidence', status: 200, req: { body: { review_status: 'aprobado', admin_comment: 'Bien' } } }],
  ['review evidence as mentor', { operationId: 'reviewEvidence', status: 200, role: 'mentor', req: { body: { review_status: 'aprobado', admin_comment: 'Bien' } } }],
  ['review evidence as mentor on own submission', { operationId: 'reviewEvidence', status: 403, role: 'mentor', arrange: () => { state.services.progress.findEvidenceOwnership = vi.fn(async () => ({ evidence: { ...fx.evidence, user_id: fx.mentor.id }, roadmapId: 1 })) }, req: { body: { review_status: 'aprobado' } } }],
  ['review evidence as mentor outside scope', { operationId: 'reviewEvidence', status: 403, role: 'mentor', arrange: () => { state.auth.getMentorScope = vi.fn(async () => mentorScopeFixture({ roadmapIds: [99], studentIds: [2] })) }, req: { body: { review_status: 'aprobado' } } }],
  ['review evidence as learner', { operationId: 'reviewEvidence', status: 403, role: 'user', req: { body: { review_status: 'aprobado' } } }],
  ['review evidence invalid body', { operationId: 'reviewEvidence', status: 400, req: { body: { review_status: 'otro' } } }],
  ['review evidence missing', { operationId: 'reviewEvidence', status: 404, arrange: () => { state.services.progress.reviewEvidence = vi.fn(async () => null) }, req: { body: { review_status: 'aprobado' } } }],
  ['review evidence fails', { operationId: 'reviewEvidence', status: 500, arrange: () => { vi.spyOn(console, 'error').mockImplementation(() => undefined); state.services.progress.reviewEvidence = vi.fn(async () => { throw new Error('boom') }) }, req: { body: { review_status: 'aprobado' } } }],
  ['portfolio', { operationId: 'getPortfolio', status: 200, role: 'user' }],
  ['portfolio of a missing user', { operationId: 'getPortfolio', status: 404, role: 'user', arrange: () => { state.services.progress.getPortfolio = vi.fn(async () => null) } }],
  ['portfolio export', { operationId: 'exportPortfolio', status: 200, role: 'user' }],
  ['portfolio export of a missing user', { operationId: 'exportPortfolio', status: 404, role: 'user', arrange: () => { state.services.progress.getPortfolio = vi.fn(async () => null) } }],
  ['quiz results export as JSON', { operationId: 'exportQuizAttempts', status: 200, role: 'user' }],
  ['quiz results export invalid format', { operationId: 'exportQuizAttempts', status: 400, role: 'user', req: { query: { format: 'xml' } } }],
  ['quiz results export for an anonymous visitor', { operationId: 'exportQuizAttempts', status: 401, role: null }],

  // Administration
  ['dashboard', { operationId: 'getAdminDashboard', status: 200 }],
  ['dashboard as mentor', { operationId: 'getAdminDashboard', status: 200, role: 'mentor' }],
  ['dashboard as learner', { operationId: 'getAdminDashboard', status: 403, role: 'user' }],
  ['user activity list', { operationId: 'listUserActivity', status: 200 }],
  ['user activity list as mentor', { operationId: 'listUserActivity', status: 200, role: 'mentor' }],
  ['user activity list as learner', { operationId: 'listUserActivity', status: 403, role: 'user' }],
  ['user activity detail', { operationId: 'getUserActivityDetail', status: 200, req: { query: { id: '2' } } }],
  ['user activity detail as mentor for assigned student', { operationId: 'getUserActivityDetail', status: 200, role: 'mentor', req: { query: { id: '2' } } }],
  ['user activity detail as mentor for unassigned student', { operationId: 'getUserActivityDetail', status: 403, role: 'mentor', req: { query: { id: '99' } } }],
  ['user activity detail as learner', { operationId: 'getUserActivityDetail', status: 403, role: 'user', req: { query: { id: '2' } } }],
  ['user activity detail invalid id', { operationId: 'getUserActivityDetail', status: 400, req: { query: { id: 'abc' } } }],
  ['user activity detail missing user', { operationId: 'getUserActivityDetail', status: 404, arrange: () => { state.services.admin.getUserActivityDetail = vi.fn(async () => null) }, req: { query: { id: '999' } } }],
  ['audit logs', { operationId: 'listAuditLogs', status: 200 }],
  ['audit logs as mentor', { operationId: 'listAuditLogs', status: 403, role: 'mentor' }],
  ['audit logs filtered and paginated', { operationId: 'listAuditLogs', status: 200, req: { query: { from: '2026-05-01', to: '2026-05-31', limit: '50', offset: '0' } } }],
  ['audit logs invalid query', { operationId: 'listAuditLogs', status: 400, req: { query: { from: '2026-06-10', to: '2026-06-01' } } }],
  ['list users', { operationId: 'listUsers', status: 200 }],
  ['list users as mentor', { operationId: 'listUsers', status: 200, role: 'mentor' }],
  ['list users as learner', { operationId: 'listUsers', status: 403, role: 'user' }],
  ['create user', { operationId: 'createUser', status: 201, req: { body: { email: 'ana@example.com', name: 'Ana', password: goodPassword } } }],
  ['create user as mentor', { operationId: 'createUser', status: 403, role: 'mentor', req: { body: { email: 'ana@example.com', password: goodPassword } } }],
  ['create user invalid body', { operationId: 'createUser', status: 400, req: { body: {} } }],
  ['create user duplicate email', { operationId: 'createUser', status: 409, arrange: () => { state.services.admin.createUser = vi.fn(async () => ({ status: 'duplicate_email' })) }, req: { body: { email: 'ana@example.com', password: goodPassword } } }],
  ['create user fails', { operationId: 'createUser', status: 500, arrange: () => { state.services.admin.createUser = vi.fn(async () => ({ status: 'failed' })) }, req: { body: { email: 'ana@example.com', password: goodPassword } } }],
  ['update user active flag', { operationId: 'updateUser', status: 200, req: { body: { action: 'set_active', is_active: false } } }],
  ['update user role', { operationId: 'updateUser', status: 200, req: { body: { action: 'set_role', role: 'mentor' } } }],
  ['update user roadmap access', { operationId: 'updateUser', status: 200, arrange: () => { state.services.admin.updateUser = vi.fn(async () => ({ status: 'ok', user: fx.adminUserWithAccess, audit: { action: 'user.update_roadmap_access', details: {} } })) }, req: { body: { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1] } } }],
  ['update student roadmap access as mentor', { operationId: 'updateUser', status: 200, role: 'mentor', arrange: () => { state.services.admin.updateUser = vi.fn(async () => ({ status: 'ok', user: fx.adminUserWithAccess, audit: { action: 'user.update_roadmap_access', details: {} } })) }, req: { query: { id: '2' }, body: { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [1] } } }],
  ['update user active flag as mentor', { operationId: 'updateUser', status: 403, role: 'mentor', req: { query: { id: '2' }, body: { action: 'set_active', is_active: false } } }],
  ['update student roadmap access out of mentor scope', { operationId: 'updateUser', status: 403, role: 'mentor', req: { query: { id: '2' }, body: { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [99] } } }],
  ['update user as learner', { operationId: 'updateUser', status: 403, role: 'user', req: { body: { action: 'set_roadmap_access', roadmap_ids: [1] } } }],
  ['update mentor roadmaps', { operationId: 'updateUser', status: 200, req: { body: { action: 'set_mentor_roadmaps', roadmap_ids: [1] } } }],
  ['update mentor students', { operationId: 'updateUser', status: 200, req: { body: { action: 'set_mentor_students', student_ids: [2] } } }],
  ['update user invalid body', { operationId: 'updateUser', status: 400, req: { body: { action: 'delete' } } }],
  ['update user business rule', { operationId: 'updateUser', status: 400, arrange: () => { state.services.admin.updateUser = vi.fn(async () => ({ status: 'rejected', violation: 'cannot_deactivate_self' })) }, req: { body: { action: 'set_active', is_active: false } } }],
  ['update user with unknown roadmaps', { operationId: 'updateUser', status: 400, arrange: () => { state.services.admin.updateUser = vi.fn(async () => ({ status: 'rejected', violation: 'unknown_roadmaps' })) }, req: { body: { action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_ids: [99] } } }],
  ['update mentor with invalid students', { operationId: 'updateUser', status: 400, arrange: () => { state.services.admin.updateUser = vi.fn(async () => ({ status: 'rejected', violation: 'invalid_students' })) }, req: { body: { action: 'set_mentor_students', student_ids: [99] } } }],
  ['update user missing', { operationId: 'updateUser', status: 404, arrange: () => { state.services.admin.updateUser = vi.fn(async () => ({ status: 'not_found' })) }, req: { body: { action: 'set_active', is_active: true } } }],

  // Incidencias
  ['list issues', { operationId: 'listIssues', status: 200, role: 'user' }],
  ['list issues with filters', { operationId: 'listIssues', status: 200, role: 'admin', req: { query: { status: 'open', category: 'bug', search: 'quiz', mine: '1', limit: '20', offset: '0' } } }],
  ['list issues invalid query', { operationId: 'listIssues', status: 400, role: 'user', req: { query: { status: 'invalid' } } }],
  ['list issues without session', { operationId: 'listIssues', status: 401, role: null }],
  ['create issue', { operationId: 'createIssue', status: 201, role: 'user', req: { body: { category: 'bug', title: 'Error', description: 'Detalle', page_path: '/modules/3' } } }],
  ['create issue invalid body', { operationId: 'createIssue', status: 400, role: 'user', req: { body: {} } }],
  ['create issue without session', { operationId: 'createIssue', status: 401, role: null, req: { body: { category: 'bug', title: 'Error', description: 'Detalle' } } }],
  ['update issue', { operationId: 'updateIssue', status: 200, req: { body: { status: 'resolved', admin_note: 'Corregido' } } }],
  ['update issue invalid body', { operationId: 'updateIssue', status: 400, req: { body: {} } }],
  ['update issue without session', { operationId: 'updateIssue', status: 401, role: null, req: { body: { status: 'resolved' } } }],
  ['update issue as mentor', { operationId: 'updateIssue', status: 403, role: 'mentor', req: { body: { status: 'resolved' } } }],
  ['update issue as learner', { operationId: 'updateIssue', status: 403, role: 'user', req: { body: { status: 'resolved' } } }],
  ['update issue missing', { operationId: 'updateIssue', status: 404, arrange: () => { state.services.issues.getIssueById = vi.fn(async () => null) }, req: { body: { status: 'resolved' } } }],

  // Cursos de formación (SCORM)
  ['list courses', { operationId: 'listCourses', status: 200, role: 'user' }],
  ['list courses without session', { operationId: 'listCourses', status: 401, role: null }],
  ['list admin courses', { operationId: 'listAdminCourses', status: 200 }],
  ['list admin courses as learner', { operationId: 'listAdminCourses', status: 403, role: 'user' }],
  ['import course', { operationId: 'importCourse', status: 201, req: { body: { title: 'Igualdad', category: 'igualdad', zip_base64: Buffer.from('PK').toString('base64') } } }],
  ['import course invalid body', { operationId: 'importCourse', status: 400, req: { body: {} } }],
  ['import course bad scorm package', { operationId: 'importCourse', status: 400, arrange: () => { state.services.courses.importScormPackage = vi.fn(async () => { throw new ScormPackageError('INVALID_MANIFEST', 'Manifiesto inválido.') }) }, req: { body: { zip_base64: Buffer.from('PK').toString('base64') } } }],
  ['import course too large', { operationId: 'importCourse', status: 413, req: { headers: { 'content-type': 'multipart/form-data; boundary=abc', 'content-length': String(200 * 1024 * 1024) } } }],
  ['import course as learner', { operationId: 'importCourse', status: 403, role: 'user', req: { body: { zip_base64: 'UEs=' } } }],
  ['get course', { operationId: 'getCourse', status: 200, role: 'user' }],
  ['get course not found', { operationId: 'getCourse', status: 404, role: 'user', arrange: () => { state.services.courses.getCourseForUser = vi.fn(async () => null) } }],
  ['get course invalid id', { operationId: 'getCourse', status: 400, role: 'user', req: { query: { id: 'abc' } } }],
  ['update course', { operationId: 'updateCourse', status: 200, req: { body: { is_mandatory: true, visibility: 'assigned', assigned_user_ids: [2] } } }],
  ['update course empty body', { operationId: 'updateCourse', status: 400, req: { body: {} } }],
  ['update course not found', { operationId: 'updateCourse', status: 404, arrange: () => { state.services.courses.updateCourse = vi.fn(async () => null) }, req: { body: { is_published: false } } }],
  ['delete course', { operationId: 'deleteCourse', status: 204 }],
  ['delete course not found', { operationId: 'deleteCourse', status: 404, arrange: () => { state.services.courses.deleteCourse = vi.fn(async () => null) } }],
  ['get course progress', { operationId: 'getCourseProgress', status: 200, role: 'user' }],
  ['get course progress missing', { operationId: 'getCourseProgress', status: 404, role: 'user', arrange: () => { state.services.courses.hasCourseAccess = vi.fn(async () => false) } }],
  ['save course progress', { operationId: 'saveCourseProgress', status: 200, role: 'user', req: { body: { status: 'completed', completion_percent: 100, session_time_seconds: 60 } } }],
  ['save course progress invalid', { operationId: 'saveCourseProgress', status: 400, role: 'user', req: { body: { completion_percent: 150 } } }],
  ['save course progress not found', { operationId: 'saveCourseProgress', status: 404, role: 'user', arrange: () => { state.services.courses.saveUserProgress = vi.fn(async () => null) }, req: { body: { status: 'incomplete' } } }],
  ['get course content file', { operationId: 'getCourseContentFile', status: 200, role: 'user', req: { query: { id: '1', file: ['index.html'] } } }],
  ['get course content file missing', { operationId: 'getCourseContentFile', status: 404, role: 'user', arrange: () => { state.services.courses.readContentFile = vi.fn(async () => null) }, req: { query: { id: '1', file: ['missing.html'] } } }],
  ['get course content file traversal', { operationId: 'getCourseContentFile', status: 400, role: 'user', req: { query: { id: '1', file: ['..', 'secret'] } } }],

  // Grupos
  ['list groups as admin', { operationId: 'listGroups', status: 200 }],
  ['list groups as mentor', { operationId: 'listGroups', status: 200, role: 'mentor' }],
  ['list groups as learner', { operationId: 'listGroups', status: 403, role: 'user' }],
  ['create group', { operationId: 'createGroup', status: 201, req: { body: { name: 'Grupo AWS', member_ids: [2], mentor_ids: [3], roadmap_ids: [1] } } }],
  ['create group invalid body', { operationId: 'createGroup', status: 400, req: { body: { name: '' } } }],
  ['create group domain forbidden', { operationId: 'createGroup', status: 403, role: 'mentor', arrange: () => { state.services.groups.createGroup = vi.fn(async () => { throw new GroupDomainError('FORBIDDEN', 'Solo puedes incluir alumnos supervisados.') }) }, req: { body: { name: 'ConjuntoPracticas', member_ids: [99] } } }],
  ['get group', { operationId: 'getGroup', status: 200, role: 'mentor' }],
  ['get group not found', { operationId: 'getGroup', status: 404, arrange: () => { state.services.groups.getGroup = vi.fn(async () => null) } }],
  ['update group', { operationId: 'updateGroup', status: 200, req: { body: { name: 'Grupo AWS 2026', member_ids: [2] } } }],
  ['update group empty body', { operationId: 'updateGroup', status: 400, req: { body: {} } }],
  ['update group not found', { operationId: 'updateGroup', status: 404, arrange: () => { state.services.groups.updateGroup = vi.fn(async () => null) }, req: { body: { name: 'No existe' } } }],
  ['delete group', { operationId: 'deleteGroup', status: 204 }],
  ['delete group not found', { operationId: 'deleteGroup', status: 404, arrange: () => { state.services.groups.deleteGroup = vi.fn(async () => null) } }],

  // Reportes
  ['get report options as admin', { operationId: 'getReportOptions', status: 200 }],
  ['get report options as mentor', { operationId: 'getReportOptions', status: 200, role: 'mentor' }],
  ['get report options as learner', { operationId: 'getReportOptions', status: 403, role: 'user' }],
  ['preview report as admin', { operationId: 'previewAdminReport', status: 200, req: { query: { type: 'roadmap_progress', page: '1', pageSize: '25' } } }],
  ['preview report as mentor', { operationId: 'previewAdminReport', status: 200, role: 'mentor', req: { query: { type: 'roadmap_progress' } } }],
  ['preview report invalid range', { operationId: 'previewAdminReport', status: 400, req: { query: { dateFrom: '2026-12-20', dateTo: '2026-12-10' } } }],
  ['preview report as learner', { operationId: 'previewAdminReport', status: 403, role: 'user' }],
  ['export report as admin', { operationId: 'exportAdminReport', status: 200, req: { query: { type: 'roadmap_progress', format: 'xlsx' } } }],
  ['export report as mentor', { operationId: 'exportAdminReport', status: 200, role: 'mentor', req: { query: { type: 'roadmap_progress', format: 'csv' } } }],
  ['export report invalid format', { operationId: 'exportAdminReport', status: 400, req: { query: { format: 'xml' } } }],
  ['export report as learner', { operationId: 'exportAdminReport', status: 403, role: 'user' }],

  // Unexpected failures: a throwing service must still answer the JSON 500 contract.
  ['dashboard throws', { operationId: 'getAdminDashboard', status: 500, arrange: () => throwFrom(state.services.admin, 'getDashboard') }],
  ['list users throws', { operationId: 'listUsers', status: 500, arrange: () => throwFrom(state.services.admin, 'listUsers') }],
  ['catalog search throws', { operationId: 'listRoadmaps', status: 500, role: 'user', arrange: () => throwFrom(state.services.content, 'searchCatalog') }],
  ['export roadmap throws', { operationId: 'exportRoadmap', status: 500, arrange: () => throwFrom(state.services.content, 'exportRoadmap') }],
  ['import roadmap throws', { operationId: 'importRoadmap', status: 500, arrange: () => throwFrom(state.services.content, 'importRoadmap'), req: { body: { action: 'publish', strategy: 'create', roadmap: importDoc } } }],
  ['login throws', { operationId: 'login', status: 500, role: null, arrange: () => throwFrom(state.auth, 'login'), req: { body: { email: 'a@b.c', password: 'x' } } }],
  ['portfolio throws', { operationId: 'getPortfolio', status: 500, role: 'user', arrange: () => throwFrom(state.services.progress, 'getPortfolio') }],

  // Contract
  ['openapi document', { operationId: 'getOpenApiDocument', status: 200, role: null }]
]

describe('API handler responses match the contract registry', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it.each(calls)('%s', async (_name, call) => {
    await run(call)
  })

  it('answers unexpected failures with the generic JSON message and logs the real error', async () => {
    const res = await run({ operationId: 'getAdminDashboard', status: 500, arrange: () => throwFrom(state.services.admin, 'getDashboard') })
    expect(res.body).toEqual({ error: 'Error interno del servidor.' })
    expect(JSON.stringify(res.body)).not.toContain('secret')
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('GET'), expect.objectContaining({ message: 'secret SQL detail' }))
  })

  it('documents the exact message of the error responses it checks', async () => {
    const res = await run({ operationId: 'login', status: 401, role: null, arrange: () => { state.auth.login = vi.fn(async () => ({ ok: false })) }, req: { body: { email: 'a@b.c', password: 'x' } } })
    expect(res.body).toEqual({ error: 'Credenciales no válidas.' })

    const forbidden = await run({ operationId: 'getAdminDashboard', status: 403, role: 'user' })
    expect(forbidden.body).toEqual({ error: 'Necesitas permisos de mentor o administrador.' })

    const adminOnly = await run({ operationId: 'listAuditLogs', status: 403, role: 'mentor' })
    expect(adminOnly.body).toEqual({ error: 'Necesitas permisos de administrador.' })
  })

  it('serves the portfolio as an attachment with a Markdown content type', async () => {
    const res = await run({ operationId: 'exportPortfolio', status: 200, role: 'user' })
    expect(res.headers['Content-Type']).toBe('text/markdown; charset=utf-8')
    expect(res.headers['Content-Disposition']).toMatch(/^attachment; filename="portfolio-.+\.md"$/)
  })

  it('answers 405 with the JSON error contract and the registry methods in Allow, on every path', async () => {
    for (const [path, methods] of methodsByPath()) {
      arrangeServices()
      arrangeSession('admin')
      const handler = (await handlers[path]()).default
      const res = createResponse()
      await handler(createRequest({ method: 'OPTIONS', query: { id: '1' }, headers: COOKIE }), res)

      expect(res.statusCode, path).toBe(405)
      expect(res.body, path).toEqual({ error: 'Método no permitido.' })
      const allow = String(res.headers.Allow).split(',').map(method => method.trim().toLowerCase()).sort()
      expect(allow, path).toEqual([...methods].sort())
    }
  })

  it('covers the success status of every operation', () => {
    for (const op of operations) {
      const successes = Object.keys(op.responses).map(Number).filter(status => status >= 200 && status < 300)
      for (const status of successes) {
        expect(covered.has(`${op.operationId} ${status}`), `${op.operationId} ${status} has no contract test`).toBe(true)
      }
    }
  })
})

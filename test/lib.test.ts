import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequest, createResponse } from './helpers/api'
import { writeAuditLog } from '../lib/http/audit'
import {
  asEvaluationWeights,
  asLearningLinks,
  asTextList,
  parseJsonValue
} from '../lib/domains/content/presentation'
import {
  buildModuleQuiz,
  gradeModuleQuiz,
  toPublicModuleQuiz
} from '../lib/domains/content/quizzes'
import {
  hashPassword,
  normalizeEmail,
  validatePassword,
  verifyPassword
} from '../lib/domains/auth/password'
import {
  normalizeDurationRange,
  normalizeMetadataKey,
  normalizeModuleLevel,
  normalizeTopics,
  parseDurationWeeks
} from '../lib/domains/content/metadata'
import { getSeedQuizForModule } from '../lib/persistence/bootstrap/seeds/quizBanks'

describe('roadmap metadata helpers', () => {
  it('normalizes categories, topics and stable module levels', () => {
    expect(normalizeMetadataKey(' Inteligencia Artificial ')).toBe('inteligencia-artificial')
    expect(normalizeTopics('AWS, DevOps, aws, CI/CD')).toEqual(['AWS', 'DevOps', 'CI/CD'])
    expect(normalizeModuleLevel('beginner-intermediate')).toBe('intermediate')
    expect(normalizeModuleLevel('expert')).toBeNull()
  })

  it('turns displayed durations into comparable week ranges and validates manual ranges', () => {
    expect(parseDurationWeeks('1 o 2 semanas')).toEqual({ min: 1, max: 2 })
    expect(parseDurationWeeks('6 meses (5-8 h/semana)')).toEqual({ min: 24, max: 24 })
    expect(parseDurationWeeks('por definir')).toEqual({ min: null, max: null })
    expect(normalizeDurationRange('2', '4')).toEqual({ min: 2, max: 4 })
    expect(normalizeDurationRange('5', '2')).toBeNull()
  })
})

describe('password helpers', () => {
  it('normalizes email and validates password policy', () => {
    expect(normalizeEmail('  Admin@Example.COM ')).toBe('admin@example.com')
    expect(validatePassword('short')).toContain('al menos 12')
    expect(validatePassword(' '.repeat(12))).toContain('no puede estar vacía')
    expect(validatePassword('a'.repeat(257))).toContain('demasiado larga')
    expect(validatePassword('valid-password-123')).toBeNull()
  })

  it('hashes and verifies passwords without storing plain text', async () => {
    const hash = await hashPassword('valid-password-123')

    expect(hash).toMatch(/^scrypt:/)
    expect(hash).not.toContain('valid-password-123')
    await expect(verifyPassword('valid-password-123', hash)).resolves.toBe(true)
    await expect(verifyPassword('other-password-123', hash)).resolves.toBe(false)
    await expect(verifyPassword('valid-password-123', 'bad-hash')).resolves.toBe(false)
    await expect(verifyPassword('valid-password-123', hash.replace('scrypt', 'argon2'))).resolves.toBe(false)
    await expect(hashPassword('short')).rejects.toThrow('al menos 12')
  })
})

describe('roadmap presentation helpers', () => {
  it('parses json values safely', () => {
    expect(parseJsonValue('[1,2]', [])).toEqual([1, 2])
    expect(parseJsonValue('not-json', ['fallback'])).toEqual(['fallback'])
    expect(parseJsonValue(['already'], [])).toEqual(['already'])
  })

  it('converts text lists, links and evaluation weights', () => {
    expect(asTextList('single')).toEqual(['single'])
    expect(asTextList('["a","b"]')).toEqual(['a', 'b'])
    expect(asTextList(null)).toEqual([])

    expect(asLearningLinks('[{"label":"AWS","url":"https://aws.amazon.com"}]')).toEqual([
      { label: 'AWS', url: 'https://aws.amazon.com' }
    ])
    expect(asLearningLinks('plain')).toEqual([{ label: 'plain' }])

    expect(asEvaluationWeights('{"Quiz":"20%"}')).toEqual([{ label: 'Quiz', value: '20%' }])
  })
})

describe('quiz helpers', () => {
  const moduleFixture = {
    id: 4,
    roadmap_id: 7,
    title: 'EC2',
    contents: '["AMI","Security groups"]',
    official_resources: '[{"label":"Amazon EC2","url":"https://aws.amazon.com/ec2/"}]',
    practical_activity: '["Crear instancia"]',
    deliverable_evidence: '["Captura de la instancia"]',
    evaluation: 'Quiz sobre EC2'
  }

  it('builds public module quizzes from roadmap content and grades answers', () => {
    const quiz = buildModuleQuiz(moduleFixture)
    const publicQuiz = toPublicModuleQuiz(quiz)

    expect(quiz.questions.length).toBeGreaterThanOrEqual(3)
    expect(quiz.questions.length).toBeLessThanOrEqual(5)
    expect(quiz.questions[0].prompt).toContain('EC2')
    expect(publicQuiz.questions[0]).not.toHaveProperty('correct_option_index')

    const answers = Object.fromEntries(
      quiz.questions.map(question => [question.id, question.correct_option_index])
    )
    const grade = gradeModuleQuiz(moduleFixture, answers)

    expect(grade).toMatchObject({
      score: quiz.questions.length,
      max_score: quiz.questions.length,
      percentage: 100,
      passed: true
    })
    expect(grade.feedback.every(item => item.is_correct)).toBe(true)
  })

  it('uses explicit options, supports enriched types and caps the bank at five questions', () => {
    const quiz = buildModuleQuiz({
      id: 22,
      roadmap_id: 7,
      title: 'Kubernetes',
      quiz_bank: JSON.stringify(Array.from({ length: 6 }, (_, index) => ({
        question: `Pregunta ${index}`,
        answer: index === 0 ? 'kubectl get pods' : `Respuesta ${index}`,
        options: index === 0
          ? ['kubectl get pods', 'kubectl delete pod', 'docker ps']
          : [`Respuesta ${index}`, 'Otra opción', 'Una tercera opción'],
        type: index === 1 ? 'true_false' : index === 2 ? 'code_snippet' : 'multiple_choice',
        explanation: `Explicación ${index}`
      })))
    })

    expect(quiz.questions).toHaveLength(5)
    expect(quiz.questions.every(question => question.options.length === 3)).toBe(true)
    expect(quiz.questions.some(question => question.type === 'true_false')).toBe(true)
    expect(quiz.questions.some(question => question.type === 'code_snippet')).toBe(true)
    expect(quiz.questions.every(question => question.explanation.startsWith('Explicación'))).toBe(true)
  })

  it('provides a real seed question for the built-in module families', () => {
    const awsQuiz = getSeedQuizForModule('Amazon EC2')
    const devopsQuiz = getSeedQuizForModule('Fase 3 - Kubernetes básico')
    const aiQuiz = getSeedQuizForModule('RAG para documentación')

    expect(awsQuiz).toHaveLength(5)
    expect(awsQuiz.every(question => question.options.includes(question.answer))).toBe(true)
    expect(devopsQuiz[0]).toMatchObject({ answer: 'Deployment' })
    expect(aiQuiz[0]).toMatchObject({ answer: 'Contexto relevante para generar la respuesta' })
  })

  it('picks the most specific quizBank match instead of shadowing with shorter AWS prefixes', () => {
    expect(getSeedQuizForModule('Fase 2 - Docker y contenedores')[0]).toMatchObject({
      answer: 'El proceso y sus dependencias'
    })
    expect(getSeedQuizForModule('Fase 2 - Terraform e Infraestructura como Código')[0]).toMatchObject({
      answer: 'terraform plan'
    })
    expect(getSeedQuizForModule('Proyecto final y posicionamiento profesional')[0]).toMatchObject({
      answer: 'Repositorio reproducible con resultados medidos'
    })
    expect(getSeedQuizForModule('Proyecto final')[0]).toMatchObject({
      answer: 'Código, automatización y documentación versionados'
    })
  })

  it('keeps quiz answers out of module evaluation, classifies udemy_business as support videos, and honors explicit roadmap durations', async () => {
    const { buildRoadmapColumns, normalizeModuleSeed } = await import('../lib/persistence/bootstrap/roadmapSeed')

    const normalizedModule = normalizeModuleSeed({
      title: 'Módulo IA',
      quiz: [{ question: '¿Qué es un token?', answer: 'Unidad secreta de texto' }],
      resources: [
        { type: 'free', provider: 'Docs', title: 'Guía', url: 'https://example.com/guide' },
        { type: 'udemy_business', provider: 'Udemy Business', title: 'Curso IA', url: 'https://example.com/course' }
      ]
    }, 0)
    expect(normalizedModule.evaluation).not.toContain('Unidad secreta de texto')
    expect(normalizedModule.official_resources).toHaveLength(1)
    expect(normalizedModule.support_videos).toHaveLength(1)

    const colsExplicit = buildRoadmapColumns({
      title: 'Roadmap',
      duration: '16 semanas',
      duration_weeks_min: 14,
      duration_weeks_max: 18,
      modules: []
    })
    expect(colsExplicit.duration_weeks_min).toBe(14)
    expect(colsExplicit.duration_weeks_max).toBe(18)

    const colsMonths = buildRoadmapColumns({
      title: 'IA',
      estimated_duration: { total_months: 6 },
      modules: []
    })
    expect(colsMonths.duration).toBe('6 meses')
  })

  it('falls back safely for unknown or invalid banks', () => {
    expect(getSeedQuizForModule('Módulo externo')).toEqual([])
    expect(buildModuleQuiz({
      id: 23,
      title: 'Módulo externo',
      quiz_bank: '{invalid-json',
      contents: '["Contenido"]'
    }).questions[0].id).toBe('module-content')
  })
})

describe('audit helper', () => {
  it('stores admin action metadata without leaking implementation details', async () => {
    const db = { run: vi.fn() }
    const req = createRequest({
      headers: {
        'x-forwarded-for': '10.0.0.1, 10.0.0.2',
        'user-agent': 'vitest'
      }
    })

    await writeAuditLog({
      db,
      req,
      user: { id: 1, email: 'admin@example.com', role: 'admin' },
      action: 'user.create',
      entityType: 'user',
      entityId: 2,
      details: { email: 'user@example.com' }
    })

    expect(db.run).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO audit_logs'), [
      1,
      'admin@example.com',
      'user.create',
      'user',
      '2',
      JSON.stringify({ email: 'user@example.com' }),
      '10.0.0.1',
      'vitest',
      expect.any(String)
    ])
  })

  it('stores anonymous audit metadata with safe null defaults', async () => {
    const db = { run: vi.fn() }
    const req = createRequest({
      headers: {
        'user-agent': ['vitest-array-agent']
      },
      socket: { remoteAddress: undefined }
    })

    await writeAuditLog({
      db,
      req,
      action: 'roadmap.read',
      entityType: 'roadmap'
    })

    expect(db.run).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO audit_logs'), [
      null,
      null,
      'roadmap.read',
      'roadmap',
      null,
      null,
      null,
      'vitest-array-agent',
      expect.any(String)
    ])
  })
})

describe('auth helper', () => {
  beforeEach(() => {
    vi.resetModules()
    delete process.env.AUTH_SETUP_TOKEN
    delete process.env.REQUIRE_AUTH_FOR_READS
  })

  it('creates, reads and clears cookie-backed sessions', async () => {
    const db = {
      run: vi.fn(),
      get: vi.fn().mockResolvedValue({ id: 1, email: 'admin@example.com', role: 'admin' })
    }
    const { createSession, clearSession, getUserFromRequest } = await import('../lib/http/auth')
    const res = createResponse()

    await createSession(res, 1, db)
    const cookie = String(res.headers['Set-Cookie'])
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')

    const req = createRequest({ headers: { cookie } })
    await expect(getUserFromRequest(req, db)).resolves.toEqual({ id: 1, email: 'admin@example.com', role: 'admin' })

    await clearSession(req, res, db)
    expect(String(res.headers['Set-Cookie'])).toContain('Max-Age=0')
  })

  it('sets secure cookies in production and tolerates missing sessions', async () => {
    const previousNodeEnv = process.env.NODE_ENV
    process.env.NODE_ENV = 'production'
    const db = {
      run: vi.fn(),
      get: vi.fn()
    }
    const { createSession, clearSession, getUserFromRequest } = await import('../lib/http/auth')
    const res = createResponse()

    await createSession(res, 1, db)
    expect(String(res.headers['Set-Cookie'])).toContain('; Secure')

    await expect(getUserFromRequest(createRequest(), db)).resolves.toBeNull()
    await clearSession(createRequest(), res, db)
    expect(db.run).not.toHaveBeenCalledWith(expect.stringContaining('DELETE FROM sessions WHERE token_hash'), expect.any(Array))

    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
  })

  it('omits the Secure flag in production when COOKIE_SECURE=false', async () => {
    const previousNodeEnv = process.env.NODE_ENV
    const previousSecure = process.env.COOKIE_SECURE
    process.env.NODE_ENV = 'production'
    process.env.COOKIE_SECURE = 'false'
    try {
      const { createSession } = await import('../lib/http/auth')
      const res = createResponse()
      await createSession(res, 1, { run: vi.fn(), get: vi.fn() })
      expect(String(res.headers['Set-Cookie'])).not.toContain('Secure')
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = previousNodeEnv
      if (previousSecure === undefined) delete process.env.COOKIE_SECURE
      else process.env.COOKIE_SECURE = previousSecure
    }
  })

  it('rejects unknown session users and non-admin roles', async () => {
    const { getUserFromRequest, requireAdmin } = await import('../lib/http/auth')
    const inactiveDb = {
      get: vi.fn().mockResolvedValueOnce(null),
      run: vi.fn()
    }
    await expect(getUserFromRequest(createRequest({ headers: { cookie: 'moodle_session=token' } }), inactiveDb)).resolves.toBeNull()

    const invalidRoleDb = {
      get: vi.fn().mockResolvedValueOnce({ id: 1, email: 'bad@example.com', role: 'owner' }),
      run: vi.fn()
    }
    await expect(getUserFromRequest(createRequest({ headers: { cookie: 'moodle_session=token' } }), invalidRoleDb)).resolves.toBeNull()

    const noUserRes = createResponse()
    await expect(requireAdmin(createRequest({ headers: { cookie: 'moodle_session=missing' } }), noUserRes, {
      get: vi.fn().mockResolvedValue(null),
      run: vi.fn()
    })).resolves.toBeNull()
    expect(noUserRes.statusCode).toBe(401)

    const userRes = createResponse()
    await expect(requireAdmin(createRequest({ headers: { cookie: 'moodle_session=user' } }), userRes, {
      get: vi.fn().mockResolvedValue({ id: 2, email: 'user@example.com', role: 'user' }),
      all: vi.fn().mockResolvedValue([]),
      run: vi.fn()
    })).resolves.toBeNull()
    expect(userRes.statusCode).toBe(403)
  })

  it('handles malformed percent-encoded cookies without throwing URIError', async () => {
    const { getUserFromRequest, clearSession } = await import('../lib/http/auth')
    const req = createRequest({ headers: { cookie: 'moodle_session=%ZZ; bad=%E0%A4%A' } })
    const db = {
      get: vi.fn().mockResolvedValue(undefined),
      run: vi.fn().mockResolvedValue({ changes: 0 })
    }

    await expect(getUserFromRequest(req, db)).resolves.toBeNull()
    const logoutRes = createResponse()
    await expect(clearSession(req, logoutRes, db)).resolves.toBeUndefined()
    expect(logoutRes.setHeader).toHaveBeenCalledWith('Set-Cookie', expect.stringContaining('Max-Age=0'))
  })

  it('enforces admin and same-origin rules', async () => {
    const { requireAdmin, requireSameOrigin } = await import('../lib/http/auth')
    const forbidden = createResponse()

    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { origin: 'https://evil.example', host: 'localhost:3000' }
    }), forbidden)).toBe(false)
    expect(forbidden.statusCode).toBe(403)

    const okReq = createRequest({
      method: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        host: 'localhost:3000',
        cookie: 'moodle_session=token'
      }
    })
    const okRes = createResponse()
    const db = {
      get: vi.fn().mockResolvedValue({ id: 1, email: 'admin@example.com', role: 'admin' }),
      run: vi.fn()
    }

    await expect(requireAdmin(okReq, okRes, db)).resolves.toEqual({
      id: 1,
      email: 'admin@example.com',
      role: 'admin'
    })
  })

  it('accepts safe origin variants and rejects malformed origin headers', async () => {
    const { requireSameOrigin } = await import('../lib/http/auth')

    expect(requireSameOrigin(createRequest({ method: 'GET' }), createResponse())).toBe(true)
    expect(requireSameOrigin(createRequest({ method: 'POST' }), createResponse())).toBe(true)

    const missingHost = createResponse()
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { origin: 'http://localhost:3000' }
    }), missingHost)).toBe(false)
    expect(missingHost.body.error).toBe('No se pudo comprobar el origen de la petición.')

    const invalidOrigin = createResponse()
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { origin: 'not a url', host: 'localhost:3000' }
    }), invalidOrigin)).toBe(false)
    expect(invalidOrigin.body.error).toBe('El origen de la petición no es válido.')

    const forwardedHost = createResponse()
    expect(requireSameOrigin(createRequest({
      method: 'PATCH',
      headers: {
        origin: 'https://app.example.com',
        host: 'internal:3000',
        'x-forwarded-host': ['app.example.com']
      }
    }), forwardedHost)).toBe(true)
  })

  it('honors an explicit ALLOWED_ORIGIN allowlist over request headers', async () => {
    process.env.ALLOWED_ORIGIN = 'app.example.com, other.example.com'
    const { requireSameOrigin } = await import('../lib/http/auth')

    const allowed = createResponse()
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      // host header disagrees with origin, but origin is in the allowlist
      headers: { origin: 'https://app.example.com', host: 'internal:3000' }
    }), allowed)).toBe(true)

    const spoofed = createResponse()
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      // an attacker-controlled x-forwarded-host would have passed the
      // legacy header-only check; the allowlist rejects it
      headers: {
        origin: 'https://evil.example',
        host: 'internal:3000',
        'x-forwarded-host': 'evil.example'
      }
    }), spoofed)).toBe(false)
    expect(spoofed.body.error).toBe('Origen de la petición no permitido.')

    process.env.ALLOWED_ORIGIN = 'http://localhost:3000, https://app.example.com'
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { origin: 'https://app.example.com', host: 'internal:3000' }
    }), createResponse())).toBe(true)
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { origin: 'http://localhost:3000', host: 'internal:3000' }
    }), createResponse())).toBe(true)

    const wrongScheme = createResponse()
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { origin: 'http://app.example.com', host: 'internal:3000' }
    }), wrongScheme)).toBe(false)
    expect(wrongScheme.statusCode).toBe(403)

    delete process.env.ALLOWED_ORIGIN

    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { referer: 'https://cantera.local/modules/1', host: 'cantera.local' }
    }), createResponse())).toBe(true)

    const crossOriginReferer = createResponse()
    expect(requireSameOrigin(createRequest({
      method: 'POST',
      headers: { referer: 'https://evil.example/phish', host: 'cantera.local' }
    }), crossOriginReferer)).toBe(false)
    expect(crossOriginReferer.statusCode).toBe(403)
  })

  it('validates post-login next redirect paths against open redirects', async () => {
    const { resolveSafeNextPath } = await import('../lib/http/safeRedirect')

    expect(resolveSafeNextPath('/roadmaps')).toBe('/roadmaps')
    expect(resolveSafeNextPath('  /modules/4?tab=quiz#q1  ')).toBe('/modules/4?tab=quiz#q1')
    expect(resolveSafeNextPath('https://evil.example')).toBe('/my-roadmaps')
    expect(resolveSafeNextPath('//evil.example')).toBe('/my-roadmaps')
    expect(resolveSafeNextPath('/\\evil.example')).toBe('/my-roadmaps')
    expect(resolveSafeNextPath('javascript:alert(1)')).toBe('/my-roadmaps')
    expect(resolveSafeNextPath('/ok\r\nHeader: bad')).toBe('/my-roadmaps')
    expect(resolveSafeNextPath('')).toBe('/my-roadmaps')
    expect(resolveSafeNextPath(undefined)).toBe('/my-roadmaps')
    expect(resolveSafeNextPath(['/roadmaps'])).toBe('/my-roadmaps')
  })

  it('emits baseline HTTP security headers from next.config.js', async () => {
    const nextConfig = require('../next.config.js')
    expect(nextConfig.poweredByHeader).toBe(false)

    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('COOKIE_SECURE', '')
    try {
      const prodRules = await nextConfig.headers()
      expect(prodRules).toHaveLength(2)
      expect(prodRules[0].source).toBe('/(.*)')
      const prodHeaders = Object.fromEntries(prodRules[0].headers.map((h: { key: string; value: string }) => [h.key, h.value]))
      expect(prodHeaders['X-Frame-Options']).toBe('DENY')
      expect(prodHeaders['X-Content-Type-Options']).toBe('nosniff')
      expect(prodHeaders['Referrer-Policy']).toBe('strict-origin-when-cross-origin')
      expect(prodHeaders['Permissions-Policy']).toContain('camera=()')
      expect(prodHeaders['Content-Security-Policy']).toContain("frame-ancestors 'none'")
      expect(prodHeaders['Content-Security-Policy']).not.toContain('unsafe-eval')
      expect(prodHeaders['Strict-Transport-Security']).toContain('max-age=31536000')

      expect(prodRules[1].source).toBe('/api/courses/:id/content/:path*')
      const scormHeaders = Object.fromEntries(prodRules[1].headers.map((h: { key: string; value: string }) => [h.key, h.value]))
      expect(scormHeaders['X-Frame-Options']).toBe('SAMEORIGIN')
      expect(scormHeaders['Content-Security-Policy']).toContain("frame-ancestors 'self'")

      vi.stubEnv('COOKIE_SECURE', 'false')
      const httpProdRules = await nextConfig.headers()
      const httpProdKeys = httpProdRules[0].headers.map((h: { key: string }) => h.key)
      expect(httpProdKeys).not.toContain('Strict-Transport-Security')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('supports setup token and defaults reads to requiring auth', async () => {
    process.env.AUTH_SETUP_TOKEN = 'secret-token'
    const { requireReadAccess, validateSetupToken } = await import('../lib/http/auth')

    expect(validateSetupToken('secret-token')).toBe(true)
    expect(validateSetupToken('bad-token')).toBe(false)
    expect(validateSetupToken(undefined)).toBe(false)
    expect(validateSetupToken('secret-tokeN')).toBe(false)

    const res = createResponse()
    await expect(requireReadAccess(createRequest(), res, { get: vi.fn(), run: vi.fn() })).resolves.toBe(false)
    expect(res.statusCode).toBe(401)

    const okRes = createResponse()
    await expect(requireReadAccess(
      createRequest({ headers: { cookie: 'moodle_session=valid-token' } }),
      okRes,
      {
        get: vi.fn().mockResolvedValue({ id: 2, email: 'ana@example.com', role: 'user' }),
        all: vi.fn().mockResolvedValue([]),
        run: vi.fn()
      }
    )).resolves.toBe(true)
    expect(okRes.statusCode).toBe(200)
  })

  it('allows public reads only when explicitly disabled and validates setup mode defaults', async () => {
    const previousNodeEnv = process.env.NODE_ENV
    process.env.REQUIRE_AUTH_FOR_READS = 'false'
    const { requireReadAccess, validateSetupToken } = await import('../lib/http/auth')

    await expect(requireReadAccess(createRequest(), createResponse())).resolves.toBe(true)
    expect(validateSetupToken(undefined)).toBe(true)

    process.env.NODE_ENV = 'production'
    expect(validateSetupToken(undefined)).toBe(false)
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = previousNodeEnv
  })

  it('builds private-by-default, optional public, admin, mentor and explicit-only student roadmap scopes', async () => {
    const { getRoadmapReadScope, requireMentorOrAdmin } = await import('../lib/http/auth')

    const defaultAnonRes = createResponse()
    await expect(getRoadmapReadScope(createRequest(), defaultAnonRes, {
      get: vi.fn(),
      run: vi.fn()
    })).resolves.toBeNull()
    expect(defaultAnonRes.statusCode).toBe(401)

    process.env.REQUIRE_AUTH_FOR_READS = 'false'
    await expect(getRoadmapReadScope(createRequest(), createResponse(), {
      get: vi.fn(),
      run: vi.fn()
    })).resolves.toEqual({ user: null, allRoadmaps: true, roadmapIds: [] })
    delete process.env.REQUIRE_AUTH_FOR_READS

    const admin = { id: 1, email: 'admin@example.com', role: 'admin' }
    await expect(getRoadmapReadScope(
      createRequest({ headers: { cookie: 'moodle_session=admin' } }),
      createResponse(),
      { get: vi.fn().mockResolvedValue(admin), run: vi.fn() }
    )).resolves.toEqual({ user: admin, allRoadmaps: true, roadmapIds: [] })

    const mentor = { id: 3, email: 'mentor@example.com', role: 'mentor' }
    await expect(getRoadmapReadScope(
      createRequest({ headers: { cookie: 'moodle_session=mentor' } }),
      createResponse(),
      {
        get: vi.fn().mockResolvedValueOnce(mentor),
        all: vi.fn()
          .mockResolvedValueOnce([{ roadmap_id: 5 }])
          .mockResolvedValueOnce([{ roadmap_id: 5 }, { roadmap_id: 9 }])
          .mockResolvedValueOnce([{ roadmap_id: 9, starts_at: null, expires_at: null }])
          .mockResolvedValueOnce([]),
        run: vi.fn()
      }
    )).resolves.toEqual({
      user: {
        ...mentor,
        managed_roadmap_ids: [5],
        enrolled_roadmap_ids: [9],
        roadmap_access_windows: [
          {
            roadmap_id: 9,
            status: 'active',
            active_expires_at: null,
            next_starts_at: null,
            latest_expired_at: null
          }
        ]
      },
      allRoadmaps: true,
      roadmapIds: []
    })

    const user = { id: 2, email: 'user@example.com', role: 'user' }
    await expect(getRoadmapReadScope(
      createRequest({ headers: { cookie: 'moodle_session=user' } }),
      createResponse(),
      {
        get: vi.fn().mockResolvedValueOnce(user).mockResolvedValueOnce({ can_view_all_roadmaps: 1 }),
        all: vi.fn()
          .mockResolvedValueOnce([{ roadmap_id: 4 }])
          .mockResolvedValueOnce([{ roadmap_id: 4, starts_at: null, expires_at: null }])
          .mockResolvedValueOnce([]),
        run: vi.fn()
      }
    )).resolves.toEqual({
      user: {
        ...user,
        enrolled_roadmap_ids: [4],
        roadmap_access_windows: [
          {
            roadmap_id: 4,
            status: 'active',
            active_expires_at: null,
            next_starts_at: null,
            latest_expired_at: null
          }
        ]
      },
      allRoadmaps: false,
      roadmapIds: [4]
    })

    await expect(requireMentorOrAdmin(
      createRequest({ headers: { cookie: 'moodle_session=mentor' } }),
      createResponse(),
      {
        get: vi.fn().mockResolvedValueOnce(mentor),
        all: vi.fn()
          .mockResolvedValueOnce([{ roadmap_id: 5 }])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]),
        run: vi.fn()
      }
    )).resolves.toEqual({
      ...mentor,
      managed_roadmap_ids: [5],
      enrolled_roadmap_ids: [],
      roadmap_access_windows: []
    })

    const forbiddenRes = createResponse()
    await expect(requireMentorOrAdmin(
      createRequest({ headers: { cookie: 'moodle_session=user' } }),
      forbiddenRes,
      { get: vi.fn().mockResolvedValueOnce(user), all: vi.fn().mockResolvedValue([]), run: vi.fn() }
    )).resolves.toBeNull()
    expect(forbiddenRes.statusCode).toBe(403)
    expect(forbiddenRes.body).toEqual({ error: 'Necesitas permisos de mentor o administrador.' })
  })

  it('enforces restricted roadmap scopes and rejects missing user settings', async () => {
    const { getRoadmapReadScope, scopeAllowsRoadmap } = await import('../lib/http/auth')
    const user = { id: 2, email: 'user@example.com', role: 'user' }
    const restricted = await getRoadmapReadScope(
      createRequest({ headers: { cookie: 'moodle_session=user' } }),
      createResponse(),
      {
        get: vi.fn().mockResolvedValueOnce(user).mockResolvedValueOnce({ can_view_all_roadmaps: 0 }),
        all: vi.fn().mockResolvedValue([{ roadmap_id: 7 }, { roadmap_id: '8' }, { roadmap_id: 'invalid' }]),
        run: vi.fn()
      }
    )

    expect(restricted).toEqual({
      user: {
        ...user,
        enrolled_roadmap_ids: [7, 8],
        roadmap_access_windows: [
          {
            roadmap_id: 7,
            status: 'active',
            active_expires_at: null,
            next_starts_at: null,
            latest_expired_at: null
          },
          {
            roadmap_id: 8,
            status: 'active',
            active_expires_at: null,
            next_starts_at: null,
            latest_expired_at: null
          }
        ]
      },
      allRoadmaps: false,
      roadmapIds: [7, 8]
    })
    expect(scopeAllowsRoadmap(restricted!, '7')).toBe(true)
    expect(scopeAllowsRoadmap(restricted!, ['8'])).toBe(true)
    expect(scopeAllowsRoadmap(restricted!, '9')).toBe(false)
    expect(scopeAllowsRoadmap(restricted!, 'invalid')).toBe(false)
    expect(scopeAllowsRoadmap({ user, allRoadmaps: true, roadmapIds: [] }, 'anything')).toBe(true)

    const missingSettingsRes = createResponse()
    await expect(getRoadmapReadScope(
      createRequest({ headers: { cookie: 'moodle_session=user' } }),
      missingSettingsRes,
      {
        get: vi.fn().mockResolvedValueOnce(user).mockResolvedValueOnce(null),
        all: vi.fn().mockResolvedValue([]),
        run: vi.fn()
      }
    )).resolves.toBeNull()
    expect(missingSettingsRes.statusCode).toBe(401)

    process.env.REQUIRE_AUTH_FOR_READS = 'true'
    const privateRes = createResponse()
    await expect(getRoadmapReadScope(createRequest(), privateRes, {
      get: vi.fn(),
      run: vi.fn()
    })).resolves.toBeNull()
    expect(privateRes.statusCode).toBe(401)
  })
})

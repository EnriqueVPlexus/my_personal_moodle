import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import type { DatabaseClient } from '../lib/persistence/database'
import { createRequest, createResponse } from './helpers/api'

type Role = 'admin' | 'mentor' | 'user' | null

const adminUser = { id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' as const }
const studentUser = { id: 2, email: 'ana@example.com', name: 'Ana', role: 'user' as const, enrolled_roadmap_ids: [1] }
const mentorUser = { id: 3, email: 'mentor@example.com', name: 'Mentor', role: 'mentor' as const, managed_roadmap_ids: [1] }

let db: DatabaseClient
let currentRole: Role = null

function actorFor(role: Role) {
  if (role === 'admin') return adminUser
  if (role === 'mentor') return mentorUser
  if (role === 'user') return studentUser
  return null
}

async function seedDb() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-api-issues-'))
  db = await openSqliteDb(path.join(tmp, 'test.db'))
  await db.exec(`
    INSERT INTO users (id, email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
    VALUES (1, 'admin@example.com', 'Admin', 'admin', 'x', 1, 1, '2026-01-01', '2026-01-01'),
           (2, 'ana@example.com', 'Ana', 'user', 'x', 0, 1, '2026-01-01', '2026-01-01'),
           (3, 'mentor@example.com', 'Mentor', 'mentor', 'x', 1, 1, '2026-01-01', '2026-01-01');
  `)
}

async function callHandler(modulePath: string, reqOptions: Record<string, any>) {
  const handler = (await import(modulePath)).default
  const res = createResponse()
  await handler(createRequest(reqOptions), res)
  return res
}

beforeEach(async () => {
  currentRole = null
  vi.resetModules()
  await seedDb()
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn(async () => db) }))
  vi.doMock('../lib/http/auth', () => ({
    requireUser: vi.fn(async (_req: unknown, res: any) => {
      const actor = actorFor(currentRole)
      if (!actor) {
        res.status(401).json({ error: 'Debes iniciar sesión.' })
        return null
      }
      return actor
    }),
    requireAdmin: vi.fn(async (_req: unknown, res: any) => {
      const actor = actorFor(currentRole)
      if (!actor) {
        res.status(401).json({ error: 'Debes iniciar sesión.' })
        return null
      }
      if (actor.role !== 'admin') {
        res.status(403).json({ error: 'Necesitas permisos de administrador.' })
        return null
      }
      return actor
    })
  }))
})

afterEach(async () => {
  await db.close()
  vi.doUnmock('../lib/persistence')
  vi.doUnmock('../lib/http/auth')
})

describe('/api/issues and /api/issues/[id]', () => {
  it('enforces authentication and valid HTTP methods', async () => {
    const anonGet = await callHandler('../pages/api/issues/index', { method: 'GET' })
    expect(anonGet.statusCode).toBe(401)

    const anonPost = await callHandler('../pages/api/issues/index', {
      method: 'POST',
      body: { category: 'bug', title: 'Fallo', description: 'Detalle' }
    })
    expect(anonPost.statusCode).toBe(401)

    const anonPatch = await callHandler('../pages/api/issues/[id]', {
      method: 'PATCH',
      query: { id: '1' },
      body: { status: 'resolved' }
    })
    expect(anonPatch.statusCode).toBe(401)

    const badIndexMethod = await callHandler('../pages/api/issues/index', { method: 'DELETE' })
    expect(badIndexMethod.statusCode).toBe(405)
    expect(badIndexMethod.headers.Allow).toBe('GET, POST')

    const badItemMethod = await callHandler('../pages/api/issues/[id]', { method: 'GET', query: { id: '1' } })
    expect(badItemMethod.statusCode).toBe(405)
    expect(badItemMethod.headers.Allow).toBe('PATCH')
  })

  it('lets learners and mentors create issues and view strictly their own reports', async () => {
    currentRole = 'user'
    const studentCreate = await callHandler('../pages/api/issues/index', {
      method: 'POST',
      body: {
        category: 'content_errata',
        title: 'Errata en módulo 4',
        description: 'El comando de ejemplo tiene un typo.',
        page_path: '/modules/4'
      }
    })
    expect(studentCreate.statusCode).toBe(201)
    expect(studentCreate.body).toMatchObject({
      reporter_user_id: 2,
      reporter_email: 'ana@example.com',
      category: 'content_errata',
      title: 'Errata en módulo 4',
      status: 'open'
    })

    currentRole = 'mentor'
    const mentorCreate = await callHandler('../pages/api/issues/index', {
      method: 'POST',
      body: {
        category: 'improvement',
        title: 'Exportar CSV ampliado',
        description: 'Incluir fecha de última sesión.'
      }
    })
    expect(mentorCreate.statusCode).toBe(201)

    // Student only sees her own ticket
    currentRole = 'user'
    const studentList = await callHandler('../pages/api/issues/index', { method: 'GET' })
    expect(studentList.statusCode).toBe(200)
    expect(studentList.body.map((item: any) => item.id)).toEqual([studentCreate.body.id])

    // Mentor only sees his own ticket
    currentRole = 'mentor'
    const mentorList = await callHandler('../pages/api/issues/index', { method: 'GET' })
    expect(mentorList.statusCode).toBe(200)
    expect(mentorList.body.map((item: any) => item.id)).toEqual([mentorCreate.body.id])

    // Both creations were audited
    const audits = await db.all('SELECT action, entity_type, actor_email FROM audit_logs ORDER BY id')
    expect(audits).toEqual([
      { action: 'issue.create', entity_type: 'issue', actor_email: 'ana@example.com' },
      { action: 'issue.create', entity_type: 'issue', actor_email: 'mentor@example.com' }
    ])
  })

  it('allows only admins to triage issues and view all tickets with filters', async () => {
    currentRole = 'user'
    const studentIssue = await callHandler('../pages/api/issues/index', {
      method: 'POST',
      body: { category: 'bug', title: 'Botón bloqueado', description: 'No responde al enviar.' }
    })

    // Non-admins cannot PATCH
    expect((await callHandler('../pages/api/issues/[id]', {
      method: 'PATCH',
      query: { id: String(studentIssue.body.id) },
      body: { status: 'resolved' }
    })).statusCode).toBe(403)

    currentRole = 'mentor'
    expect((await callHandler('../pages/api/issues/[id]', {
      method: 'PATCH',
      query: { id: String(studentIssue.body.id) },
      body: { status: 'resolved' }
    })).statusCode).toBe(403)

    // Admin creates one own issue and lists all vs mine=1
    currentRole = 'admin'
    const adminIssue = await callHandler('../pages/api/issues/index', {
      method: 'POST',
      body: { category: 'improvement', title: 'Atajo teclado', description: 'Abrir buscador con /' }
    })

    const allIssues = await callHandler('../pages/api/issues/index', { method: 'GET' })
    expect(allIssues.statusCode).toBe(200)
    expect(allIssues.body).toHaveLength(2)

    const mineOnly = await callHandler('../pages/api/issues/index', { method: 'GET', query: { mine: '1' } })
    expect(mineOnly.statusCode).toBe(200)
    expect(mineOnly.body.map((item: any) => item.id)).toEqual([adminIssue.body.id])

    // Admin validates empty PATCH body and missing ID
    const emptyPatch = await callHandler('../pages/api/issues/[id]', {
      method: 'PATCH',
      query: { id: String(studentIssue.body.id) },
      body: {}
    })
    expect(emptyPatch.statusCode).toBe(400)

    const missingPatch = await callHandler('../pages/api/issues/[id]', {
      method: 'PATCH',
      query: { id: '9999' },
      body: { status: 'resolved' }
    })
    expect(missingPatch.statusCode).toBe(404)

    // Admin reviews student issue -> persists + writes audit log
    const updated = await callHandler('../pages/api/issues/[id]', {
      method: 'PATCH',
      query: { id: String(studentIssue.body.id) },
      body: { status: 'resolved', admin_note: 'Corregido en el último despliegue' }
    })
    expect(updated.statusCode).toBe(200)
    expect(updated.body).toMatchObject({
      id: studentIssue.body.id,
      status: 'resolved',
      admin_note: 'Corregido en el último despliegue',
      reviewed_by_user_id: 1,
      reviewed_by_email: 'admin@example.com'
    })

    const filteredResolved = await callHandler('../pages/api/issues/index', {
      method: 'GET',
      query: { status: 'resolved', category: 'bug', search: 'bloqueado' }
    })
    expect(filteredResolved.body.map((item: any) => item.id)).toEqual([studentIssue.body.id])

    const updateAudit = await db.get(
      "SELECT action, entity_type, entity_id, details FROM audit_logs WHERE action = 'issue.update'"
    )
    expect(updateAudit).toMatchObject({
      action: 'issue.update',
      entity_type: 'issue',
      entity_id: String(studentIssue.body.id)
    })
    expect(JSON.parse(updateAudit.details)).toMatchObject({
      previous_status: 'open',
      status: 'resolved',
      admin_note: 'Corregido en el último despliegue'
    })
  })
})

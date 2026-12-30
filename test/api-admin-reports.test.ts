import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb, type DatabaseClient } from '../lib/persistence'
import { createRequest, createResponse } from './helpers/api'

type Role = 'admin' | 'mentor' | 'user' | null

let tmpDir: string
let db: DatabaseClient
let currentRole: Role = null
let ids: {
  admin: number
  mentor1: number
  ana: number
  elena: number
  roadmapAws: number
  roadmapDevOps: number
  groupAws: number
  groupDevOps: number
}

function makeRes() {
  const res = createResponse()
  res.send = vi.fn((body: unknown) => {
    res.body = body
    return res
  })
  return res
}

function actorFor(role: Role) {
  if (role === 'admin') return { id: ids.admin, email: 'admin@plexus.es', name: 'Admin Demo', role: 'admin' as const }
  if (role === 'mentor') return { id: ids.mentor1, email: 'mentor1@plexus.es', name: 'Mentor AWS', role: 'mentor' as const }
  if (role === 'user') return { id: ids.ana, email: 'ana@plexus.es', name: 'Ana García', role: 'user' as const }
  return null
}

async function callHandler(modulePath: string, reqOptions: Record<string, any>) {
  const handler = (await import(modulePath)).default
  const res = makeRes()
  await handler(createRequest(reqOptions), res)
  return res
}

describe('admin reports API (/api/admin/reports/*)', () => {
  beforeEach(async () => {
    currentRole = null
    vi.resetModules()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cantera-api-reports-'))
    db = await openSqliteDb(path.join(tmpDir, 'test.db'))

    const admin = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active)
       VALUES ('admin@plexus.es', 'Admin Demo', 'admin', 'x', 1, 1)`
    )).lastID!
    const mentor1 = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active)
       VALUES ('mentor1@plexus.es', 'Mentor AWS', 'mentor', 'x', 0, 1)`
    )).lastID!
    const ana = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active)
       VALUES ('ana@plexus.es', 'Ana García', 'user', 'x', 0, 1)`
    )).lastID!
    const elena = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active)
       VALUES ('elena@plexus.es', 'Elena Ruiz', 'user', 'x', 0, 1)`
    )).lastID!

    const roadmapAws = (await db.run(`INSERT INTO roadmaps (title) VALUES ('AWS Cantera')`)).lastID!
    const roadmapDevOps = (await db.run(`INSERT INTO roadmaps (title) VALUES ('DevOps Junior')`)).lastID!
    const modAws = (await db.run(`INSERT INTO modules (roadmap_id, position, title) VALUES (?, 1, 'IAM')`, [roadmapAws])).lastID!
    const modDevOps = (await db.run(`INSERT INTO modules (roadmap_id, position, title) VALUES (?, 1, 'Docker')`, [roadmapDevOps])).lastID!
    await db.run(`INSERT INTO lessons (module_id, title) VALUES (?, 'Usuarios')`, [modAws])
    await db.run(`INSERT INTO lessons (module_id, title) VALUES (?, 'Contenedores')`, [modDevOps])

    const groupAws = (await db.run(
      `INSERT INTO user_groups (name, scope, created_by_user_id) VALUES ('Grupo AWS', 'admin', ?)`,
      [admin]
    )).lastID!
    const groupDevOps = (await db.run(
      `INSERT INTO user_groups (name, scope, created_by_user_id) VALUES ('Grupo DevOps', 'admin', ?)`,
      [admin]
    )).lastID!

    await db.run(`INSERT INTO user_group_mentors (group_id, mentor_user_id) VALUES (?, ?)`, [groupAws, mentor1])
    await db.run(`INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)`, [groupAws, roadmapAws])
    await db.run(`INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)`, [groupDevOps, roadmapDevOps])
    await db.run(`INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)`, [groupAws, ana])
    await db.run(`INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)`, [groupDevOps, elena])

    await db.run(
      `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, review_status)
       VALUES (?, ?, 'link', '=HYPERLINK("https://evil")', 'pendiente')`,
      [ana, modAws]
    )

    ids = { admin, mentor1, ana, elena, roadmapAws, roadmapDevOps, groupAws, groupDevOps }

    vi.doMock('../lib/persistence', () => ({ openDb: vi.fn(async () => db) }))
    vi.doMock('../lib/http/auth', () => ({
      requireMentorOrAdmin: vi.fn(async (_req: unknown, res: any) => {
        const actor = actorFor(currentRole)
        if (!actor) {
          res.status(401).json({ error: 'Debes iniciar sesión.' })
          return null
        }
        if (actor.role === 'user') {
          res.status(403).json({ error: 'Necesitas permisos de mentor o administrador.' })
          return null
        }
        return actor
      }),
      getMentorScope: vi.fn(async () => ({
        roadmapIds: [ids.roadmapAws],
        studentIds: [ids.ana],
        roadmapIdsByStudent: { [ids.ana]: [ids.roadmapAws] },
        pairRoadmapIds: [ids.roadmapAws]
      }))
    }))
  })

  afterEach(async () => {
    await db.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('enforces authentication, staff role authorization and GET-only methods', async () => {
    for (const route of [
      '../pages/api/admin/reports/options',
      '../pages/api/admin/reports/preview',
      '../pages/api/admin/reports/export'
    ]) {
      const methodRes = await callHandler(route, { method: 'POST' })
      expect(methodRes.statusCode).toBe(405)

      currentRole = null
      const unauthRes = await callHandler(route, { method: 'GET' })
      expect(unauthRes.statusCode).toBe(401)

      currentRole = 'user'
      const forbiddenRes = await callHandler(route, { method: 'GET' })
      expect(forbiddenRes.statusCode).toBe(403)
    }
  })

  it('validates report query parameters and ranges', async () => {
    currentRole = 'admin'

    expect((await callHandler('../pages/api/admin/reports/preview', { query: { type: 'invalid' } })).statusCode).toBe(400)
    expect((await callHandler('../pages/api/admin/reports/export', { query: { format: 'pdf' } })).statusCode).toBe(400)
    expect((await callHandler('../pages/api/admin/reports/preview', { query: { roadmapIds: 'abc' } })).statusCode).toBe(400)
    expect((await callHandler('../pages/api/admin/reports/preview', {
      query: { dateFrom: '2026-12-20', dateTo: '2026-12-10' }
    })).statusCode).toBe(400)
    expect((await callHandler('../pages/api/admin/reports/preview', {
      query: { minProgress: '80', maxProgress: '20' }
    })).statusCode).toBe(400)
  })

  it('returns full options for admin and strictly scoped options for mentors', async () => {
    currentRole = 'admin'
    const adminRes = await callHandler('../pages/api/admin/reports/options', {})
    expect(adminRes.statusCode).toBe(200)
    expect(adminRes.body.scope).toBe('admin')
    expect(adminRes.body.roadmaps.map((r: any) => r.id).sort()).toEqual([ids.roadmapAws, ids.roadmapDevOps].sort())
    expect(adminRes.body.groups.map((g: any) => g.id).sort()).toEqual([ids.groupAws, ids.groupDevOps].sort())

    currentRole = 'mentor'
    const mentorRes = await callHandler('../pages/api/admin/reports/options', {})
    expect(mentorRes.statusCode).toBe(200)
    expect(mentorRes.body.scope).toBe('mentor')
    expect(mentorRes.body.roadmaps.map((r: any) => r.id)).toEqual([ids.roadmapAws])
    expect(mentorRes.body.groups.map((g: any) => g.id)).toEqual([ids.groupAws])
    expect(mentorRes.body.users.map((u: any) => u.id)).toEqual([ids.ana])
  })

  it('paginates preview without creating audit logs and restricts mentors', async () => {
    currentRole = 'admin'
    const previewRes = await callHandler('../pages/api/admin/reports/preview', {
      query: { type: 'roadmap_progress', page: '1', pageSize: '1', columnGroups: 'identity,progress' }
    })
    expect(previewRes.statusCode).toBe(200)
    expect(previewRes.body.total_rows).toBe(2)
    expect(previewRes.body.page).toBe(1)
    expect(previewRes.body.page_size).toBe(1)
    expect(previewRes.body.total_pages).toBe(2)
    expect(previewRes.body.rows).toHaveLength(1)
    expect(previewRes.body.active_column_groups).toEqual(['identity', 'progress'])

    const auditCountAfterPreview = await db.get<{ c: number }>('SELECT COUNT(*) AS c FROM audit_logs')
    expect(Number(auditCountAfterPreview?.c ?? 0)).toBe(0)

    currentRole = 'mentor'
    const mentorPreview = await callHandler('../pages/api/admin/reports/preview', {
      query: { type: 'roadmap_progress' }
    })
    expect(mentorPreview.statusCode).toBe(200)
    expect(mentorPreview.body.total_rows).toBe(1)
    expect(mentorPreview.body.rows[0].user_email).toBe('ana@plexus.es')
  })

  it('exports XLSX, CSV and JSON and records report.export audit entries', async () => {
    currentRole = 'admin'

    const xlsxRes = await callHandler('../pages/api/admin/reports/export', {
      query: { type: 'roadmap_progress', format: 'xlsx', roadmapIds: String(ids.roadmapAws) }
    })
    expect(xlsxRes.statusCode).toBe(200)
    expect(xlsxRes.headers['Content-Type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
    expect(String(xlsxRes.headers['Content-Disposition'])).toMatch(/^attachment; filename="reporte-progreso-roadmaps-\d{4}-\d{2}-\d{2}\.xlsx"$/)
    expect(xlsxRes.headers['X-Report-Total-Rows']).toBe('1')
    expect(Buffer.isBuffer(xlsxRes.body)).toBe(true)
    expect((xlsxRes.body as Buffer).readUInt32LE(0)).toBe(0x04034b50)

    const csvRes = await callHandler('../pages/api/admin/reports/export', {
      query: { type: 'evaluations', format: 'csv', evaluationKind: 'evidences' }
    })
    expect(csvRes.statusCode).toBe(200)
    expect(csvRes.headers['Content-Type']).toBe('text/csv; charset=utf-8')
    expect(String(csvRes.body).startsWith('\uFEFF')).toBe(true)
    expect(String(csvRes.body)).toContain('"\'=HYPERLINK(""https://evil"")"')

    const jsonRes = await callHandler('../pages/api/admin/reports/export', {
      query: { type: 'group_summary', format: 'json' }
    })
    expect(jsonRes.statusCode).toBe(200)
    expect(jsonRes.headers['Content-Type']).toBe('application/json; charset=utf-8')
    expect(JSON.parse(String(jsonRes.body)).total_rows).toBe(2)

    const logs = await db.all<{ action: string; entity_type: string; entity_id: string; details: string }>(
      'SELECT action, entity_type, entity_id, details FROM audit_logs ORDER BY id ASC'
    )
    expect(logs).toHaveLength(3)
    expect(logs.map(l => l.action)).toEqual(['report.export', 'report.export', 'report.export'])
    expect(logs.map(l => l.entity_type)).toEqual(['report', 'report', 'report'])
    expect(logs.map(l => l.entity_id)).toEqual(['roadmap_progress', 'evaluations', 'group_summary'])
    expect(JSON.parse(logs[0].details).format).toBe('xlsx')
  })
})

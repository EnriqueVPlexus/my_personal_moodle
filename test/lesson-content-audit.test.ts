import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import type { DatabaseClient } from '../lib/persistence/database'
import { persistRoadmapImport } from '../lib/domains/content/repositories/importRepository'
import { validateRoadmapImport } from '../lib/domains/content/import'
import { describeLessonContentChange } from '../lib/domains/content/lessonContent'
import { getAuditEventPresentation } from '../lib/domains/audit/presentation'
import { createRequest, createResponse } from './helpers/api'

const admin = { id: 1, email: 'admin@example.com', role: 'admin' as const }

async function freshDb(): Promise<DatabaseClient> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-lesson-audit-'))
  const db = await openSqliteDb(path.join(tmp, 'test.db'))
  await db.run("INSERT INTO roadmaps (title) VALUES ('R')")
  await db.run("INSERT INTO modules (roadmap_id, position, title) VALUES (1, 0, 'M')")
  return db
}

async function setup(db: DatabaseClient) {
  vi.resetModules()
  const writeAuditLog = vi.fn().mockResolvedValue(undefined)
  vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(db) }))
  vi.doMock('../lib/http/auth', () => ({
    requireMentorOrAdmin: vi.fn().mockResolvedValue(admin),
    requireRoadmapManager: vi.fn().mockReturnValue(true),
    getRoadmapReadScope: vi.fn().mockResolvedValue({ user: admin, allRoadmaps: true, roadmapIds: [] })
  }))
  vi.doMock('../lib/http/audit', () => ({ writeAuditLog }))
  const detail = (await import('../pages/api/lessons/[id]')).default
  const index = (await import('../pages/api/lessons/index')).default
  return { writeAuditLog, detail, index }
}

const actions = (spy: ReturnType<typeof vi.fn>) => spy.mock.calls.map(([arg]) => arg.action)
const contentEntry = (spy: ReturnType<typeof vi.fn>) =>
  spy.mock.calls.map(([arg]) => arg).find(arg => arg.action === 'lesson.content_update')

describe('lesson study material audit', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('classifies content changes after trimming', () => {
    expect(describeLessonContentChange(null, '  ')).toBeNull()
    expect(describeLessonContentChange('a', ' a\n')).toBeNull()
    expect(describeLessonContentChange(null, 'abc')).toEqual({ change: 'added', chars_before: 0, chars_after: 3 })
    expect(describeLessonContentChange('abc', 'abcd')).toEqual({ change: 'modified', chars_before: 3, chars_after: 4 })
    expect(describeLessonContentChange('abc', '')).toEqual({ change: 'removed', chars_before: 3, chars_after: 0 })
  })

  it('audits added, modified, removed and unchanged material on PUT', async () => {
    const db = await freshDb()
    await db.run("INSERT INTO lessons (module_id, title, completed) VALUES (1, 'L', 0)")
    const { writeAuditLog, detail } = await setup(db)
    const put = async (body: Record<string, unknown>) => {
      writeAuditLog.mockClear()
      const res = createResponse()
      await detail(createRequest({ method: 'PUT', query: { id: '1' }, body: { title: 'L', ...body } }), res)
      expect(res.statusCode).toBe(200)
    }

    await put({ content: '# Uno' })
    expect(actions(writeAuditLog)).toEqual(['lesson.update', 'lesson.content_update'])
    expect(contentEntry(writeAuditLog).details).toEqual({
      title: 'L', module_id: 1, change: 'added', chars_before: 0, chars_after: 5, previous_content: null
    })

    await put({ content: '# Uno\n\nMás' })
    expect(contentEntry(writeAuditLog).details).toMatchObject({
      change: 'modified', chars_before: 5, chars_after: 10, previous_content: '# Uno'
    })

    await put({ content: '# Uno\n\nMás\n\n' }) // whitespace only
    expect(actions(writeAuditLog)).toEqual(['lesson.update'])

    await put({ description: 'Solo descripción' })
    expect(actions(writeAuditLog)).toEqual(['lesson.update'])
    expect(writeAuditLog.mock.calls[0][0].details).toMatchObject({ description_changed: true })

    await put({ content: '' })
    expect(contentEntry(writeAuditLog).details).toMatchObject({
      change: 'removed', chars_after: 0, previous_content: '# Uno\n\nMás'
    })
    await db.close()
  })

  it('audits material on POST and stores previous content on DELETE', async () => {
    const db = await freshDb()
    const { writeAuditLog, detail, index } = await setup(db)

    const created = createResponse()
    await index(createRequest({ method: 'POST', body: { title: 'N', module_id: 1, content: '# Hola' } }), created)
    expect(created.statusCode).toBe(201)
    expect(actions(writeAuditLog)).toEqual(['lesson.create', 'lesson.content_update'])
    expect(contentEntry(writeAuditLog).details).toMatchObject({ change: 'added', previous_content: null })

    writeAuditLog.mockClear()
    const plain = createResponse()
    await index(createRequest({ method: 'POST', body: { title: 'Sin', module_id: 1 } }), plain)
    expect(actions(writeAuditLog)).toEqual(['lesson.create'])

    writeAuditLog.mockClear()
    const del = createResponse()
    await detail(createRequest({ method: 'DELETE', query: { id: String(created.body.id) } }), del)
    expect(del.statusCode).toBe(204)
    expect(writeAuditLog.mock.calls[0][0]).toMatchObject({
      action: 'lesson.delete',
      details: { title: 'N', chars: 6, previous_content: '# Hola' }
    })
    await db.close()
  })

  it('counts lessons whose material changed on roadmap import update', async () => {
    const db = await freshDb()
    const base = {
      title: 'Plan', description: 'd', duration: '2 semanas', category: 'Cloud', topics: ['AWS'],
      objectives: ['o'], methodology: ['m'], evaluation_weights: { Práctica: '100%' }
    }
    const build = (lessons: Array<Record<string, unknown>>) =>
      validateRoadmapImport({ ...base, modules: [{ position: 0, title: 'Mod', contents: ['x'], lessons }] }).roadmap!
    const created = await persistRoadmapImport(db, build([
      { title: 'A', content: 'uno' }, { title: 'B' }, { title: 'C', content: 'c' }
    ]), 'create')
    expect(created).toMatchObject({ lessons_content_added: 2, lessons_content_modified: 0 })

    const updated = await persistRoadmapImport(db, build([
      { title: 'A', content: 'uno cambiado' },
      { title: 'B', content: 'nuevo' },
      { title: 'C', content: ' c ' },
      { title: 'D', content: 'd' }
    ]), 'update')
    expect(updated).toMatchObject({ lessons_content_added: 2, lessons_content_modified: 1 })
    await db.close()
  })
})

describe('lesson.content_update presentation', () => {
  const log = (details: Record<string, unknown>) =>
    getAuditEventPresentation({
      id: 1, actor_user_id: 1, actor_email: 'a@b.c', action: 'lesson.content_update', entity_type: 'lesson',
      entity_id: '5', details: JSON.stringify(details), ip_address: null, user_agent: null,
      created_at: '2026-01-01T10:00:00.000Z'
    } as any)

  it('summarises each change, hides previous_content and warns on removal', () => {
    const modified = log({ title: 'IAM', module_id: 2, change: 'modified', chars_before: 10, chars_after: 20, previous_content: 'SECRETO' })
    expect(modified.title).toBe('Material de estudio editado')
    expect(modified.summary).toBe('Se modificó el material de estudio de la lección «IAM» (10 → 20 caracteres).')
    expect(modified.tone).toBe('info')
    expect(modified.fields.map(f => f.value)).not.toContain('SECRETO')
    expect(log({ title: 'IAM', change: 'added', chars_before: 0, chars_after: 4 }).summary)
      .toBe('Se añadió el material de estudio de la lección «IAM» (0 → 4 caracteres).')
    const removed = log({ title: 'IAM', change: 'removed', chars_before: 4, chars_after: 0, previous_content: 'x' })
    expect(removed.summary).toBe('Se eliminó el material de estudio de la lección «IAM» (4 → 0 caracteres).')
    expect(removed.tone).toBe('warning')
  })
})

describe('audit list omits previous_content', () => {
  it('replaces it with a marker unless include_previous_content=true', async () => {
    vi.resetModules()
    const rows = [
      { id: 1, action: 'lesson.content_update', details: JSON.stringify({ title: 'L', previous_content: 'texto largo' }) },
      { id: 2, action: 'user.create', details: JSON.stringify({ email: 'x' }) }
    ]
    vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue({}) }))
    vi.doMock('../lib/http/auth', () => ({ requireAdmin: vi.fn().mockResolvedValue(admin) }))
    vi.doMock('../lib/domains/audit', () => ({ createAuditService: () => ({ list: vi.fn().mockResolvedValue(rows) }) }))
    const handler = (await import('../pages/api/audit-logs/index')).default

    const lean = createResponse()
    await handler(createRequest({ method: 'GET' }), lean)
    expect(JSON.parse(lean.body[0].details)).toEqual({ title: 'L', previous_content_omitted: true })
    expect(lean.body[1]).toEqual(rows[1])

    const full = createResponse()
    await handler(createRequest({ method: 'GET', query: { include_previous_content: 'true' } }), full)
    expect(JSON.parse(full.body[0].details).previous_content).toBe('texto largo')
  })
})

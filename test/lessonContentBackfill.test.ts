import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LESSON_CONTENT_MAX_LENGTH } from '../lib/domains/content/lessonContent'
import { openSqliteDb } from '../lib/persistence'
import { backfillLessonContent, type LessonContentSet } from '../lib/persistence/bootstrap/lessonContentBackfill'
import { lessonContentSets } from '../lib/persistence/bootstrap/lessonContent'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []

async function setupDb(): Promise<{ db: DatabaseClient; file: string }> {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-lesson-content-')), 'test.db')
  const db = await openSqliteDb(file)
  clients.push(db)
  await db.exec(`
    INSERT INTO roadmaps (id, title, version) VALUES (1, 'Ruta A', 'v1.0.0'), (2, 'Ruta B', 'v1.0.0');
    INSERT INTO modules (id, roadmap_id, position, title) VALUES (10, 1, 1, 'Linux'), (20, 2, 1, 'Linux');
    INSERT INTO lessons (id, module_id, title, content) VALUES
      (100, 10, 'Shell', NULL),
      (101, 10, 'Permisos', 'Editado por un admin'),
      (102, 10, 'Procesos', '   '),
      (200, 20, 'Shell', NULL);
  `)
  return { db, file }
}

const contentOf = async (db: DatabaseClient) =>
  Object.fromEntries((await db.all<{ id: number; content: string | null }>('SELECT id, content FROM lessons ORDER BY id'))
    .map(row => [row.id, row.content]))

const sets: LessonContentSet[] = [{
  roadmapTitle: ' ruta a ',
  modules: {
    linux: {
      SHELL: '# Shell\n\nBash basics.',
      permisos: 'Material empaquetado',
      Procesos: '## Procesos',
      'No existe': 'ignored'
    },
    'Módulo inexistente': { Shell: 'ignored' }
  }
}, { roadmapTitle: 'Ruta inexistente', modules: { Linux: { Shell: 'ignored' } } }]

afterEach(async () => {
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('lessons.content schema', () => {
  it('adds a nullable content column to lessons in SQLite', async () => {
    const { db } = await setupDb()
    const columns = await db.all<{ name: string; notnull: number }>("PRAGMA table_info('lessons')")
    expect(columns.find(column => column.name === 'content')).toMatchObject({ notnull: 0 })
  })
})

describe('backfillLessonContent', () => {
  it('is a no-op without bundled content', async () => {
    const { db } = await setupDb()
    expect(await backfillLessonContent(db, [])).toBe(0)
    expect(await contentOf(db)).toEqual({ 100: null, 101: 'Editado por un admin', 102: '   ', 200: null })
  })

  it('keeps every bundled lesson text within the API limit', () => {
    const tooLong = lessonContentSets.flatMap(set =>
      Object.entries(set.modules).flatMap(([moduleTitle, lessons]) =>
        Object.entries(lessons)
          .filter(([, markdown]) => markdown.trim().length > LESSON_CONTENT_MAX_LENGTH)
          .map(([lessonTitle]) => `${set.roadmapTitle} / ${moduleTitle} / ${lessonTitle}`)
      )
    )
    expect(tooLong).toEqual([])
  })

  it('fills only NULL or blank content, matching roadmap, module and lesson by title', async () => {
    const { db } = await setupDb()
    expect(await backfillLessonContent(db, sets)).toBe(2)
    expect(await contentOf(db)).toEqual({
      100: '# Shell\n\nBash basics.',
      101: 'Editado por un admin',
      102: '## Procesos',
      200: null
    })
    expect(await db.get('SELECT COUNT(*) AS count FROM lessons')).toEqual({ count: 4 })
  })

  it('is idempotent and never overwrites content edited after a first run', async () => {
    const { db } = await setupDb()
    await backfillLessonContent(db, sets)
    await db.run('UPDATE lessons SET content = ? WHERE id = 100', ['Mi versión'])
    expect(await backfillLessonContent(db, sets)).toBe(0)
    expect((await contentOf(db))[100]).toBe('Mi versión')
  })

  it('refills lessons whose content was cleared (blank counts as empty)', async () => {
    const { db } = await setupDb()
    await backfillLessonContent(db, sets)
    await db.run('UPDATE lessons SET content = NULL WHERE id = 100')
    expect(await backfillLessonContent(db, sets)).toBe(1)
  })

  it('skips bundled content above the API limit without failing startup', async () => {
    const { db } = await setupDb()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(backfillLessonContent(db, [{
      roadmapTitle: 'Ruta A',
      modules: { Linux: { Shell: 'x'.repeat(LESSON_CONTENT_MAX_LENGTH + 1), Procesos: '## Procesos' } }
    }])).resolves.toBe(1)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/too long.*Ruta A \/ Linux \/ Shell/))
    warn.mockRestore()
    const content = await contentOf(db)
    expect(content[100]).toBeNull()
    expect(content[102]).toBe('## Procesos')
  })

  it('is safe when several connections backfill concurrently', async () => {
    const { db, file } = await setupDb()
    const others = await Promise.all([openSqliteDb(file), openSqliteDb(file), openSqliteDb(file)])
    clients.push(...others)
    const filled = await Promise.all([db, ...others].map(client => backfillLessonContent(client, sets)))
    expect(filled.reduce((sum, count) => sum + count, 0)).toBe(2)
    expect((await contentOf(db))[100]).toBe('# Shell\n\nBash basics.')
  })
})

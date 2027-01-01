import { createHash } from 'node:crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import { bundledRoadmaps, ensureBundledRoadmaps, normalizeModuleSeed } from '../lib/persistence/bootstrap/roadmapSeed'
import {
  CRITICAL_MODULE_CONTENT_FIXES as FIXES,
  fixCriticalModuleContent
} from '../lib/persistence/bootstrap/criticalModuleContentFix'
import { QUIZ_FIXES } from '../migrations/0026_module_quizzes_lesson_titles'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []

async function seededDb() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-critical-content-')), 'test.db')
  const db = await openSqliteDb(file)
  clients.push(db)
  await ensureBundledRoadmaps(db)
  return db
}

type Fix = (typeof FIXES)[number]
const moduleId = async (db: DatabaseClient, fix: Fix) => (await db.get<{ id: number }>(
  'SELECT m.id FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id WHERE r.title = ? AND m.title = ?',
  [fix.roadmap, fix.module]
))!.id
const read = async (db: DatabaseClient, fix: Fix) => (await db.get<{ value: string }>(
  `SELECT ${fix.column} AS value FROM modules WHERE id = ?`, [await moduleId(db, fix)]
))!.value
const write = async (db: DatabaseClient, fix: Fix, value: string) =>
  db.run(`UPDATE modules SET ${fix.column} = ? WHERE id = ?`, [value, await moduleId(db, fix)])

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('critical module content fix', () => {
  it('targets exactly what a fresh database is seeded with', async () => {
    const db = await seededDb()
    for (const fix of FIXES) {
      const later = QUIZ_FIXES.find(item =>
        item.roadmap === fix.roadmap && item.module === fix.module && item.column === fix.column)
      expect(await read(db, fix), `${fix.module} ${fix.column}`).toBe(later?.to ?? fix.to)
      // A later migration replaced this value: it has to know it as published.
      if (later) expect(later.from).toContain(createHash('sha256').update(fix.to, 'utf8').digest('hex'))
    }
    expect(await fixCriticalModuleContent(db)).toBe(0)
  })

  it('replaces every old bundled value and is idempotent', async () => {
    const db = await seededDb()
    for (const fix of FIXES) await write(db, fix, fix.from)
    vi.spyOn(console, 'info').mockImplementation(() => { })
    expect(await fixCriticalModuleContent(db)).toBe(FIXES.length)
    for (const fix of FIXES) expect(await read(db, fix)).toBe(fix.to)
    expect(await fixCriticalModuleContent(db)).toBe(0)
  })

  it('keeps a column an admin edited while fixing the others', async () => {
    const db = await seededDb()
    for (const fix of FIXES) await write(db, fix, fix.from)
    await write(db, FIXES[0], `${FIXES[0].from} Nota`)
    vi.spyOn(console, 'info').mockImplementation(() => { })
    expect(await fixCriticalModuleContent(db)).toBe(FIXES.length - 1)
    expect(await read(db, FIXES[0])).toBe(`${FIXES[0].from} Nota`)
  })

  it('ignores the same value in another module', async () => {
    const db = await seededDb()
    const id = await moduleId(db, FIXES[0])
    await write(db, FIXES[0], FIXES[0].from)
    await db.run('UPDATE modules SET title = ? WHERE id = ?', ['Renombrado', id])
    expect(await fixCriticalModuleContent(db)).toBe(0)
  })
})

describe('public evaluation text', () => {
  it('never contains a quiz question or a full-sentence answer in any bundled module', () => {
    const leaks = bundledRoadmaps.flatMap(({ seed }) => seed.modules.flatMap((module, index) => {
      const evaluation = String(normalizeModuleSeed(module, index).evaluation ?? '')
      // Short answers ("Route") may legitimately name a topic of the evaluation.
      return (module.quiz ?? []).filter(item =>
        evaluation.includes(item.question) || (item.answer.length > 20 && evaluation.includes(item.answer))
      ).map(item => `${module.title}: ${item.question}`)
    }))
    expect(leaks).toEqual([])
  })

  it('does not derive the fallback from the quiz', () => {
    const quiz = [{ question: 'Pregunta', answer: 'Respuesta' }]
    expect(normalizeModuleSeed({ title: 'M', quiz }, 0).evaluation).toBe('Evaluación mediante quiz del módulo, revisión de entregables y defensa técnica.')
  })
})

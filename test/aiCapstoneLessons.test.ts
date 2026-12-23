import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import { ensureBundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'
import {
  AI_CAPSTONE_MODULE_TITLE,
  AI_CAPSTONE_NEW_LESSON_TITLES,
  AI_CAPSTONE_OLD_LESSON_TITLES,
  AI_CAPSTONE_ROADMAP_TITLE,
  restructureAiCapstoneLessons
} from '../lib/persistence/bootstrap/aiCapstoneLessons'
import { backfillLessonContent } from '../lib/persistence/bootstrap/lessonContentBackfill'
import { catalogSeeds, deriveModuleLessonTitles, normalizeModuleSeed } from '../lib/persistence/bootstrap/roadmapSeed'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []

async function openDb() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-capstone-')), 'test.db')
  const db = await openSqliteDb(file)
  clients.push(db)
  return db
}

async function capstoneModuleId(db: DatabaseClient) {
  const row = await db.get<{ id: number }>(
    'SELECT m.id FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id WHERE r.title = ? AND m.title = ?',
    [AI_CAPSTONE_ROADMAP_TITLE, AI_CAPSTONE_MODULE_TITLE]
  )
  return row.id
}

const titlesOf = async (db: DatabaseClient, moduleId: number) =>
  (await db.all<{ title: string }>('SELECT title FROM lessons WHERE module_id = ? ORDER BY id', [moduleId])).map(r => r.title)

/** Rewinds a freshly seeded DB to the pre-restructure state (26 fragments). */
async function plantOldFragments(db: DatabaseClient, moduleId: number) {
  await db.run('DELETE FROM lessons WHERE module_id = ?', [moduleId])
  for (const title of AI_CAPSTONE_OLD_LESSON_TITLES) {
    await db.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [moduleId, title])
  }
  await db.run('UPDATE modules SET contents = ? WHERE id = ?', [JSON.stringify(AI_CAPSTONE_OLD_LESSON_TITLES), moduleId])
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('AI roadmap capstone lessons', () => {
  it('seeds exactly the 5 lessons on a fresh database', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const moduleId = await capstoneModuleId(db)
    expect(await titlesOf(db, moduleId)).toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)
  })

  it('the seed derives the same lessons the migration snapshot expects', () => {
    const seed = catalogSeeds.find(item => item.title === AI_CAPSTONE_ROADMAP_TITLE)!
    const index = seed.modules.findIndex(item => item.title === AI_CAPSTONE_MODULE_TITLE)
    const normalized = normalizeModuleSeed(seed.modules[index], index)
    expect(deriveModuleLessonTitles(normalized.contents, normalized.practical_activity, normalized.title))
      .toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)
    // The projects and LinkedIn positioning still feed the practical activity.
    expect(normalized.practical_activity).toEqual(expect.arrayContaining(['AI Incident Copilot', 'Debe incluir: FastAPI']))
    expect(normalized.practical_activity).toEqual(expect.arrayContaining([expect.stringContaining('Headline LinkedIn')]))
  })

  it('replaces the 26 old fragments when nobody has progress, and is idempotent', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const moduleId = await capstoneModuleId(db)
    await plantOldFragments(db, moduleId)
    vi.spyOn(console, 'info').mockImplementation(() => { })

    expect(await restructureAiCapstoneLessons(db)).toBe(1)
    expect(await titlesOf(db, moduleId)).toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)
    const moduleRow = await db.get<{ contents: string }>('SELECT contents FROM modules WHERE id = ?', [moduleId])
    expect(JSON.parse(moduleRow.contents)).toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)

    expect(await restructureAiCapstoneLessons(db)).toBe(0)
    expect(await titlesOf(db, moduleId)).toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)
  })

  it.each([
    ['a completed flag', (db: DatabaseClient, lessonId: number) => db.run('UPDATE lessons SET completed = 1 WHERE id = ?', [lessonId])],
    ['a user_lesson_progress row', async (db: DatabaseClient, lessonId: number) => {
      await db.run("INSERT INTO users (email, password_hash) VALUES ('p@example.com', 'x')")
      const user = await db.get<{ id: number }>("SELECT id FROM users WHERE email = 'p@example.com'")
      await db.run('INSERT INTO user_lesson_progress (user_id, lesson_id) VALUES (?, ?)', [user.id, lessonId])
    }]
  ])('leaves the module untouched when a fragment has %s', async (_label, markProgress) => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const moduleId = await capstoneModuleId(db)
    await plantOldFragments(db, moduleId)
    const first = await db.get<{ id: number }>('SELECT id FROM lessons WHERE module_id = ? ORDER BY id LIMIT 1', [moduleId])
    await markProgress(db, first.id)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })

    expect(await restructureAiCapstoneLessons(db)).toBe(0)
    expect(await titlesOf(db, moduleId)).toEqual(AI_CAPSTONE_OLD_LESSON_TITLES)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('leaves modules whose lessons differ from the old fragments untouched', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const moduleId = await capstoneModuleId(db)
    await plantOldFragments(db, moduleId)
    await db.run("UPDATE lessons SET title = 'Editada' WHERE id = (SELECT MAX(id) FROM lessons WHERE module_id = ?)", [moduleId])
    vi.spyOn(console, 'warn').mockImplementation(() => { })

    expect(await restructureAiCapstoneLessons(db)).toBe(0)
    expect(await titlesOf(db, moduleId)).toContain('Editada')
  })

  it('lets the content backfill fill the new lessons by title', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const moduleId = await capstoneModuleId(db)
    await plantOldFragments(db, moduleId)
    vi.spyOn(console, 'info').mockImplementation(() => { })
    await restructureAiCapstoneLessons(db)

    const filled = await backfillLessonContent(db, [{
      roadmapTitle: AI_CAPSTONE_ROADMAP_TITLE,
      modules: { [AI_CAPSTONE_MODULE_TITLE]: { 'Proyecto: AI Incident Copilot': '# Copilot' } }
    }])
    expect(filled).toBe(1)
  })

  it('is a no-op when the roadmap does not exist', async () => {
    const db = await openDb()
    expect(await restructureAiCapstoneLessons(db)).toBe(0)
  })
})

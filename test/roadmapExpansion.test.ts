import { createHash } from 'node:crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import { buildSeedColumns, bundledRoadmaps, ensureBundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'
import { backfillLessonContent } from '../lib/persistence/bootstrap/lessonContentBackfill'
import { syncBundledSeedMetadata } from '../lib/persistence/bootstrap/seedMetadataSync'
import {
  APPENDED_LESSONS,
  EXPANSION_FIXES,
  NEW_MODULES,
  type NewModule
} from '../migrations/0027_roadmap_expansion_modules'
import before0027 from './fixtures/seed-values-before-0027.json'
import { bundledBefore0027, catalog } from './helpers/roadmapExpansion'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []
const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')
const [compose] = APPENDED_LESSONS
const AWS = 'Roadmap AWS para cantera junior DevOps'
const awsNew = NEW_MODULES.filter(item => item.roadmap === AWS)

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-expansion-'))

async function emptyDb(directory = tempDir()) {
  const db = await openSqliteDb(path.join(directory, 'data', 'dev.db'))
  clients.push(db)
  return db
}

/** A database as a fresh install, or as one installed before 0027, leaves it. */
async function seededDb(bundled = bundledRoadmaps, directory?: string) {
  const db = await emptyDb(directory)
  await ensureBundledRoadmaps(db, bundled)
  await backfillLessonContent(db)
  return db
}

const oldDb = (directory?: string) => seededDb(bundledBefore0027(), directory)

/** What a start of the application does to the catalog of a SQLite database. */
async function start(db: DatabaseClient) {
  const changed = await syncBundledSeedMetadata(db)
  await ensureBundledRoadmaps(db)
  await backfillLessonContent(db)
  return changed
}

const roadmapId = async (db: DatabaseClient, title: string) =>
  (await db.get<{ id: number }>('SELECT id FROM roadmaps WHERE title = ?', [title]))!.id

const moduleId = async (db: DatabaseClient, roadmap: string, title: string) =>
  (await db.get<{ id: number }>('SELECT id FROM modules WHERE roadmap_id = ? AND title = ?', [await roadmapId(db, roadmap), title]))?.id

const titles = async (db: DatabaseClient, roadmap: string) =>
  (await db.all<{ title: string }>(
    'SELECT title FROM modules WHERE roadmap_id = ? ORDER BY COALESCE(position, id), id',
    [await roadmapId(db, roadmap)]
  )).map(row => row.title)

const isNewTitle = (title: string) => NEW_MODULES.some(item => item.columns.title === title)
const newTitle = (item: NewModule) => String(item.columns.title)

const composeLessons = (db: DatabaseClient) =>
  db.all('SELECT id FROM lessons WHERE title = ?', [compose.lesson])

const warnings = () => vi.mocked(console.warn).mock.calls.map(([note]) => String(note))

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => { })
  vi.spyOn(console, 'warn').mockImplementation(() => { })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('roadmap expansion data (0027)', () => {
  const seeds = new Map(bundledRoadmaps.map(({ seed }) => [seed.title, buildSeedColumns(seed)]))

  it('holds exactly what a fresh seed stores, in the place the seed gives it', () => {
    expect(NEW_MODULES).toHaveLength(10)
    for (const item of NEW_MODULES) {
      const modules = seeds.get(item.roadmap)!.modules
      const index = modules.findIndex(module => module.title === item.columns.title)
      const { position: _position, ...columns } = modules[index]
      expect(item.columns, newTitle(item)).toEqual(columns)
      expect(item.after).toBe(modules[index - 1].title)
      expect(item.finalModule).toBe(modules.at(-1)!.title)
    }
    const docker = seeds.get(compose.roadmap)!.modules.find(module => module.title === compose.module)!
    expect(compose.contents.to).toBe(docker.contents)
    expect(JSON.parse(compose.contents.to).at(-1)).toBe(compose.lesson)
  })

  it('takes every column to the current seed and knows what it held before', () => {
    for (const fix of EXPANSION_FIXES) {
      const seed = seeds.get(fix.roadmap)!
      const current = (fix.module
        ? seed.modules.find(module => module.title === fix.module)
        : seed.roadmap) as Record<string, unknown>
      expect(fix.to, `${fix.roadmap} ${fix.column}`).toBe(current[fix.column])
      expect(fix.from).not.toContain(typeof fix.to === 'number' ? fix.to : hash(String(fix.to)))
    }
    for (const old of before0027) {
      if (old.column === 'contents') {
        expect(compose.contents.from).toContain(hash(String(old.value)))
        continue
      }
      const fix = EXPANSION_FIXES.find(item => item.roadmap === old.roadmap && item.column === old.column)!
      if (old.value === fix.to) continue
      expect(fix.from, `${old.roadmap} ${old.column}`).toContain(typeof old.value === 'number' ? old.value : hash(String(old.value)))
    }
  })
})

describe('roadmap expansion sync (SQLite)', () => {
  it('upgrades to the fresh state, lessons and texts included, then writes nothing', async () => {
    const fresh = await catalog(await seededDb())
    const db = await oldDb()
    expect(await catalog(db)).not.toEqual(fresh)

    expect(await start(db)).toBeGreaterThan(0)
    expect(await catalog(db)).toEqual(fresh)
    expect(warnings()).toEqual([])

    for (const item of NEW_MODULES) {
      const lessons = await db.all<{ content: string | null }>(
        'SELECT content FROM lessons WHERE module_id = ?', [await moduleId(db, item.roadmap, newTitle(item))]
      )
      expect(lessons.length, newTitle(item)).toBeGreaterThan(0)
      for (const lesson of lessons) expect(lesson.content?.trim()).toBeTruthy()
    }
    const [added] = await db.all<{ content: string }>('SELECT content FROM lessons WHERE title = ?', [compose.lesson])
    expect(added.content.trim()).toBeTruthy()

    const changes = async () => (await db.get<{ n: number }>('SELECT total_changes() AS n'))!.n
    const before = await changes()
    vi.mocked(console.info).mockClear()
    expect(await start(db)).toBe(0)
    expect(await changes()).toBe(before)
    expect(console.info).not.toHaveBeenCalled()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('writes nothing on the second start of a fresh install', async () => {
    const db = await emptyDb()
    await start(db)
    const before = await catalog(db)
    vi.mocked(console.info).mockClear()

    const changes = async () => (await db.get<{ n: number }>('SELECT total_changes() AS n'))!.n
    const count = await changes()
    expect(await start(db)).toBe(0)
    expect(await changes()).toBe(count)
    expect(await catalog(db)).toEqual(before)
    expect(console.info).not.toHaveBeenCalled()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('upgrades when openDb() boots an existing database', async () => {
    const fresh = await catalog(await seededDb())
    const directory = tempDir()
    const db = await oldDb(directory)
    const originalCwd = process.cwd()

    try {
      process.chdir(directory)
      vi.resetModules()
      const { openDb } = await import('../lib/persistence/openDb')
      clients.push(await openDb())
    } finally {
      process.chdir(originalCwd)
    }

    expect(await catalog(db)).toEqual(fresh)
  })

  it('keeps and reports what an admin edited, and still appends the lesson', async () => {
    const db = await oldDb()
    await db.run('UPDATE roadmaps SET duration = ? WHERE title = ?', ['Mi ritmo', AWS])
    await db.run('UPDATE roadmaps SET methodology = ? WHERE title = ?', ['["Own"]', 'Roadmap IA para SRE/DevOps - Versión 2.0'])
    const docker = await moduleId(db, compose.roadmap, compose.module)
    await db.run('UPDATE modules SET contents = ? WHERE id = ?', ['["Own"]', docker])

    await start(db)

    expect(await db.get('SELECT duration, duration_weeks_min, duration_weeks_max FROM roadmaps WHERE title = ?', [AWS]))
      .toEqual({ duration: 'Mi ritmo', duration_weeks_min: 12, duration_weeks_max: 13 })
    expect(await db.get('SELECT methodology FROM roadmaps WHERE title = ?', ['Roadmap IA para SRE/DevOps - Versión 2.0']))
      .toEqual({ methodology: '["Own"]' })
    expect(await db.get('SELECT contents FROM modules WHERE id = ?', [docker])).toEqual({ contents: '["Own"]' })
    expect(await composeLessons(db)).toHaveLength(1)
    expect(warnings()).toContainEqual(expect.stringContaining('contents was edited: kept'))
    expect(warnings()).toContainEqual(expect.stringContaining('methodology was edited: kept'))
    expect(warnings()).toContainEqual(expect.stringContaining('duration was edited: kept'))
  })

  it.each([
    ['reversed', 'UPDATE modules SET position = 100 - position WHERE roadmap_id = ?'],
    ['all NULL', 'UPDATE modules SET position = NULL WHERE roadmap_id = ?'],
    ['partly NULL', 'UPDATE modules SET position = NULL WHERE roadmap_id = ? AND position % 2 = 0'],
    ['all equal', 'UPDATE modules SET position = 0 WHERE roadmap_id = ?'],
    ['with gaps', 'UPDATE modules SET position = position * 10 WHERE roadmap_id = ?']
  ])('keeps the order of the existing modules when positions are %s', async (_case, statement) => {
    const db = await oldDb()
    await db.run(statement, [await roadmapId(db, AWS)])
    const before = await titles(db, AWS)

    await start(db)

    const after = await titles(db, AWS)
    expect(after.filter(title => !isNewTitle(title))).toEqual(before)
    for (const item of awsNew) expect(after[after.indexOf(newTitle(item)) - 1]).toBe(item.after)
  })

  const renameModule = async (db: DatabaseClient, title: string, to = `Own ${title}`) =>
    db.run('UPDATE modules SET title = ? WHERE id = ?', [to, await moduleId(db, AWS, title)])

  it('places a module before the final project when the one it follows is gone', async () => {
    const db = await oldDb()
    const [first] = awsNew
    await renameModule(db, first.after)

    await start(db)

    const after = await titles(db, AWS)
    // The second new module follows the first one wherever that landed.
    expect(after.slice(-3)).toEqual([newTitle(awsNew[0]), newTitle(awsNew[1]), first.finalModule])
  })

  it.each([
    ['capstone level', false],
    ['nothing to go by', true]
  ])('finds the place of a module by %s when the final project was renamed', async (_case, noLevel) => {
    const db = await oldDb()
    const last = awsNew.at(-1)!
    await renameModule(db, last.after)
    await renameModule(db, last.finalModule)
    if (noLevel) await db.run('UPDATE modules SET level = NULL WHERE roadmap_id = ?', [await roadmapId(db, AWS)])

    await start(db)

    const after = await titles(db, AWS)
    expect(after.indexOf(newTitle(last))).toBe(noLevel ? after.length - 1 : after.length - 2)
  })

  it.each([
    ['renamed', 'UPDATE roadmaps SET title = \'Own\' WHERE id = ?'],
    ['deleted', 'DELETE FROM roadmaps WHERE id = ?']
  ])('leaves a %s roadmap alone', async (_case, statement) => {
    const db = await oldDb()
    await db.run(statement, [await roadmapId(db, AWS)])
    const aws = async () => (await catalog(db)).find(roadmap => roadmap.title === 'Own')
    const before = await aws()

    await start(db)
    await start(db)

    expect(await aws()).toEqual(before)
    for (const item of awsNew) {
      expect(await db.all('SELECT id FROM modules WHERE title = ?', [newTitle(item)])).toEqual([])
    }
  })

  it('does not add a lesson to a renamed module', async () => {
    const db = await oldDb()
    const docker = await moduleId(db, compose.roadmap, compose.module)
    await db.run('UPDATE modules SET title = ? WHERE id = ?', ['Own', docker])

    await start(db)

    expect(await composeLessons(db)).toEqual([])
  })

  it.each([
    ['a fresh install', () => emptyDb().then(async db => { await start(db); return db })],
    ['an upgraded database', () => oldDb().then(async db => { await start(db); return db })],
    // Nothing else ran between the seed and the edit.
    ['a database that was only seeded', () => seededDb()]
  ])('does not insert again what an admin deleted or renamed in %s', async (_case, create) => {
    const db = await create()
    const [deleted, renamed] = awsNew
    await db.run('DELETE FROM modules WHERE id = ?', [await moduleId(db, AWS, newTitle(deleted))])
    await renameModule(db, newTitle(renamed))
    await db.run('DELETE FROM lessons WHERE title = ?', [compose.lesson])
    const before = await catalog(db)

    expect(await start(db)).toBe(0)
    expect(await start(db)).toBe(0)

    expect(await catalog(db)).toEqual(before)
  })

  it('inserts a missing module when nothing else is pending', async () => {
    const db = await seededDb()
    const fresh = await catalog(db)
    await db.run('DELETE FROM modules WHERE id = ?', [await moduleId(db, AWS, newTitle(awsNew[0]))])
    await db.run('DELETE FROM seed_item_ledger')

    expect(await start(db)).toBeGreaterThan(0)

    expect(await catalog(db)).toEqual(fresh)
  })

  it('duplicates neither a module nor a lesson that the ledger does not know', async () => {
    const db = await seededDb()
    const fresh = await catalog(db)
    await db.run('DELETE FROM seed_item_ledger')

    expect(await start(db)).toBe(0)

    expect(await catalog(db)).toEqual(fresh)
  })

  it('places a DevOps module before a final project that is not capstone level', async () => {
    const db = await oldDb()
    const item = NEW_MODULES.find(entry => entry.roadmap === compose.roadmap)!
    await db.run('UPDATE modules SET title = ? WHERE id = ?', ['Own', await moduleId(db, item.roadmap, item.after)])

    await start(db)

    const after = await titles(db, item.roadmap)
    expect(after[after.indexOf(newTitle(item)) + 1]).toBe(item.finalModule)
  })

  it('adds no single lesson to a module that has none', async () => {
    const db = await oldDb()
    const docker = await moduleId(db, compose.roadmap, compose.module)
    await db.run('DELETE FROM lessons WHERE module_id = ?', [docker])

    await start(db)

    expect(await db.all('SELECT id FROM lessons WHERE module_id = ?', [docker])).toEqual([])
    expect(await db.get('SELECT contents FROM modules WHERE id = ?', [docker])).toEqual({ contents: compose.contents.to })
  })

  it('changes only the first of two roadmaps with one title', async () => {
    const db = await oldDb()
    const copyId = (await db.run('INSERT INTO roadmaps (title) VALUES (?)', [AWS.toUpperCase()])).lastID
    await db.run('INSERT INTO modules (roadmap_id, title) VALUES (?, ?)', [copyId, awsNew[0].after])

    await start(db)

    // The earlier column syncs fill every roadmap with the title; 0027 adds only to one.
    expect(await db.all('SELECT title FROM modules WHERE roadmap_id = ?', [copyId])).toEqual([{ title: awsNew[0].after }])
    expect(await titles(db, AWS)).toContain(newTitle(awsNew[0]))
    expect(await db.all('SELECT id FROM lessons WHERE content IS NULL')).toEqual([])
  })

  it.each([
    ['before the upgrade', oldDb],
    ['after a fresh install', () => seededDb()]
  ])('adds nothing to a roadmap created with the title of one deleted %s', async (_case, create) => {
    const db = await create()
    await db.run('DELETE FROM roadmaps WHERE title = ?', [AWS])
    await start(db)
    await db.run('INSERT INTO roadmaps (title) VALUES (?)', [AWS])

    await start(db)

    expect(await db.all('SELECT id FROM modules WHERE roadmap_id = ?', [await roadmapId(db, AWS)])).toEqual([])
  })

  it('touches no user, progress or access row', async () => {
    const db = await oldDb()
    const userId = (await db.run(`INSERT INTO users (email, password_hash) VALUES ('s@example.com', 'x')`)).lastID
    const aws = await roadmapId(db, AWS)
    const ec2 = await moduleId(db, AWS, 'Amazon EC2')
    const lesson = (await db.get<{ id: number }>('SELECT id FROM lessons WHERE module_id = ? ORDER BY id', [ec2]))!.id
    await db.run('INSERT INTO user_roadmap_access (user_id, roadmap_id) VALUES (?, ?)', [userId, aws])
    await db.run('INSERT INTO user_lesson_progress (user_id, lesson_id, time_spent_seconds) VALUES (?, ?, 60)', [userId, lesson])
    await db.run('INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id) VALUES (?, ?, ?)', [userId, aws, ec2])
    await db.run('INSERT INTO user_quiz_attempts (user_id, roadmap_id, module_id, score, max_score) VALUES (?, ?, ?, 1, 1)', [userId, aws, ec2])
    const learner = () => Promise.all(
      ['users', 'user_roadmap_access', 'user_lesson_progress', 'user_roadmap_progress', 'user_quiz_attempts']
        .map(table => db.all(`SELECT * FROM ${table}`))
    )
    const before = await learner()

    await start(db)

    expect(await learner()).toEqual(before)
    expect(await moduleId(db, AWS, 'Amazon EC2')).toBe(ec2)
  })
})

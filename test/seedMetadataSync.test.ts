import { createHash } from 'node:crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import { bundledRoadmaps, buildSeedColumns, ensureBundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'
import { backfillLessonContent } from '../lib/persistence/bootstrap/lessonContentBackfill'
import { CRITICAL_MODULE_CONTENT_FIXES } from '../lib/persistence/bootstrap/criticalModuleContentFix'
import { syncBundledSeedMetadata } from '../lib/persistence/bootstrap/seedMetadataSync'
import { normalizeMetadataKey } from '../lib/domains/content/metadata'
import {
  COLUMN_FIXES,
  LESSON_RENAMES,
  ROADMAP_TAXONOMY,
  type ColumnFix
} from '../migrations/0023_seed_metadata_sync'
import { FOLLOW_UP_FIXES } from '../migrations/0024_seed_metadata_follow_up'
import { SEED_FIXES } from '../migrations/0025_seed_levels_durations_links'
import { previousValue } from './seedFollowUpPrevious'
import before0025 from './fixtures/seed-values-before-0025.json'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []
const hash = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

async function emptyDb() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-seed-sync-')), 'test.db')
  const db = await openSqliteDb(file)
  clients.push(db)
  return db
}

async function seededDb() {
  const db = await emptyDb()
  await ensureBundledRoadmaps(db)
  await backfillLessonContent(db)
  return db
}

const roadmapId = async (db: DatabaseClient, title: string) =>
  (await db.get<{ id: number }>('SELECT id FROM roadmaps WHERE title = ?', [title]))!.id

async function target(db: DatabaseClient, fix: Pick<ColumnFix, 'roadmap' | 'module'>) {
  const id = await roadmapId(db, fix.roadmap)
  if (!fix.module) return { table: 'roadmaps', id }
  const row = await db.get<{ id: number }>('SELECT id FROM modules WHERE roadmap_id = ? AND title = ?', [id, fix.module])
  return { table: 'modules', id: row!.id }
}

const write = async (db: DatabaseClient, fix: Pick<ColumnFix, 'roadmap' | 'module' | 'column'>, value: unknown) => {
  const { table, id } = await target(db, fix)
  await db.run(`UPDATE ${table} SET ${fix.column} = ? WHERE id = ?`, [value, id])
}

/** Everything the sync may touch, comparable between two databases. */
const snapshot = async (db: DatabaseClient) => ({
  roadmaps: await db.all('SELECT id, title, description, duration, objectives, methodology, evaluation_weights, duration_weeks_min, duration_weeks_max, category_id FROM roadmaps ORDER BY id'),
  modules: await db.all('SELECT * FROM modules ORDER BY id'),
  lessons: await db.all('SELECT id, module_id, title, content FROM lessons ORDER BY id'),
  topics: await db.all('SELECT rt.roadmap_id, t.key, t.label FROM roadmap_topics rt JOIN topics t ON t.id = rt.topic_id ORDER BY rt.roadmap_id, t.key')
})

async function renameLessonBack(db: DatabaseClient, rename: (typeof LESSON_RENAMES)[number]) {
  const { id } = await target(db, rename)
  const { contents } = (await db.get<{ contents: string }>('SELECT contents FROM modules WHERE id = ?', [id]))!
  await db.run('UPDATE modules SET contents = ? WHERE id = ?', [contents.replace(rename.to, rename.from), id])
  await db.run('UPDATE lessons SET title = ? WHERE module_id = ? AND title = ?', [rename.from, id, rename.to])
}

const lessonId = async (db: DatabaseClient, rename: (typeof LESSON_RENAMES)[number], title: string) => {
  const { id } = await target(db, rename)
  return (await db.get<{ id: number }>('SELECT id FROM lessons WHERE module_id = ? AND title = ?', [id, title]))?.id
}

/** Brings a fresh database back to an older state, using values really published before. */
async function degrade(db: DatabaseClient) {
  for (const fix of COLUMN_FIXES) {
    if (fix.to === null || fix.to === '[]') continue
    const oldNumber = fix.from.find(value => typeof value === 'number')
    await write(db, fix, oldNumber ?? null)
  }
  for (const fix of CRITICAL_MODULE_CONTENT_FIXES) await write(db, fix, fix.from)
  await db.run('UPDATE roadmaps SET category_id = NULL')
  await db.run('DELETE FROM roadmap_topics')
  for (const rename of LESSON_RENAMES) await renameLessonBack(db, rename)
}

beforeEach(() => {
  vi.spyOn(console, 'info').mockImplementation(() => { })
  vi.spyOn(console, 'warn').mockImplementation(() => { })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('seed metadata sync data', () => {
  const columns = new Map(bundledRoadmaps.flatMap(({ seed }) => {
    const built = buildSeedColumns(seed)
    return [
      [JSON.stringify([seed.title, null]), built.roadmap as Record<string, unknown>] as const,
      ...built.modules.map(module => [JSON.stringify([seed.title, module.title]), module as Record<string, unknown>] as const)
    ]
  }))

  const sameColumn = (a: Pick<ColumnFix, 'roadmap' | 'module' | 'column'>, b: Pick<ColumnFix, 'roadmap' | 'module' | 'column'>) =>
    a.roadmap === b.roadmap && a.module === b.module && a.column === b.column

  it('keeps 0023 as it was applied', () => {
    expect(hash(JSON.stringify([ROADMAP_TAXONOMY, LESSON_RENAMES, COLUMN_FIXES])))
      .toBe('6c8426dcf50ed4f83924f409097a145b2db1e92c471ab8cc5ca20d661d620791')
  })

  it('chains 0023, 0024 and 0025 to the current seed output, never listed as an old value', () => {
    const chain = [...COLUMN_FIXES, ...FOLLOW_UP_FIXES, ...SEED_FIXES] as ColumnFix[]
    for (const [index, fix] of chain.entries()) {
      // Only the last owner of a column has to match the seed.
      if (chain.slice(index + 1).some(later => sameColumn(fix, later))) continue
      const label = `${fix.roadmap} / ${fix.module} / ${fix.column}`
      const current = columns.get(JSON.stringify([fix.roadmap, fix.module ?? null]))![fix.column]
      expect(fix.to, label).toBe(current ?? null)
      if (fix.to === null) continue
      expect(fix.from, label).not.toContain(typeof fix.to === 'number' ? fix.to : hash(fix.to))
    }
  })

  it('knows in 0025 what each column held before it', () => {
    expect(before0025).toHaveLength(SEED_FIXES.length)
    for (const old of before0025) {
      const fix = SEED_FIXES.find(item => sameColumn(item, old))!
      const label = `${old.module ?? old.roadmap} ${old.column}`
      if (old.value === null || old.value === fix.to) continue
      expect(fix.from, label).toContain(typeof old.value === 'number' ? old.value : hash(old.value))
    }
  })

  it('knows in 0025 the values the earlier migrations write', () => {
    for (const fix of SEED_FIXES) {
      for (const earlier of [...COLUMN_FIXES, ...FOLLOW_UP_FIXES].filter(item => sameColumn(fix, item))) {
        if (earlier.to === null || earlier.to === fix.to) continue
        expect(fix.from).toContain(typeof earlier.to === 'number' ? earlier.to : hash(earlier.to))
      }
    }
  })

  it('knows in 0024 the value each column held after 0023', () => {
    for (const later of FOLLOW_UP_FIXES) {
      const label = `${later.module} ${later.column}`
      expect(later.from, label).toContain(hash(previousValue(later)))
      for (const earlier of COLUMN_FIXES.filter(fix => sameColumn(fix, later))) {
        expect(later.from, label).toEqual(expect.arrayContaining(earlier.from as string[]))
      }
    }
  })

  it('knows the old values replaced by migration 0022', () => {
    for (const old of CRITICAL_MODULE_CONTENT_FIXES) {
      const fix = COLUMN_FIXES.find(item => item.roadmap === old.roadmap && item.module === old.module && item.column === old.column)
      expect(fix?.from, `${old.module} ${old.column}`).toContain(hash(old.from))
    }
  })

  it('has the taxonomy of every bundled roadmap, as a fresh seed stores it', async () => {
    const db = await seededDb()
    expect(ROADMAP_TAXONOMY.map(item => item.roadmap)).toEqual(bundledRoadmaps.map(({ seed }) => seed.title))
    for (const { roadmap, category, topics } of ROADMAP_TAXONOMY) {
      const id = await roadmapId(db, roadmap)
      expect(await db.get('SELECT c.key, c.label FROM roadmaps r JOIN roadmap_categories c ON c.id = r.category_id WHERE r.id = ?', [id])).toEqual(category)
      expect(await db.all('SELECT t.key, t.label FROM roadmap_topics rt JOIN topics t ON t.id = rt.topic_id WHERE rt.roadmap_id = ? ORDER BY t.id', [id]))
        .toEqual(expect.arrayContaining(topics))
      for (const entry of [category, ...topics]) expect(entry.key).toBe(normalizeMetadataKey(entry.label))
    }
  })

  it('renames to titles the seeds use', () => {
    for (const rename of LESSON_RENAMES) {
      const contents = String(columns.get(JSON.stringify([rename.roadmap, rename.module]))!.contents)
      expect(JSON.parse(contents)).toContain(rename.to)
      expect(JSON.parse(contents)).not.toContain(rename.from)
    }
  })
})

describe('seed metadata sync (SQLite)', () => {
  const writeBefore0025 = async (db: DatabaseClient) => {
    for (const old of before0025) await write(db, old, old.value)
  }

  it('upgrades a database seeded before 0025 to the fresh state, then stays quiet', async () => {
    const db = await seededDb()
    const fresh = await snapshot(db)
    await writeBefore0025(db)

    expect(await syncBundledSeedMetadata(db)).toBeGreaterThan(0)
    expect(await snapshot(db)).toEqual(fresh)
    vi.mocked(console.info).mockClear()
    expect(await syncBundledSeedMetadata(db)).toBe(0)
    expect(console.info).not.toHaveBeenCalled()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('fills blank columns of 0025', async () => {
    const db = await seededDb()
    const fresh = await snapshot(db)
    for (const old of before0025) await write(db, old, null)

    await syncBundledSeedMetadata(db)

    expect(await snapshot(db)).toEqual(fresh)
    expect(await syncBundledSeedMetadata(db)).toBe(0)
  })

  it('keeps admin edits in the columns of 0025 and reports each one once per start', async () => {
    const db = await seededDb()
    await writeBefore0025(db)
    for (const old of before0025) await write(db, old, old.column.startsWith('duration_weeks') ? 99 : 'Own')

    for (const start of [1, 2]) {
      vi.mocked(console.warn).mockClear()
      expect(await syncBundledSeedMetadata(db), `start ${start}`).toBe(0)
      const notes = vi.mocked(console.warn).mock.calls.map(([note]) => String(note))
      expect(notes).toHaveLength(before0025.length)
      expect(new Set(notes).size).toBe(notes.length)
    }
    for (const old of before0025) {
      const { table, id } = await target(db, old)
      const row = await db.get<Record<string, unknown>>(`SELECT ${old.column} AS value FROM ${table} WHERE id = ?`, [id])
      expect(String(row!.value)).toBe(old.column.startsWith('duration_weeks') ? '99' : 'Own')
    }
  })

  it('does nothing on an empty or a fresh database', async () => {
    const empty = await emptyDb()
    expect(await syncBundledSeedMetadata(empty)).toBe(0)
    expect(await empty.all('SELECT * FROM roadmaps')).toEqual([])

    const fresh = await seededDb()
    const before = await snapshot(fresh)
    expect(await syncBundledSeedMetadata(fresh)).toBe(0)
    expect(await snapshot(fresh)).toEqual(before)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('upgrades an old database to the fresh state, once', async () => {
    const db = await seededDb()
    const fresh = await snapshot(db)
    await degrade(db)

    expect(await syncBundledSeedMetadata(db)).toBeGreaterThan(0)
    expect(await snapshot(db)).toEqual(fresh)
    expect(await syncBundledSeedMetadata(db)).toBe(0)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('upgrades a database already synced by 0023, then stays quiet on every start', async () => {
    const db = await seededDb()
    const fresh = await snapshot(db)
    for (const later of FOLLOW_UP_FIXES) await write(db, later, previousValue(later))

    // 0025 changed the AI capstone activity again: 0024 writes it and 0025 rewrites it.
    const rewritten = FOLLOW_UP_FIXES.filter(fix => SEED_FIXES.some(later => later.module === fix.module && later.column === fix.column))
    expect(await syncBundledSeedMetadata(db)).toBe(FOLLOW_UP_FIXES.length + rewritten.length)
    expect(await snapshot(db)).toEqual(fresh)
    vi.mocked(console.info).mockClear()
    expect(await syncBundledSeedMetadata(db)).toBe(0)
    expect(await syncBundledSeedMetadata(db)).toBe(0)
    expect(await snapshot(db)).toEqual(fresh)
    expect(console.info).not.toHaveBeenCalled()
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('fills blank columns of 0024 in a single start', async () => {
    const db = await seededDb()
    const fresh = await snapshot(db)
    for (const later of FOLLOW_UP_FIXES) await write(db, later, null)

    await syncBundledSeedMetadata(db)

    expect(await snapshot(db)).toEqual(fresh)
    expect(await syncBundledSeedMetadata(db)).toBe(0)
  })

  it('keeps an admin edit in a column of 0024', async () => {
    const db = await seededDb()
    for (const later of FOLLOW_UP_FIXES) await write(db, later, '["Own"]')
    const edited = await snapshot(db)

    expect(await syncBundledSeedMetadata(db)).toBe(0)
    expect(await snapshot(db)).toEqual(edited)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('deliverable_evidence was edited'))
  })

  it('renames the lessons keeping ids and progress, and backfill finds them', async () => {
    const db = await seededDb()
    const userId = (await db.run(`INSERT INTO users (email, password_hash) VALUES ('s@example.com', 'x')`)).lastID
    const ids: number[] = []
    for (const rename of LESSON_RENAMES) {
      const id = (await lessonId(db, rename, rename.to))!
      ids.push(id)
      await renameLessonBack(db, rename)
      await db.run('UPDATE lessons SET content = NULL WHERE id = ?', [id])
      await db.run('INSERT INTO user_lesson_progress (user_id, lesson_id, time_spent_seconds) VALUES (?, ?, 60)', [userId, id])
    }

    await syncBundledSeedMetadata(db)
    await backfillLessonContent(db)

    for (const [index, rename] of LESSON_RENAMES.entries()) {
      expect(await lessonId(db, rename, rename.to)).toBe(ids[index])
      expect(await lessonId(db, rename, rename.from)).toBeUndefined()
      const lesson = await db.get<{ content: string | null }>('SELECT content FROM lessons WHERE id = ?', [ids[index]])
      expect(lesson!.content).toBeTruthy()
    }
    expect(await db.all('SELECT lesson_id FROM user_lesson_progress ORDER BY lesson_id'))
      .toEqual([...ids].sort((a, b) => a - b).map(lesson_id => ({ lesson_id })))
  })

  it('replaces the week sum that earlier versions computed for the AI roadmap', async () => {
    const db = await seededDb()
    const fresh = await snapshot(db)
    // Seeded before the week columns existed: the schema upgrade stored the module sum.
    await db.run(
      'UPDATE roadmaps SET duration = NULL, duration_weeks_min = 43, duration_weeks_max = 43 WHERE title = ?',
      ['Roadmap IA para SRE/DevOps - Versión 2.0']
    )

    await syncBundledSeedMetadata(db)

    expect(await snapshot(db)).toEqual(fresh)
    expect(console.warn).not.toHaveBeenCalled()
  })

  it('matches titles ignoring case and padding, and fills blank values', async () => {
    const db = await seededDb()
    const fix = COLUMN_FIXES.find(item => item.column === 'level')!
    const { id } = await target(db, fix)
    const roadmap = await roadmapId(db, fix.roadmap)
    await db.run('UPDATE roadmaps SET title = ? WHERE id = ?', [`  ${fix.roadmap.toUpperCase()} `, roadmap])
    await db.run('UPDATE modules SET title = ?, level = ? WHERE id = ?', [` ${fix.module!.toUpperCase()}  `, '  ', id])

    expect(await syncBundledSeedMetadata(db)).toBe(1)
    expect(await db.get('SELECT level FROM modules WHERE id = ?', [id])).toEqual({ level: fix.to })
  })

  it('runs when openDb() boots an existing SQLite database', async () => {
    const originalCwd = process.cwd()
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-seed-sync-boot-'))
    const db = await openSqliteDb(path.join(tmp, 'data', 'dev.db'))
    clients.push(db)
    await ensureBundledRoadmaps(db)
    const fix = COLUMN_FIXES.find(item => item.column === 'level')!
    await write(db, fix, null)

    try {
      process.chdir(tmp)
      vi.resetModules()
      const { openDb } = await import('../lib/persistence/openDb')
      clients.push(await openDb())
    } finally {
      process.chdir(originalCwd)
    }

    const { id } = await target(db, fix)
    expect(await db.get('SELECT level FROM modules WHERE id = ?', [id])).toEqual({ level: fix.to })
  })

  it('keeps and reports what an admin edited', async () => {
    const db = await seededDb()
    const quiz = CRITICAL_MODULE_CONTENT_FIXES.find(fix => fix.column === 'quiz_bank')!
    const level = COLUMN_FIXES.find(fix => fix.column === 'level')!
    await write(db, quiz, '[{"question":"Own"}]')
    await write(db, level, 'capstone')
    const [first] = ROADMAP_TAXONOMY
    const id = await roadmapId(db, first.roadmap)
    const own = (await db.run(`INSERT INTO roadmap_categories (key, label) VALUES ('own', 'Own')`)).lastID
    await db.run('UPDATE roadmaps SET category_id = ? WHERE id = ?', [own, id])
    await db.run('DELETE FROM roadmap_topics WHERE roadmap_id = ?', [id])
    const topic = (await db.run(`INSERT INTO topics (key, label) VALUES ('own', 'Own')`)).lastID
    await db.run('INSERT INTO roadmap_topics (roadmap_id, topic_id) VALUES (?, ?)', [id, topic])
    const edited = await snapshot(db)

    expect(await syncBundledSeedMetadata(db)).toBe(0)
    expect(await snapshot(db)).toEqual(edited)
    expect(console.warn).toHaveBeenCalledTimes(2)
  })

  it.each(['duration', 'duration_weeks_min', 'duration_weeks_max'])(
    'keeps the whole duration when an admin edited %s',
    async (column) => {
      const db = await seededDb()
      const old = COLUMN_FIXES.find(fix => fix.column === 'duration_weeks_min' && typeof fix.from[0] === 'number')!
      const unit = ['duration', 'duration_weeks_min', 'duration_weeks_max'].map(name => ({ ...old, column: name }))
      await write(db, unit[1], old.from[0])
      await write(db, unit.find(fix => fix.column === column)!, column === 'duration' ? 'Mi ritmo' : 99)
      const edited = await snapshot(db)

      expect(await syncBundledSeedMetadata(db)).toBe(0)
      expect(await snapshot(db)).toEqual(edited)
    }
  )

  it.each([
    ['the new title already exists', async (db: DatabaseClient, moduleId: number, to: string) => {
      await db.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [moduleId, to])
    }],
    ['the old lesson is repeated', async (db: DatabaseClient, moduleId: number, _to: string, from: string) => {
      await db.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [moduleId, from])
    }],
    ['the old lesson is missing', async (db: DatabaseClient, moduleId: number, _to: string, from: string) => {
      await db.run('DELETE FROM lessons WHERE module_id = ? AND title = ?', [moduleId, from])
    }]
  ])('does not rename when %s', async (_case, arrange) => {
    const db = await seededDb()
    const [rename] = LESSON_RENAMES
    await renameLessonBack(db, rename)
    await arrange(db, (await target(db, rename)).id, rename.to, rename.from)
    const before = await snapshot(db)

    expect(await syncBundledSeedMetadata(db)).toBe(0)
    expect(await snapshot(db)).toEqual(before)
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('not renamed'))
  })
})

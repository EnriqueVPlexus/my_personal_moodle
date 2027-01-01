import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promises as fs } from 'node:fs'
import { Pool } from 'pg'
import { Kysely, PostgresDialect } from 'kysely'
import { FileMigrationProvider, Migrator } from 'kysely/migration'
import { PostgresDb } from '../../lib/persistence/postgresDb'
import { bundledRoadmaps, ensureBundledRoadmaps } from '../../lib/persistence/bootstrap/roadmapSeed'
import { backfillLessonContent } from '../../lib/persistence/bootstrap/lessonContentBackfill'
import { APPENDED_LESSONS, NEW_MODULES, up } from '../../migrations/0027_roadmap_expansion_modules'
import { bundledBefore0027, catalog } from '../helpers/roadmapExpansion'

/**
 * Migration 0027 against a real Postgres, in throwaway databases: a database at
 * 0026 holding the previous catalog, upgraded and then started as the
 * application starts it, against a fresh one. Needs a local Postgres
 * (docker-compose.test.yml); skipped otherwise.
 */
const BASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const isLocalHost = Boolean(BASE_URL && /^postgres(ql)?:\/\/[^/]*@?(localhost|127\.0\.0\.1)[:/]/.test(BASE_URL))
const describeIfPostgres = isLocalHost ? describe : describe.skip
const MIGRATION_FOLDER = path.join(__dirname, '..', '..', 'migrations')

const AWS = 'Roadmap AWS para cantera junior DevOps'
const [compose] = APPENDED_LESSONS
const awsNew = NEW_MODULES.filter(item => item.roadmap === AWS)
const isNewTitle = (title: string) => NEW_MODULES.some(item => item.columns.title === title)

describeIfPostgres('migration 0027: roadmap expansion (real postgres, throwaway databases)', () => {
  const databases: Array<{ name: string; db: PostgresDb; kysely: Kysely<any> }> = []
  let adminPool: Pool

  /** A new database migrated up to `target`, as `scripts/migrate.ts` does. */
  async function database(target: string, bundled = bundledRoadmaps) {
    const name = `expansion_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    await adminPool.query(`CREATE DATABASE "${name}"`)
    const url = new URL(BASE_URL as string)
    url.pathname = `/${name}`
    const kysely = new Kysely<any>({ dialect: new PostgresDialect({ pool: new Pool({ connectionString: url.toString(), max: 2 }) }) })
    const db = new PostgresDb(url.toString())
    databases.push({ name, db, kysely })
    const migrate = async (to: string) => {
      const { error, results } = await new Migrator({
        db: kysely,
        provider: new FileMigrationProvider({
          fs,
          path: process.platform === 'win32'
            ? { join: (...parts: string[]) => pathToFileURL(path.join(...parts)).href }
            : path,
          migrationFolder: MIGRATION_FOLDER
        })
      }).migrateTo(to)
      expect(error).toBeUndefined()
      return results?.map(result => result.migrationName)
    }
    await migrate(target)
    await start(db, bundled)
    return { db, kysely, migrate }
  }

  /** What a start of the application does to the catalog. */
  async function start(db: PostgresDb, bundled = bundledRoadmaps) {
    await db.migrate()
    await ensureBundledRoadmaps(db, bundled)
    await backfillLessonContent(db)
  }

  const old = () => database('0026_module_quizzes_lesson_titles', bundledBefore0027())

  const moduleId = async (db: PostgresDb, roadmap: string, title: string) =>
    (await db.get<{ id: number }>(
      'SELECT m.id FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id WHERE r.title = ? AND m.title = ?',
      [roadmap, title]
    ))?.id

  const titles = async (db: PostgresDb, roadmap: string) =>
    (await db.all<{ title: string }>(
      'SELECT m.title FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id WHERE r.title = ? ORDER BY COALESCE(m.position, m.id), m.id',
      [roadmap]
    )).map(row => row.title)

  /** Row versions: any UPDATE changes `xmin`, even one that writes the same value. */
  const versions = async (db: PostgresDb) => Promise.all(['roadmaps', 'modules', 'lessons']
    .map(table => db.all(`SELECT id, xmin::text AS version FROM ${table} ORDER BY id`)))

  beforeAll(() => {
    adminPool = new Pool({ connectionString: BASE_URL, max: 1 })
    vi.spyOn(console, 'info').mockImplementation(() => { })
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    for (const { name, db, kysely } of databases) {
      await db.close()
      await kysely.destroy()
      // No FORCE: the server may still be closing the sessions just ended, and
      // killing one raises an error nobody handles. A plain DROP waits for them.
      await adminPool.query(`DROP DATABASE IF EXISTS "${name}"`)
    }
    await adminPool.end()
  })

  it('leaves an upgraded database equal to a fresh one, and does nothing more afterwards', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })
    const fresh = await catalog((await database('0027_roadmap_expansion_modules')).db)
    const { db, kysely, migrate } = await old()
    const userId = (await db.run(`INSERT INTO users (email, password_hash) VALUES ('s@example.com', 'x')`)).lastID
    const aws = (await db.get<{ id: number }>('SELECT id FROM roadmaps WHERE title = ?', [AWS]))!.id
    const ec2 = (await moduleId(db, AWS, 'Amazon EC2'))!
    const lesson = (await db.get<{ id: number }>('SELECT id FROM lessons WHERE module_id = ? ORDER BY id', [ec2]))!.id
    await db.run('INSERT INTO user_roadmap_access (user_id, roadmap_id) VALUES (?, ?)', [userId, aws])
    await db.run('INSERT INTO user_lesson_progress (user_id, lesson_id, time_spent_seconds) VALUES (?, ?, 60)', [userId, lesson])
    await db.run('INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id) VALUES (?, ?, ?)', [userId, aws, ec2])
    const learner = () => Promise.all(['users', 'user_roadmap_access', 'user_lesson_progress', 'user_roadmap_progress']
      .map(table => db.all(`SELECT * FROM ${table}`)))
    const before = await learner()

    expect(await migrate('0027_roadmap_expansion_modules')).toEqual(['0027_roadmap_expansion_modules'])
    // Lessons arrive without text; the next start fills them.
    const empty = await db.all('SELECT id FROM lessons WHERE content IS NULL')
    expect(empty.length).toBeGreaterThan(NEW_MODULES.length)
    await start(db)

    expect(await db.all('SELECT id FROM lessons WHERE content IS NULL')).toEqual([])
    expect(await catalog(db)).toEqual(fresh)
    expect(await learner()).toEqual(before)
    expect(warn).not.toHaveBeenCalled()

    const written = await versions(db)
    await up(kysely)
    await start(db)
    expect(await versions(db)).toEqual(written)
    warn.mockRestore()
  })

  it('keeps admin edits and order, and places modules without their anchor', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })
    const { db, migrate } = await old()
    const docker = (await moduleId(db, compose.roadmap, compose.module))!
    await db.run('UPDATE modules SET contents = ? WHERE id = ?', ['["Own"]', docker])
    await db.run('UPDATE roadmaps SET duration = ? WHERE title = ?', ['Mi ritmo', AWS])
    await db.run('UPDATE modules SET position = NULL WHERE position % 2 = 0')
    await db.run('UPDATE modules SET title = ? WHERE id = ?', ['Own anchor', await moduleId(db, AWS, awsNew[0].after)])
    await db.run('DELETE FROM roadmaps WHERE title = ?', ['FinOps para entornos AWS y cloud'])
    const before = await titles(db, AWS)

    await migrate('0027_roadmap_expansion_modules')

    const after = await titles(db, AWS)
    expect(after.filter(title => !isNewTitle(title))).toEqual(before)
    expect(after.indexOf(String(awsNew[1].columns.title))).toBe(after.indexOf(String(awsNew[0].columns.title)) + 1)
    expect(await db.get('SELECT duration, duration_weeks_min FROM roadmaps WHERE title = ?', [AWS]))
      .toEqual({ duration: 'Mi ritmo', duration_weeks_min: 12 })
    expect(await db.get('SELECT contents FROM modules WHERE id = ?', [docker])).toEqual({ contents: '["Own"]' })
    expect(await db.all('SELECT id FROM lessons WHERE module_id = ? AND title = ?', [docker, compose.lesson])).toHaveLength(1)
    expect(await db.all('SELECT id FROM roadmaps WHERE title = ?', ['FinOps para entornos AWS y cloud'])).toEqual([])
    const notes = warn.mock.calls.map(([note]) => String(note))
    expect(notes).toContainEqual(expect.stringContaining('contents was edited: kept'))
    expect(notes).toContainEqual(expect.stringContaining('duration was edited: kept'))
    warn.mockRestore()
  })

  it('changes only the first of two roadmaps with one title and leaves no lesson empty', async () => {
    const { db, migrate } = await old()
    const copyId = (await db.run('INSERT INTO roadmaps (title) VALUES (?)', [AWS.toUpperCase()])).lastID
    await db.run('INSERT INTO modules (roadmap_id, title) VALUES (?, ?)', [copyId, awsNew[0].after])

    await migrate('0027_roadmap_expansion_modules')
    await start(db)

    expect(await db.all('SELECT title FROM modules WHERE roadmap_id = ?', [copyId])).toEqual([{ title: awsNew[0].after }])
    expect(await db.all('SELECT id FROM lessons WHERE content IS NULL')).toEqual([])
  })

  it.each(['upgraded', 'fresh'])('does not bring back on a start what an admin deleted (%s database)', async kind => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })
    let db: PostgresDb
    if (kind === 'fresh') {
      db = (await database('0027_roadmap_expansion_modules')).db
    } else {
      const upgraded = await old()
      await upgraded.migrate('0027_roadmap_expansion_modules')
      db = upgraded.db
      await start(db)
    }
    const [deleted, renamed] = awsNew
    await db.run('DELETE FROM modules WHERE id = ?', [await moduleId(db, AWS, String(deleted.columns.title))])
    await db.run('UPDATE modules SET title = ? WHERE id = ?', ['Own', await moduleId(db, AWS, String(renamed.columns.title))])
    await db.run('DELETE FROM lessons WHERE title = ?', [compose.lesson])
    const before = await catalog(db)

    await start(db)

    expect(await catalog(db)).toEqual(before)
    warn.mockRestore()
  })
})

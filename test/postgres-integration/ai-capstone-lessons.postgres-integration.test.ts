import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promises as fs } from 'node:fs'
import { Pool, Client } from 'pg'
import { Kysely, PostgresDialect, sql } from 'kysely'
import { FileMigrationProvider, Migrator } from 'kysely/migration'
import {
  AI_CAPSTONE_MODULE_TITLE,
  AI_CAPSTONE_NEW_LESSON_TITLES,
  AI_CAPSTONE_OLD_LESSON_TITLES,
  AI_CAPSTONE_ROADMAP_TITLE
} from '../../lib/persistence/bootstrap/aiCapstoneLessons'

/**
 * Migration 0016 against a real Postgres, in a throwaway schema: migrate to
 * 0015, plant the AI roadmap's capstone module in several states (old
 * fragments without progress, with progress, edited by an admin), then run
 * 0016 and again (idempotency).
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip
const MIGRATION_FOLDER = path.join(__dirname, '..', '..', 'migrations')

describeIfPostgres('migration 0016: AI capstone lessons (real postgres, throwaway schema)', () => {
  const schemaName = `capstone_test_${Date.now()}_${Math.random().toString(36).slice(2)}`
  const isLocalHost = /^postgresql:\/\/[^/]*@?(localhost|127\.0\.0\.1)[:/]/.test(DATABASE_URL as string)
  const ssl = isLocalHost ? false : { rejectUnauthorized: false }
  let adminPool: Pool
  let scopedPool: Pool
  let db: Kysely<any>

  const migrator = () => new Migrator({
    db,
    provider: new FileMigrationProvider({
      fs,
      path: process.platform === 'win32'
        ? { join: (...parts: string[]) => pathToFileURL(path.join(...parts)).href }
        : path,
      migrationFolder: MIGRATION_FOLDER
    }),
    migrationTableSchema: schemaName
  })

  async function insertModule(roadmapTitle: string, lessonTitles: string[], contents: string[]) {
    const roadmap = (await sql<{ id: number }>`
      INSERT INTO roadmaps (title, version) VALUES (${roadmapTitle}, 'v1.0.0') RETURNING id
    `.execute(db)).rows[0].id
    const moduleId = (await sql<{ id: number }>`
      INSERT INTO modules (roadmap_id, position, title, contents)
      VALUES (${roadmap}, 1, ${AI_CAPSTONE_MODULE_TITLE}, ${JSON.stringify(contents)}) RETURNING id
    `.execute(db)).rows[0].id
    const lessonIds: number[] = []
    for (const title of lessonTitles) {
      lessonIds.push((await sql<{ id: number }>`
        INSERT INTO lessons (module_id, title, completed) VALUES (${moduleId}, ${title}, 0) RETURNING id
      `.execute(db)).rows[0].id)
    }
    return { moduleId, lessonIds }
  }

  const titlesOf = async (moduleId: number) =>
    (await sql<{ title: string }>`SELECT title FROM lessons WHERE module_id = ${moduleId} ORDER BY id`.execute(db)).rows.map(r => r.title)

  let clean: { moduleId: number; lessonIds: number[] }
  let withProgress: { moduleId: number; lessonIds: number[] }
  let edited: { moduleId: number; lessonIds: number[] }
  const editedTitles = [...AI_CAPSTONE_OLD_LESSON_TITLES.slice(0, 25), 'Editada por un admin']

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: DATABASE_URL, max: 2, ssl })
    await adminPool.query(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`)
    class ScopedSchemaClient extends Client {
      async connect(...args: unknown[]): Promise<void> {
        // @ts-expect-error - pg's connect() overload typing doesn't cover the callback form we don't use here
        await super.connect(...args)
        await this.query(`SET search_path TO "${schemaName}"`)
      }
    }
    scopedPool = new Pool({ connectionString: DATABASE_URL, max: 2, ssl, Client: ScopedSchemaClient as unknown as typeof Client })
    db = new Kysely<any>({ dialect: new PostgresDialect({ pool: scopedPool }) })

    const upTo15 = await migrator().migrateTo('0015_bundled_roadmap_seeds')
    expect(upTo15.error).toBeUndefined()

    clean = await insertModule(AI_CAPSTONE_ROADMAP_TITLE, AI_CAPSTONE_OLD_LESSON_TITLES, AI_CAPSTONE_OLD_LESSON_TITLES)
    withProgress = await insertModule(` ${AI_CAPSTONE_ROADMAP_TITLE.toUpperCase()} `, AI_CAPSTONE_OLD_LESSON_TITLES, AI_CAPSTONE_OLD_LESSON_TITLES)
    edited = await insertModule(AI_CAPSTONE_ROADMAP_TITLE, editedTitles, AI_CAPSTONE_OLD_LESSON_TITLES)

    const userId = (await sql<{ id: number }>`
      INSERT INTO users (email, password_hash) VALUES ('capstone@example.com', 'x') RETURNING id
    `.execute(db)).rows[0].id
    await sql`INSERT INTO user_lesson_progress (user_id, lesson_id) VALUES (${userId}, ${withProgress.lessonIds[3]})`.execute(db)
  })

  afterAll(async () => {
    await db.destroy()
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await adminPool.end()
  })

  it('replaces the untouched fragments, leaves progress and edited modules alone, and is idempotent', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })
    const info = vi.spyOn(console, 'info').mockImplementation(() => { })

    const { error, results } = await migrator().migrateTo('0016_ai_capstone_lessons')
    expect(error).toBeUndefined()
    expect(results?.map(r => r.migrationName)).toEqual(['0016_ai_capstone_lessons'])

    expect(await titlesOf(clean.moduleId)).toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)
    const contents = (await sql<{ contents: string }>`SELECT contents FROM modules WHERE id = ${clean.moduleId}`.execute(db)).rows[0].contents
    expect(JSON.parse(contents)).toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)

    expect(await titlesOf(withProgress.moduleId)).toEqual(AI_CAPSTONE_OLD_LESSON_TITLES)
    expect(await titlesOf(edited.moduleId)).toEqual(editedTitles)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(info).toHaveBeenCalledTimes(1)

    const migration = await import('../../migrations/0016_ai_capstone_lessons')
    await migration.up(db)
    expect(await titlesOf(clean.moduleId)).toEqual(AI_CAPSTONE_NEW_LESSON_TITLES)
    expect(await titlesOf(withProgress.moduleId)).toEqual(AI_CAPSTONE_OLD_LESSON_TITLES)
    expect(info).toHaveBeenCalledTimes(1)

    warn.mockRestore()
    info.mockRestore()
  })
})

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promises as fs } from 'node:fs'
import { Pool, Client } from 'pg'
import { Kysely, PostgresDialect, sql } from 'kysely'
import { FileMigrationProvider, Migrator } from 'kysely/migration'
import { CRITICAL_MODULE_CONTENT_FIXES as FIXES } from '../../lib/persistence/bootstrap/criticalModuleContentFix'

/**
 * Migration 0022 against a real Postgres, in a throwaway schema: migrate to
 * 0019, plant the old values (one column edited by an admin), then run 0022 and
 * again (idempotency). Expecting the values of the SQLite twin also keeps both
 * copies in sync.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip
const MIGRATION_FOLDER = path.join(__dirname, '..', '..', 'migrations')

describeIfPostgres('migration 0022: critical module content (real postgres, throwaway schema)', () => {
  const schemaName = `critical_content_test_${Date.now()}_${Math.random().toString(36).slice(2)}`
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

  const edited = FIXES[0]
  const moduleIds = new Map<string, number>()
  const key = (fix: (typeof FIXES)[number]) => `${fix.roadmap}/${fix.module}`

  const values = async () => Promise.all(FIXES.map(async fix =>
    (await db.selectFrom('modules').select(fix.column).where('id', '=', moduleIds.get(key(fix))!).executeTakeFirstOrThrow())[fix.column]
  ))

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

    const upTo19 = await migrator().migrateTo('0019_devsecops_slsa_spec_url')
    expect(upTo19.error).toBeUndefined()

    const roadmapIds = new Map<string, number>()
    for (const fix of FIXES) {
      if (!roadmapIds.has(fix.roadmap)) {
        roadmapIds.set(fix.roadmap, (await sql<{ id: number }>`
          INSERT INTO roadmaps (title, version) VALUES (${fix.roadmap}, 'v1.0.0') RETURNING id
        `.execute(db)).rows[0].id)
      }
      if (!moduleIds.has(key(fix))) {
        moduleIds.set(key(fix), (await sql<{ id: number }>`
          INSERT INTO modules (roadmap_id, position, title)
          VALUES (${roadmapIds.get(fix.roadmap)}, ${moduleIds.size + 1}, ${fix.module}) RETURNING id
        `.execute(db)).rows[0].id)
      }
      await db.updateTable('modules')
        .set({ [fix.column]: fix === edited ? 'Admin text' : fix.from })
        .where('id', '=', moduleIds.get(key(fix))!)
        .execute()
    }
  })

  afterAll(async () => {
    await db.destroy()
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await adminPool.end()
  })

  it('replaces only the untouched old values, and is idempotent', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => { })
    const expected = FIXES.map(fix => fix === edited ? 'Admin text' : fix.to)

    const { error, results } = await migrator().migrateTo('0022_critical_module_content')
    expect(error).toBeUndefined()
    expect(results?.map(r => r.migrationName)).toEqual(['0022_critical_module_content'])
    expect(await values()).toEqual(expected)

    const migration = await import('../../migrations/0022_critical_module_content')
    await migration.up(db)
    expect(await values()).toEqual(expected)
    expect(info).toHaveBeenCalledTimes(FIXES.length - 1)

    info.mockRestore()
  })
})

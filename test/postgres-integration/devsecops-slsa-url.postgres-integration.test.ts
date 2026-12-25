import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promises as fs } from 'node:fs'
import { Pool, Client } from 'pg'
import { Kysely, PostgresDialect, sql } from 'kysely'
import { FileMigrationProvider, Migrator } from 'kysely/migration'
import {
  DEVSECOPS_NEW_SLSA_RESOURCE,
  DEVSECOPS_OLD_SLSA_RESOURCE,
  DEVSECOPS_ROADMAP_TITLE,
  DEVSECOPS_SLSA_MODULE_TITLES
} from '../../lib/persistence/bootstrap/devsecopsSlsaUrlFix'

/**
 * Migration 0019 against a real Postgres, in a throwaway schema: migrate to
 * 0018, plant both DevSecOps modules with the retired link plus an admin entry,
 * then run 0019 and again (idempotency).
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip
const MIGRATION_FOLDER = path.join(__dirname, '..', '..', 'migrations')

describeIfPostgres('migration 0019: DevSecOps SLSA specification URL (real postgres, throwaway schema)', () => {
  const schemaName = `slsa_url_test_${Date.now()}_${Math.random().toString(36).slice(2)}`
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

  const adminEntry = { label: 'Added by an admin', url: 'https://example.com/slsa' }
  const moduleIds: number[] = []

  const resources = async () => Promise.all(moduleIds.map(async id =>
    (await sql<{ official_resources: string }>`SELECT official_resources FROM modules WHERE id = ${id}`.execute(db)).rows[0].official_resources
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

    const upTo18 = await migrator().migrateTo('0018_gitops_slsa_spec_url')
    expect(upTo18.error).toBeUndefined()

    const roadmapId = (await sql<{ id: number }>`
      INSERT INTO roadmaps (title, version) VALUES (${DEVSECOPS_ROADMAP_TITLE}, 'v1.0.0') RETURNING id
    `.execute(db)).rows[0].id
    for (const [index, title] of DEVSECOPS_SLSA_MODULE_TITLES.entries()) {
      moduleIds.push((await sql<{ id: number }>`
        INSERT INTO modules (roadmap_id, position, title, official_resources)
        VALUES (${roadmapId}, ${index + 1}, ${title}, ${JSON.stringify([DEVSECOPS_OLD_SLSA_RESOURCE, adminEntry])})
        RETURNING id
      `.execute(db)).rows[0].id)
    }
  })

  afterAll(async () => {
    await db.destroy()
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await adminPool.end()
  })

  it('replaces the retired link in both modules, keeps other entries, and is idempotent', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => { })
    const expected = JSON.stringify([DEVSECOPS_NEW_SLSA_RESOURCE, adminEntry])

    const { error, results } = await migrator().migrateTo('0019_devsecops_slsa_spec_url')
    expect(error).toBeUndefined()
    expect(results?.map(r => r.migrationName)).toEqual(['0019_devsecops_slsa_spec_url'])
    expect(await resources()).toEqual([expected, expected])

    const migration = await import('../../migrations/0019_devsecops_slsa_spec_url')
    await migration.up(db)
    expect(await resources()).toEqual([expected, expected])
    expect(info).toHaveBeenCalledTimes(2)

    info.mockRestore()
  })
})

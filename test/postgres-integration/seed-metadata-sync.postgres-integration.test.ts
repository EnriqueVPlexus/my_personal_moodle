import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promises as fs } from 'node:fs'
import { Pool, Client } from 'pg'
import { Kysely, PostgresDialect } from 'kysely'
import { FileMigrationProvider, Migrator } from 'kysely/migration'
import { bundledRoadmaps, buildSeedColumns, deriveModuleLessonTitles } from '../../lib/persistence/bootstrap/roadmapSeed'
import { CRITICAL_MODULE_CONTENT_FIXES } from '../../lib/persistence/bootstrap/criticalModuleContentFix'
import { COLUMN_FIXES, LESSON_RENAMES, ROADMAP_TAXONOMY, up } from '../../migrations/0023_seed_metadata_sync'
import { FOLLOW_UP_FIXES, up as followUp } from '../../migrations/0024_seed_metadata_follow_up'
import { SEED_FIXES, up as seedFixes } from '../../migrations/0025_seed_levels_durations_links'
import { previousValue } from '../seedFollowUpPrevious'
import before0025 from '../fixtures/seed-values-before-0025.json'

/**
 * Migration 0023 against a real Postgres, in a throwaway schema: migrate to
 * 0022, plant every bundled roadmap in an older state (NULLs, old published
 * values, no category or topics, old lesson titles) plus one admin edit, then
 * run 0023 twice. Then 0024 and 0025 must take the columns they own to the current seed.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip
const MIGRATION_FOLDER = path.join(__dirname, '..', '..', 'migrations')

describeIfPostgres('migration 0023: seed metadata sync (real postgres, throwaway schema)', () => {
  const schemaName = `seed_sync_test_${Date.now()}_${Math.random().toString(36).slice(2)}`
  const isLocalHost = /^postgresql:\/\/[^/]*@?(localhost|127\.0\.0\.1)[:/]/.test(DATABASE_URL as string)
  const ssl = isLocalHost ? false : { rejectUnauthorized: false }
  let adminPool: Pool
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

  const ADMIN_TEXT = 'Admin text'
  const edited = COLUMN_FIXES.find(fix => fix.column === 'objective')!
  const roadmapIds = new Map<string, number>()
  const moduleIds = new Map<string, number>()
  const lessonIds: number[] = []

  const insert = async (table: string, values: Record<string, unknown>) =>
    (await db.insertInto(table).values(values).returning('id').executeTakeFirstOrThrow()).id as number

  const followUpFix = (roadmap: string, module: string | undefined, column: string) =>
    FOLLOW_UP_FIXES.find(item => item.roadmap === roadmap && item.module === module && item.column === column)

  /** The seed as it was before 0025. */
  const asBefore0025 = <T extends object>(roadmap: string, module: string | undefined, columns: T) =>
    Object.fromEntries(Object.entries(columns).map(([column, value]) => {
      const old = (before0025 as Array<{ roadmap: string; module?: string; column: string; value: unknown }>)
        .find(item => item.roadmap === roadmap && item.module === module && item.column === column)
      return [column, old ? old.value : value]
    })) as Record<string, unknown>

  /** What 0023 leaves: that, except the columns 0024 changed afterwards. */
  const after0023 = (roadmap: string, module: string, columns: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(asBefore0025(roadmap, module, columns)).map(([column, value]) => {
      const later = followUpFix(roadmap, module, column)
      return [column, later ? previousValue(later) : value]
    }))

  /** The value a column had before: a published one when the test knows it, else NULL. */
  function oldValue(roadmap: string, module: string | undefined, column: string, current: unknown) {
    const later = followUpFix(roadmap, module, column)
    const fix = COLUMN_FIXES.find(item => item.roadmap === roadmap && item.module === module && item.column === column)
    if (!fix || fix.to === null || fix.to === '[]') return later ? previousValue(later) : current
    const known = CRITICAL_MODULE_CONTENT_FIXES.find(item => item.roadmap === roadmap && item.module === module && item.column === column)
    return known?.from ?? fix.from.find(value => typeof value === 'number') ?? null
  }

  const older = (roadmap: string, module: string | undefined, columns: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(asBefore0025(roadmap, module, columns))
      .map(([column, value]) => [column, oldValue(roadmap, module, column, value)]))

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
    const pool = new Pool({ connectionString: DATABASE_URL, max: 2, ssl, Client: ScopedSchemaClient as unknown as typeof Client })
    db = new Kysely<any>({ dialect: new PostgresDialect({ pool }) })
    expect((await migrator().migrateTo('0022_critical_module_content')).error).toBeUndefined()

    for (const { seed } of bundledRoadmaps) {
      const built = buildSeedColumns(seed)
      const roadmapId = await insert('roadmaps', { title: seed.title, version: 'v1.0.0', ...older(seed.title, undefined, built.roadmap) })
      roadmapIds.set(seed.title, roadmapId)
      for (const seedModule of built.modules) {
        const columns: Record<string, unknown> = older(seed.title, seedModule.title, seedModule)
        const renames = LESSON_RENAMES.filter(item => item.roadmap === seed.title && item.module === seedModule.title)
        for (const rename of renames) columns.contents = seedModule.contents.replace(rename.to, rename.from)
        if (seed.title === edited.roadmap && seedModule.title === edited.module) columns.objective = ADMIN_TEXT
        const moduleId = await insert('modules', { roadmap_id: roadmapId, ...columns })
        moduleIds.set(`${seed.title}/${seedModule.title}`, moduleId)
        if (renames.length === 0) continue
        for (const title of deriveModuleLessonTitles(columns.contents)) {
          const id = await insert('lessons', { module_id: moduleId, title, completed: 0 })
          if (renames.some(rename => rename.from === title)) lessonIds.push(id)
        }
      }
    }
  })

  afterAll(async () => {
    await db.destroy()
    await adminPool.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`)
    await adminPool.end()
  })

  async function snapshot() {
    const all = (table: string, order: string) => db.selectFrom(table).selectAll().orderBy(order).execute()
    return {
      roadmaps: await all('roadmaps', 'id'),
      modules: await all('modules', 'id'),
      lessons: await all('lessons', 'id'),
      categories: await all('roadmap_categories', 'id'),
      topics: await all('topics', 'id'),
      links: await db.selectFrom('roadmap_topics').selectAll().orderBy('roadmap_id').orderBy('topic_id').execute()
    }
  }

  it('brings the catalog up to the current seed, and is idempotent', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => { })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })

    const { error, results } = await migrator().migrateTo('0023_seed_metadata_sync')
    expect(error).toBeUndefined()
    expect(results?.map(r => r.migrationName)).toEqual(['0023_seed_metadata_sync'])
    expect(warn.mock.calls).toEqual([[expect.stringContaining('objective was edited')]])

    const after = await snapshot()
    for (const { seed } of bundledRoadmaps) {
      const built = buildSeedColumns(seed)
      const roadmap = after.roadmaps.find(row => row.id === roadmapIds.get(seed.title))!
      expect(roadmap, seed.title).toMatchObject(asBefore0025(seed.title, undefined, built.roadmap))
      for (const seedModule of built.modules) {
        const row = after.modules.find(item => item.id === moduleIds.get(`${seed.title}/${seedModule.title}`))!
        const isEdited = seed.title === edited.roadmap && seedModule.title === edited.module
        const expected = after0023(seed.title, seedModule.title, seedModule)
        expect(row, seedModule.title).toMatchObject(isEdited ? { ...expected, objective: ADMIN_TEXT } : expected)
      }
    }
    for (const { roadmap, category, topics } of ROADMAP_TAXONOMY) {
      const row = after.roadmaps.find(item => item.id === roadmapIds.get(roadmap))!
      expect(after.categories.find(item => item.id === row.category_id)).toMatchObject(category)
      const linked = after.links.filter(link => link.roadmap_id === row.id)
        .map(link => after.topics.find(topic => topic.id === link.topic_id)!.key)
      expect(linked.sort()).toEqual(topics.map(topic => topic.key).sort())
    }
    expect(LESSON_RENAMES.map(rename => after.lessons.find(lesson => lesson.title === rename.to)?.id)).toEqual(lessonIds)

    info.mockClear()
    await up(db)
    expect(await snapshot()).toEqual(after)
    expect(info).not.toHaveBeenCalled()

    info.mockRestore()
    warn.mockRestore()
  })

  it('then 0024 brings its columns to the seed of its time, and is idempotent', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => { })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })

    const { error, results } = await migrator().migrateTo('0024_seed_metadata_follow_up')
    expect(error).toBeUndefined()
    expect(results?.map(r => r.migrationName)).toEqual(['0024_seed_metadata_follow_up'])
    expect(info).toHaveBeenCalledTimes(FOLLOW_UP_FIXES.length)
    expect(warn).not.toHaveBeenCalled()

    const after = await snapshot()
    for (const { seed } of bundledRoadmaps) {
      for (const seedModule of buildSeedColumns(seed).modules) {
        const row = after.modules.find(item => item.id === moduleIds.get(`${seed.title}/${seedModule.title}`))!
        const isEdited = seed.title === edited.roadmap && seedModule.title === edited.module
        const expected = asBefore0025(seed.title, seedModule.title, seedModule)
        expect(row, seedModule.title).toMatchObject(isEdited ? { ...expected, objective: ADMIN_TEXT } : expected)
      }
    }

    info.mockClear()
    await followUp(db)
    expect(await snapshot()).toEqual(after)
    expect(info).not.toHaveBeenCalled()

    info.mockRestore()
    warn.mockRestore()
  })

  it('then 0025 takes the catalog to the current seed, and is idempotent', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => { })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })

    const { error, results } = await migrator().migrateTo('0025_seed_levels_durations_links')
    expect(error).toBeUndefined()
    expect(results?.map(r => r.migrationName)).toEqual(['0025_seed_levels_durations_links'])
    // `duration` of AWS and DevOps was NULL, so every fix with a new value writes one row.
    expect(info.mock.calls.length).toBeGreaterThan(0)
    expect(info.mock.calls.length).toBeLessThanOrEqual(SEED_FIXES.length)
    expect(warn).not.toHaveBeenCalled()

    const after = await snapshot()
    for (const { seed } of bundledRoadmaps) {
      const built = buildSeedColumns(seed)
      expect(after.roadmaps.find(row => row.id === roadmapIds.get(seed.title)), seed.title).toMatchObject(built.roadmap)
      for (const seedModule of built.modules) {
        const row = after.modules.find(item => item.id === moduleIds.get(`${seed.title}/${seedModule.title}`))!
        const isEdited = seed.title === edited.roadmap && seedModule.title === edited.module
        expect(row, seedModule.title).toMatchObject(isEdited ? { ...seedModule, objective: ADMIN_TEXT } : seedModule)
      }
    }

    info.mockClear()
    await seedFixes(db)
    expect(await snapshot()).toEqual(after)
    expect(info).not.toHaveBeenCalled()

    info.mockRestore()
    warn.mockRestore()
  })
})

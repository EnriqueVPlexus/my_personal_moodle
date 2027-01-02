import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import { backfillLessonContent } from '../lib/persistence/bootstrap/lessonContentBackfill'
import { syncBundledSeedMetadata } from '../lib/persistence/bootstrap/seedMetadataSync'
import { bundledRoadmaps, ensureBundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []

async function setupDb(): Promise<{ db: DatabaseClient; file: string }> {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-bundled-roadmaps-')), 'test.db')
  const db = await openSqliteDb(file)
  clients.push(db)
  return { db, file }
}

const count = async (db: DatabaseClient, table: string) =>
  Number((await db.get(`SELECT COUNT(*) AS count FROM ${table}`)).count)
const titleOf = (key: string) => bundledRoadmaps.find(entry => entry.key === key)!.seed.title
const trackedKeys = async (db: DatabaseClient) =>
  (await db.all<{ seed_key: string }>('SELECT seed_key FROM bundled_roadmap_seeds ORDER BY seed_key')).map(r => r.seed_key)

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('ensureBundledRoadmaps', () => {
  it('has unique, stable keys and unique titles', () => {
    expect(new Set(bundledRoadmaps.map(entry => entry.key)).size).toBe(bundledRoadmaps.length)
    expect(new Set(bundledRoadmaps.map(entry => entry.seed.title)).size).toBe(bundledRoadmaps.length)
    expect(bundledRoadmaps.map(entry => entry.key)).toEqual([
      'aws', 'ai', 'devops', 'azure', 'kubernetesPlatform',
      'devsecopsSupplyChain', 'sreObservabilityCloud', 'terraformOpenTofuCloudEngineers', 'gitopsCicdAdvanced', 'finopsAwsCloud', 'cloudComputingIntro',
      'linuxNetworkingFundamentals'
    ])
  })

  it('seeds every bundled roadmap on a fresh database and tracks each key, without audit noise', async () => {
    const { db } = await setupDb()
    const result = await ensureBundledRoadmaps(db)

    expect(result.added).toHaveLength(12)
    expect(await count(db, 'roadmaps')).toBe(12)
    expect(await trackedKeys(db)).toHaveLength(12)
    expect(await count(db, 'audit_logs')).toBe(0)
    expect(await count(db, 'user_roadmap_access')).toBe(0)
  })

  it('is idempotent: a second run adds nothing', async () => {
    const { db } = await setupDb()
    await ensureBundledRoadmaps(db)
    const modules = await count(db, 'modules')
    const second = await ensureBundledRoadmaps(db)

    expect(second).toEqual({ added: [], adopted: [], skipped: [] })
    expect(await count(db, 'roadmaps')).toBe(12)
    expect(await count(db, 'modules')).toBe(modules)
  })

  it('adopts the roadmaps an old database already has (by trimmed, case-insensitive title) and adds the missing ones', async () => {
    const { db } = await setupDb()
    await db.run('INSERT INTO roadmaps (title, version, description) VALUES (?, ?, ?)', [` ${titleOf('aws').toUpperCase()} `, 'v9.9.9', 'edited by admin'])
    await db.run('INSERT INTO roadmaps (title, version) VALUES (?, ?)', [titleOf('ai'), 'v1.0.0'])
    await db.run('INSERT INTO roadmaps (title, version) VALUES (?, ?)', [titleOf('devops'), 'v1.0.0'])
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const result = await ensureBundledRoadmaps(db)

    expect(result.adopted.sort()).toEqual(['ai', 'aws', 'devops'])
    expect(result.added).toHaveLength(9)
    expect(await count(db, 'roadmaps')).toBe(12)
    expect(await trackedKeys(db)).toHaveLength(12)
    // Adopted roadmaps are not modified by the seed.
    expect(await count(db, `modules WHERE roadmap_id IN (SELECT id FROM roadmaps WHERE version = 'v9.9.9')`)).toBe(0)
    const aws = await db.get("SELECT description, version FROM roadmaps WHERE LOWER(TRIM(title)) = ?", [titleOf('aws').toLowerCase()])
    expect(aws).toEqual({ description: 'edited by admin', version: 'v9.9.9' })

    // New roadmaps come with modules and lessons; one system audit entry each.
    const azure = await db.get('SELECT id FROM roadmaps WHERE title = ?', [titleOf('azure')])
    expect(await count(db, `modules WHERE roadmap_id = ${azure.id}`)).toBeGreaterThan(0)
    const audit = await db.all<{ action: string; actor_user_id: number | null }>('SELECT action, actor_user_id FROM audit_logs')
    expect(audit).toHaveLength(9)
    expect(audit.every(row => row.action === 'roadmap.seed_added' && row.actor_user_id === null)).toBe(true)
    // No student access is granted to the new roadmaps.
    expect(await count(db, 'user_roadmap_access')).toBe(0)
  })

  it('adds only Linux and networking, with its lesson text, to an install that has the previous eleven', async () => {
    const { db } = await setupDb()
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const previous = bundledRoadmaps.filter(entry => entry.key !== 'linuxNetworkingFundamentals')
    expect(previous).toHaveLength(11)
    await ensureBundledRoadmaps(db, previous)
    await backfillLessonContent(db)
    const tables = ['roadmaps', 'modules', 'lessons', 'roadmap_topics', 'bundled_roadmap_seeds']
    const snapshot = async () => Promise.all(tables.map(table => db.all(`SELECT * FROM ${table} ORDER BY rowid`)))
    const before = await snapshot()

    // The same steps a start runs on an existing SQLite database.
    await syncBundledSeedMetadata(db)
    const result = await ensureBundledRoadmaps(db)
    await backfillLessonContent(db)

    expect(result).toEqual({ added: ['linuxNetworkingFundamentals'], adopted: [], skipped: [] })
    const after = await snapshot()
    after.forEach((rows, index) => {
      expect(rows.slice(0, before[index].length), tables[index]).toEqual(before[index])
    })

    const roadmap = await db.get('SELECT id FROM roadmaps WHERE title = ?', [titleOf('linuxNetworkingFundamentals')])
    expect(await count(db, 'roadmaps')).toBe(12)
    expect(await count(db, 'modules') - before[1].length).toBe(13)
    expect(await count(db, 'lessons') - before[2].length).toBe(79)
    expect(await count(db, `modules WHERE roadmap_id = ${roadmap.id}`)).toBe(13)
    const ownLessons = `lessons WHERE module_id IN (SELECT id FROM modules WHERE roadmap_id = ${roadmap.id})`
    expect(await count(db, ownLessons)).toBe(79)
    expect(await count(db, `${ownLessons} AND TRIM(COALESCE(content, '')) <> ''`)).toBe(79)
  })

  it('does not recreate a tracked roadmap that an admin deleted', async () => {
    const { db } = await setupDb()
    await ensureBundledRoadmaps(db)
    await db.run('DELETE FROM roadmaps WHERE title = ?', [titleOf('azure')])

    const result = await ensureBundledRoadmaps(db)

    expect(result).toEqual({ added: [], adopted: [], skipped: [] })
    expect(await count(db, 'roadmaps')).toBe(11)
    expect(await trackedKeys(db)).toContain('azure')
  })

  it('does not duplicate a tracked roadmap that an admin renamed', async () => {
    const { db } = await setupDb()
    await ensureBundledRoadmaps(db)
    await db.run('UPDATE roadmaps SET title = ? WHERE title = ?', ['Mi Azure propio', titleOf('azure')])

    await ensureBundledRoadmaps(db)

    expect(await count(db, 'roadmaps')).toBe(12)
    expect(await db.get('SELECT id FROM roadmaps WHERE title = ?', [titleOf('azure')])).toBeUndefined()
  })

  it('does not recreate on first run a roadmap whose deletion is in the audit log', async () => {
    const { db } = await setupDb()
    await db.run('INSERT INTO roadmaps (title, version) VALUES (?, ?)', [titleOf('aws'), 'v1.0.0'])
    await db.run(
      "INSERT INTO audit_logs (action, entity_type, entity_id, details, created_at) VALUES ('roadmap.delete', 'roadmap', '99', ?, ?)",
      [JSON.stringify({ title: ` ${titleOf('azure')} ` }), new Date().toISOString()]
    )
    vi.spyOn(console, 'info').mockImplementation(() => {})

    const result = await ensureBundledRoadmaps(db)

    expect(result.skipped).toEqual(['azure'])
    expect(result.added).toHaveLength(10)
    expect(await db.get('SELECT id FROM roadmaps WHERE title = ?', [titleOf('azure')])).toBeUndefined()
    expect(await trackedKeys(db)).toContain('azure')
  })

  it('adds each roadmap exactly once when several connections bootstrap concurrently', async () => {
    const { db, file } = await setupDb()
    const others = await Promise.all([openSqliteDb(file), openSqliteDb(file), openSqliteDb(file)])
    clients.push(...others)

    const results = await Promise.all([db, ...others].map(client => ensureBundledRoadmaps(client)))

    expect(results.reduce((sum, r) => sum + r.added.length, 0)).toBe(12)
    expect(await count(db, 'roadmaps')).toBe(12)
    expect(await trackedKeys(db)).toHaveLength(12)
    expect(await db.all('SELECT title FROM roadmaps GROUP BY title HAVING COUNT(*) > 1')).toEqual([])
  })
})

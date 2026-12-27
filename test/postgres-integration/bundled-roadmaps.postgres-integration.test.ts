import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { Pool } from 'pg'
import { PostgresDb } from '../../lib/persistence/postgresDb'
import { bundledRoadmaps, ensureBundledRoadmaps } from '../../lib/persistence/bootstrap/roadmapSeed'

/**
 * Adding newly bundled roadmaps to an EXISTING database (real Postgres, throwaway
 * database): the roadmaps already there are adopted by title, the missing ones are
 * created exactly once even when several pools (= processes) bootstrap at the same
 * time, and a deleted tracked roadmap is never resurrected. Needs a local Postgres
 * (docker-compose.test.yml); skipped otherwise.
 */
const BASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const isLocalHost = Boolean(BASE_URL && /^postgres(ql)?:\/\/[^/]*@?(localhost|127\.0\.0\.1)[:/]/.test(BASE_URL))
const describeIfPostgres = isLocalHost ? describe : describe.skip

describeIfPostgres('bundled roadmaps on an existing database (real postgres, throwaway database)', () => {
  const dbName = `bundled_roadmaps_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
  const clients: PostgresDb[] = []
  let adminPool: Pool
  let first: PostgresDb
  let url: string

  const titleOf = (key: string) => bundledRoadmaps.find(entry => entry.key === key)!.seed.title

  beforeAll(async () => {
    adminPool = new Pool({ connectionString: BASE_URL, max: 1 })
    await adminPool.query(`CREATE DATABASE "${dbName}"`)
    const parsed = new URL(BASE_URL as string)
    parsed.pathname = `/${dbName}`
    url = parsed.toString()
    first = new PostgresDb(url)
    clients.push(first)
    await first.migrate()
    for (const key of ['aws', 'ai', 'devops']) {
      await first.run('INSERT INTO roadmaps (title, version) VALUES (?, ?)', [titleOf(key), 'v1.0.0'])
    }
    vi.spyOn(console, 'info').mockImplementation(() => {})
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    await Promise.all(clients.map(client => client.close()))
    await adminPool.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`)
    await adminPool.end()
  })

  it('adopts the 3 existing roadmaps and adds the 8 missing ones once, under concurrency', async () => {
    const racers = Array.from({ length: 6 }, () => {
      const client = new PostgresDb(url)
      clients.push(client)
      return client
    })
    const results = await Promise.all(racers.map(client => ensureBundledRoadmaps(client)))

    expect(results.reduce((sum, r) => sum + r.added.length, 0)).toBe(8)
    expect(results.reduce((sum, r) => sum + r.adopted.length, 0)).toBe(3)
    expect(Number((await first.get('SELECT COUNT(*) AS count FROM roadmaps')).count)).toBe(11)
    expect(await first.all('SELECT title FROM roadmaps GROUP BY title HAVING COUNT(*) > 1')).toEqual([])
    expect(await first.all('SELECT roadmap_id, position FROM modules GROUP BY roadmap_id, position HAVING COUNT(*) > 1')).toEqual([])
    expect(Number((await first.get('SELECT COUNT(*) AS count FROM bundled_roadmap_seeds')).count)).toBe(11)
    expect(Number((await first.get("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'roadmap.seed_added'")).count)).toBe(8)
    expect(Number((await first.get('SELECT COUNT(*) AS count FROM user_roadmap_access')).count)).toBe(0)
  })

  it('does not resurrect a deleted tracked roadmap and keeps its tombstone', async () => {
    await first.run('DELETE FROM roadmaps WHERE title = ?', [titleOf('azure')])

    const result = await ensureBundledRoadmaps(first)

    expect(result).toEqual({ added: [], adopted: [], skipped: [] })
    expect(Number((await first.get('SELECT COUNT(*) AS count FROM roadmaps')).count)).toBe(10)
    expect(await first.get("SELECT seed_key FROM bundled_roadmap_seeds WHERE seed_key = 'azure'")).toBeDefined()
  })
})

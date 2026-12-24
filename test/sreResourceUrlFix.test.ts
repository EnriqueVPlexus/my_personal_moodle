import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import { ensureBundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'
import {
  SRE_NEW_SLO_RESOURCE,
  SRE_OLD_SLO_RESOURCE,
  SRE_ROADMAP_TITLE,
  SRE_SLO_MODULE_TITLE,
  fixSreResourceUrl
} from '../lib/persistence/bootstrap/sreResourceUrlFix'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []

async function openDb() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-sre-url-')), 'test.db')
  const db = await openSqliteDb(file)
  clients.push(db)
  return db
}

async function sloModule(db: DatabaseClient) {
  return db.get<{ id: number; official_resources: string }>(
    'SELECT m.id, m.official_resources FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id WHERE r.title = ? AND m.title = ?',
    [SRE_ROADMAP_TITLE, SRE_SLO_MODULE_TITLE]
  )
}

async function plant(db: DatabaseClient, resources: unknown[]) {
  const { id } = await sloModule(db)
  await db.run('UPDATE modules SET official_resources = ? WHERE id = ?', [JSON.stringify(resources), id])
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('SRE SLO Engineering resource URL fix', () => {
  it('seeds the working URL on a fresh database', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const resources = JSON.parse((await sloModule(db)).official_resources)
    expect(resources).toContainEqual(SRE_NEW_SLO_RESOURCE)
    expect(await fixSreResourceUrl(db)).toBe(0)
  })

  it('replaces the old resource, preserves the other entries and order, and is idempotent', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const first = { label: 'Added by an admin', url: 'https://example.com/slo' }
    const last = { label: 'Also added', url: SRE_NEW_SLO_RESOURCE.url }
    await plant(db, [first, SRE_OLD_SLO_RESOURCE, last])
    vi.spyOn(console, 'info').mockImplementation(() => { })

    expect(await fixSreResourceUrl(db)).toBe(1)
    expect((await sloModule(db)).official_resources).toBe(JSON.stringify([first, SRE_NEW_SLO_RESOURCE, last]))
    expect(await fixSreResourceUrl(db)).toBe(0)
  })

  it('replaces only the URL of an entry an admin relabelled', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    await plant(db, [{ label: 'Mi etiqueta', url: SRE_OLD_SLO_RESOURCE.url }])
    vi.spyOn(console, 'info').mockImplementation(() => { })

    expect(await fixSreResourceUrl(db)).toBe(1)
    expect(JSON.parse((await sloModule(db)).official_resources))
      .toEqual([{ label: 'Mi etiqueta', url: SRE_NEW_SLO_RESOURCE.url }])
  })

  it('is a no-op when the roadmap or module does not match', async () => {
    const db = await openDb()
    expect(await fixSreResourceUrl(db)).toBe(0)

    await ensureBundledRoadmaps(db)
    await plant(db, [SRE_OLD_SLO_RESOURCE])
    await db.run('UPDATE modules SET title = ? WHERE id = ?', ['Renombrado', (await sloModule(db)).id])

    expect(await fixSreResourceUrl(db)).toBe(0)
    const row = await db.get<{ official_resources: string }>('SELECT official_resources FROM modules WHERE title = ?', ['Renombrado'])
    expect(row.official_resources).toBe(JSON.stringify([SRE_OLD_SLO_RESOURCE]))
  })
})

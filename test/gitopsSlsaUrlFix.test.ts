import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openSqliteDb } from '../lib/persistence'
import { ensureBundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'
import {
  GITOPS_NEW_SLSA_RESOURCE,
  GITOPS_OLD_SLSA_RESOURCE,
  GITOPS_ROADMAP_TITLE,
  GITOPS_SLSA_MODULE_TITLES,
  fixGitopsSlsaUrl
} from '../lib/persistence/bootstrap/gitopsSlsaUrlFix'
import type { DatabaseClient } from '../lib/persistence/database'

const clients: DatabaseClient[] = []

async function openDb() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-slsa-url-')), 'test.db')
  const db = await openSqliteDb(file)
  clients.push(db)
  return db
}

async function moduleByTitle(db: DatabaseClient, title: string) {
  return db.get<{ id: number; official_resources: string }>(
    'SELECT m.id, m.official_resources FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id WHERE r.title = ? AND m.title = ?',
    [GITOPS_ROADMAP_TITLE, title]
  )
}

async function plant(db: DatabaseClient, title: string, resources: unknown[]) {
  const { id } = await moduleByTitle(db, title)
  await db.run('UPDATE modules SET official_resources = ? WHERE id = ?', [JSON.stringify(resources), id])
}

const [imagesModule, finalModule] = GITOPS_SLSA_MODULE_TITLES

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(clients.splice(0).map(client => client.close()))
})

describe('GitOps SLSA specification resource URL fix', () => {
  it('seeds the current URL in both modules on a fresh database', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    for (const title of GITOPS_SLSA_MODULE_TITLES) {
      const resources = JSON.parse((await moduleByTitle(db, title)).official_resources)
      expect(resources).toContainEqual(GITOPS_NEW_SLSA_RESOURCE)
    }
    expect(await fixGitopsSlsaUrl(db)).toBe(0)
  })

  it('fixes both modules, preserves the other entries and order, and is idempotent', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    const first = { label: 'Added by an admin', url: 'https://example.com/slsa' }
    const last = { label: 'SLSA: levels', url: 'https://slsa.dev/spec/v1.0/levels' }
    for (const title of GITOPS_SLSA_MODULE_TITLES) {
      await plant(db, title, [first, GITOPS_OLD_SLSA_RESOURCE, last])
    }
    vi.spyOn(console, 'info').mockImplementation(() => { })

    expect(await fixGitopsSlsaUrl(db)).toBe(2)
    for (const title of GITOPS_SLSA_MODULE_TITLES) {
      expect((await moduleByTitle(db, title)).official_resources)
        .toBe(JSON.stringify([first, GITOPS_NEW_SLSA_RESOURCE, last]))
    }
    expect(await fixGitopsSlsaUrl(db)).toBe(0)
  })

  it('replaces only the URL of an entry an admin relabelled', async () => {
    const db = await openDb()
    await ensureBundledRoadmaps(db)
    await plant(db, imagesModule, [{ label: 'Mi etiqueta', url: GITOPS_OLD_SLSA_RESOURCE.url }])
    vi.spyOn(console, 'info').mockImplementation(() => { })

    expect(await fixGitopsSlsaUrl(db)).toBe(1)
    expect(JSON.parse((await moduleByTitle(db, imagesModule)).official_resources))
      .toEqual([{ label: 'Mi etiqueta', url: GITOPS_NEW_SLSA_RESOURCE.url }])
  })

  it('is a no-op when the roadmap or module does not match', async () => {
    const db = await openDb()
    expect(await fixGitopsSlsaUrl(db)).toBe(0)

    await ensureBundledRoadmaps(db)
    await plant(db, finalModule, [GITOPS_OLD_SLSA_RESOURCE])
    await db.run('UPDATE modules SET title = ? WHERE id = ?', ['Renombrado', (await moduleByTitle(db, finalModule)).id])

    expect(await fixGitopsSlsaUrl(db)).toBe(0)
    const row = await db.get<{ official_resources: string }>('SELECT official_resources FROM modules WHERE title = ?', ['Renombrado'])
    expect(row.official_resources).toBe(JSON.stringify([GITOPS_OLD_SLSA_RESOURCE]))
  })
})

import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

/**
 * SQLite twin of migrations/0019_devsecops_slsa_spec_url.ts (SQLite does not run
 * the Kysely migrations). Replaces the retired SLSA 1.1 official resource in two
 * modules of the DevSecOps roadmap. Keep both files in sync: the migration is
 * self-contained (production images ship `migrations/` without `lib/`), so the
 * constants live in both.
 *
 * Only that link is rewritten; other entries and their order are preserved, and
 * an entry an admin relabelled keeps its label. Idempotent, and a no-op when
 * the roadmap or modules do not exist.
 */
export const DEVSECOPS_ROADMAP_TITLE = 'DevSecOps y seguridad de la cadena de suministro'
export const DEVSECOPS_SLSA_MODULE_TITLES = [
  'Builds seguros, reproducibles y con procedencia',
  'Proyecto final: pipeline de entrega verificable'
]

export const DEVSECOPS_OLD_SLSA_RESOURCE = {
  label: 'SLSA specification',
  url: 'https://slsa.dev/spec/v1.1/'
}
export const DEVSECOPS_NEW_SLSA_RESOURCE = {
  label: 'SLSA specification',
  url: 'https://slsa.dev/spec/v1.2/'
}

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()

// Matching the URL with its quotes keeps other pages under /spec/v1.1/ out.
function fixResources(stored: string): string {
  return stored
    .split(JSON.stringify(DEVSECOPS_OLD_SLSA_RESOURCE)).join(JSON.stringify(DEVSECOPS_NEW_SLSA_RESOURCE))
    .split(JSON.stringify(DEVSECOPS_OLD_SLSA_RESOURCE.url)).join(JSON.stringify(DEVSECOPS_NEW_SLSA_RESOURCE.url))
}

/** Returns how many modules were fixed. */
export async function fixDevsecopsSlsaUrl(db: DatabaseClient): Promise<number> {
  // Cheap pre-check outside the lock. Other roadmaps may legitimately hold the
  // same URL, so the lock can still be taken without anything to fix.
  const probe = await db.get<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM modules WHERE official_resources LIKE ?',
    [`%${JSON.stringify(DEVSECOPS_OLD_SLSA_RESOURCE.url)}%`]
  )
  if (Number(probe?.count ?? 0) === 0) return 0

  return withBootstrapLock(db, CATALOG_SEED_LOCK, async (tx) => {
    const roadmaps = await tx.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps')
    const roadmapIds = roadmaps.filter(row => norm(row.title) === norm(DEVSECOPS_ROADMAP_TITLE)).map(row => row.id)
    const titles = DEVSECOPS_SLSA_MODULE_TITLES.map(norm)
    let fixedModules = 0

    for (const roadmapId of roadmapIds) {
      const modules = await tx.all<{ id: number; title: string; official_resources: string | null }>(
        'SELECT id, title, official_resources FROM modules WHERE roadmap_id = ?',
        [roadmapId]
      )

      for (const mod of modules.filter(row => titles.includes(norm(row.title)))) {
        const stored = mod.official_resources ?? ''
        const fixed = fixResources(stored)
        if (fixed === stored) continue

        await tx.run('UPDATE modules SET official_resources = ? WHERE id = ?', [fixed, mod.id])
        console.info(`DevSecOps SLSA URL fix: module ${mod.id} updated`)
        fixedModules += 1
      }
    }
    return fixedModules
  })
}

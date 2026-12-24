import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

/**
 * SQLite twin of migrations/0017_sre_slo_engineering_url.ts (SQLite does not
 * run the Kysely migrations). Replaces a dead official resource link (HTTP 404)
 * in one module of the SRE roadmap. Keep both files in sync: the migration is
 * self-contained (production images ship `migrations/` without `lib/`), so the
 * constants live in both.
 *
 * Only that link is rewritten; other entries and their order are preserved, and
 * an entry an admin relabelled keeps its label. Idempotent, and a no-op when
 * the roadmap or module does not exist.
 */
export const SRE_ROADMAP_TITLE = 'SRE y observabilidad para entornos cloud'
export const SRE_SLO_MODULE_TITLE = 'SLI, SLO y presupuestos de error'

export const SRE_OLD_SLO_RESOURCE = {
  label: 'Google SRE Workbook: SLO Engineering',
  url: 'https://sre.google/workbook/slo-engineering/'
}
export const SRE_NEW_SLO_RESOURCE = {
  label: 'Google SRE Workbook: SLO Engineering Case Studies',
  url: 'https://sre.google/workbook/slo-engineering-case-studies/'
}

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()

// Matching the URL with its quotes keeps the new `-case-studies/` URL out.
function fixResources(stored: string): string {
  return stored
    .split(JSON.stringify(SRE_OLD_SLO_RESOURCE)).join(JSON.stringify(SRE_NEW_SLO_RESOURCE))
    .split(JSON.stringify(SRE_OLD_SLO_RESOURCE.url)).join(JSON.stringify(SRE_NEW_SLO_RESOURCE.url))
}

/** Returns how many modules were fixed. */
export async function fixSreResourceUrl(db: DatabaseClient): Promise<number> {
  // Cheap pre-check outside the lock so normal startups never take it.
  const probe = await db.get<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM modules WHERE official_resources LIKE ?',
    [`%${JSON.stringify(SRE_OLD_SLO_RESOURCE.url)}%`]
  )
  if (Number(probe?.count ?? 0) === 0) return 0

  return withBootstrapLock(db, CATALOG_SEED_LOCK, async (tx) => {
    const roadmaps = await tx.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps')
    const roadmapIds = roadmaps.filter(row => norm(row.title) === norm(SRE_ROADMAP_TITLE)).map(row => row.id)
    let fixedModules = 0

    for (const roadmapId of roadmapIds) {
      const modules = await tx.all<{ id: number; title: string; official_resources: string | null }>(
        'SELECT id, title, official_resources FROM modules WHERE roadmap_id = ?',
        [roadmapId]
      )

      for (const mod of modules.filter(row => norm(row.title) === norm(SRE_SLO_MODULE_TITLE))) {
        const stored = mod.official_resources ?? ''
        const fixed = fixResources(stored)
        if (fixed === stored) continue

        await tx.run('UPDATE modules SET official_resources = ? WHERE id = ?', [fixed, mod.id])
        console.info(`SRE resource URL fix: module ${mod.id} updated`)
        fixedModules += 1
      }
    }
    return fixedModules
  })
}

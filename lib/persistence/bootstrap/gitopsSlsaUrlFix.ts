import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

/**
 * SQLite twin of migrations/0018_gitops_slsa_spec_url.ts (SQLite does not run
 * the Kysely migrations). Replaces the retired SLSA 1.0 official resource in two
 * modules of the GitOps roadmap. Keep both files in sync: the migration is
 * self-contained (production images ship `migrations/` without `lib/`), so the
 * constants live in both.
 *
 * Only that link is rewritten; other entries and their order are preserved, and
 * an entry an admin relabelled keeps its label. Idempotent, and a no-op when
 * the roadmap or modules do not exist.
 */
export const GITOPS_ROADMAP_TITLE = 'GitOps y CI/CD avanzado con GitHub Actions y Argo CD'
export const GITOPS_SLSA_MODULE_TITLES = [
  'Imágenes de contenedor: SBOM, firma y procedencia',
  'Proyecto final: plataforma de entrega de commit a producción'
]

export const GITOPS_OLD_SLSA_RESOURCE = {
  label: 'SLSA: especificación 1.0',
  url: 'https://slsa.dev/spec/v1.0/'
}
export const GITOPS_NEW_SLSA_RESOURCE = {
  label: 'SLSA: especificación 1.2',
  url: 'https://slsa.dev/spec/v1.2/'
}

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()

// Matching the URL with its quotes keeps other pages under /spec/v1.0/ out.
function fixResources(stored: string): string {
  return stored
    .split(JSON.stringify(GITOPS_OLD_SLSA_RESOURCE)).join(JSON.stringify(GITOPS_NEW_SLSA_RESOURCE))
    .split(JSON.stringify(GITOPS_OLD_SLSA_RESOURCE.url)).join(JSON.stringify(GITOPS_NEW_SLSA_RESOURCE.url))
}

/** Returns how many modules were fixed. */
export async function fixGitopsSlsaUrl(db: DatabaseClient): Promise<number> {
  // Cheap pre-check outside the lock. Other roadmaps may legitimately hold the
  // same URL, so the lock can still be taken without anything to fix.
  const probe = await db.get<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM modules WHERE official_resources LIKE ?',
    [`%${JSON.stringify(GITOPS_OLD_SLSA_RESOURCE.url)}%`]
  )
  if (Number(probe?.count ?? 0) === 0) return 0

  return withBootstrapLock(db, CATALOG_SEED_LOCK, async (tx) => {
    const roadmaps = await tx.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps')
    const roadmapIds = roadmaps.filter(row => norm(row.title) === norm(GITOPS_ROADMAP_TITLE)).map(row => row.id)
    const titles = GITOPS_SLSA_MODULE_TITLES.map(norm)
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
        console.info(`GitOps SLSA URL fix: module ${mod.id} updated`)
        fixedModules += 1
      }
    }
    return fixedModules
  })
}

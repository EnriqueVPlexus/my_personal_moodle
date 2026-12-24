import { Kysely } from 'kysely'

/**
 * Fixes a dead official resource (HTTP 404) in the module "SLI, SLO y
 * presupuestos de error" of the SRE roadmap: the "SLO Engineering" workbook
 * page lives at `.../slo-engineering-case-studies/`.
 *
 * New installs get the right link from the seed; this migration brings
 * EXISTING Postgres databases in line (SQLite databases get the same fix at
 * startup from lib/persistence/bootstrap/sreResourceUrlFix.ts, since SQLite
 * does not run these migrations).
 *
 * Safe by construction:
 *  - The module is matched by roadmap title + module title (trim and
 *    case-insensitive). Missing roadmap/module: nothing happens.
 *  - `official_resources` is rewritten only when it holds the old URL, as text
 *    replacement of the exact stored JSON: the old seed object becomes the new
 *    one; an entry an admin relabelled only gets its URL replaced. Every other
 *    entry and the order stay untouched. This file is self-contained because
 *    production images ship `migrations/` without `lib/`.
 *  - The URL is matched including its quotes, so the new `-case-studies/` URL
 *    never matches: idempotent.
 *
 * `down` is a no-op: restoring a dead link is not worth it.
 */
const ROADMAP_TITLE = 'SRE y observabilidad para entornos cloud'
const MODULE_TITLE = 'SLI, SLO y presupuestos de error'

const OLD_RESOURCE = {
  label: 'Google SRE Workbook: SLO Engineering',
  url: 'https://sre.google/workbook/slo-engineering/'
}
const NEW_RESOURCE = {
  label: 'Google SRE Workbook: SLO Engineering Case Studies',
  url: 'https://sre.google/workbook/slo-engineering-case-studies/'
}

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()

function fixResources(stored: string): string {
  return stored
    .split(JSON.stringify(OLD_RESOURCE)).join(JSON.stringify(NEW_RESOURCE))
    .split(JSON.stringify(OLD_RESOURCE.url)).join(JSON.stringify(NEW_RESOURCE.url))
}

export async function up(db: Kysely<any>): Promise<void> {
  const roadmaps = await db.selectFrom('roadmaps').select(['id', 'title']).execute()
  const roadmapIds = roadmaps.filter(row => norm(row.title) === norm(ROADMAP_TITLE)).map(row => row.id)
  if (roadmapIds.length === 0) return

  const modules = await db
    .selectFrom('modules')
    .select(['id', 'title', 'official_resources'])
    .where('roadmap_id', 'in', roadmapIds)
    .execute()

  for (const mod of modules.filter(row => norm(row.title) === norm(MODULE_TITLE))) {
    const stored = String(mod.official_resources ?? '')
    const fixed = fixResources(stored)
    if (fixed === stored) continue

    await db.updateTable('modules').set({ official_resources: fixed }).where('id', '=', mod.id).execute()
    console.info(`0017: module ${mod.id} official resource URL fixed`)
  }
}

export async function down(_db: Kysely<any>): Promise<void> {
  // No-op: the dead link is not restored.
}

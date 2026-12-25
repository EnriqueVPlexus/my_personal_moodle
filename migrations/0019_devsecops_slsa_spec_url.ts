import { Kysely } from 'kysely'

/**
 * Replaces a retired official resource (SLSA specification 1.1) with the
 * current 1.2 one in two modules of the DevSecOps roadmap.
 *
 * New installs get the right link from the seed; this migration brings
 * EXISTING Postgres databases in line (SQLite databases get the same fix at
 * startup from lib/persistence/bootstrap/devsecopsSlsaUrlFix.ts, since SQLite
 * does not run these migrations).
 *
 * Safe by construction:
 *  - Modules are matched by roadmap title + module title (trim and
 *    case-insensitive). Missing roadmap/module: nothing happens.
 *  - `official_resources` is rewritten only when it holds the old URL, as text
 *    replacement of the exact stored JSON: the old seed object becomes the new
 *    one; an entry an admin relabelled only gets its URL replaced. Every other
 *    entry and the order stay untouched. This file is self-contained because
 *    production images ship `migrations/` without `lib/`.
 *  - The URL is matched including its quotes, so other pages under
 *    `/spec/v1.1/` never match; the new URL does not either: idempotent.
 *
 * `down` is a no-op: restoring a retired link is not worth it.
 */
const ROADMAP_TITLE = 'DevSecOps y seguridad de la cadena de suministro'
const MODULE_TITLES = [
  'Builds seguros, reproducibles y con procedencia',
  'Proyecto final: pipeline de entrega verificable'
]

const OLD_RESOURCE = {
  label: 'SLSA specification',
  url: 'https://slsa.dev/spec/v1.1/'
}
const NEW_RESOURCE = {
  label: 'SLSA specification',
  url: 'https://slsa.dev/spec/v1.2/'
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

  const titles = MODULE_TITLES.map(norm)
  for (const mod of modules.filter(row => titles.includes(norm(row.title)))) {
    const stored = String(mod.official_resources ?? '')
    const fixed = fixResources(stored)
    if (fixed === stored) continue

    await db.updateTable('modules').set({ official_resources: fixed }).where('id', '=', mod.id).execute()
    console.info(`0019: module ${mod.id} official resource URL fixed`)
  }
}

export async function down(_db: Kysely<any>): Promise<void> {
  // No-op: the retired link is not restored.
}

import { createHash } from 'node:crypto'
import { COLUMN_FIXES, planSeedSync, syncSeedMetadata } from '../../../migrations/0023_seed_metadata_sync'
import { FOLLOW_UP_FIXES, planFollowUpSync, syncFollowUp } from '../../../migrations/0024_seed_metadata_follow_up'
import {
  planColumnSync,
  SEED_FIXES,
  syncColumns,
  type SeedFix,
  type SyncStore
} from '../../../migrations/0025_seed_levels_durations_links'
import {
  CONTENT_FIXES,
  planQuizAndTitleSync,
  QUIZ_FIXES,
  syncQuizzesAndTitles
} from '../../../migrations/0026_module_quizzes_lesson_titles'
import { EXPANSION_FIXES, planExpansion, syncExpansion } from '../../../migrations/0027_roadmap_expansion_modules'
import { retiredExpansionItems } from './roadmapSeed'
import { seedItemLedger } from './seedItemLedger'
import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

type SyncStep = {
  fixes: SeedFix[]
  plan(store: SyncStore): Promise<{ writes: number; skipped: string[] }>
  sync(store: SyncStore): Promise<number>
}

/** A migration built on the generic engine of 0025. */
const columnStep = (fixes: SeedFix[]): SyncStep => ({
  fixes,
  plan: async store => {
    const { writes, skipped } = await planColumnSync(store, fixes)
    return { writes: writes.length, skipped }
  },
  sync: store => syncColumns(store, fixes)
})

/**
 * SQLite twins of the seed sync migrations, oldest first (SQLite does not run
 * the Kysely migrations). Data and logic live in the migrations, which must stay
 * self-contained. A later one of the same kind is one more entry:
 * `columnStep(ITS_FIXES)`.
 */
const STEPS: SyncStep[] = [
  {
    fixes: COLUMN_FIXES,
    plan: async store => {
      const { statements, skipped } = await planSeedSync(store)
      return { writes: statements.length, skipped }
    },
    sync: syncSeedMetadata
  },
  {
    fixes: FOLLOW_UP_FIXES,
    plan: async store => {
      const { writes, skipped } = await planFollowUpSync(store)
      return { writes: writes.length, skipped }
    },
    sync: syncFollowUp
  },
  columnStep(SEED_FIXES),
  {
    fixes: [...QUIZ_FIXES, ...CONTENT_FIXES],
    plan: planQuizAndTitleSync,
    sync: syncQuizzesAndTitles
  },
  {
    // Also inserts modules and lessons, once each: the ledger remembers them.
    fixes: EXPANSION_FIXES,
    plan: async store => {
      const ledger = seedItemLedger(store)
      const { writes, skipped } = await planExpansion(store, ledger)
      return { writes: writes + (await retiredExpansionItems(store, ledger)).length, skipped }
    },
    sync: async store => {
      const ledger = seedItemLedger(store)
      const changed = await syncExpansion(store, ledger)
      for (const item of await retiredExpansionItems(store, ledger)) await ledger.add(item)
      return changed
    }
  }
]

/**
 * Adds what the migrations do not need (they run once): the startup cheap check,
 * the lock and the chaining of all of them.
 *
 * Returns how many rows changed.
 */
export async function syncBundledSeedMetadata(db: DatabaseClient): Promise<number> {
  // cheap check outside the lock
  let pending = 0
  const skipped = new Set<string>()
  for (const [index, step] of STEPS.entries()) {
    const plan = await step.plan(await asSeenBy(db, index))
    pending += plan.writes
    for (const note of plan.skipped) skipped.add(note)
  }
  if (pending === 0) {
    for (const note of skipped) console.warn(`Seed sync: ${note}`)
    return 0
  }
  return withBootstrapLock(db, CATALOG_SEED_LOCK, async tx => {
    let changed = 0
    for (const [index, step] of STEPS.entries()) changed += await step.sync(await asSeenBy(tx, index))
    return changed
  })
}

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()
const DURATION_COLUMNS = ['duration', 'duration_weeks_min', 'duration_weeks_max']

/**
 * All steps run on every start, and each one predates the values of the later
 * ones: it would take them for admin edits (warning each time) or even for old
 * values to replace. So a column that a later step also owns is shown to this
 * step as already synced when it holds a later value or one this step does not
 * know; only the last owner judges it. The duration columns are hidden together,
 * because they change together.
 */
async function asSeenBy(db: DatabaseClient, index: number): Promise<SyncStore> {
  const step = STEPS[index]
  const later = STEPS.slice(index + 1).flatMap(next => next.fixes)
  const store: SyncStore = {
    run: (query, params) => db.run(query, params),
    all: (query, params) => db.all<any>(query, params)
  }
  if (later.length === 0) return store

  const titles = new Map<number, string>(
    (await db.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps')).map(row => [row.id, row.title])
  )
  const sameTarget = (a: SeedFix, b: SeedFix) => a.roadmap === b.roadmap && a.module === b.module && a.column === b.column

  const supersededBy = (own: SeedFix, stored: unknown) => {
    const owners = later.filter(fix => sameTarget(fix, own))
    if (owners.length === 0 || norm(stored) === '') return false
    const weeks = own.column.startsWith('duration_weeks')
    const value = weeks ? Number(stored) : String(stored)
    if (value === own.to) return false
    if (owners.some(fix => fix.to === value)) return true
    return !own.from.includes(weeks ? value : createHash('sha256').update(String(value), 'utf8').digest('hex'))
  }

  const present = (row: any) => {
    // Module rows come with `roadmap_title` or `roadmap_id`; roadmap rows carry `methodology`.
    const isModule = row.roadmap_title !== undefined || row.roadmap_id !== undefined
    if (!isModule && row.methodology === undefined) return row
    const roadmap = norm(isModule ? row.roadmap_title ?? titles.get(row.roadmap_id) : row.title)
    const own = step.fixes.filter(fix => norm(fix.roadmap) === roadmap &&
      (isModule ? norm(fix.module) === norm(row.title) : !fix.module))
    const hidden = own.filter(fix => fix.column in row && supersededBy(fix, row[fix.column]))
    const hideDuration = hidden.some(fix => DURATION_COLUMNS.includes(fix.column))
    const seen = { ...row }
    for (const fix of own) {
      if (hidden.includes(fix) || (hideDuration && DURATION_COLUMNS.includes(fix.column))) seen[fix.column] = fix.to
    }
    return seen
  }

  return { run: store.run, all: async (query, params) => (await store.all(query, params)).map(present) }
}

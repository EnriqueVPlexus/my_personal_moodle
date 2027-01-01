import { COLUMN_FIXES, planSeedSync, syncSeedMetadata, type SeedSyncStore } from '../../../migrations/0023_seed_metadata_sync'
import { FOLLOW_UP_FIXES, planFollowUpSync, syncFollowUp } from '../../../migrations/0024_seed_metadata_follow_up'
import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

/**
 * SQLite twin of migrations 0023_seed_metadata_sync.ts and
 * 0024_seed_metadata_follow_up.ts (SQLite does not run the Kysely migrations).
 * Data and logic live in the migrations, which must stay self-contained; this
 * adds the startup cheap check, the lock and the chaining of both.
 *
 * Returns how many rows changed.
 */
export async function syncBundledSeedMetadata(db: DatabaseClient): Promise<number> {
  // cheap check outside the lock
  const plan = await planSeedSync(asSeenBy0023(db))
  const followUp = await planFollowUpSync(db)
  if (plan.statements.length === 0 && followUp.writes.length === 0) {
    for (const note of [...plan.skipped, ...followUp.skipped]) console.warn(`Seed sync: ${note}`)
    return 0
  }
  return withBootstrapLock(db, CATALOG_SEED_LOCK, async tx =>
    await syncSeedMetadata(asSeenBy0023(tx)) + await syncFollowUp(tx)
  )
}

/**
 * Both run on every start, and 0023 predates the texts of 0024: it would take
 * them for admin edits and warn each time. It reads them as its own target, so
 * it leaves those columns alone.
 */
function asSeenBy0023(db: DatabaseClient): SeedSyncStore {
  return {
    run: (query, params) => db.run(query, params),
    all: async (query, params) => (await db.all<any>(query, params)).map(row => {
      const seen = { ...row }
      for (const later of FOLLOW_UP_FIXES) {
        if (seen[later.column] !== later.to) continue
        const earlier = COLUMN_FIXES.find(fix =>
          fix.roadmap === later.roadmap && fix.module === later.module && fix.column === later.column)
        if (earlier) seen[later.column] = earlier.to
      }
      return seen
    })
  }
}

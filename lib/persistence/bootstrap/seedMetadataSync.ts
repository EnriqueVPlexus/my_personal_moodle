import { planSeedSync, syncSeedMetadata } from '../../../migrations/0023_seed_metadata_sync'
import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

/**
 * SQLite twin of migrations/0023_seed_metadata_sync.ts (SQLite does not run the
 * Kysely migrations). Data and logic live in the migration, which must stay
 * self-contained; this only adds the startup cheap check and the lock.
 *
 * Returns how many rows changed.
 */
export async function syncBundledSeedMetadata(db: DatabaseClient): Promise<number> {
  const plan = await planSeedSync(db) // cheap check outside the lock
  if (plan.statements.length === 0) {
    for (const note of plan.skipped) console.warn(`Seed sync: ${note}`)
    return 0
  }
  return withBootstrapLock(db, CATALOG_SEED_LOCK, tx => syncSeedMetadata(tx))
}

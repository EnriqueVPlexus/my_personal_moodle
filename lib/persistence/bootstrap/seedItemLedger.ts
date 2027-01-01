import type { ExpansionLedger } from '../../../migrations/0027_roadmap_expansion_modules'
import type { SyncStore } from '../../../migrations/0025_seed_levels_durations_links'

/**
 * SQLite-only record of the seed items that were inserted or found once
 * (table `seed_item_ledger`). SQLite runs the seed syncs on every start, and an
 * item listed here is never inserted again, even if an admin deleted or renamed
 * it. Postgres runs each migration once and does not have the table.
 */
export const seedItemLedger = (store: Pick<SyncStore, 'all' | 'run'>): ExpansionLedger => ({
  has: async item => (await store.all('SELECT item FROM seed_item_ledger WHERE item = ?', [item])).length > 0,
  add: async item => {
    await store.run('INSERT OR IGNORE INTO seed_item_ledger (item) VALUES (?)', [item])
  }
})

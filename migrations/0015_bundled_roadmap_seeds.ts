import { Kysely, sql } from 'kysely'

/**
 * Tracks which bundled roadmaps (by stable seed key) were ever seeded or
 * adopted in this database, so later releases can add newly bundled roadmaps
 * without resurrecting deleted ones or duplicating renamed ones.
 *
 * `roadmap_id` deliberately has NO foreign key: the row must survive the
 * roadmap's deletion and acts as a tombstone.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS bundled_roadmap_seeds (
      seed_key TEXT PRIMARY KEY,
      roadmap_id INTEGER,
      seeded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`DROP TABLE IF EXISTS bundled_roadmap_seeds`.execute(db)
}

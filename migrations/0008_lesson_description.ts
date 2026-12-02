import { Kysely, sql } from 'kysely'

/**
 * Adds a nullable `description` column to `lessons` so admins/mentors can store
 * specific guidelines for each lesson without duplicating parent module content.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE lessons ADD COLUMN IF NOT EXISTS description TEXT`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE lessons DROP COLUMN IF EXISTS description`.execute(db)
}

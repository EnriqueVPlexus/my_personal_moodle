import { Kysely, sql } from 'kysely'

/**
 * Adds a nullable `content` column to `lessons` holding the lesson's study
 * material as Markdown. `description` stays as the short plain-text summary.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE lessons ADD COLUMN IF NOT EXISTS content TEXT`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE lessons DROP COLUMN IF EXISTS content`.execute(db)
}

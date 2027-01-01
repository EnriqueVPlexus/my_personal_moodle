import { Kysely, sql } from 'kysely'

/**
 * Adds optional start/expiration window columns (`starts_at`, `expires_at`)
 * to both direct (`user_roadmap_access`) and group (`user_group_roadmaps`)
 * roadmap assignments so access can be time-bounded without deleting
 * historical learner progress.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE user_roadmap_access ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE user_roadmap_access ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE user_group_roadmaps ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE user_group_roadmaps ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE user_group_roadmaps DROP COLUMN IF EXISTS expires_at`.execute(db)
  await sql`ALTER TABLE user_group_roadmaps DROP COLUMN IF EXISTS starts_at`.execute(db)
  await sql`ALTER TABLE user_roadmap_access DROP COLUMN IF EXISTS expires_at`.execute(db)
  await sql`ALTER TABLE user_roadmap_access DROP COLUMN IF EXISTS starts_at`.execute(db)
}

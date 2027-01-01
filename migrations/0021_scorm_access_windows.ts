import { Kysely, sql } from 'kysely'

/**
 * Adds optional start/expiration window columns (`starts_at`, `expires_at`)
 * to global SCORM courses (`training_courses`), direct course assignments
 * (`training_course_access`), and group course assignments (`user_group_courses`).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE training_courses ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE training_courses ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE training_course_access ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE training_course_access ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE user_group_courses ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ`.execute(db)
  await sql`ALTER TABLE user_group_courses ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ`.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await sql`ALTER TABLE user_group_courses DROP COLUMN IF EXISTS expires_at`.execute(db)
  await sql`ALTER TABLE user_group_courses DROP COLUMN IF EXISTS starts_at`.execute(db)
  await sql`ALTER TABLE training_course_access DROP COLUMN IF EXISTS expires_at`.execute(db)
  await sql`ALTER TABLE training_course_access DROP COLUMN IF EXISTS starts_at`.execute(db)
  await sql`ALTER TABLE training_courses DROP COLUMN IF EXISTS expires_at`.execute(db)
  await sql`ALTER TABLE training_courses DROP COLUMN IF EXISTS starts_at`.execute(db)
}

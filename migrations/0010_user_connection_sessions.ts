import { Kysely } from 'kysely'

/**
 * Adds `user_connection_sessions` to track active presence windows and
 * accurate per-visit durations independently from the 7-day auth cookie.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('user_connection_sessions')
    .ifNotExists()
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('started_at', 'timestamptz', (col) => col.notNull())
    .addColumn('last_seen_at', 'timestamptz', (col) => col.notNull())
    .addColumn('ended_at', 'timestamptz')
    .addColumn('duration_seconds', 'integer', (col) => col.notNull().defaultTo(0))
    .execute()

  await db.schema
    .createIndex('idx_user_connection_sessions_user_started')
    .ifNotExists()
    .on('user_connection_sessions')
    .columns(['user_id', 'started_at'])
    .execute()

  await db.schema
    .createIndex('idx_user_connection_sessions_user_ended')
    .ifNotExists()
    .on('user_connection_sessions')
    .columns(['user_id', 'ended_at'])
    .execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('user_connection_sessions').ifExists().execute()
}

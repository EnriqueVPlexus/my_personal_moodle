import { Kysely, sql } from 'kysely'

/**
 * Adds `issue_reports` so authenticated users can submit internal bug reports,
 * content errata, and improvement suggestions, and admins can triage them.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('issue_reports')
    .ifNotExists()
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('reporter_user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('category', 'text', (col) => col.notNull())
    .addColumn('title', 'text', (col) => col.notNull())
    .addColumn('description', 'text', (col) => col.notNull())
    .addColumn('page_path', 'text')
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('open'))
    .addColumn('admin_note', 'text')
    .addColumn('reviewed_by_user_id', 'integer', (col) =>
      col.references('users.id').onDelete('set null')
    )
    .addColumn('reviewed_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .execute()

  await db.schema
    .createIndex('idx_issue_reports_reporter')
    .ifNotExists()
    .on('issue_reports')
    .columns(['reporter_user_id', 'created_at'])
    .execute()

  await db.schema
    .createIndex('idx_issue_reports_status')
    .ifNotExists()
    .on('issue_reports')
    .columns(['status', 'created_at'])
    .execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('issue_reports').ifExists().execute()
}

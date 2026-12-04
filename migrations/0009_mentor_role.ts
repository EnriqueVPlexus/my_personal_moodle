import { Kysely, sql } from 'kysely'

/**
 * Introduces the `mentor` role scoping tables (`mentor_roadmaps` and `mentor_students`)
 * and migrates existing students (`role = 'user'`) to explicit roadmap enrollment while
 * preserving any roadmaps they have already started.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('mentor_roadmaps')
    .ifNotExists()
    .addColumn('mentor_user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('roadmap_id', 'integer', (col) =>
      col.notNull().references('roadmaps.id').onDelete('cascade')
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
    .addPrimaryKeyConstraint('mentor_roadmaps_pkey', ['mentor_user_id', 'roadmap_id'])
    .execute()

  await db.schema
    .createIndex('idx_mentor_roadmaps_roadmap_id')
    .ifNotExists()
    .on('mentor_roadmaps')
    .column('roadmap_id')
    .execute()

  await db.schema
    .createTable('mentor_students')
    .ifNotExists()
    .addColumn('mentor_user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('student_user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`))
    .addPrimaryKeyConstraint('mentor_students_pkey', ['mentor_user_id', 'student_user_id'])
    .execute()

  await db.schema
    .createIndex('idx_mentor_students_student_user_id')
    .ifNotExists()
    .on('mentor_students')
    .column('student_user_id')
    .execute()

  await sql`
    INSERT INTO user_roadmap_access (user_id, roadmap_id)
    SELECT DISTINCT urp.user_id, urp.roadmap_id
    FROM user_roadmap_progress urp
    JOIN users u ON u.id = urp.user_id
    WHERE u.role = 'user' AND u.can_view_all_roadmaps = 1
    ON CONFLICT (user_id, roadmap_id) DO NOTHING
  `.execute(db)

  await sql`
    UPDATE users SET can_view_all_roadmaps = 0 WHERE role = 'user'
  `.execute(db)
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('mentor_students').ifExists().execute()
  await db.schema.dropTable('mentor_roadmaps').ifExists().execute()
}

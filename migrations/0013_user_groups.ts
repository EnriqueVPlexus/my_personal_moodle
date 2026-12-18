import { Kysely, sql } from 'kysely'

/**
 * Adds organizational/cohort user groups (`user_groups`), group learners
 * (`user_group_members`), group mentors (`user_group_mentors`), and inherited
 * group assignments for roadmaps (`user_group_roadmaps`) and SCORM courses
 * (`user_group_courses`).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('user_groups')
    .ifNotExists()
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('description', 'text')
    .addColumn('scope', 'text', (col) => col.notNull().defaultTo('admin'))
    .addColumn('created_by_user_id', 'integer', (col) =>
      col.references('users.id').onDelete('set null')
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .execute()

  await db.schema
    .createIndex('idx_user_groups_scope')
    .ifNotExists()
    .on('user_groups')
    .columns(['scope'])
    .execute()

  await db.schema
    .createIndex('idx_user_groups_created_by')
    .ifNotExists()
    .on('user_groups')
    .columns(['created_by_user_id'])
    .execute()

  await db.schema
    .createTable('user_group_members')
    .ifNotExists()
    .addColumn('group_id', 'integer', (col) =>
      col.notNull().references('user_groups.id').onDelete('cascade')
    )
    .addColumn('user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addPrimaryKeyConstraint('pk_user_group_members', ['group_id', 'user_id'])
    .execute()

  await db.schema
    .createIndex('idx_user_group_members_user_id')
    .ifNotExists()
    .on('user_group_members')
    .columns(['user_id'])
    .execute()

  await db.schema
    .createTable('user_group_mentors')
    .ifNotExists()
    .addColumn('group_id', 'integer', (col) =>
      col.notNull().references('user_groups.id').onDelete('cascade')
    )
    .addColumn('mentor_user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addPrimaryKeyConstraint('pk_user_group_mentors', ['group_id', 'mentor_user_id'])
    .execute()

  await db.schema
    .createIndex('idx_user_group_mentors_mentor_user_id')
    .ifNotExists()
    .on('user_group_mentors')
    .columns(['mentor_user_id'])
    .execute()

  await db.schema
    .createTable('user_group_roadmaps')
    .ifNotExists()
    .addColumn('group_id', 'integer', (col) =>
      col.notNull().references('user_groups.id').onDelete('cascade')
    )
    .addColumn('roadmap_id', 'integer', (col) =>
      col.notNull().references('roadmaps.id').onDelete('cascade')
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addPrimaryKeyConstraint('pk_user_group_roadmaps', ['group_id', 'roadmap_id'])
    .execute()

  await db.schema
    .createIndex('idx_user_group_roadmaps_roadmap_id')
    .ifNotExists()
    .on('user_group_roadmaps')
    .columns(['roadmap_id'])
    .execute()

  await db.schema
    .createTable('user_group_courses')
    .ifNotExists()
    .addColumn('group_id', 'integer', (col) =>
      col.notNull().references('user_groups.id').onDelete('cascade')
    )
    .addColumn('course_id', 'integer', (col) =>
      col.notNull().references('training_courses.id').onDelete('cascade')
    )
    .addColumn('created_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addPrimaryKeyConstraint('pk_user_group_courses', ['group_id', 'course_id'])
    .execute()

  await db.schema
    .createIndex('idx_user_group_courses_course_id')
    .ifNotExists()
    .on('user_group_courses')
    .columns(['course_id'])
    .execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('user_group_courses').ifExists().execute()
  await db.schema.dropTable('user_group_roadmaps').ifExists().execute()
  await db.schema.dropTable('user_group_mentors').ifExists().execute()
  await db.schema.dropTable('user_group_members').ifExists().execute()
  await db.schema.dropTable('user_groups').ifExists().execute()
}

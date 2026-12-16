import { Kysely, sql } from 'kysely'

/**
 * Adds SCORM training courses (`training_courses`), per-user course assignments
 * (`training_course_access`), and learner SCORM CMI progress tracking
 * (`user_training_course_progress`).
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.schema
    .createTable('training_courses')
    .ifNotExists()
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('title', 'text', (col) => col.notNull())
    .addColumn('description', 'text')
    .addColumn('category', 'text', (col) => col.notNull().defaultTo('general'))
    .addColumn('scorm_version', 'text', (col) => col.notNull())
    .addColumn('manifest_identifier', 'text')
    .addColumn('launch_path', 'text', (col) => col.notNull())
    .addColumn('launch_parameters', 'text')
    .addColumn('storage_key', 'text', (col) => col.notNull().unique())
    .addColumn('package_size_bytes', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('estimated_minutes', 'integer')
    .addColumn('is_mandatory', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('is_published', 'integer', (col) => col.notNull().defaultTo(1))
    .addColumn('visibility', 'text', (col) => col.notNull().defaultTo('all'))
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
    .createIndex('idx_training_courses_published_visibility')
    .ifNotExists()
    .on('training_courses')
    .columns(['is_published', 'visibility'])
    .execute()

  await db.schema
    .createIndex('idx_training_courses_category')
    .ifNotExists()
    .on('training_courses')
    .columns(['category'])
    .execute()

  await db.schema
    .createTable('training_course_access')
    .ifNotExists()
    .addColumn('course_id', 'integer', (col) =>
      col.notNull().references('training_courses.id').onDelete('cascade')
    )
    .addColumn('user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('assigned_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addPrimaryKeyConstraint('pk_training_course_access', ['course_id', 'user_id'])
    .execute()

  await db.schema
    .createIndex('idx_training_course_access_user_id')
    .ifNotExists()
    .on('training_course_access')
    .columns(['user_id'])
    .execute()

  await db.schema
    .createTable('user_training_course_progress')
    .ifNotExists()
    .addColumn('id', 'serial', (col) => col.primaryKey())
    .addColumn('user_id', 'integer', (col) =>
      col.notNull().references('users.id').onDelete('cascade')
    )
    .addColumn('course_id', 'integer', (col) =>
      col.notNull().references('training_courses.id').onDelete('cascade')
    )
    .addColumn('status', 'text', (col) => col.notNull().defaultTo('not_started'))
    .addColumn('completion_percent', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('score_raw', 'real')
    .addColumn('score_min', 'real')
    .addColumn('score_max', 'real')
    .addColumn('score_scaled', 'real')
    .addColumn('lesson_location', 'text')
    .addColumn('suspend_data', 'text')
    .addColumn('cmi_data', 'text')
    .addColumn('total_time_seconds', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('started_at', 'timestamptz')
    .addColumn('completed_at', 'timestamptz')
    .addColumn('last_accessed_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addColumn('updated_at', 'timestamptz', (col) =>
      col.notNull().defaultTo(sql`CURRENT_TIMESTAMP`)
    )
    .addUniqueConstraint('uq_user_training_course_progress', ['user_id', 'course_id'])
    .execute()

  await db.schema
    .createIndex('idx_user_training_course_progress_user')
    .ifNotExists()
    .on('user_training_course_progress')
    .columns(['user_id'])
    .execute()

  await db.schema
    .createIndex('idx_user_training_course_progress_course')
    .ifNotExists()
    .on('user_training_course_progress')
    .columns(['course_id'])
    .execute()

  await db.schema
    .createIndex('idx_user_training_course_progress_status')
    .ifNotExists()
    .on('user_training_course_progress')
    .columns(['status'])
    .execute()
}

export async function down(db: Kysely<any>): Promise<void> {
  await db.schema.dropTable('user_training_course_progress').ifExists().execute()
  await db.schema.dropTable('training_course_access').ifExists().execute()
  await db.schema.dropTable('training_courses').ifExists().execute()
}

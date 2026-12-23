import { Selectable } from 'kysely'
import type { DatabaseClient } from '../../../persistence/database'
import type { PostgresDb } from '../../../persistence/postgresDb'
import { getQueryDatabase, LessonsTable } from '../../../persistence/kyselyDatabase'
import type { LessonRepository } from '../ports'

export type LessonRow = Selectable<LessonsTable>
export type LessonWithRoadmapId = LessonRow & { roadmap_id: number }

function pool(db: DatabaseClient) {
  return (db as PostgresDb).getPool()
}

export async function findLessonsByModuleId(db: DatabaseClient, moduleId: number | string): Promise<LessonRow[]> {
  if (db.backend !== 'postgres') {
    return db.all<LessonRow>('SELECT * FROM lessons WHERE module_id = ? ORDER BY id', [moduleId])
  }

  return getQueryDatabase(pool(db))
    .selectFrom('lessons')
    .selectAll()
    .where('module_id', '=', Number(moduleId))
    .orderBy('id')
    .execute()
}

export async function findLessonById(db: DatabaseClient, id: number | string): Promise<LessonRow | undefined> {
  if (db.backend !== 'postgres') {
    return db.get<LessonRow>('SELECT * FROM lessons WHERE id = ?', [id])
  }

  return getQueryDatabase(pool(db))
    .selectFrom('lessons')
    .selectAll()
    .where('id', '=', Number(id))
    .executeTakeFirst()
}

const SQLITE_LESSON_WITH_ROADMAP_ID = `
  SELECT lessons.*, modules.roadmap_id
  FROM lessons
  INNER JOIN modules ON modules.id = lessons.module_id
  WHERE lessons.id = ?
`

export async function findLessonWithRoadmapId(db: DatabaseClient, id: number | string): Promise<LessonWithRoadmapId | undefined> {
  if (db.backend !== 'postgres') {
    return db.get<LessonWithRoadmapId>(SQLITE_LESSON_WITH_ROADMAP_ID, [id])
  }

  return getQueryDatabase(pool(db))
    .selectFrom('lessons')
    .innerJoin('modules', 'modules.id', 'lessons.module_id')
    .select([
      'lessons.id',
      'lessons.module_id',
      'lessons.title',
      'lessons.description',
      'lessons.content',
      'lessons.completed',
      'modules.roadmap_id'
    ])
    .where('lessons.id', '=', Number(id))
    .executeTakeFirst() as Promise<LessonWithRoadmapId | undefined>
}

export async function insertLesson(
  db: DatabaseClient,
  data: { module_id: number; title: string; description?: string | null; content?: string | null }
): Promise<number> {
  const description = data.description ?? null
  const content = data.content ?? null

  if (db.backend !== 'postgres') {
    const result = await db.run(
      'INSERT INTO lessons (module_id, title, description, content, completed) VALUES (?, ?, ?, ?, ?)',
      [data.module_id, data.title, description, content, 0]
    )
    return result.lastID as number
  }

  const inserted = await getQueryDatabase(pool(db))
    .insertInto('lessons')
    .values({ module_id: data.module_id, title: data.title, description, content, completed: 0 })
    .returning('id')
    .executeTakeFirstOrThrow()
  return inserted.id
}

const SQLITE_UPDATE_LESSON = `
  UPDATE lessons
  SET title = ?,
      completed = ?,
      description = CASE WHEN ? = 1 THEN ? ELSE description END,
      content = CASE WHEN ? = 1 THEN ? ELSE content END
  WHERE id = ?
`

export async function updateLesson(
  db: DatabaseClient,
  id: number | string,
  data: { title: string; description?: string | null; content?: string | null; completed: boolean }
): Promise<number> {
  const hasDescription = data.description !== undefined
  const hasContent = data.content !== undefined

  if (db.backend !== 'postgres') {
    const result = await db.run(SQLITE_UPDATE_LESSON, [
      data.title,
      data.completed ? 1 : 0,
      hasDescription ? 1 : 0,
      data.description ?? null,
      hasContent ? 1 : 0,
      data.content ?? null,
      id
    ])
    return result.changes ?? 0
  }

  const values: { title: string; completed: number; description?: string | null; content?: string | null } = {
    title: data.title,
    completed: data.completed ? 1 : 0
  }
  if (hasDescription) values.description = data.description ?? null
  if (hasContent) values.content = data.content ?? null

  const result = await getQueryDatabase(pool(db))
    .updateTable('lessons')
    .set(values)
    .where('id', '=', Number(id))
    .executeTakeFirst()

  return Number(result.numUpdatedRows ?? 0)
}

export async function deleteLesson(db: DatabaseClient, id: number | string): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run('DELETE FROM lessons WHERE id = ?', [id])
    return result.changes ?? 0
  }

  const result = await getQueryDatabase(pool(db))
    .deleteFrom('lessons')
    .where('id', '=', Number(id))
    .executeTakeFirst()

  return Number(result.numDeletedRows ?? 0)
}

export function createLessonRepository(db: DatabaseClient): LessonRepository {
  return {
    findByModuleId: moduleId => findLessonsByModuleId(db, moduleId),
    findById: id => findLessonById(db, id),
    findWithRoadmapId: id => findLessonWithRoadmapId(db, id),
    insert: data => insertLesson(db, data),
    update: (id, data) => updateLesson(db, id, data),
    delete: id => deleteLesson(db, id)
  }
}

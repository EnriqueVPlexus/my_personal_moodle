import { Selectable, sql, Updateable } from 'kysely'
import type { DatabaseClient } from '../../../persistence/database'
import type { PostgresDb } from '../../../persistence/postgresDb'
import { getQueryDatabase, ModulesTable } from '../../../persistence/kyselyDatabase'
import type { ModuleRepository } from '../ports'
import { PUBLIC_MODULE_COLUMNS, publicModuleColumnsSql } from '../publicModule'
import type { ModuleCoreInsert, ModuleCoreUpdate, ModuleQuizUpdate, ModuleWithQuizBank } from '../types'

/** Module without its quiz answers: the only shape the list/get queries return. */
export type ModuleRow = Pick<Selectable<ModulesTable>, (typeof PUBLIC_MODULE_COLUMNS)[number]>

const PUBLIC_COLUMNS_SQL = publicModuleColumnsSql()

function pool(db: DatabaseClient) {
  return (db as PostgresDb).getPool()
}

export async function findModulesByRoadmapId(db: DatabaseClient, roadmapId: number | string): Promise<ModuleRow[]> {
  if (db.backend !== 'postgres') {
    return db.all<ModuleRow>(
      `SELECT ${PUBLIC_COLUMNS_SQL} FROM modules WHERE roadmap_id = ? ORDER BY COALESCE(position, id), id`,
      [roadmapId]
    )
  }

  return getQueryDatabase(pool(db))
    .selectFrom('modules')
    .select([...PUBLIC_MODULE_COLUMNS])
    .where('roadmap_id', '=', Number(roadmapId))
    .orderBy(sql`coalesce(position, id)`)
    .orderBy('id')
    .execute()
}

export async function findModulesByRoadmapIds(db: DatabaseClient, roadmapIds: Array<number | string>): Promise<ModuleRow[]> {
  if (roadmapIds.length === 0) return []

  if (db.backend !== 'postgres') {
    return db.all<ModuleRow>(
      `SELECT ${PUBLIC_COLUMNS_SQL} FROM modules WHERE roadmap_id IN (${roadmapIds.map(() => '?').join(', ')}) ORDER BY id DESC`,
      roadmapIds
    )
  }

  return getQueryDatabase(pool(db))
    .selectFrom('modules')
    .select([...PUBLIC_MODULE_COLUMNS])
    .where('roadmap_id', 'in', roadmapIds.map(Number))
    .orderBy('id', 'desc')
    .execute()
}

export async function findAllModules(db: DatabaseClient): Promise<ModuleRow[]> {
  if (db.backend !== 'postgres') {
    return db.all<ModuleRow>(`SELECT ${PUBLIC_COLUMNS_SQL} FROM modules ORDER BY id DESC`)
  }

  return getQueryDatabase(pool(db))
    .selectFrom('modules')
    .select([...PUBLIC_MODULE_COLUMNS])
    .orderBy('id', 'desc')
    .execute()
}

export async function findModuleById(db: DatabaseClient, id: number | string): Promise<ModuleRow | undefined> {
  if (db.backend !== 'postgres') {
    return db.get<ModuleRow>(`SELECT ${PUBLIC_COLUMNS_SQL} FROM modules WHERE id = ?`, [id])
  }

  return getQueryDatabase(pool(db))
    .selectFrom('modules')
    .select([...PUBLIC_MODULE_COLUMNS])
    .where('id', '=', Number(id))
    .executeTakeFirst()
}

/**
 * Internal read for quiz building and grading: the only query that returns
 * `quiz_bank`. Callers must never put the row in a response.
 */
export async function findQuizSourceById(db: DatabaseClient, id: number | string): Promise<ModuleWithQuizBank | undefined> {
  if (db.backend !== 'postgres') {
    return db.get<ModuleWithQuizBank>(`SELECT ${PUBLIC_COLUMNS_SQL}, quiz_bank FROM modules WHERE id = ?`, [id])
  }

  return getQueryDatabase(pool(db))
    .selectFrom('modules')
    .select([...PUBLIC_MODULE_COLUMNS, 'quiz_bank'])
    .where('id', '=', Number(id))
    .executeTakeFirst()
}

const SQLITE_INSERT_MODULE = `
  INSERT INTO modules (roadmap_id, title, level, duration, duration_weeks_min, duration_weeks_max)
  VALUES (?, ?, ?, ?, ?, ?)
`

export async function insertModule(db: DatabaseClient, data: ModuleCoreInsert): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run(SQLITE_INSERT_MODULE, [
      data.roadmap_id,
      data.title,
      data.level,
      data.duration,
      data.duration_weeks_min,
      data.duration_weeks_max
    ])
    return result.lastID as number
  }

  const inserted = await getQueryDatabase(pool(db))
    .insertInto('modules')
    .values(data)
    .returning('id')
    .executeTakeFirstOrThrow()
  return inserted.id
}

const SQLITE_UPDATE_MODULE_CORE = `
  UPDATE modules SET title = ?,
    level = CASE WHEN ? = 1 THEN ? ELSE level END,
    duration = CASE WHEN ? = 1 THEN ? ELSE duration END,
    duration_weeks_min = CASE WHEN ? = 1 THEN ? ELSE duration_weeks_min END,
    duration_weeks_max = CASE WHEN ? = 1 THEN ? ELSE duration_weeks_max END,
    objective = CASE WHEN ? = 1 THEN ? ELSE objective END,
    contents = CASE WHEN ? = 1 THEN ? ELSE contents END,
    importance = CASE WHEN ? = 1 THEN ? ELSE importance END,
    official_resources = CASE WHEN ? = 1 THEN ? ELSE official_resources END,
    support_videos = CASE WHEN ? = 1 THEN ? ELSE support_videos END,
    practical_activity = CASE WHEN ? = 1 THEN ? ELSE practical_activity END,
    deliverable_evidence = CASE WHEN ? = 1 THEN ? ELSE deliverable_evidence END,
    evaluation = CASE WHEN ? = 1 THEN ? ELSE evaluation END
  WHERE id = ?
`

const OPTIONAL_TEXT_PATCH_COLUMNS = [
  'objective',
  'contents',
  'importance',
  'official_resources',
  'support_videos',
  'practical_activity',
  'deliverable_evidence',
  'evaluation'
] as const

export async function updateModuleCore(db: DatabaseClient, id: number | string, patch: ModuleCoreUpdate): Promise<number> {
  const hasLevel = patch.level !== undefined
  const hasDuration = patch.duration !== undefined
  const hasDurationWeeks = patch.durationWeeks !== undefined

  if (db.backend !== 'postgres') {
    const contentParams = OPTIONAL_TEXT_PATCH_COLUMNS.flatMap(col => [
      patch[col] !== undefined ? 1 : 0,
      patch[col] ?? null
    ])
    const result = await db.run(SQLITE_UPDATE_MODULE_CORE, [
      patch.title,
      hasLevel ? 1 : 0,
      patch.level ?? null,
      hasDuration ? 1 : 0,
      patch.duration ?? null,
      hasDurationWeeks ? 1 : 0,
      patch.durationWeeks?.min ?? null,
      hasDurationWeeks ? 1 : 0,
      patch.durationWeeks?.max ?? null,
      ...contentParams,
      id
    ])
    return result.changes ?? 0
  }

  const values: Updateable<ModulesTable> = { title: patch.title }
  if (hasLevel) values.level = patch.level ?? null
  if (hasDuration) values.duration = patch.duration ?? null
  if (hasDurationWeeks) {
    values.duration_weeks_min = patch.durationWeeks?.min ?? null
    values.duration_weeks_max = patch.durationWeeks?.max ?? null
  }
  for (const col of OPTIONAL_TEXT_PATCH_COLUMNS) {
    if (patch[col] !== undefined) values[col] = patch[col] ?? null
  }

  const result = await getQueryDatabase(pool(db))
    .updateTable('modules')
    .set(values)
    .where('id', '=', Number(id))
    .executeTakeFirst()

  return Number(result.numUpdatedRows ?? 0)
}

export async function updateModuleQuiz(db: DatabaseClient, id: number | string, patch: ModuleQuizUpdate): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run(
      `UPDATE modules
       SET quiz_bank = ?, quiz_pass_percentage = ?, quiz_max_attempts = ?, quiz_cooldown_minutes = ?
       WHERE id = ?`,
      [patch.quiz_bank, patch.quiz_pass_percentage, patch.quiz_max_attempts, patch.quiz_cooldown_minutes, id]
    )
    return result.changes ?? 0
  }

  const result = await getQueryDatabase(pool(db))
    .updateTable('modules')
    .set({
      quiz_bank: patch.quiz_bank,
      quiz_pass_percentage: patch.quiz_pass_percentage,
      quiz_max_attempts: patch.quiz_max_attempts,
      quiz_cooldown_minutes: patch.quiz_cooldown_minutes
    })
    .where('id', '=', Number(id))
    .executeTakeFirst()

  return Number(result.numUpdatedRows ?? 0)
}

export async function deleteModule(db: DatabaseClient, id: number | string): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run('DELETE FROM modules WHERE id = ?', [id])
    return result.changes ?? 0
  }

  const result = await getQueryDatabase(pool(db))
    .deleteFrom('modules')
    .where('id', '=', Number(id))
    .executeTakeFirst()

  return Number(result.numDeletedRows ?? 0)
}

export function createModuleRepository(db: DatabaseClient): ModuleRepository {
  return {
    findAll: () => findAllModules(db),
    findByRoadmapId: roadmapId => findModulesByRoadmapId(db, roadmapId),
    findByRoadmapIds: roadmapIds => findModulesByRoadmapIds(db, roadmapIds),
    findById: id => findModuleById(db, id),
    findQuizSourceById: id => findQuizSourceById(db, id),
    insert: data => insertModule(db, data),
    updateCore: (id, patch) => updateModuleCore(db, id, patch),
    updateQuiz: (id, patch) => updateModuleQuiz(db, id, patch),
    delete: id => deleteModule(db, id)
  }
}

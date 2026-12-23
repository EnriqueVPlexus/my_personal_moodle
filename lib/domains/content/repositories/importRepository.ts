import type { DatabaseClient } from '../../../persistence/database'
import { deriveModuleLessonTitles } from '../../../persistence/bootstrap/roadmapSeed'
import {
  RoadmapImportConflictError,
  type NormalizedRoadmapImport,
  type RoadmapImportStrategy
} from '../import'
import { describeLessonContentChange } from '../lessonContent'
import type { ModuleLevel } from '../metadata'
import type { ImportRepository } from '../ports'
import { saveRoadmapMetadata } from './metadataRepository'

/**
 * Writes the whole import (roadmap, metadata, modules) in one transaction:
 * either everything is persisted or nothing is. Statements are plain
 * parameterized SQL on the `tx` client, which both backends translate.
 */
export function persistRoadmapImport(
  db: DatabaseClient,
  roadmap: NormalizedRoadmapImport,
  strategy: RoadmapImportStrategy
) {
  return db.transaction(tx => applyRoadmapImport(tx, roadmap, strategy))
}

async function applyRoadmapImport(
  db: DatabaseClient,
  roadmap: NormalizedRoadmapImport,
  strategy: RoadmapImportStrategy
) {
  const existing = await db.get('SELECT id FROM roadmaps WHERE title = ?', [roadmap.title])
  if (strategy === 'create' && existing) throw new RoadmapImportConflictError('already_exists')
  if (strategy === 'update' && !existing) throw new RoadmapImportConflictError('not_found')

  let roadmapId = existing?.id
  const roadmapValues = [
    roadmap.title,
    roadmap.description,
    roadmap.duration,
    roadmap.duration_weeks_min,
    roadmap.duration_weeks_max,
    JSON.stringify(roadmap.objectives),
    JSON.stringify(roadmap.methodology),
    JSON.stringify(roadmap.evaluation_weights),
    roadmap.version,
    roadmap.published_at
  ]
  if (roadmapId) {
    await db.run(
      `UPDATE roadmaps SET title = ?, description = ?, duration = ?, duration_weeks_min = ?,
       duration_weeks_max = ?, objectives = ?, methodology = ?, evaluation_weights = ?,
       version = ?, published_at = ? WHERE id = ?`,
      [...roadmapValues, roadmapId]
    )
  } else {
    const result = await db.run(
      `INSERT INTO roadmaps (
         title, description, duration, duration_weeks_min, duration_weeks_max,
         objectives, methodology, evaluation_weights, version, published_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      roadmapValues
    )
    roadmapId = result.lastID
  }

  await saveRoadmapMetadata(db, roadmapId, roadmap.category, roadmap.topics)
  let createdModules = 0
  let updatedModules = 0
  let contentAdded = 0
  let contentModified = 0
  const countContentChange = (previous: unknown, next: unknown) => {
    const change = describeLessonContentChange(
      typeof previous === 'string' ? previous : null,
      typeof next === 'string' ? next : null
    )
    if (change?.change === 'added') contentAdded += 1
    else if (change?.change === 'modified') contentModified += 1
  }
  for (const moduleItem of roadmap.modules) {
    let moduleRow = await db.get(
      'SELECT id FROM modules WHERE roadmap_id = ? AND position = ?',
      [roadmapId, moduleItem.position]
    )
    if (!moduleRow) {
      moduleRow = await db.get(
        'SELECT id FROM modules WHERE roadmap_id = ? AND title = ?',
        [roadmapId, moduleItem.title]
      )
    }
    const values = [
      roadmapId,
      moduleItem.position,
      moduleItem.title,
      moduleItem.duration,
      moduleItem.duration_weeks_min,
      moduleItem.duration_weeks_max,
      moduleItem.level,
      moduleItem.objective,
      JSON.stringify(moduleItem.contents),
      moduleItem.importance,
      JSON.stringify(moduleItem.official_resources),
      JSON.stringify(moduleItem.support_videos),
      JSON.stringify(moduleItem.practical_activity),
      JSON.stringify(moduleItem.deliverable_evidence),
      moduleItem.evaluation,
      moduleItem.quiz.length ? JSON.stringify(moduleItem.quiz) : null
    ]
    let moduleId: number | undefined = moduleRow?.id
    if (moduleRow) {
      await db.run(
        `UPDATE modules SET roadmap_id = ?, position = ?, title = ?, duration = ?,
         duration_weeks_min = ?, duration_weeks_max = ?, level = ?, objective = ?, contents = ?,
         importance = ?, official_resources = ?, support_videos = ?, practical_activity = ?,
         deliverable_evidence = ?, evaluation = ?, quiz_bank = ? WHERE id = ?`,
        [...values, moduleRow.id]
      )
      updatedModules += 1
    } else {
      const insertResult = await db.run(
        `INSERT INTO modules (
           roadmap_id, position, title, duration, duration_weeks_min, duration_weeks_max,
           level, objective, contents, importance, official_resources, support_videos,
           practical_activity, deliverable_evidence, evaluation, quiz_bank
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        values
      )
      moduleId = insertResult.lastID
      createdModules += 1
    }

    if (moduleId) {
      if (moduleItem.lessons !== undefined) {
        const existingRows = await db.all('SELECT id, title, content FROM lessons WHERE module_id = ? ORDER BY id', [moduleId])
        const existingByTitle = new Map<string, number>()
        const existingContent = new Map<number, unknown>()
        for (const row of existingRows) {
          const normalized = String(row.title || '').trim().toLowerCase()
          if (normalized && !existingByTitle.has(normalized)) {
            existingByTitle.set(normalized, Number(row.id))
            existingContent.set(Number(row.id), row.content)
          }
        }

        const seenInPayload = new Set<string>()
        for (const lesson of moduleItem.lessons) {
          const normalized = lesson.title.trim().toLowerCase()
          if (!normalized || seenInPayload.has(normalized)) continue
          seenInPayload.add(normalized)

          const existingId = existingByTitle.get(normalized)
          if (existingId) {
            // A null import content keeps the stored one (COALESCE), so it is not a change.
            if (lesson.content != null) countContentChange(existingContent.get(existingId), lesson.content)
            await db.run(
              'UPDATE lessons SET title = ?, description = ?, content = COALESCE(?, content) WHERE id = ?',
              [lesson.title, lesson.description, lesson.content, existingId]
            )
          } else {
            countContentChange(null, lesson.content)
            await db.run(
              'INSERT INTO lessons (module_id, title, description, content, completed) VALUES (?, ?, ?, ?, 0)',
              [moduleId, lesson.title, lesson.description, lesson.content]
            )
          }
        }
      } else if (moduleItem.contents.length > 0 || moduleItem.practical_activity.length > 0) {
        const existingLessons = await db.get('SELECT COUNT(*) AS count FROM lessons WHERE module_id = ?', [moduleId])
        if (Number(existingLessons?.count ?? 0) === 0) {
          const lessonTitles = deriveModuleLessonTitles(
            moduleItem.contents,
            moduleItem.practical_activity,
            moduleItem.title
          )
          for (const title of lessonTitles) {
            await db.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [moduleId, title])
          }
        }
      }
    }
  }

  return {
    roadmap_id: Number(roadmapId),
    created_modules: createdModules,
    updated_modules: updatedModules,
    lessons_content_added: contentAdded,
    lessons_content_modified: contentModified
  }
}

function parseJsonArray(value: unknown): any[] {
  if (!value || typeof value !== 'string') return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function parseJsonObject(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'string') return {}
  try {
    const parsed = JSON.parse(value)
    return Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export async function exportRoadmapAsJson(
  db: DatabaseClient,
  roadmapId: number | string
): Promise<NormalizedRoadmapImport | null> {
  const roadmap = await db.get(
    `SELECT
       roadmaps.*,
       roadmap_categories.label AS category_label
     FROM roadmaps
     LEFT JOIN roadmap_categories ON roadmap_categories.id = roadmaps.category_id
     WHERE roadmaps.id = ?`,
    [roadmapId]
  )

  if (!roadmap) return null

  const topicsOrderBy = db.backend === 'postgres'
    ? 'ORDER BY lower(topics.label), topics.key'
    : 'ORDER BY topics.label COLLATE NOCASE, topics.key'
  const topicRows = await db.all(
    `SELECT topics.label
     FROM topics
     INNER JOIN roadmap_topics ON roadmap_topics.topic_id = topics.id
     WHERE roadmap_topics.roadmap_id = ?
     ${topicsOrderBy}`,
    [roadmapId]
  )
  const topics = topicRows.map((t: any) => String(t.label))

  const moduleRows = await db.all(
    `SELECT *
     FROM modules
     WHERE roadmap_id = ?
     ORDER BY COALESCE(position, id), id`,
    [roadmapId]
  )

  const lessonsByModule = new Map<number, Array<{ title: string; description: string | null; content: string | null }>>()
  if (moduleRows.length > 0) {
    const moduleIds = moduleRows.map((m: any) => Number(m.id))
    const placeholders = moduleIds.map(() => '?').join(', ')
    const lessonRows = await db.all(
      `SELECT module_id, title, description, content
       FROM lessons
       WHERE module_id IN (${placeholders})
       ORDER BY id`,
      moduleIds
    )
    for (const row of lessonRows) {
      const modId = Number(row.module_id)
      const list = lessonsByModule.get(modId) ?? []
      list.push({
        title: String(row.title || ''),
        description: row.description ? String(row.description) : null,
        content: row.content ? String(row.content) : null
      })
      lessonsByModule.set(modId, list)
    }
  }

  const modules = moduleRows.map((m: any, index: number) => ({
    position: m.position !== null && m.position !== undefined ? Number(m.position) : index,
    title: String(m.title || ''),
    level: m.level ? (String(m.level) as ModuleLevel) : null,
    duration: m.duration ? String(m.duration) : null,
    duration_weeks_min: m.duration_weeks_min !== null && m.duration_weeks_min !== undefined ? Number(m.duration_weeks_min) : null,
    duration_weeks_max: m.duration_weeks_max !== null && m.duration_weeks_max !== undefined ? Number(m.duration_weeks_max) : null,
    objective: m.objective ? String(m.objective) : null,
    contents: parseJsonArray(m.contents),
    importance: m.importance ? String(m.importance) : null,
    official_resources: parseJsonArray(m.official_resources),
    support_videos: parseJsonArray(m.support_videos),
    practical_activity: parseJsonArray(m.practical_activity),
    deliverable_evidence: parseJsonArray(m.deliverable_evidence),
    evaluation: m.evaluation ? String(m.evaluation) : null,
    lessons: lessonsByModule.get(Number(m.id)) ?? [],
    quiz: parseJsonArray(m.quiz_bank)
  }))

  return {
    title: String(roadmap.title || ''),
    description: roadmap.description ? String(roadmap.description) : null,
    duration: roadmap.duration ? String(roadmap.duration) : null,
    duration_weeks_min: roadmap.duration_weeks_min !== null && roadmap.duration_weeks_min !== undefined ? Number(roadmap.duration_weeks_min) : null,
    duration_weeks_max: roadmap.duration_weeks_max !== null && roadmap.duration_weeks_max !== undefined ? Number(roadmap.duration_weeks_max) : null,
    category: roadmap.category_label ? String(roadmap.category_label) : null,
    topics,
    objectives: parseJsonArray(roadmap.objectives),
    methodology: parseJsonArray(roadmap.methodology),
    evaluation_weights: parseJsonObject(roadmap.evaluation_weights),
    version: String(roadmap.version || 'v1.0.0'),
    published_at: String(roadmap.published_at || new Date().toISOString()),
    modules
  }
}

export async function findRoadmapIdAndTitleByTitle(
  db: DatabaseClient,
  title: string
): Promise<{ id: number; title: string } | undefined> {
  return db.get('SELECT id, title FROM roadmaps WHERE title = ?', [title])
}

export function createImportRepository(db: DatabaseClient): ImportRepository {
  return {
    findByTitle: title => findRoadmapIdAndTitleByTitle(db, title),
    persist: (roadmap, strategy) => persistRoadmapImport(db, roadmap, strategy),
    exportRoadmap: roadmapId => exportRoadmapAsJson(db, roadmapId)
  }
}

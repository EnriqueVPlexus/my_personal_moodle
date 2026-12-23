import { LESSON_CONTENT_MAX_LENGTH } from '../../domains/content/lessonContent'
import { LESSON_CONTENT_LOCK, withBootstrapLock } from './bootstrapLock'
import { lessonContentSets } from './lessonContent'
import type { DatabaseClient } from '../database'

/** Bundled study material of one roadmap: module title -> lesson title -> Markdown. */
export type LessonContentSet = {
  roadmapTitle: string
  modules: Record<string, Record<string, string>>
}

const normalizeTitle = (value: unknown) => String(value ?? '').trim().toLowerCase()

/**
 * Idempotent backfill of bundled lesson content. For each bundled roadmap found
 * by title, sets `lessons.content` ONLY where it is NULL or blank, matching the
 * module and the lesson by (normalized) title. Content edited or imported by an
 * admin is never overwritten, and lessons/modules/roadmaps that do not exist
 * are skipped (nothing is created). With no bundled content it is a no-op that
 * does not even take the lock.
 *
 * Runs under its own bootstrap lock, so concurrent starts (several processes,
 * SQLite or Postgres) serialize and the second one finds nothing left to fill.
 */
export async function backfillLessonContent(
  db: DatabaseClient,
  sets: LessonContentSet[] = lessonContentSets
): Promise<number> {
  if (sets.length === 0) return 0

  return withBootstrapLock(db, LESSON_CONTENT_LOCK, async (tx) => {
    let filled = 0

    for (const set of sets) {
      const roadmaps = await tx.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps')
      const roadmap = roadmaps.find(row => normalizeTitle(row.title) === normalizeTitle(set.roadmapTitle))
      if (!roadmap) continue

      const moduleRows = await tx.all<{ id: number; title: string }>(
        'SELECT id, title FROM modules WHERE roadmap_id = ?',
        [roadmap.id]
      )

      for (const [moduleTitle, lessonsByTitle] of Object.entries(set.modules)) {
        const moduleRow = moduleRows.find(row => normalizeTitle(row.title) === normalizeTitle(moduleTitle))
        if (!moduleRow) continue

        const lessonRows = await tx.all<{ id: number; title: string; content: string | null }>(
          'SELECT id, title, content FROM lessons WHERE module_id = ?',
          [moduleRow.id]
        )

        for (const [lessonTitle, markdown] of Object.entries(lessonsByTitle)) {
          const content = String(markdown ?? '').trim()
          if (!content) continue
          // Never fail app startup over one bundled text: skip it and log. A unit
          // test over `lessonContentSets` catches this before it ships.
          if (content.length > LESSON_CONTENT_MAX_LENGTH) {
            console.warn(
              `Bundled lesson content skipped, too long (${content.length} > ${LESSON_CONTENT_MAX_LENGTH}): ${set.roadmapTitle} / ${moduleTitle} / ${lessonTitle}`
            )
            continue
          }

          const lesson = lessonRows.find(row => normalizeTitle(row.title) === normalizeTitle(lessonTitle))
          if (!lesson || String(lesson.content ?? '').trim()) continue

          const result = await tx.run(
            `UPDATE lessons SET content = ? WHERE id = ? AND (content IS NULL OR TRIM(content) = '')`,
            [content, lesson.id]
          )
          filled += result.changes ?? 0
        }
      }
    }

    return filled
  })
}

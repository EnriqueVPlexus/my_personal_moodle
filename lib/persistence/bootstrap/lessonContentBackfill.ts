import { LESSON_CONTENT_MAX_LENGTH } from '../../domains/content/lessonContent'
import { LESSON_CONTENT_LOCK, withBootstrapLock } from './bootstrapLock'
import { lessonContentSets } from './lessonContent'
import { hashLessonContent, type LessonContentHistory } from './lessonContentHistory'
import bundledHistory from './lessonContentHistory.json'
import type { DatabaseClient } from '../database'

/** Bundled study material of one roadmap: module title -> lesson title -> Markdown. */
export type LessonContentSet = {
  roadmapTitle: string
  modules: Record<string, Record<string, string>>
}

const normalizeTitle = (value: unknown) => String(value ?? '').trim().toLowerCase()

/** Hashes of every bundled text each lesson has had, by normalized titles. */
function knownHashes(history: LessonContentHistory) {
  const byLesson = new Map<string, string[]>()
  for (const [roadmapTitle, modules] of Object.entries(history)) {
    for (const [moduleTitle, lessons] of Object.entries(modules)) {
      for (const [lessonTitle, hashes] of Object.entries(lessons)) {
        byLesson.set(lessonKey(roadmapTitle, moduleTitle, lessonTitle), hashes)
      }
    }
  }
  return byLesson
}

const lessonKey = (...titles: string[]) => JSON.stringify(titles.map(normalizeTitle))

/**
 * Idempotent backfill of bundled lesson content. For each bundled roadmap found
 * by title, matches the module and the lesson by (normalized) title and writes
 * `lessons.content` in two cases only:
 *  - it is NULL or blank;
 *  - it still holds, untouched, an EARLIER bundled text of that lesson (its hash
 *    is in `history` and is not the current text): corrections shipped in a
 *    later release reach existing databases this way, without a migration.
 *
 * Content edited or imported by an admin matches neither case and is never
 * overwritten; lessons/modules/roadmaps that do not exist are skipped (nothing
 * is created). Two exceptions follow from comparing trimmed text: an edit that
 * only changes leading/trailing whitespace, and an admin pasting back an earlier
 * bundled text verbatim, both count as bundled text and are updated. With no bundled content it is a no-op that does not even take
 * the lock.
 *
 * Runs under its own bootstrap lock, so concurrent starts (several processes,
 * SQLite or Postgres) serialize and the second one finds nothing left to do.
 * Returns how many lessons were written (filled + updated).
 */
export async function backfillLessonContent(
  db: DatabaseClient,
  sets: LessonContentSet[] = lessonContentSets,
  history: LessonContentHistory = bundledHistory
): Promise<number> {
  if (sets.length === 0) return 0

  const known = knownHashes(history)

  return withBootstrapLock(db, LESSON_CONTENT_LOCK, async (tx) => {
    let filled = 0
    let updated = 0

    for (const set of sets) {
      const roadmaps = await tx.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps ORDER BY id')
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
          if (!lesson) continue

          const stored = String(lesson.content ?? '').trim()
          if (!stored) {
            const result = await tx.run(
              `UPDATE lessons SET content = ? WHERE id = ? AND (content IS NULL OR TRIM(content) = '')`,
              [content, lesson.id]
            )
            filled += result.changes ?? 0
            continue
          }
          if (stored === content) continue

          const hashes = known.get(lessonKey(set.roadmapTitle, moduleTitle, lessonTitle)) ?? []
          if (!hashes.includes(hashLessonContent(stored))) continue // edited by an admin

          // Compare-and-set: an edit saved after the SELECT above wins.
          const result = await tx.run(
            'UPDATE lessons SET content = ? WHERE id = ? AND content = ?',
            [content, lesson.id, lesson.content]
          )
          updated += result.changes ?? 0
        }
      }
    }

    if (filled + updated > 0) {
      console.info(`Bundled lesson content: ${filled} filled, ${updated} updated from an earlier bundled text`)
    }
    return filled + updated
  })
}

import { createHash } from 'node:crypto'
import type { LessonContentSet } from './lessonContentBackfill'

/**
 * Hashes of every version of each bundled lesson text that was ever shipped:
 * roadmap title -> module title -> lesson title -> sha256 list, oldest first.
 * The LAST hash is the current text; the previous ones are "superseded".
 *
 * `backfillLessonContent` uses it to tell a lesson that still holds an old
 * bundled text (safe to update) from one an admin edited (never touched).
 * Data lives in lessonContentHistory.json, maintained by
 * `npm run content:history`.
 */
export type LessonContentHistory = Record<string, Record<string, Record<string, string[]>>>

/** Same normalization the backfill applies to the text before storing it. */
export function hashLessonContent(content: string): string {
  return createHash('sha256').update(content.trim(), 'utf8').digest('hex')
}

/**
 * Records the current text of every lesson in `sets` as the last hash of its
 * history. A text that goes back to an earlier version moves its hash to the
 * end, so the version being reverted becomes a superseded one. Idempotent.
 * Mutates `history` and returns how many lessons changed.
 */
export function recordLessonContentHistory(history: LessonContentHistory, sets: LessonContentSet[]): number {
  let changed = 0
  for (const set of sets) {
    const modules = history[set.roadmapTitle] ??= {}
    for (const [moduleTitle, lessons] of Object.entries(set.modules)) {
      const hashesByLesson = modules[moduleTitle] ??= {}
      for (const [lessonTitle, markdown] of Object.entries(lessons)) {
        const current = hashLessonContent(markdown)
        const hashes = hashesByLesson[lessonTitle] ?? []
        if (hashes.at(-1) === current) continue
        hashesByLesson[lessonTitle] = [...hashes.filter(hash => hash !== current), current]
        changed += 1
      }
    }
  }
  return changed
}

/** Maximum length of a lesson's Markdown study material (API, import and bundled content). */
export const LESSON_CONTENT_MAX_LENGTH = 50_000

export type LessonContentChange = {
  change: 'added' | 'modified' | 'removed'
  chars_before: number
  chars_after: number
}

/**
 * Classifies a change of a lesson's study material. Values are compared after trimming so
 * whitespace-only edits are not audited. Returns null when nothing meaningful changed.
 */
export function describeLessonContentChange(
  previous: string | null | undefined,
  next: string | null | undefined
): LessonContentChange | null {
  const before = (previous ?? '').trim()
  const after = (next ?? '').trim()
  if (before === after) return null
  return {
    change: !before ? 'added' : !after ? 'removed' : 'modified',
    chars_before: before.length,
    chars_after: after.length
  }
}

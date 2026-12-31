import fs from 'node:fs'
import path from 'node:path'
import { lessonContentSets } from '../lib/persistence/bootstrap/lessonContent'
import { recordLessonContentHistory, type LessonContentHistory } from '../lib/persistence/bootstrap/lessonContentHistory'

/**
 * Records the current bundled lesson texts in lessonContentHistory.json. Run it
 * after editing any file in lib/persistence/bootstrap/lessonContent/ and commit
 * both: existing databases only receive the new text if the previous one is in
 * the history. Usage: npm run content:history
 */
const HISTORY_FILE = path.join(__dirname, '..', 'lib', 'persistence', 'bootstrap', 'lessonContentHistory.json')

const history: LessonContentHistory = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'))
const changed = recordLessonContentHistory(history, lessonContentSets)
if (changed > 0) fs.writeFileSync(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`)
console.log(`Lesson content history: ${changed} lesson(s) recorded`)

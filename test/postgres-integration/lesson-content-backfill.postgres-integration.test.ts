import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PostgresDb } from '../../lib/persistence/postgresDb'
import { backfillLessonContent, type LessonContentSet } from '../../lib/persistence/bootstrap/lessonContentBackfill'
import { hashLessonContent, type LessonContentHistory } from '../../lib/persistence/bootstrap/lessonContentHistory'

/**
 * Bundled lesson content backfill against real Postgres: fills empty
 * `lessons.content`, updates untouched earlier bundled texts, never overwrites edits, and stays correct when several
 * independent pools (= processes) backfill at the same time under the
 * advisory lock. Requires TEST_DATABASE_URL/DATABASE_URL; skipped otherwise.
 */
const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip

describeIfPostgres('backfillLessonContent (real postgres)', () => {
  const marker = `content-backfill-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const extraClients: PostgresDb[] = []
  let db: PostgresDb
  let roadmapId: number
  let emptyLessonId: number
  let editedLessonId: number

  const sets: LessonContentSet[] = [{
    roadmapTitle: `${marker}-roadmap`,
    modules: { [`${marker}-module`]: { Empty: '# Bundled', Edited: 'Bundled (must not win)' } }
  }]

  beforeAll(async () => {
    db = new PostgresDb(DATABASE_URL as string)
    await db.migrate()
    roadmapId = (await db.run('INSERT INTO roadmaps (title, version) VALUES (?, ?)', [`${marker}-roadmap`, 'v1.0.0'])).lastID as number
    const moduleId = (await db.run(
      'INSERT INTO modules (roadmap_id, position, title) VALUES (?, ?, ?)',
      [roadmapId, 1, `${marker}-module`]
    )).lastID as number
    emptyLessonId = (await db.run('INSERT INTO lessons (module_id, title) VALUES (?, ?)', [moduleId, 'Empty'])).lastID as number
    editedLessonId = (await db.run(
      'INSERT INTO lessons (module_id, title, content) VALUES (?, ?, ?)',
      [moduleId, 'Edited', 'Admin text']
    )).lastID as number
  })

  afterAll(async () => {
    if (roadmapId) await db.run('DELETE FROM roadmaps WHERE id = ?', [roadmapId])
    await Promise.all(extraClients.map(client => client.close()))
    await db.close()
  })

  it('fills empty content once, even with concurrent backfills, and keeps admin edits', async () => {
    const racers = Array.from({ length: 4 }, () => {
      const client = new PostgresDb(DATABASE_URL as string)
      extraClients.push(client)
      return client
    })
    const filled = await Promise.all(racers.map(client => backfillLessonContent(client, sets)))
    expect(filled.reduce((sum, count) => sum + count, 0)).toBe(1)

    const rows = await db.all<{ id: number; content: string }>(
      'SELECT id, content FROM lessons WHERE id IN (?, ?) ORDER BY id',
      [emptyLessonId, editedLessonId]
    )
    expect(rows.find(row => row.id === emptyLessonId)?.content).toBe('# Bundled')
    expect(rows.find(row => row.id === editedLessonId)?.content).toBe('Admin text')
    expect(await backfillLessonContent(db, sets)).toBe(0)
  })

  it('updates an earlier bundled text once, even with concurrent starts, and keeps admin edits', async () => {
    const next: LessonContentSet[] = [{
      roadmapTitle: `${marker}-roadmap`,
      modules: { [`${marker}-module`]: { Empty: '# Corrected', Edited: 'Corrected (must not win)' } }
    }]
    const history: LessonContentHistory = {
      [`${marker}-roadmap`]: {
        [`${marker}-module`]: {
          Empty: ['# Bundled', '# Corrected'].map(hashLessonContent),
          Edited: ['Bundled (must not win)', 'Corrected (must not win)'].map(hashLessonContent)
        }
      }
    }
    await db.run('UPDATE lessons SET content = ? WHERE id = ?', ['# Bundled', emptyLessonId])
    const racers = Array.from({ length: 4 }, () => {
      const client = new PostgresDb(DATABASE_URL as string)
      extraClients.push(client)
      return client
    })
    const counts = await Promise.all(racers.map(client => backfillLessonContent(client, next, history)))
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1)

    const rows = await db.all<{ id: number; content: string }>(
      'SELECT id, content FROM lessons WHERE id IN (?, ?) ORDER BY id',
      [emptyLessonId, editedLessonId]
    )
    expect(rows.find(row => row.id === emptyLessonId)?.content).toBe('# Corrected')
    expect(rows.find(row => row.id === editedLessonId)?.content).toBe('Admin text')
  })
})

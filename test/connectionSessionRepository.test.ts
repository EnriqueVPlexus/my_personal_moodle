import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const originalCwd = process.cwd()

async function withTempDb<T>(prefix: string, run: (db: any) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  process.chdir(tmp)
  const { openDb } = await import('../lib/persistence')
  const db = await openDb()
  try {
    return await run(db)
  } finally {
    await db.close()
  }
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
})

describe('connectionSessionRepository (sqlite backend)', () => {
  it('inserts, finds latest open, updates heartbeat, closes and cascades on user delete', async () => {
    await withTempDb('moodle-conn-sessions-', async db => {
      const { createConnectionSessionRepository } = await import('../lib/domains/auth/repositories/connectionSessionRepository')
      const repo = createConnectionSessionRepository(db)

      const userInsert = await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('conn@example.com', 'Conn User', 'user', 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      const userId = Number(userInsert.lastID)

      expect(await repo.findLatestOpen(userId)).toBeUndefined()

      const firstId = await repo.insert({
        userId,
        startedAt: '2026-01-01T10:00:00.000Z',
        lastSeenAt: '2026-01-01T10:00:00.000Z',
        durationSeconds: 0
      })
      expect(firstId).toBeGreaterThan(0)

      expect(await repo.findLatestOpen(userId)).toEqual({
        id: firstId,
        user_id: userId,
        started_at: '2026-01-01T10:00:00.000Z',
        last_seen_at: '2026-01-01T10:00:00.000Z',
        ended_at: null,
        duration_seconds: 0
      })

      await repo.updateHeartbeat(firstId, {
        lastSeenAt: '2026-01-01T10:05:00.000Z',
        durationSeconds: 300
      })
      expect(await repo.findLatestOpen(userId)).toMatchObject({
        id: firstId,
        last_seen_at: '2026-01-01T10:05:00.000Z',
        duration_seconds: 300
      })

      await repo.close(firstId, {
        lastSeenAt: '2026-01-01T10:08:00.000Z',
        endedAt: '2026-01-01T10:08:00.000Z',
        durationSeconds: 480
      })
      expect(await repo.findLatestOpen(userId)).toBeUndefined()

      const secondId = await repo.insert({
        userId,
        startedAt: '2026-01-02T09:00:00.000Z',
        lastSeenAt: '2026-01-02T09:00:00.000Z',
        durationSeconds: 0
      })
      expect(secondId).toBeGreaterThan(firstId)

      await db.run('DELETE FROM users WHERE id = ?', [userId])
      const remaining = await db.all('SELECT id FROM user_connection_sessions WHERE user_id = ?', [userId])
      expect(remaining).toEqual([])
    })
  })
})

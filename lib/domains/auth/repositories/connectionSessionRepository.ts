import type { DatabaseClient } from '../../../persistence/database'
import type { ConnectionSessionRepository, ConnectionSessionRow } from '../ports'

function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

export function createConnectionSessionRepository(db: DatabaseClient): ConnectionSessionRepository {
  return {
    async findLatestOpen(userId) {
      const row = await db.get<Record<string, unknown> | undefined>(
        `SELECT id, user_id, started_at, last_seen_at, ended_at, duration_seconds
         FROM user_connection_sessions
         WHERE user_id = ? AND ended_at IS NULL
         ORDER BY started_at DESC, id DESC
         LIMIT 1`,
        [userId]
      )
      if (!row || row.id == null || row.started_at == null || row.last_seen_at == null) {
        return undefined
      }
      const startedAt = toIso(row.started_at as Date | string)
      const lastSeenAt = toIso(row.last_seen_at as Date | string)
      if (!startedAt || !lastSeenAt) return undefined

      const rowUserId = Number(row.user_id)
      const rowId = Number(row.id)
      if (!Number.isInteger(rowId) || !Number.isInteger(rowUserId)) return undefined

      return {
        id: rowId,
        user_id: rowUserId,
        started_at: startedAt,
        last_seen_at: lastSeenAt,
        ended_at: toIso(row.ended_at as Date | string | null | undefined),
        duration_seconds: Number(row.duration_seconds || 0)
      } satisfies ConnectionSessionRow
    },

    async insert({ userId, startedAt, lastSeenAt, durationSeconds }) {
      const result = await db.run(
        `INSERT INTO user_connection_sessions (user_id, started_at, last_seen_at, duration_seconds)
         VALUES (?, ?, ?, ?)`,
        [userId, startedAt, lastSeenAt, durationSeconds]
      )
      return Number(result?.lastID || 0)
    },

    async updateHeartbeat(id, { lastSeenAt, durationSeconds }) {
      await db.run(
        'UPDATE user_connection_sessions SET last_seen_at = ?, duration_seconds = ? WHERE id = ?',
        [lastSeenAt, durationSeconds, id]
      )
    },

    async close(id, { lastSeenAt, endedAt, durationSeconds }) {
      await db.run(
        'UPDATE user_connection_sessions SET last_seen_at = ?, ended_at = ?, duration_seconds = ? WHERE id = ?',
        [lastSeenAt, endedAt, durationSeconds, id]
      )
    }
  }
}

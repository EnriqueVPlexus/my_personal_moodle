import type { DatabaseClient } from '../../../persistence/database'
import type { RateLimitRepository } from '../ports'

/**
 * Rate limit state lives in the shared database (SQLite locally, PostgreSQL in
 * production) so the limit holds across server instances and serverless
 * invocations, which an in-memory store cannot do.
 */
export function createRateLimitRepository(db: DatabaseClient): RateLimitRepository {
  return {
    async deleteExpired(nowIso) {
      await db.run('DELETE FROM rate_limits WHERE reset_at <= ?', [nowIso])
    },

    async increment(key, nowIso, resetAt) {
      const row = await db.get<{ attempt_count: number | string } | undefined>(
        `INSERT INTO rate_limits (rate_key, attempt_count, reset_at)
         VALUES (?, 1, ?)
         ON CONFLICT (rate_key) DO UPDATE SET
           attempt_count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.attempt_count + 1 END,
           reset_at = CASE WHEN rate_limits.reset_at <= ? THEN excluded.reset_at ELSE rate_limits.reset_at END
         RETURNING attempt_count`,
        [key, resetAt, nowIso, nowIso]
      )
      return Number(row?.attempt_count ?? 1)
    },

    async remove(key) {
      await db.run('DELETE FROM rate_limits WHERE rate_key = ?', [key])
    }
  }
}

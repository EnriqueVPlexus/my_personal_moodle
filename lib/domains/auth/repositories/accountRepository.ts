import type { DatabaseClient } from '../../../persistence/database'
import { ADMIN_SEED_LOCK, withBootstrapLock } from '../../../persistence/bootstrap/bootstrapLock'
import type { AccountRepository, LoginUserRow } from '../ports'

export function createAccountRepository(db: DatabaseClient): AccountRepository {
  return {
    findActiveLoginUser(email) {
      return db.get<LoginUserRow | undefined>(
        'SELECT id, email, name, role, password_hash FROM users WHERE email = ? AND is_active = 1',
        [email]
      )
    },

    findReadSettings(userId) {
      return db.get<{ can_view_all_roadmaps: number } | undefined>(
        'SELECT can_view_all_roadmaps FROM users WHERE id = ? AND is_active = 1',
        [userId]
      )
    },

    async listAccessibleRoadmapIds(userId) {
      const rows = await db.all<{ roadmap_id: unknown }>(
        'SELECT roadmap_id FROM user_roadmap_access WHERE user_id = ? ORDER BY roadmap_id',
        [userId]
      )
      return rows.map(row => Number(row.roadmap_id)).filter(id => Number.isInteger(id))
    },

    async listManagedRoadmapIds(mentorUserId) {
      const rows = await db.all<{ roadmap_id: unknown }>(
        'SELECT roadmap_id FROM mentor_roadmaps WHERE mentor_user_id = ? ORDER BY roadmap_id',
        [mentorUserId]
      )
      return rows.map(row => Number(row.roadmap_id)).filter(id => Number.isInteger(id))
    },

    async listManagedStudentIds(mentorUserId) {
      const rows = await db.all<{ student_user_id: unknown }>(
        'SELECT student_user_id FROM mentor_students WHERE mentor_user_id = ? ORDER BY student_user_id',
        [mentorUserId]
      )
      return rows.map(row => Number(row.student_user_id)).filter(id => Number.isInteger(id))
    },

    async countUsers() {
      const row = await db.get('SELECT COUNT(*) AS count FROM users')
      return Number(row.count)
    },

    async insertFirstAdmin({ email, name, passwordHash, nowIso }) {
      return withBootstrapLock(db, ADMIN_SEED_LOCK, async (tx) => {
        const row = await tx.get<{ count: number | string } | undefined>('SELECT COUNT(*) AS count FROM users')
        if (Number(row?.count ?? 0) > 0) return { status: 'already_configured' as const }

        const result = await tx.run(
          `INSERT INTO users (email, name, role, password_hash, is_active, created_at, updated_at)
           VALUES (?, ?, ?, ?, 1, ?, ?)`,
          [email, name, 'admin', passwordHash, nowIso, nowIso]
        )
        if (!result.lastID) return { status: 'failed' as const }
        return { status: 'created' as const, userId: Number(result.lastID) }
      })
    }
  }
}

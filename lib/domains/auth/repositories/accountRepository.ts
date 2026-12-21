import type { DatabaseClient } from '../../../persistence/database'
import { ADMIN_SEED_LOCK, withBootstrapLock } from '../../../persistence/bootstrap/bootstrapLock'
import { MENTOR_PAIRS_SQL } from '../mentorPairScope'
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
        `SELECT roadmap_id FROM user_roadmap_access WHERE user_id = ?
         UNION
         SELECT ugr.roadmap_id
         FROM user_group_members ugm
         INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugm.group_id
         WHERE ugm.user_id = ?
         ORDER BY roadmap_id`,
        [userId, userId]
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
        `SELECT student_user_id FROM mentor_students WHERE mentor_user_id = ?
         UNION
         SELECT ugm.user_id AS student_user_id
         FROM user_group_mentors ugment
         INNER JOIN user_groups ug ON ug.id = ugment.group_id
         INNER JOIN user_group_members ugm ON ugm.group_id = ugment.group_id
         WHERE ugment.mentor_user_id = ?
           AND ug.scope = 'admin'
           AND ugm.user_id <> ?
         ORDER BY student_user_id`,
        [mentorUserId, mentorUserId, mentorUserId]
      )
      return rows.map(row => Number(row.student_user_id)).filter(id => Number.isInteger(id))
    },

    async listMentorStudentRoadmapPairs(mentorUserId) {
      const rows = await db.all<{ student_user_id: unknown; roadmap_id: unknown }>(
        MENTOR_PAIRS_SQL,
        [mentorUserId, mentorUserId, mentorUserId]
      )
      return rows
        .map(row => ({ student_user_id: Number(row.student_user_id), roadmap_id: Number(row.roadmap_id) }))
        .filter(pair => Number.isInteger(pair.student_user_id) && Number.isInteger(pair.roadmap_id))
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

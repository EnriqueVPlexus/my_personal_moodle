import { sql, type RawBuilder, type SqlBool } from 'kysely'
import type { MentorScope } from './types'

/**
 * Pair-based mentor authorization: a mentor may act on student S in roadmap R
 * only when
 *   (a) S is a direct student (`mentor_students`) and R a managed roadmap
 *       (`mentor_roadmaps`), or
 *   (b) the mentor is listed as mentor of a group (admin or mentor scope)
 *       whose members include S and whose roadmaps include R.
 *
 * Every SQL variant below encodes this same rule; keep them in sync.
 */

/** Lists the authorized (student_user_id, roadmap_id) pairs. Params: [mentorId x3]. */
export const MENTOR_PAIRS_SQL = `
  SELECT ms.student_user_id AS student_user_id, mr.roadmap_id AS roadmap_id
  FROM mentor_students ms
  INNER JOIN mentor_roadmaps mr ON mr.mentor_user_id = ms.mentor_user_id
  WHERE ms.mentor_user_id = ?
  UNION
  SELECT gu.user_id AS student_user_id, gr.roadmap_id AS roadmap_id
  FROM user_group_mentors gm
  INNER JOIN user_group_members gu ON gu.group_id = gm.group_id
  INNER JOIN user_group_roadmaps gr ON gr.group_id = gm.group_id
  WHERE gm.mentor_user_id = ?
    AND gu.user_id <> ?
`

/**
 * Raw-SQL predicate (with `?` placeholders) restricting `userCol`/`roadmapCol`
 * to the mentor's authorized pairs. Column names must be trusted identifiers.
 */
export function mentorPairPredicate(
  userCol: string,
  roadmapCol: string,
  mentorUserId: number
): { sql: string; params: number[] } {
  return {
    sql: `(EXISTS (
        SELECT 1
        FROM mentor_students mp_ms
        INNER JOIN mentor_roadmaps mp_mr ON mp_mr.mentor_user_id = mp_ms.mentor_user_id
        WHERE mp_ms.mentor_user_id = ?
          AND mp_ms.student_user_id = ${userCol}
          AND mp_mr.roadmap_id = ${roadmapCol}
      ) OR EXISTS (
        SELECT 1
        FROM user_group_mentors mp_gm
        INNER JOIN user_group_members mp_gu ON mp_gu.group_id = mp_gm.group_id
        INNER JOIN user_group_roadmaps mp_gr ON mp_gr.group_id = mp_gm.group_id
        WHERE mp_gm.mentor_user_id = ?
          AND mp_gu.user_id <> mp_gm.mentor_user_id
          AND mp_gu.user_id = ${userCol}
          AND mp_gr.roadmap_id = ${roadmapCol}
      ))`,
    params: [mentorUserId, mentorUserId]
  }
}

/** Kysely variant of {@link mentorPairPredicate} for the Postgres query paths. */
export function mentorPairPredicateSql(
  userCol: string,
  roadmapCol: string,
  mentorUserId: number
): RawBuilder<SqlBool> {
  return sql<SqlBool>`(EXISTS (
      SELECT 1
      FROM mentor_students mp_ms
      INNER JOIN mentor_roadmaps mp_mr ON mp_mr.mentor_user_id = mp_ms.mentor_user_id
      WHERE mp_ms.mentor_user_id = ${mentorUserId}
        AND mp_ms.student_user_id = ${sql.ref(userCol)}
        AND mp_mr.roadmap_id = ${sql.ref(roadmapCol)}
    ) OR EXISTS (
      SELECT 1
      FROM user_group_mentors mp_gm
      INNER JOIN user_group_members mp_gu ON mp_gu.group_id = mp_gm.group_id
      INNER JOIN user_group_roadmaps mp_gr ON mp_gr.group_id = mp_gm.group_id
      WHERE mp_gm.mentor_user_id = ${mentorUserId}
        AND mp_gu.user_id <> mp_gm.mentor_user_id
        AND mp_gu.user_id = ${sql.ref(userCol)}
        AND mp_gr.roadmap_id = ${sql.ref(roadmapCol)}
    ))`
}

/** Builds the per-student roadmap map and the union of roadmaps from raw pairs. */
export function groupMentorPairs(
  pairs: Array<{ student_user_id: number; roadmap_id: number }>
): Pick<MentorScope, 'roadmapIdsByStudent' | 'pairRoadmapIds'> {
  const byStudent: Record<number, number[]> = {}
  const allRoadmaps = new Set<number>()
  for (const pair of pairs) {
    const list = byStudent[pair.student_user_id] ?? []
    if (!list.includes(pair.roadmap_id)) list.push(pair.roadmap_id)
    byStudent[pair.student_user_id] = list
    allRoadmaps.add(pair.roadmap_id)
  }
  for (const list of Object.values(byStudent)) list.sort((a, b) => a - b)
  return {
    roadmapIdsByStudent: byStudent,
    pairRoadmapIds: Array.from(allRoadmaps).sort((a, b) => a - b)
  }
}

/** True when the mentor scope authorizes acting on `studentId` within `roadmapId`. */
export function mentorScopeAllows(scope: MentorScope, studentId: number, roadmapId: number): boolean {
  return (scope.roadmapIdsByStudent[studentId] ?? []).includes(roadmapId)
}

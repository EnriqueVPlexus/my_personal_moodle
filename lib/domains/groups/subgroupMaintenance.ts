import type { DatabaseClient } from '../../persistence/database'
import { computeCeilingWindow, toIsoOrNull } from '../access/windows'

/**
 * Keeps mentor sub-groups consistent with their owner's scope. When the cause
 * is a change on the mentor side (student reassigned, role change, managed
 * roadmaps changed) learners keep their access: whatever they received
 * through the sub-group becomes a direct grant and only the mentor's
 * authority over them (pair rule) goes away. When the cause is an admin
 * removing the learner from a cohort group, the access is not preserved.
 * Every function returns what it changed so callers can audit it.
 */

/** A learner removed from a mentor sub-group and the access that sub-group granted. */
export type ReleasedMembership = {
  group_id: number
  group_name: string
  user_id: number
  roadmap_ids: number[]
  course_ids: number[]
  /** True when roadmap_ids/course_ids were kept as direct grants. */
  access_preserved: boolean
}

/** A roadmap removed from a mentor sub-group, kept as a direct grant for its members. */
export type ReleasedGroupRoadmap = {
  group_id: number
  group_name: string
  roadmap_id: number
  preserved_for_user_ids: number[]
}

/** A mentor sub-group turned into an admin group because its owner stopped being a mentor. */
export type ConvertedGroup = {
  id: number
  name: string
  member_ids: number[]
}

function toIds(rows: Array<Record<string, unknown>>, column: string): number[] {
  return rows.map(row => Number(row[column])).filter(id => Number.isInteger(id))
}

/**
 * Grants direct roadmap access, skipping roadmaps the user manages as mentor
 * (a mentor cannot be enrolled in a roadmap they manage). Returns what it granted.
 */
async function grantDirectRoadmaps(
  db: DatabaseClient,
  userId: number,
  roadmapIds: number[],
  nowIso: string,
  windowsByRoadmapId?: Map<number, { starts_at: string | null; expires_at: string | null }>
): Promise<number[]> {
  if (roadmapIds.length === 0) return []
  const managed = new Set(toIds(
    await db.all<Record<string, unknown>>(
      'SELECT roadmap_id FROM mentor_roadmaps WHERE mentor_user_id = ?',
      [userId]
    ),
    'roadmap_id'
  ))
  const granted: number[] = []
  for (const roadmapId of roadmapIds) {
    if (managed.has(roadmapId)) continue
    const win = windowsByRoadmapId?.get(roadmapId) ?? { starts_at: null, expires_at: null }
    const existing = await db.get<Record<string, unknown>>(
      'SELECT starts_at, expires_at FROM user_roadmap_access WHERE user_id = ? AND roadmap_id = ?',
      [userId, roadmapId]
    )
    if (!existing) {
      await db.run(
        `INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [userId, roadmapId, win.starts_at, win.expires_at, nowIso]
      )
    } else {
      const existingStart = toIsoOrNull(existing.starts_at)
      const existingEnd = toIsoOrNull(existing.expires_at)
      const nextStartsAt = existingStart === null || win.starts_at === null
        ? null
        : (existingStart < win.starts_at ? existingStart : win.starts_at)
      const nextExpiresAt = existingEnd === null || win.expires_at === null
        ? null
        : (existingEnd > win.expires_at ? existingEnd : win.expires_at)
      if (nextStartsAt !== existingStart || nextExpiresAt !== existingEnd) {
        await db.run(
          'UPDATE user_roadmap_access SET starts_at = ?, expires_at = ? WHERE user_id = ? AND roadmap_id = ?',
          [nextStartsAt, nextExpiresAt, userId, roadmapId]
        )
      }
    }
    granted.push(roadmapId)
  }
  return granted
}

async function grantDirectCourses(
  db: DatabaseClient,
  userId: number,
  courseIds: number[],
  nowIso: string,
  windowsByCourseId?: Map<number, { starts_at: string | null; expires_at: string | null }>
): Promise<void> {
  for (const courseId of courseIds) {
    const win = windowsByCourseId?.get(courseId) ?? { starts_at: null, expires_at: null }
    const existing = await db.get<Record<string, unknown>>(
      'SELECT starts_at, expires_at FROM training_course_access WHERE course_id = ? AND user_id = ?',
      [courseId, userId]
    )
    if (!existing) {
      await db.run(
        `INSERT INTO training_course_access (course_id, user_id, starts_at, expires_at, assigned_at)
         VALUES (?, ?, ?, ?, ?)`,
        [courseId, userId, win.starts_at, win.expires_at, nowIso]
      )
    } else {
      const existingStart = toIsoOrNull(existing.starts_at)
      const existingEnd = toIsoOrNull(existing.expires_at)
      const nextStartsAt = existingStart === null || win.starts_at === null
        ? null
        : (existingStart < win.starts_at ? existingStart : win.starts_at)
      const nextExpiresAt = existingEnd === null || win.expires_at === null
        ? null
        : (existingEnd > win.expires_at ? existingEnd : win.expires_at)
      if (nextStartsAt !== existingStart || nextExpiresAt !== existingEnd) {
        await db.run(
          'UPDATE training_course_access SET starts_at = ?, expires_at = ? WHERE course_id = ? AND user_id = ?',
          [nextStartsAt, nextExpiresAt, courseId, userId]
        )
      }
    }
  }
}

/**
 * Removes learners from mentor sub-groups when the owning mentor no longer
 * supervises them (neither directly nor through an admin group). With
 * `preserveAccess`, their sub-group roadmaps/courses become direct grants.
 * Optionally limited to one mentor's sub-groups.
 */
export async function releaseStaleMentorSubgroupMembers(
  db: DatabaseClient,
  options: { nowIso: string; preserveAccess: boolean; mentorUserId?: number }
): Promise<ReleasedMembership[]> {
  const { nowIso, preserveAccess, mentorUserId } = options
  const params: unknown[] = []
  const mentorFilter = mentorUserId !== undefined ? 'AND mg.created_by_user_id = ?' : ''
  if (mentorUserId !== undefined) params.push(mentorUserId)

  const staleRows = await db.all<Record<string, unknown>>(
    `SELECT ugm.group_id, mg.name AS group_name, ugm.user_id
     FROM user_group_members ugm
     INNER JOIN user_groups mg ON mg.id = ugm.group_id
     WHERE mg.scope = 'mentor'
       AND mg.created_by_user_id IS NOT NULL
       ${mentorFilter}
       AND NOT EXISTS (
         SELECT 1
         FROM mentor_students ms
         WHERE ms.mentor_user_id = mg.created_by_user_id
           AND ms.student_user_id = ugm.user_id
       )
       AND NOT EXISTS (
         SELECT 1
         FROM user_group_mentors ugment
         INNER JOIN user_groups ag ON ag.id = ugment.group_id
         INNER JOIN user_group_members agm ON agm.group_id = ugment.group_id
         WHERE ugment.mentor_user_id = mg.created_by_user_id
           AND ag.scope = 'admin'
           AND agm.user_id = ugm.user_id
       )
     ORDER BY ugm.group_id ASC, ugm.user_id ASC`,
    params
  )

  const released: ReleasedMembership[] = []
  for (const row of staleRows) {
    const groupId = Number(row.group_id)
    const userId = Number(row.user_id)
    const [roadmapRows, courseRows] = await Promise.all([
      db.all<Record<string, unknown>>(
        'SELECT roadmap_id, starts_at, expires_at FROM user_group_roadmaps WHERE group_id = ?',
        [groupId]
      ),
      db.all<Record<string, unknown>>(
        'SELECT course_id, starts_at, expires_at FROM user_group_courses WHERE group_id = ?',
        [groupId]
      )
    ])
    const roadmapIds = toIds(roadmapRows, 'roadmap_id')
    const windowsByRoadmapId = new Map<number, { starts_at: string | null; expires_at: string | null }>()
    for (const r of roadmapRows) {
      windowsByRoadmapId.set(Number(r.roadmap_id), {
        starts_at: toIsoOrNull(r.starts_at),
        expires_at: toIsoOrNull(r.expires_at)
      })
    }
    const courseIds = toIds(courseRows, 'course_id')
    const windowsByCourseId = new Map<number, { starts_at: string | null; expires_at: string | null }>()
    for (const c of courseRows) {
      windowsByCourseId.set(Number(c.course_id), {
        starts_at: toIsoOrNull(c.starts_at),
        expires_at: toIsoOrNull(c.expires_at)
      })
    }
    if (preserveAccess) {
      await grantDirectRoadmaps(db, userId, roadmapIds, nowIso, windowsByRoadmapId)
      await grantDirectCourses(db, userId, courseIds, nowIso, windowsByCourseId)
    }
    await db.run('DELETE FROM user_group_members WHERE group_id = ? AND user_id = ?', [groupId, userId])
    released.push({
      group_id: groupId,
      group_name: String(row.group_name ?? ''),
      user_id: userId,
      roadmap_ids: roadmapIds,
      course_ids: courseIds,
      access_preserved: preserveAccess
    })
  }
  return released
}

/**
 * Removes from a mentor's sub-groups the roadmaps that mentor no longer
 * manages, keeping each member's access to them as a direct grant.
 */
export async function releaseUnmanagedMentorSubgroupRoadmaps(
  db: DatabaseClient,
  nowIso: string,
  mentorUserId: number
): Promise<ReleasedGroupRoadmap[]> {
  const staleRows = await db.all<Record<string, unknown>>(
    `SELECT ugr.group_id, mg.name AS group_name, ugr.roadmap_id, ugr.starts_at, ugr.expires_at
     FROM user_group_roadmaps ugr
     INNER JOIN user_groups mg ON mg.id = ugr.group_id
     WHERE mg.scope = 'mentor'
       AND mg.created_by_user_id = ?
       AND NOT EXISTS (
         SELECT 1
         FROM mentor_roadmaps mr
         WHERE mr.mentor_user_id = ?
           AND mr.roadmap_id = ugr.roadmap_id
       )
     ORDER BY ugr.group_id ASC, ugr.roadmap_id ASC`,
    [mentorUserId, mentorUserId]
  )

  const released: ReleasedGroupRoadmap[] = []
  for (const row of staleRows) {
    const groupId = Number(row.group_id)
    const roadmapId = Number(row.roadmap_id)
    const windowsByRoadmapId = new Map<number, { starts_at: string | null; expires_at: string | null }>([[
      roadmapId,
      {
        starts_at: typeof row.starts_at === 'string' ? row.starts_at : (row.starts_at instanceof Date ? row.starts_at.toISOString() : null),
        expires_at: typeof row.expires_at === 'string' ? row.expires_at : (row.expires_at instanceof Date ? row.expires_at.toISOString() : null)
      }
    ]])
    const memberIds = toIds(
      await db.all<Record<string, unknown>>('SELECT user_id FROM user_group_members WHERE group_id = ?', [groupId]),
      'user_id'
    )
    const preservedFor: number[] = []
    for (const memberId of memberIds) {
      const granted = await grantDirectRoadmaps(db, memberId, [roadmapId], nowIso, windowsByRoadmapId)
      if (granted.length > 0) preservedFor.push(memberId)
    }
    await db.run('DELETE FROM user_group_roadmaps WHERE group_id = ? AND roadmap_id = ?', [groupId, roadmapId])
    released.push({
      group_id: groupId,
      group_name: String(row.group_name ?? ''),
      roadmap_id: roadmapId,
      preserved_for_user_ids: preservedFor
    })
  }
  return released
}

/**
 * Turns a mentor's own sub-groups into admin groups (keeping members, roadmaps
 * and courses) when that user stops being a mentor, so nobody loses access.
 */
export async function convertMentorOwnedGroupsToAdmin(
  db: DatabaseClient,
  nowIso: string,
  mentorUserId: number
): Promise<ConvertedGroup[]> {
  const groups = await db.all<Record<string, unknown>>(
    `SELECT id, name FROM user_groups
     WHERE scope = 'mentor' AND created_by_user_id = ?
     ORDER BY id ASC`,
    [mentorUserId]
  )
  const converted: ConvertedGroup[] = []
  for (const group of groups) {
    const groupId = Number(group.id)
    const memberIds = toIds(
      await db.all<Record<string, unknown>>('SELECT user_id FROM user_group_members WHERE group_id = ?', [groupId]),
      'user_id'
    )
    await db.run("UPDATE user_groups SET scope = 'admin', updated_at = ? WHERE id = ?", [nowIso, groupId])
    converted.push({ id: groupId, name: String(group.name ?? ''), member_ids: memberIds })
  }
  return converted
}

/**
 * Clamps mentor sub-group roadmap windows so none extend beyond their owning
 * mentor's base admin group ceilings after an admin tightens a base group.
 */
export async function clampMentorSubgroupWindows(db: DatabaseClient): Promise<void> {
  const subgroupRows = await db.all<Record<string, unknown>>(
    `SELECT ugr.group_id, mg.created_by_user_id AS mentor_id, ugr.roadmap_id, ugr.starts_at, ugr.expires_at
     FROM user_group_roadmaps ugr
     INNER JOIN user_groups mg ON mg.id = ugr.group_id
     WHERE mg.scope = 'mentor'
       AND mg.created_by_user_id IS NOT NULL
     ORDER BY ugr.group_id ASC, ugr.roadmap_id ASC`
  )
  if (subgroupRows.length === 0) return

  const membersByGroup = new Map<number, number[]>()
  for (const row of subgroupRows) {
    const groupId = Number(row.group_id)
    const mentorId = Number(row.mentor_id)
    const roadmapId = Number(row.roadmap_id)
    const origStart = toIsoOrNull(row.starts_at)
    const origEnd = toIsoOrNull(row.expires_at)

    let memberIds = membersByGroup.get(groupId)
    if (!memberIds) {
      memberIds = toIds(
        await db.all<Record<string, unknown>>(
          'SELECT user_id FROM user_group_members WHERE group_id = ? ORDER BY user_id ASC',
          [groupId]
        ),
        'user_id'
      )
      membersByGroup.set(groupId, memberIds)
    }

    let clampedStart = origStart
    let clampedEnd = origEnd

    const intersectWithCeiling = (ceiling: { starts_at: string | null; expires_at: string | null }) => {
      if (ceiling.starts_at !== null) {
        clampedStart = clampedStart === null || ceiling.starts_at > clampedStart
          ? ceiling.starts_at
          : clampedStart
      }
      if (ceiling.expires_at !== null) {
        clampedEnd = clampedEnd === null || ceiling.expires_at < clampedEnd
          ? ceiling.expires_at
          : clampedEnd
      }
      if (clampedStart !== null && clampedEnd !== null && clampedStart > clampedEnd) {
        clampedStart = ceiling.starts_at
        clampedEnd = ceiling.expires_at
      }
    }

    if (memberIds.length === 0) {
      const baseRows = await db.all<Record<string, unknown>>(
        `SELECT ugr.starts_at, ugr.expires_at
         FROM user_group_mentors ugment
         INNER JOIN user_groups ug ON ug.id = ugment.group_id
         INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugment.group_id
         WHERE ugment.mentor_user_id = ?
           AND ug.scope = 'admin'
           AND ugr.roadmap_id = ?`,
        [mentorId, roadmapId]
      )
      const ceiling = computeCeilingWindow(
        baseRows.map((base) => ({
          starts_at: toIsoOrNull(base.starts_at),
          expires_at: toIsoOrNull(base.expires_at)
        }))
      )
      if (ceiling) intersectWithCeiling(ceiling)
    } else {
      for (const memberId of memberIds) {
        const directPair = await db.get<Record<string, unknown>>(
          `SELECT 1 AS found
           FROM mentor_students ms
           INNER JOIN mentor_roadmaps mr ON mr.mentor_user_id = ms.mentor_user_id
           WHERE ms.mentor_user_id = ?
             AND ms.student_user_id = ?
             AND mr.roadmap_id = ?
           LIMIT 1`,
          [mentorId, memberId, roadmapId]
        )
        if (directPair) continue

        const baseRows = await db.all<Record<string, unknown>>(
          `SELECT ugr.starts_at, ugr.expires_at
           FROM user_group_mentors ugment
           INNER JOIN user_groups ug ON ug.id = ugment.group_id
           INNER JOIN user_group_members ugm ON ugm.group_id = ugment.group_id
           INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugment.group_id
           WHERE ugment.mentor_user_id = ?
             AND ug.scope = 'admin'
             AND ugm.user_id = ?
             AND ugr.roadmap_id = ?`,
          [mentorId, memberId, roadmapId]
        )
        const ceiling = computeCeilingWindow(
          baseRows.map((base) => ({
            starts_at: toIsoOrNull(base.starts_at),
            expires_at: toIsoOrNull(base.expires_at)
          }))
        )
        if (ceiling) intersectWithCeiling(ceiling)
      }
    }

    if (clampedStart !== origStart || clampedEnd !== origEnd) {
      await db.run(
        'UPDATE user_group_roadmaps SET starts_at = ?, expires_at = ? WHERE group_id = ? AND roadmap_id = ?',
        [clampedStart, clampedEnd, groupId, roadmapId]
      )
    }
  }
}

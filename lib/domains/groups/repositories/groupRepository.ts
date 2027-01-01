import type { DatabaseClient } from '../../../persistence/database'
import { toIsoOrNull } from '../../access/windows'
import type { GroupRecord, GroupRepository, MentorBaseRoadmapWindowRow } from '../ports'
import {
  clampMentorSubgroupWindows,
  releaseStaleMentorSubgroupMembers
} from '../subgroupMaintenance'
import {
  GROUP_SCOPES,
  type GroupCourseRef,
  type GroupRoadmapAssignmentInput,
  type GroupRoadmapRef,
  type GroupScope,
  type GroupUserRef
} from '../types'

const SELECT_GROUP_SQL = `
  SELECT ug.id,
         ug.name,
         ug.description,
         ug.scope,
         ug.created_by_user_id,
         creator.name AS created_by_name,
         creator.email AS created_by_email,
         ug.created_at,
         ug.updated_at
  FROM user_groups ug
  LEFT JOIN users creator ON creator.id = ug.created_by_user_id
`

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  return String(value ?? '')
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function normalizeScope(value: unknown): GroupScope {
  return GROUP_SCOPES.includes(value as GroupScope) ? (value as GroupScope) : 'admin'
}

function placeholders(items: readonly unknown[]): string {
  return items.map(() => '?').join(', ')
}

function uniquePositiveIds(ids: number[]): number[] {
  return Array.from(new Set(ids.filter((id) => Number.isInteger(id) && id > 0)))
}

async function replaceGroupLinks(
  db: DatabaseClient,
  table: 'user_group_members' | 'user_group_mentors' | 'user_group_roadmaps' | 'user_group_courses',
  targetColumn: 'user_id' | 'mentor_user_id' | 'roadmap_id' | 'course_id',
  groupId: number,
  targetIds: number[],
  nowIso: string
): Promise<void> {
  await db.run(`DELETE FROM ${table} WHERE group_id = ?`, [groupId])
  const uniqueIds = uniquePositiveIds(targetIds)
  for (const targetId of uniqueIds) {
    await db.run(
      `INSERT INTO ${table} (group_id, ${targetColumn}, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT (group_id, ${targetColumn}) DO NOTHING`,
      [groupId, targetId, nowIso]
    )
  }
}

/**
 * Persistence repository for organizational user groups, members, mentors,
 * and inherited roadmap/course assignments across SQLite and PostgreSQL.
 */
export function createGroupRepository(db: DatabaseClient): GroupRepository {
  async function hydrateGroups(baseRows: Array<Record<string, unknown>>): Promise<GroupRecord[]> {
    if (baseRows.length === 0) return []

    const groupIds = baseRows.map((row) => Number(row.id))
    const inClause = placeholders(groupIds)

    const [memberRows, mentorRows, roadmapRows, courseRows] = await Promise.all([
      db.all<Record<string, unknown>>(
        `SELECT ugm.group_id, u.id, u.email, u.name, u.role, u.is_active
         FROM user_group_members ugm
         INNER JOIN users u ON u.id = ugm.user_id
         WHERE ugm.group_id IN (${inClause})
         ORDER BY LOWER(COALESCE(u.name, u.email)) ASC, u.id ASC`,
        groupIds
      ),
      db.all<Record<string, unknown>>(
        `SELECT ugm.group_id, u.id, u.email, u.name, u.role, u.is_active
         FROM user_group_mentors ugm
         INNER JOIN users u ON u.id = ugm.mentor_user_id
         WHERE ugm.group_id IN (${inClause})
         ORDER BY LOWER(COALESCE(u.name, u.email)) ASC, u.id ASC`,
        groupIds
      ),
      db.all<Record<string, unknown>>(
        `SELECT ugr.group_id, r.id, r.title, ugr.starts_at, ugr.expires_at
         FROM user_group_roadmaps ugr
         INNER JOIN roadmaps r ON r.id = ugr.roadmap_id
         WHERE ugr.group_id IN (${inClause})
         ORDER BY LOWER(r.title) ASC, r.id ASC`,
        groupIds
      ),
      db.all<Record<string, unknown>>(
        `SELECT ugc.group_id, tc.id, tc.title, tc.visibility, ugc.starts_at, ugc.expires_at
         FROM user_group_courses ugc
         INNER JOIN training_courses tc ON tc.id = ugc.course_id
         WHERE ugc.group_id IN (${inClause})
         ORDER BY LOWER(tc.title) ASC, tc.id ASC`,
        groupIds
      )
    ])

    const membersByGroup = new Map<number, GroupUserRef[]>()
    for (const row of memberRows) {
      const groupId = Number(row.group_id)
      const list = membersByGroup.get(groupId) ?? []
      list.push({
        id: Number(row.id),
        email: String(row.email ?? ''),
        name: typeof row.name === 'string' ? row.name : null,
        role: String(row.role ?? 'user'),
        is_active: Boolean(Number(row.is_active ?? 1))
      })
      membersByGroup.set(groupId, list)
    }

    const mentorsByGroup = new Map<number, GroupUserRef[]>()
    for (const row of mentorRows) {
      const groupId = Number(row.group_id)
      const list = mentorsByGroup.get(groupId) ?? []
      list.push({
        id: Number(row.id),
        email: String(row.email ?? ''),
        name: typeof row.name === 'string' ? row.name : null,
        role: String(row.role ?? 'mentor'),
        is_active: Boolean(Number(row.is_active ?? 1))
      })
      mentorsByGroup.set(groupId, list)
    }

    const roadmapsByGroup = new Map<number, GroupRoadmapRef[]>()
    for (const row of roadmapRows) {
      const groupId = Number(row.group_id)
      const list = roadmapsByGroup.get(groupId) ?? []
      list.push({
        id: Number(row.id),
        title: String(row.title ?? ''),
        starts_at: toIsoOrNull(row.starts_at),
        expires_at: toIsoOrNull(row.expires_at)
      })
      roadmapsByGroup.set(groupId, list)
    }

    const coursesByGroup = new Map<number, GroupCourseRef[]>()
    for (const row of courseRows) {
      const groupId = Number(row.group_id)
      const list = coursesByGroup.get(groupId) ?? []
      list.push({
        id: Number(row.id),
        title: String(row.title ?? ''),
        visibility: String(row.visibility ?? 'all'),
        starts_at: toIsoOrNull(row.starts_at),
        expires_at: toIsoOrNull(row.expires_at)
      })
      coursesByGroup.set(groupId, list)
    }

    return baseRows.map((row) => {
      const id = Number(row.id)
      const members = membersByGroup.get(id) ?? []
      const mentors = mentorsByGroup.get(id) ?? []
      const roadmaps = roadmapsByGroup.get(id) ?? []
      const courses = coursesByGroup.get(id) ?? []
      return {
        id,
        name: String(row.name ?? ''),
        description: typeof row.description === 'string' ? row.description : null,
        scope: normalizeScope(row.scope),
        created_by_user_id: toNullableNumber(row.created_by_user_id),
        created_by_name: typeof row.created_by_name === 'string' ? row.created_by_name : null,
        created_by_email: typeof row.created_by_email === 'string' ? row.created_by_email : null,
        created_at: toIsoString(row.created_at),
        updated_at: toIsoString(row.updated_at),
        member_ids: members.map((m) => m.id),
        members,
        mentor_ids: mentors.map((m) => m.id),
        mentors,
        roadmap_ids: roadmaps.map((r) => r.id),
        roadmaps,
        course_ids: courses.map((c) => c.id),
        courses
      }
    })
  }

  return {
    async create(input) {
      const res = await db.run(
        `INSERT INTO user_groups (name, description, scope, created_by_user_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          input.name,
          input.description,
          input.scope,
          input.createdByUserId,
          input.nowIso,
          input.nowIso
        ]
      )
      return Number(res.lastID)
    },

    async findById(id) {
      const row = await db.get<Record<string, unknown> | undefined>(
        `${SELECT_GROUP_SQL} WHERE ug.id = ?`,
        [id]
      )
      if (!row) return null
      const [hydrated] = await hydrateGroups([row])
      return hydrated ?? null
    },

    async listAll() {
      const rows = await db.all<Record<string, unknown>>(
        `${SELECT_GROUP_SQL}
         ORDER BY CASE WHEN ug.scope = 'admin' THEN 0 ELSE 1 END ASC, LOWER(ug.name) ASC, ug.id ASC`
      )
      return hydrateGroups(rows)
    },

    async listVisibleForMentor(mentorUserId) {
      const rows = await db.all<Record<string, unknown>>(
        `${SELECT_GROUP_SQL}
         WHERE ug.created_by_user_id = ?
            OR EXISTS (
              SELECT 1
              FROM user_group_mentors ugm
              WHERE ugm.group_id = ug.id
                AND ugm.mentor_user_id = ?
            )
         ORDER BY CASE WHEN ug.scope = 'admin' THEN 0 ELSE 1 END ASC, LOWER(ug.name) ASC, ug.id ASC`,
        [mentorUserId, mentorUserId]
      )
      return hydrateGroups(rows)
    },

    async update(id, input) {
      const sets: string[] = []
      const params: unknown[] = []

      if (input.name !== undefined) {
        sets.push('name = ?')
        params.push(input.name)
      }
      if (input.description !== undefined) {
        sets.push('description = ?')
        params.push(input.description)
      }

      sets.push('updated_at = ?')
      params.push(input.updatedAt)
      params.push(id)

      const res = await db.run(
        `UPDATE user_groups SET ${sets.join(', ')} WHERE id = ?`,
        params
      )
      return Number(res.changes ?? 0) > 0
    },

    async deleteById(id) {
      const res = await db.run('DELETE FROM user_groups WHERE id = ?', [id])
      return Number(res.changes ?? 0) > 0
    },

    replaceMembers(groupId, userIds, nowIso) {
      return replaceGroupLinks(db, 'user_group_members', 'user_id', groupId, userIds, nowIso)
    },

    replaceMentors(groupId, mentorUserIds, nowIso) {
      return replaceGroupLinks(db, 'user_group_mentors', 'mentor_user_id', groupId, mentorUserIds, nowIso)
    },

    async replaceRoadmaps(groupId, roadmapIds, nowIso, assignments?: GroupRoadmapAssignmentInput[]) {
      await db.run('DELETE FROM user_group_roadmaps WHERE group_id = ?', [groupId])
      const uniqueIds = uniquePositiveIds(roadmapIds)
      const windowByRoadmap = new Map<number, { starts_at: string | null; expires_at: string | null }>()
      if (assignments) {
        for (const item of assignments) {
          windowByRoadmap.set(item.roadmap_id, {
            starts_at: item.starts_at ?? null,
            expires_at: item.expires_at ?? null
          })
        }
      }
      for (const roadmapId of uniqueIds) {
        const win = windowByRoadmap.get(roadmapId) ?? { starts_at: null, expires_at: null }
        await db.run(
          `INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (group_id, roadmap_id) DO NOTHING`,
          [groupId, roadmapId, win.starts_at, win.expires_at, nowIso]
        )
      }
    },

    async replaceCourses(groupId, courseIds, nowIso, assignments) {
      await db.run('DELETE FROM user_group_courses WHERE group_id = ?', [groupId])
      const uniqueIds = uniquePositiveIds(courseIds)
      const windowByCourse = new Map<number, { starts_at: string | null; expires_at: string | null }>()
      if (assignments) {
        for (const item of assignments) {
          windowByCourse.set(item.course_id, {
            starts_at: item.starts_at ?? null,
            expires_at: item.expires_at ?? null
          })
        }
      }
      for (const courseId of uniqueIds) {
        const win = windowByCourse.get(courseId) ?? { starts_at: null, expires_at: null }
        await db.run(
          `INSERT INTO user_group_courses (group_id, course_id, starts_at, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (group_id, course_id) DO NOTHING`,
          [groupId, courseId, win.starts_at, win.expires_at, nowIso]
        )
      }
    },

    async findUsersByIds(ids) {
      const uniqueIds = uniquePositiveIds(ids)
      if (uniqueIds.length === 0) return []
      const rows = await db.all<{ id: number | string; role: string }>(
        `SELECT id, role FROM users WHERE id IN (${placeholders(uniqueIds)})`,
        uniqueIds
      )
      return rows.map((row) => ({ id: Number(row.id), role: String(row.role ?? 'user') }))
    },

    async findExistingRoadmapIds(ids) {
      const uniqueIds = uniquePositiveIds(ids)
      if (uniqueIds.length === 0) return []
      const rows = await db.all<{ id: number | string }>(
        `SELECT id FROM roadmaps WHERE id IN (${placeholders(uniqueIds)})`,
        uniqueIds
      )
      return rows.map((row) => Number(row.id))
    },

    async findExistingCourseIds(ids) {
      const uniqueIds = uniquePositiveIds(ids)
      if (uniqueIds.length === 0) return []
      const rows = await db.all<{ id: number | string }>(
        `SELECT id FROM training_courses WHERE id IN (${placeholders(uniqueIds)})`,
        uniqueIds
      )
      return rows.map((row) => Number(row.id))
    },

    async listSupervisableStudentIdsForMentor(mentorUserId) {
      const rows = await db.all<{ student_user_id: number | string }>(
        `SELECT student_user_id
         FROM mentor_students
         WHERE mentor_user_id = ?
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
      return rows.map((row) => Number(row.student_user_id)).filter((id) => Number.isInteger(id))
    },

    async listManagedRoadmapIdsForMentor(mentorUserId) {
      const rows = await db.all<{ roadmap_id: number | string }>(
        'SELECT roadmap_id FROM mentor_roadmaps WHERE mentor_user_id = ? ORDER BY roadmap_id',
        [mentorUserId]
      )
      return rows.map((row) => Number(row.roadmap_id)).filter((id) => Number.isInteger(id))
    },

    async listMentorBaseGroupRoadmapWindows(mentorUserId, memberIds, roadmapIds): Promise<MentorBaseRoadmapWindowRow[]> {
      const uniqueRoadmaps = uniquePositiveIds(roadmapIds)
      if (uniqueRoadmaps.length === 0) return []
      const uniqueMembers = uniquePositiveIds(memberIds)

      if (uniqueMembers.length === 0) {
        const rows = await db.all<Record<string, unknown>>(
          `SELECT ugr.roadmap_id, ugr.starts_at, ugr.expires_at
           FROM user_group_mentors ugment
           INNER JOIN user_groups ug ON ug.id = ugment.group_id
           INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugment.group_id
           WHERE ugment.mentor_user_id = ?
             AND ug.scope = 'admin'
             AND ugr.roadmap_id IN (${placeholders(uniqueRoadmaps)})`,
          [mentorUserId, ...uniqueRoadmaps]
        )
        return rows.map(row => ({
          member_id: null,
          roadmap_id: Number(row.roadmap_id),
          starts_at: toIsoOrNull(row.starts_at),
          expires_at: toIsoOrNull(row.expires_at),
          is_direct_pair: false
        }))
      }

      const [directRows, baseGroupRows] = await Promise.all([
        db.all<Record<string, unknown>>(
          `SELECT ms.student_user_id AS member_id, mr.roadmap_id AS roadmap_id
           FROM mentor_students ms
           INNER JOIN mentor_roadmaps mr ON mr.mentor_user_id = ms.mentor_user_id
           WHERE ms.mentor_user_id = ?
             AND ms.student_user_id IN (${placeholders(uniqueMembers)})
             AND mr.roadmap_id IN (${placeholders(uniqueRoadmaps)})`,
          [mentorUserId, ...uniqueMembers, ...uniqueRoadmaps]
        ),
        db.all<Record<string, unknown>>(
          `SELECT ugm.user_id AS member_id, ugr.roadmap_id AS roadmap_id, ugr.starts_at, ugr.expires_at
           FROM user_group_mentors ugment
           INNER JOIN user_groups ug ON ug.id = ugment.group_id
           INNER JOIN user_group_members ugm ON ugm.group_id = ugment.group_id
           INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugment.group_id
           WHERE ugment.mentor_user_id = ?
             AND ug.scope = 'admin'
             AND ugm.user_id IN (${placeholders(uniqueMembers)})
             AND ugr.roadmap_id IN (${placeholders(uniqueRoadmaps)})`,
          [mentorUserId, ...uniqueMembers, ...uniqueRoadmaps]
        )
      ])

      const out: MentorBaseRoadmapWindowRow[] = []
      for (const row of directRows) {
        out.push({
          member_id: Number(row.member_id),
          roadmap_id: Number(row.roadmap_id),
          starts_at: null,
          expires_at: null,
          is_direct_pair: true
        })
      }
      for (const row of baseGroupRows) {
        out.push({
          member_id: Number(row.member_id),
          roadmap_id: Number(row.roadmap_id),
          starts_at: toIsoOrNull(row.starts_at),
          expires_at: toIsoOrNull(row.expires_at),
          is_direct_pair: false
        })
      }
      return out
    },

    releaseStaleMentorSubgroupMembers(nowIso) {
      return releaseStaleMentorSubgroupMembers(db, { nowIso, preserveAccess: false })
    },

    clampMentorSubgroupWindows() {
      return clampMentorSubgroupWindows(db)
    }
  }
}

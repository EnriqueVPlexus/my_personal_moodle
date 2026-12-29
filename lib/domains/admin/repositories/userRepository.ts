import { Selectable, sql } from 'kysely'
import type { DatabaseClient } from '../../../persistence/database'
import type { PostgresDb } from '../../../persistence/postgresDb'
import { getQueryDatabase, UsersTable } from '../../../persistence/kyselyDatabase'
import { toIsoOrNull } from '../../access/windows'
import type { UserRole } from '../../auth/roles'
import {
  convertMentorOwnedGroupsToAdmin,
  releaseStaleMentorSubgroupMembers,
  releaseUnmanagedMentorSubgroupRoadmaps
} from '../../groups/subgroupMaintenance'
import { DuplicateEmailError } from '../errors'
import type { CourseAccessRow, GroupSupervisedRoadmapRow, UserAdminRepository } from '../ports'
import type {
  MentorRoadmapAssignment,
  MentorStudentAssignment,
  UserCoreInsert,
  UserGroupMembershipSummary
} from '../types'

export type UserRow = Omit<Selectable<UsersTable>, 'password_hash'>
export type UserRoadmapAccessRow = {
  user_id: number
  roadmap_id: number
  starts_at: string | null
  expires_at: string | null
}

export { DuplicateEmailError }

function pool(db: DatabaseClient) {
  return (db as PostgresDb).getPool()
}

const USER_COLUMNS = ['id', 'email', 'name', 'role', 'is_active', 'can_view_all_roadmaps', 'created_at', 'updated_at'] as const

export async function findAllUsers(db: DatabaseClient): Promise<UserRow[]> {
  if (db.backend !== 'postgres') {
    return db.all<UserRow>(
      `SELECT ${USER_COLUMNS.join(', ')} FROM users ORDER BY created_at DESC, id DESC`
    )
  }

  return getQueryDatabase(pool(db))
    .selectFrom('users')
    .select(USER_COLUMNS)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute()
}

export async function findUserById(db: DatabaseClient, id: number): Promise<UserRow | undefined> {
  if (db.backend !== 'postgres') {
    return db.get<UserRow>(
      `SELECT ${USER_COLUMNS.join(', ')} FROM users WHERE id = ?`,
      [id]
    )
  }

  return getQueryDatabase(pool(db))
    .selectFrom('users')
    .select(USER_COLUMNS)
    .where('id', '=', id)
    .executeTakeFirst()
}

export async function findAllUserRoadmapAccess(db: DatabaseClient): Promise<UserRoadmapAccessRow[]> {
  if (db.backend !== 'postgres') {
    const rows = await db.all<Record<string, unknown>>(
      'SELECT user_id, roadmap_id, starts_at, expires_at FROM user_roadmap_access ORDER BY roadmap_id'
    )
    return rows.map(row => ({
      user_id: Number(row.user_id),
      roadmap_id: Number(row.roadmap_id),
      starts_at: toIsoOrNull(row.starts_at),
      expires_at: toIsoOrNull(row.expires_at)
    }))
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('user_roadmap_access')
    .select(['user_id', 'roadmap_id', 'starts_at', 'expires_at'])
    .orderBy('roadmap_id')
    .execute()
  return rows.map(row => ({
    user_id: Number(row.user_id),
    roadmap_id: Number(row.roadmap_id),
    starts_at: toIsoOrNull(row.starts_at),
    expires_at: toIsoOrNull(row.expires_at)
  }))
}

export async function findUserRoadmapAccess(
  db: DatabaseClient,
  userId: number
): Promise<Array<{ roadmap_id: number; starts_at: string | null; expires_at: string | null }>> {
  if (db.backend !== 'postgres') {
    const rows = await db.all<Record<string, unknown>>(
      'SELECT roadmap_id, starts_at, expires_at FROM user_roadmap_access WHERE user_id = ? ORDER BY roadmap_id',
      [userId]
    )
    return rows.map(row => ({
      roadmap_id: Number(row.roadmap_id),
      starts_at: toIsoOrNull(row.starts_at),
      expires_at: toIsoOrNull(row.expires_at)
    }))
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('user_roadmap_access')
    .select(['roadmap_id', 'starts_at', 'expires_at'])
    .where('user_id', '=', userId)
    .orderBy('roadmap_id')
    .execute()
  return rows.map(row => ({
    roadmap_id: Number(row.roadmap_id),
    starts_at: toIsoOrNull(row.starts_at),
    expires_at: toIsoOrNull(row.expires_at)
  }))
}

export async function findUserRoadmapAccessIds(db: DatabaseClient, userId: number): Promise<number[]> {
  if (db.backend !== 'postgres') {
    const rows = await db.all<{ roadmap_id: number }>(
      'SELECT roadmap_id FROM user_roadmap_access WHERE user_id = ? ORDER BY roadmap_id',
      [userId]
    )
    return rows.map(row => Number(row.roadmap_id))
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('user_roadmap_access')
    .select('roadmap_id')
    .where('user_id', '=', userId)
    .orderBy('roadmap_id')
    .execute()
  return rows.map(row => Number(row.roadmap_id))
}

export async function insertUser(db: DatabaseClient, data: UserCoreInsert): Promise<number> {
  try {
    if (db.backend !== 'postgres') {
      const result = await db.run(
        `INSERT INTO users (email, name, role, password_hash, is_active, can_view_all_roadmaps, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
        [data.email, data.name, data.role, data.password_hash, data.can_view_all_roadmaps, data.created_at, data.updated_at]
      )
      return result.lastID as number
    }

    const inserted = await getQueryDatabase(pool(db))
      .insertInto('users')
      .values({
        email: data.email,
        name: data.name,
        role: data.role,
        password_hash: data.password_hash,
        is_active: 1,
        can_view_all_roadmaps: data.can_view_all_roadmaps,
        created_at: data.created_at,
        updated_at: data.updated_at
      })
      .returning('id')
      .executeTakeFirstOrThrow()
    return inserted.id
  } catch (error: any) {
    if (error?.code === 'SQLITE_CONSTRAINT' || error?.code === '23505') {
      throw new DuplicateEmailError()
    }
    throw error
  }
}

export async function updateUserActive(db: DatabaseClient, id: number, isActive: boolean, updatedAt: string): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?', [isActive ? 1 : 0, updatedAt, id])
    return result.changes ?? 0
  }

  const result = await getQueryDatabase(pool(db))
    .updateTable('users')
    .set({ is_active: isActive ? 1 : 0, updated_at: updatedAt })
    .where('id', '=', id)
    .executeTakeFirst()
  return Number(result.numUpdatedRows ?? 0)
}

export async function updateUserPassword(db: DatabaseClient, id: number, passwordHash: string, updatedAt: string): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [passwordHash, updatedAt, id])
    return result.changes ?? 0
  }

  const result = await getQueryDatabase(pool(db))
    .updateTable('users')
    .set({ password_hash: passwordHash, updated_at: updatedAt })
    .where('id', '=', id)
    .executeTakeFirst()
  return Number(result.numUpdatedRows ?? 0)
}

export async function updateUserRoadmapAccessFlag(db: DatabaseClient, id: number, canViewAllRoadmaps: boolean, updatedAt: string): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run(
      'UPDATE users SET can_view_all_roadmaps = ?, updated_at = ? WHERE id = ?',
      [canViewAllRoadmaps ? 1 : 0, updatedAt, id]
    )
    return result?.changes ?? 0
  }

  const result = await getQueryDatabase(pool(db))
    .updateTable('users')
    .set({ can_view_all_roadmaps: canViewAllRoadmaps ? 1 : 0, updated_at: updatedAt })
    .where('id', '=', id)
    .executeTakeFirst()
  return Number(result.numUpdatedRows ?? 0)
}

export async function updateUserRole(
  db: DatabaseClient,
  id: number,
  role: UserRole,
  canViewAllRoadmaps: boolean,
  updatedAt: string
): Promise<number> {
  if (db.backend !== 'postgres') {
    const result = await db.run(
      'UPDATE users SET role = ?, can_view_all_roadmaps = ?, updated_at = ? WHERE id = ?',
      [role, canViewAllRoadmaps ? 1 : 0, updatedAt, id]
    )
    return result?.changes ?? 0
  }

  const result = await getQueryDatabase(pool(db))
    .updateTable('users')
    .set({ role, can_view_all_roadmaps: canViewAllRoadmaps ? 1 : 0, updated_at: updatedAt })
    .where('id', '=', id)
    .executeTakeFirst()
  return Number(result.numUpdatedRows ?? 0)
}

export async function findExistingStudentIds(db: DatabaseClient, ids: number[]): Promise<number[]> {
  if (ids.length === 0) return []

  if (db.backend !== 'postgres') {
    const placeholders = ids.map(() => '?').join(', ')
    const rows = await db.all<{ id: number }>(
      `SELECT id FROM users WHERE role IN ('user', 'mentor') AND id IN (${placeholders})`,
      ids
    )
    return rows.map(row => Number(row.id))
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('users')
    .select('id')
    .where('role', 'in', ['user', 'mentor'])
    .where('id', 'in', ids)
    .execute()
  return rows.map(row => Number(row.id))
}

export async function countActiveAdmins(db: DatabaseClient, excludeUserId: number): Promise<number> {
  if (db.backend !== 'postgres') {
    const row = await db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM users WHERE role = ? AND is_active = 1 AND id != ?',
      ['admin', excludeUserId]
    )
    return Number(row.count)
  }

  const row = await getQueryDatabase(pool(db))
    .selectFrom('users')
    .select(sql<number>`count(*)`.as('count'))
    .where('role', '=', 'admin')
    .where('is_active', '=', 1)
    .where('id', '!=', excludeUserId)
    .executeTakeFirstOrThrow()
  return Number(row.count)
}

export async function deleteSessionsByUserId(db: DatabaseClient, userId: number): Promise<void> {
  if (db.backend !== 'postgres') {
    await db.run('DELETE FROM sessions WHERE user_id = ?', [userId])
    return
  }

  await getQueryDatabase(pool(db))
    .deleteFrom('sessions')
    .where('user_id', '=', userId)
    .execute()
}

export async function deleteUserRoadmapAccess(db: DatabaseClient, userId: number): Promise<void> {
  if (db.backend !== 'postgres') {
    await db.run('DELETE FROM user_roadmap_access WHERE user_id = ?', [userId])
    return
  }

  await getQueryDatabase(pool(db))
    .deleteFrom('user_roadmap_access')
    .where('user_id', '=', userId)
    .execute()
}

export async function insertUserRoadmapAccessMany(
  db: DatabaseClient,
  userId: number,
  roadmapIds: number[],
  createdAt: string,
  windowsByRoadmapId?: Record<number, { starts_at: string | null; expires_at: string | null }>
): Promise<void> {
  if (roadmapIds.length === 0) return

  if (db.backend !== 'postgres') {
    for (const roadmapId of roadmapIds) {
      const win = windowsByRoadmapId?.[roadmapId] ?? { starts_at: null, expires_at: null }
      await db.run(
        'INSERT OR IGNORE INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at, created_at) VALUES (?, ?, ?, ?, ?)',
        [userId, roadmapId, win.starts_at, win.expires_at, createdAt]
      )
    }
    return
  }

  const kysely = getQueryDatabase(pool(db))
  for (const roadmapId of roadmapIds) {
    const win = windowsByRoadmapId?.[roadmapId] ?? { starts_at: null, expires_at: null }
    await kysely
      .insertInto('user_roadmap_access')
      .values({
        user_id: userId,
        roadmap_id: roadmapId,
        starts_at: win.starts_at,
        expires_at: win.expires_at,
        created_at: createdAt
      })
      .onConflict(oc => oc.columns(['user_id', 'roadmap_id']).doNothing())
      .execute()
  }
}

export async function findAllMentorRoadmaps(db: DatabaseClient): Promise<MentorRoadmapAssignment[]> {
  if (db.backend !== 'postgres') {
    return db.all<MentorRoadmapAssignment>(
      'SELECT mentor_user_id, roadmap_id FROM mentor_roadmaps ORDER BY roadmap_id'
    )
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('mentor_roadmaps')
    .select(['mentor_user_id', 'roadmap_id'])
    .orderBy('roadmap_id')
    .execute()
  return rows.map(row => ({ mentor_user_id: Number(row.mentor_user_id), roadmap_id: Number(row.roadmap_id) }))
}

export async function findMentorRoadmapIds(db: DatabaseClient, mentorUserId: number): Promise<number[]> {
  if (db.backend !== 'postgres') {
    const rows = await db.all<{ roadmap_id: number }>(
      'SELECT roadmap_id FROM mentor_roadmaps WHERE mentor_user_id = ? ORDER BY roadmap_id',
      [mentorUserId]
    )
    return rows.map(row => Number(row.roadmap_id))
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('mentor_roadmaps')
    .select('roadmap_id')
    .where('mentor_user_id', '=', mentorUserId)
    .orderBy('roadmap_id')
    .execute()
  return rows.map(row => Number(row.roadmap_id))
}

export async function deleteMentorRoadmaps(db: DatabaseClient, mentorUserId: number): Promise<void> {
  if (db.backend !== 'postgres') {
    await db.run('DELETE FROM mentor_roadmaps WHERE mentor_user_id = ?', [mentorUserId])
    return
  }

  await getQueryDatabase(pool(db))
    .deleteFrom('mentor_roadmaps')
    .where('mentor_user_id', '=', mentorUserId)
    .execute()
}

export async function insertMentorRoadmapsMany(
  db: DatabaseClient,
  mentorUserId: number,
  roadmapIds: number[],
  createdAt: string
): Promise<void> {
  if (roadmapIds.length === 0) return

  if (db.backend !== 'postgres') {
    for (const roadmapId of roadmapIds) {
      await db.run(
        'INSERT OR IGNORE INTO mentor_roadmaps (mentor_user_id, roadmap_id, created_at) VALUES (?, ?, ?)',
        [mentorUserId, roadmapId, createdAt]
      )
    }
    return
  }

  const kysely = getQueryDatabase(pool(db))
  for (const roadmapId of roadmapIds) {
    await kysely
      .insertInto('mentor_roadmaps')
      .values({ mentor_user_id: mentorUserId, roadmap_id: roadmapId, created_at: createdAt })
      .onConflict(oc => oc.columns(['mentor_user_id', 'roadmap_id']).doNothing())
      .execute()
  }
}

export async function findAllMentorStudents(db: DatabaseClient): Promise<MentorStudentAssignment[]> {
  if (db.backend !== 'postgres') {
    return db.all<MentorStudentAssignment>(
      'SELECT mentor_user_id, student_user_id FROM mentor_students ORDER BY student_user_id'
    )
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('mentor_students')
    .select(['mentor_user_id', 'student_user_id'])
    .orderBy('student_user_id')
    .execute()
  return rows.map(row => ({ mentor_user_id: Number(row.mentor_user_id), student_user_id: Number(row.student_user_id) }))
}

export async function findMentorStudentIds(db: DatabaseClient, mentorUserId: number): Promise<number[]> {
  if (db.backend !== 'postgres') {
    const rows = await db.all<{ student_user_id: number }>(
      'SELECT student_user_id FROM mentor_students WHERE mentor_user_id = ? ORDER BY student_user_id',
      [mentorUserId]
    )
    return rows.map(row => Number(row.student_user_id))
  }

  const rows = await getQueryDatabase(pool(db))
    .selectFrom('mentor_students')
    .select('student_user_id')
    .where('mentor_user_id', '=', mentorUserId)
    .orderBy('student_user_id')
    .execute()
  return rows.map(row => Number(row.student_user_id))
}

export async function deleteMentorStudents(db: DatabaseClient, mentorUserId: number): Promise<void> {
  if (db.backend !== 'postgres') {
    await db.run('DELETE FROM mentor_students WHERE mentor_user_id = ?', [mentorUserId])
    return
  }

  await getQueryDatabase(pool(db))
    .deleteFrom('mentor_students')
    .where('mentor_user_id', '=', mentorUserId)
    .execute()
}

export async function deleteMentorStudentLinksForStudent(db: DatabaseClient, studentUserId: number): Promise<void> {
  if (db.backend !== 'postgres') {
    await db.run('DELETE FROM mentor_students WHERE student_user_id = ?', [studentUserId])
    return
  }

  await getQueryDatabase(pool(db))
    .deleteFrom('mentor_students')
    .where('student_user_id', '=', studentUserId)
    .execute()
}

export async function insertMentorStudentsMany(
  db: DatabaseClient,
  mentorUserId: number,
  studentIds: number[],
  createdAt: string
): Promise<void> {
  if (studentIds.length === 0) return

  if (db.backend !== 'postgres') {
    for (const studentId of studentIds) {
      await db.run(
        'INSERT OR IGNORE INTO mentor_students (mentor_user_id, student_user_id, created_at) VALUES (?, ?, ?)',
        [mentorUserId, studentId, createdAt]
      )
    }
    return
  }

  const kysely = getQueryDatabase(pool(db))
  for (const studentId of studentIds) {
    await kysely
      .insertInto('mentor_students')
      .values({ mentor_user_id: mentorUserId, student_user_id: studentId, created_at: createdAt })
      .onConflict(oc => oc.columns(['mentor_user_id', 'student_user_id']).doNothing())
      .execute()
  }
}


/** Direct SCORM assignments (group_id NULL) plus SCORM courses inherited from groups. */
const COURSE_ACCESS_SQL = `
  SELECT tca.user_id AS user_id, tc.id AS course_id, tc.title AS course_title,
         CAST(NULL AS INTEGER) AS group_id, CAST(NULL AS TEXT) AS group_name
  FROM training_course_access tca
  INNER JOIN training_courses tc ON tc.id = tca.course_id
  UNION ALL
  SELECT ugm.user_id AS user_id, tc.id AS course_id, tc.title AS course_title,
         ug.id AS group_id, ug.name AS group_name
  FROM user_group_members ugm
  INNER JOIN user_group_courses ugc ON ugc.group_id = ugm.group_id
  INNER JOIN user_groups ug ON ug.id = ugm.group_id
  INNER JOIN training_courses tc ON tc.id = ugc.course_id
`

/** Roadmaps a mentor supervises because they mentor a group that includes them. */
const GROUP_SUPERVISED_ROADMAPS_SQL = `
  SELECT ugment.mentor_user_id AS mentor_user_id, ugr.roadmap_id AS roadmap_id,
         ug.id AS group_id, ug.name AS group_name
  FROM user_group_mentors ugment
  INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugment.group_id
  INNER JOIN user_groups ug ON ug.id = ugment.group_id
`

function mapCourseAccessRows(rows: Array<Record<string, unknown>>): CourseAccessRow[] {
  return rows.map(row => ({
    user_id: Number(row.user_id),
    course_id: Number(row.course_id),
    course_title: String(row.course_title ?? ''),
    group_id: row.group_id == null ? null : Number(row.group_id),
    group_name: row.group_name == null ? null : String(row.group_name)
  }))
}

function mapGroupSupervisedRows(rows: Array<Record<string, unknown>>): GroupSupervisedRoadmapRow[] {
  return rows.map(row => ({
    mentor_user_id: Number(row.mentor_user_id),
    roadmap_id: Number(row.roadmap_id),
    group_id: Number(row.group_id),
    group_name: String(row.group_name ?? '')
  }))
}

export function createUserAdminRepository(db: DatabaseClient): UserAdminRepository {
  return {
    findAll: () => findAllUsers(db),
    findById: id => findUserById(db, id),
    findAllRoadmapAccess: () => findAllUserRoadmapAccess(db),
    findRoadmapAccessIds: userId => findUserRoadmapAccessIds(db, userId),
    findRoadmapAccess: userId => findUserRoadmapAccess(db, userId),
    insert: data => insertUser(db, data),
    updateActive: (id, isActive, updatedAt) => updateUserActive(db, id, isActive, updatedAt),
    updatePassword: (id, passwordHash, updatedAt) => updateUserPassword(db, id, passwordHash, updatedAt),
    updateRoadmapAccessFlag: (id, canViewAll, updatedAt) => updateUserRoadmapAccessFlag(db, id, canViewAll, updatedAt),
    updateRole: (id, role, canViewAll, updatedAt) => updateUserRole(db, id, role, canViewAll, updatedAt),
    findExistingStudentIds: ids => findExistingStudentIds(db, ids),
    countActiveAdmins: excludeUserId => countActiveAdmins(db, excludeUserId),
    deleteSessions: userId => deleteSessionsByUserId(db, userId),
    deleteRoadmapAccess: userId => deleteUserRoadmapAccess(db, userId),
    insertRoadmapAccessMany: (userId, roadmapIds, createdAt, windowsByRoadmapId) =>
      insertUserRoadmapAccessMany(db, userId, roadmapIds, createdAt, windowsByRoadmapId),
    findAllMentorRoadmaps: () => findAllMentorRoadmaps(db),
    findMentorRoadmapIds: mentorUserId => findMentorRoadmapIds(db, mentorUserId),
    deleteMentorRoadmaps: mentorUserId => deleteMentorRoadmaps(db, mentorUserId),
    insertMentorRoadmapsMany: (mentorUserId, roadmapIds, createdAt) => insertMentorRoadmapsMany(db, mentorUserId, roadmapIds, createdAt),
    findAllMentorStudents: () => findAllMentorStudents(db),
    findMentorStudentIds: mentorUserId => findMentorStudentIds(db, mentorUserId),
    deleteMentorStudents: mentorUserId => deleteMentorStudents(db, mentorUserId),
    deleteMentorStudentLinksForStudent: studentUserId => deleteMentorStudentLinksForStudent(db, studentUserId),
    insertMentorStudentsMany: (mentorUserId, studentIds, createdAt) => insertMentorStudentsMany(db, mentorUserId, studentIds, createdAt),

    async findAllGroupMemberships() {
      const rows = await db.all<{
        user_id: number | string
        id: number | string
        name: string
        scope: string
        membership: string
      }>(
        `SELECT user_id, id, name, scope, membership
         FROM (
           SELECT ugm.user_id AS user_id, ug.id AS id, ug.name AS name, ug.scope AS scope, 'member' AS membership
           FROM user_group_members ugm
           INNER JOIN user_groups ug ON ug.id = ugm.group_id
           UNION ALL
           SELECT ugment.mentor_user_id AS user_id, ug.id AS id, ug.name AS name, ug.scope AS scope, 'mentor' AS membership
           FROM user_group_mentors ugment
           INNER JOIN user_groups ug ON ug.id = ugment.group_id
         ) AS memberships
         ORDER BY LOWER(name) ASC, id ASC, membership ASC`
      )
      return rows.map(row => ({
        user_id: Number(row.user_id),
        id: Number(row.id),
        name: String(row.name ?? ''),
        scope: (row.scope === 'mentor' ? 'mentor' : 'admin') as 'admin' | 'mentor',
        membership: (row.membership === 'mentor' ? 'mentor' : 'member') as 'member' | 'mentor'
      }))
    },

    async findGroupMembershipsForUser(userId): Promise<UserGroupMembershipSummary[]> {
      const rows = await db.all<{
        id: number | string
        name: string
        scope: string
        membership: string
      }>(
        `SELECT id, name, scope, membership
         FROM (
           SELECT ug.id AS id, ug.name AS name, ug.scope AS scope, 'member' AS membership
           FROM user_group_members ugm
           INNER JOIN user_groups ug ON ug.id = ugm.group_id
           WHERE ugm.user_id = ?
           UNION ALL
           SELECT ug.id AS id, ug.name AS name, ug.scope AS scope, 'mentor' AS membership
           FROM user_group_mentors ugment
           INNER JOIN user_groups ug ON ug.id = ugment.group_id
           WHERE ugment.mentor_user_id = ?
         ) AS memberships
         ORDER BY LOWER(name) ASC, id ASC, membership ASC`,
        [userId, userId]
      )
      return rows.map(row => ({
        id: Number(row.id),
        name: String(row.name ?? ''),
        scope: (row.scope === 'mentor' ? 'mentor' : 'admin') as 'admin' | 'mentor',
        membership: (row.membership === 'mentor' ? 'mentor' : 'member') as 'member' | 'mentor'
      }))
    },

    async findAllInheritedRoadmapAccess() {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT ugm.user_id, ugr.roadmap_id, ug.id AS group_id, ug.name AS group_name, ugr.starts_at, ugr.expires_at
         FROM user_group_members ugm
         INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugm.group_id
         INNER JOIN user_groups ug ON ug.id = ugm.group_id
         ORDER BY ugr.roadmap_id ASC, LOWER(ug.name) ASC`
      )
      return rows.map(row => ({
        user_id: Number(row.user_id),
        roadmap_id: Number(row.roadmap_id),
        group_id: Number(row.group_id),
        group_name: String(row.group_name ?? ''),
        starts_at: toIsoOrNull(row.starts_at),
        expires_at: toIsoOrNull(row.expires_at)
      }))
    },

    async findInheritedRoadmapAccessForUser(userId) {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT ugr.roadmap_id, ug.id AS group_id, ug.name AS group_name, ugr.starts_at, ugr.expires_at
         FROM user_group_members ugm
         INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugm.group_id
         INNER JOIN user_groups ug ON ug.id = ugm.group_id
         WHERE ugm.user_id = ?
         ORDER BY ugr.roadmap_id ASC, LOWER(ug.name) ASC`,
        [userId]
      )
      return rows.map(row => ({
        roadmap_id: Number(row.roadmap_id),
        group_id: Number(row.group_id),
        group_name: String(row.group_name ?? ''),
        starts_at: toIsoOrNull(row.starts_at),
        expires_at: toIsoOrNull(row.expires_at)
      }))
    },

    async listMentorBaseGroupWindowsForStudent(mentorUserId, studentUserId, roadmapIds) {
      const uniqueIds = Array.from(new Set(roadmapIds.filter(id => Number.isInteger(id) && id > 0)))
      if (uniqueIds.length === 0) return []
      const inClause = uniqueIds.map(() => '?').join(', ')

      const [directRows, baseGroupRows] = await Promise.all([
        db.all<Record<string, unknown>>(
          `SELECT mr.roadmap_id
           FROM mentor_students ms
           INNER JOIN mentor_roadmaps mr ON mr.mentor_user_id = ms.mentor_user_id
           WHERE ms.mentor_user_id = ?
             AND ms.student_user_id = ?
             AND mr.roadmap_id IN (${inClause})`,
          [mentorUserId, studentUserId, ...uniqueIds]
        ),
        db.all<Record<string, unknown>>(
          `SELECT ugr.roadmap_id, ugr.starts_at, ugr.expires_at
           FROM user_group_mentors ugment
           INNER JOIN user_groups ug ON ug.id = ugment.group_id
           INNER JOIN user_group_members ugm ON ugm.group_id = ugment.group_id
           INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugment.group_id
           WHERE ugment.mentor_user_id = ?
             AND ug.scope = 'admin'
             AND ugm.user_id = ?
             AND ugr.roadmap_id IN (${inClause})`,
          [mentorUserId, studentUserId, ...uniqueIds]
        )
      ])

      const out: Array<{ roadmap_id: number; starts_at: string | null; expires_at: string | null; is_direct_pair: boolean }> = []
      for (const row of directRows) {
        out.push({
          roadmap_id: Number(row.roadmap_id),
          starts_at: null,
          expires_at: null,
          is_direct_pair: true
        })
      }
      for (const row of baseGroupRows) {
        out.push({
          roadmap_id: Number(row.roadmap_id),
          starts_at: toIsoOrNull(row.starts_at),
          expires_at: toIsoOrNull(row.expires_at),
          is_direct_pair: false
        })
      }
      return out
    },

    async findAllInheritedMentorStudents() {
      const rows = await db.all<{ mentor_user_id: number | string; student_user_id: number | string; group_id: number | string; group_name: string }>(
        `SELECT ugment.mentor_user_id, ugm.user_id AS student_user_id, ug.id AS group_id, ug.name AS group_name
         FROM user_group_mentors ugment
         INNER JOIN user_groups ug ON ug.id = ugment.group_id
         INNER JOIN user_group_members ugm ON ugm.group_id = ugment.group_id
         WHERE ug.scope = 'admin'
           AND ugm.user_id <> ugment.mentor_user_id
         ORDER BY ugm.user_id ASC, LOWER(ug.name) ASC`
      )
      return rows.map(row => ({
        mentor_user_id: Number(row.mentor_user_id),
        student_user_id: Number(row.student_user_id),
        group_id: Number(row.group_id),
        group_name: String(row.group_name ?? '')
      }))
    },

    async findInheritedMentorStudentsForMentor(mentorUserId) {
      const rows = await db.all<{ student_user_id: number | string; group_id: number | string; group_name: string }>(
        `SELECT ugm.user_id AS student_user_id, ug.id AS group_id, ug.name AS group_name
         FROM user_group_mentors ugment
         INNER JOIN user_groups ug ON ug.id = ugment.group_id
         INNER JOIN user_group_members ugm ON ugm.group_id = ugment.group_id
         WHERE ug.scope = 'admin'
           AND ugment.mentor_user_id = ?
           AND ugm.user_id <> ?
         ORDER BY ugm.user_id ASC, LOWER(ug.name) ASC`,
        [mentorUserId, mentorUserId]
      )
      return rows.map(row => ({
        student_user_id: Number(row.student_user_id),
        group_id: Number(row.group_id),
        group_name: String(row.group_name ?? '')
      }))
    },

    async findAllCourseAccess() {
      return mapCourseAccessRows(await db.all<Record<string, unknown>>(
        `${COURSE_ACCESS_SQL}
         ORDER BY user_id ASC, course_id ASC`
      ))
    },

    async findCourseAccessForUser(userId) {
      return mapCourseAccessRows(await db.all<Record<string, unknown>>(
        `SELECT * FROM (${COURSE_ACCESS_SQL}) AS course_access
         WHERE user_id = ?
         ORDER BY course_id ASC`,
        [userId]
      ))
    },

    async findAllGroupSupervisedRoadmaps() {
      return mapGroupSupervisedRows(await db.all<Record<string, unknown>>(
        `${GROUP_SUPERVISED_ROADMAPS_SQL}
         ORDER BY mentor_user_id ASC, roadmap_id ASC`
      ))
    },

    async findGroupSupervisedRoadmapsForMentor(mentorUserId) {
      return mapGroupSupervisedRows(await db.all<Record<string, unknown>>(
        `SELECT * FROM (${GROUP_SUPERVISED_ROADMAPS_SQL}) AS supervised
         WHERE mentor_user_id = ?
         ORDER BY roadmap_id ASC`,
        [mentorUserId]
      ))
    },

    async deleteGroupMemberLinks(userId) {
      await db.run('DELETE FROM user_group_members WHERE user_id = ?', [userId])
    },

    async deleteGroupMentorLinks(userId) {
      await db.run('DELETE FROM user_group_mentors WHERE mentor_user_id = ?', [userId])
    },

    convertMentorOwnedGroupsToAdmin(mentorUserId, nowIso) {
      return convertMentorOwnedGroupsToAdmin(db, nowIso, mentorUserId)
    },

    releaseMentorSubgroupMembers(nowIso, mentorUserId) {
      return releaseStaleMentorSubgroupMembers(db, { nowIso, preserveAccess: true, mentorUserId })
    },

    releaseMentorSubgroupRoadmaps(mentorUserId, nowIso) {
      return releaseUnmanagedMentorSubgroupRoadmaps(db, nowIso, mentorUserId)
    }
  }
}

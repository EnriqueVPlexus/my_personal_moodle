import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const originalCwd = process.cwd()

async function withTempDb<T>(run: (db: any) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-subgroup-access-'))
  process.chdir(tmp)
  const { openDb } = await import('../lib/persistence')
  const db = await openDb()
  try {
    return await run(db)
  } finally {
    await db.close()
    process.chdir(originalCwd)
    try {
      fs.rmSync(tmp, { recursive: true, force: true })
    } catch {
      // Windows SQLite WAL handle may stay locked briefly after db.close()
    }
  }
}

async function insertUser(db: any, email: string, role: 'admin' | 'mentor' | 'user'): Promise<number> {
  const res = await db.run(
    `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [email, email, role]
  )
  return Number(res.lastID)
}

async function insertRoadmap(db: any, title: string): Promise<number> {
  const res = await db.run(
    `INSERT INTO roadmaps (title, description, version, published_at)
     VALUES (?, 'Roadmap de prueba', 'v1.0.0', '2026-01-01T00:00:00.000Z')`,
    [title]
  )
  return Number(res.lastID)
}

/** Mentor M manages R and directly supervises S; M's sub-group «Prácticas» gives S access to R. */
async function seed(db: any) {
  const { createServices } = await import('../lib/container')
  const { createGroupService } = await import('../lib/domains/groups')
  const { createAccountRepository } = await import('../lib/domains/auth/repositories/accountRepository')

  const adminId = await insertUser(db, 'admin@example.com', 'admin')
  const mentorId = await insertUser(db, 'mentor@example.com', 'mentor')
  const studentId = await insertUser(db, 'student@example.com', 'user')
  const roadmapId = await insertRoadmap(db, 'Roadmap R')
  await db.run('INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id) VALUES (?, ?)', [mentorId, roadmapId])
  await db.run('INSERT INTO mentor_students (mentor_user_id, student_user_id) VALUES (?, ?)', [mentorId, studentId])

  const groups = createGroupService(db)
  const subgroup = await groups.createGroup(
    { id: mentorId, role: 'mentor' },
    { name: 'Prácticas', memberIds: [studentId], roadmapIds: [roadmapId] }
  )

  const accounts = createAccountRepository(db)
  // Sanity: before any change the access comes only from the sub-group
  expect(await accounts.listAccessibleRoadmapIds(studentId)).toEqual([roadmapId])
  const directAccess = await db.all('SELECT roadmap_id FROM user_roadmap_access WHERE user_id = ?', [studentId])
  expect(directAccess).toEqual([])

  return {
    admin: createServices(db).admin,
    groups,
    accounts,
    adminActor: { id: adminId },
    adminGroupActor: { id: adminId, role: 'admin' as const },
    mentorId,
    studentId,
    roadmapId,
    subgroupId: subgroup.id
  }
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
})

describe('mentor-side changes never take access away from learners (sqlite backend)', () => {
  it('reassigning a student away from a mentor keeps their sub-group access as a direct grant', async () => {
    await withTempDb(async (db) => {
      const s = await seed(db)

      const outcome = await s.admin.updateUser(s.adminActor, s.mentorId, {
        action: 'set_mentor_students',
        student_ids: []
      })

      expect(outcome.status).toBe('ok')
      expect((await s.groups.getGroup(s.adminGroupActor, s.subgroupId))?.member_ids).toEqual([])
      expect(await s.accounts.listAccessibleRoadmapIds(s.studentId)).toEqual([s.roadmapId])
      // The mentor no longer supervises the student
      expect(await s.accounts.listManagedStudentIds(s.mentorId)).toEqual([])
      expect(outcome.status === 'ok' && outcome.audit.details).toMatchObject({
        released_subgroup_memberships: [
          { group_id: s.subgroupId, user_id: s.studentId, roadmap_ids: [s.roadmapId], access_preserved: true }
        ]
      })
    })
  })

  it('demoting a mentor turns their sub-groups into admin groups and keeps every member', async () => {
    await withTempDb(async (db) => {
      const s = await seed(db)

      const outcome = await s.admin.updateUser(s.adminActor, s.mentorId, { action: 'set_role', role: 'user' })

      expect(outcome.status).toBe('ok')
      const group = await s.groups.getGroup(s.adminGroupActor, s.subgroupId)
      expect(group?.scope).toBe('admin')
      expect(group?.member_ids).toEqual([s.studentId])
      expect(group?.mentor_ids).toEqual([])
      expect(await s.accounts.listAccessibleRoadmapIds(s.studentId)).toEqual([s.roadmapId])
      expect(outcome.status === 'ok' && outcome.audit.details).toMatchObject({
        converted_groups_to_admin: [{ id: s.subgroupId, name: 'Prácticas', member_ids: [s.studentId] }]
      })
    })
  })

  it('promoting a student to mentor keeps their enrollments and group memberships', async () => {
    await withTempDb(async (db) => {
      const s = await seed(db)
      const otherRoadmapId = await insertRoadmap(db, 'Roadmap directo')
      await db.run('INSERT INTO user_roadmap_access (user_id, roadmap_id) VALUES (?, ?)', [s.studentId, otherRoadmapId])

      const outcome = await s.admin.updateUser(s.adminActor, s.studentId, { action: 'set_role', role: 'mentor' })

      expect(outcome.status).toBe('ok')
      expect(await s.accounts.listAccessibleRoadmapIds(s.studentId)).toEqual(
        [s.roadmapId, otherRoadmapId].sort((a, b) => a - b)
      )
      expect((await s.groups.getGroup(s.adminGroupActor, s.subgroupId))?.member_ids).toEqual([s.studentId])
      // Still supervised by their own mentor
      expect(await s.accounts.listManagedStudentIds(s.mentorId)).toEqual([s.studentId])
    })
  })

  it('removing a managed roadmap from a mentor keeps it for the members of their sub-groups', async () => {
    await withTempDb(async (db) => {
      const s = await seed(db)

      const outcome = await s.admin.updateUser(s.adminActor, s.mentorId, {
        action: 'set_mentor_roadmaps',
        roadmap_ids: []
      })

      expect(outcome.status).toBe('ok')
      expect((await s.groups.getGroup(s.adminGroupActor, s.subgroupId))?.roadmap_ids).toEqual([])
      expect(await s.accounts.listAccessibleRoadmapIds(s.studentId)).toEqual([s.roadmapId])
      expect(outcome.status === 'ok' && outcome.audit.details).toMatchObject({
        released_subgroup_roadmaps: [
          { group_id: s.subgroupId, roadmap_id: s.roadmapId, preserved_for_user_ids: [s.studentId] }
        ]
      })
    })
  })
})

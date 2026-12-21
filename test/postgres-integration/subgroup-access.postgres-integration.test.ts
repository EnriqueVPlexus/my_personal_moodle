import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServices } from '../../lib/container'
import { createAccountRepository } from '../../lib/domains/auth/repositories/accountRepository'
import { createGroupService } from '../../lib/domains/groups'
import { PostgresDb } from '../../lib/persistence/postgresDb'

const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip

/**
 * Mentor-side changes keep learners' sub-group access as direct grants
 * (exercises the INSERT ... ON CONFLICT paths on Postgres).
 */
describeIfPostgres('mentor sub-group access preservation (real postgres)', () => {
  let db: PostgresDb
  let adminId: number
  let mentorId: number
  let studentId: number
  let roadmapA: number
  let roadmapB: number
  let subgroupId: number

  const marker = `pg-subgroup-access-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const emails = ['admin', 'mentor', 'student'].map(role => `${marker}-${role}@example.test`)

  async function insertUser(email: string, role: string): Promise<number> {
    const res = await db.run(
      'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
      [email, email, role, 'hash', 0, 1]
    )
    return Number(res.lastID)
  }

  async function insertRoadmap(title: string): Promise<number> {
    const res = await db.run(
      `INSERT INTO roadmaps (title, description, version, published_at)
       VALUES (?, 'Subgroup access test', 'v1.0.0', ?)`,
      [title, new Date().toISOString()]
    )
    return Number(res.lastID)
  }

  beforeAll(async () => {
    db = new PostgresDb(DATABASE_URL as string)
    await db.migrate()

    adminId = await insertUser(emails[0], 'admin')
    mentorId = await insertUser(emails[1], 'mentor')
    studentId = await insertUser(emails[2], 'user')
    roadmapA = await insertRoadmap(`${marker} A`)
    roadmapB = await insertRoadmap(`${marker} B`)
    for (const roadmapId of [roadmapA, roadmapB]) {
      await db.run('INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id) VALUES (?, ?)', [mentorId, roadmapId])
    }
    await db.run('INSERT INTO mentor_students (mentor_user_id, student_user_id) VALUES (?, ?)', [mentorId, studentId])

    const subgroup = await createGroupService(db).createGroup(
      { id: mentorId, role: 'mentor' },
      { name: `${marker} Prácticas`, memberIds: [studentId], roadmapIds: [roadmapA, roadmapB] }
    )
    subgroupId = subgroup.id
  })

  afterAll(async () => {
    if (!db) return
    try {
      if (subgroupId) await db.run('DELETE FROM user_groups WHERE id = ?', [subgroupId])
      if (roadmapA || roadmapB) await db.run('DELETE FROM roadmaps WHERE id IN (?, ?)', [roadmapA, roadmapB])
      await db.run('DELETE FROM users WHERE email IN (?, ?, ?)', emails)
    } finally {
      await db.close()
    }
  })

  it('keeps access when the mentor loses a roadmap and then the student', async () => {
    const admin = createServices(db).admin
    const accounts = createAccountRepository(db)
    const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b)

    // Mentor stops managing roadmap B: it leaves the sub-group but stays as a direct grant
    const roadmapsOutcome = await admin.updateUser({ id: adminId }, mentorId, {
      action: 'set_mentor_roadmaps',
      roadmap_ids: [roadmapA]
    })
    expect(roadmapsOutcome.status).toBe('ok')
    expect(sorted(await accounts.listAccessibleRoadmapIds(studentId))).toEqual(sorted([roadmapA, roadmapB]))

    // Student reassigned away from the mentor: sub-group link released, access kept
    const studentsOutcome = await admin.updateUser({ id: adminId }, mentorId, {
      action: 'set_mentor_students',
      student_ids: []
    })
    expect(studentsOutcome.status).toBe('ok')
    const memberRows = await db.all('SELECT user_id FROM user_group_members WHERE group_id = ?', [subgroupId])
    expect(memberRows).toEqual([])
    expect(sorted(await accounts.listAccessibleRoadmapIds(studentId))).toEqual(sorted([roadmapA, roadmapB]))
    expect(await accounts.listMentorStudentRoadmapPairs(mentorId)).toEqual([])
  })
})

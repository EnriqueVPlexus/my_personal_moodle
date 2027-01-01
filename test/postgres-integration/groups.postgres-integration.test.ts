import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createServices } from '../../lib/container'
import { createUserActivityRepository } from '../../lib/domains/admin/repositories/userActivityRepository'
import { createAccountRepository } from '../../lib/domains/auth/repositories/accountRepository'
import { createCourseRepository } from '../../lib/domains/courses/repositories/courseRepository'
import { createGroupService, GroupDomainError, type GroupActor } from '../../lib/domains/groups'
import { PostgresDb } from '../../lib/persistence/postgresDb'

const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip

describeIfPostgres('user_groups service, RBAC & inherited access (real postgres)', () => {
  let db: PostgresDb
  let adminId: number
  let mentor1Id: number
  let mentor2Id: number
  let studentAId: number
  let studentBId: number
  let studentCId: number
  let roadmapAwsId: number
  let roadmapDevopsId: number
  let courseAwsId: number

  const createdGroupIds: number[] = []
  const marker = `pg-groups-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const nowIso = '2026-03-10T10:00:00.000Z'

  const adminEmail = `${marker}-admin@example.test`
  const mentor1Email = `${marker}-mentor1@example.test`
  const mentor2Email = `${marker}-mentor2@example.test`
  const studentAEmail = `${marker}-studenta@example.test`
  const studentBEmail = `${marker}-studentb@example.test`
  const studentCEmail = `${marker}-studentc@example.test`

  beforeAll(async () => {
    db = new PostgresDb(DATABASE_URL as string)
    await db.migrate()

    const courseRepo = createCourseRepository(db)

    adminId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [adminEmail, `${marker} Admin`, 'admin', 'hash', 0, 1]
        )
      ).lastID
    )
    mentor1Id = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [mentor1Email, `${marker} Mentor 1`, 'mentor', 'hash', 0, 1]
        )
      ).lastID
    )
    mentor2Id = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [mentor2Email, `${marker} Mentor 2`, 'mentor', 'hash', 0, 1]
        )
      ).lastID
    )
    studentAId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [studentAEmail, `${marker} Alumno A`, 'user', 'hash', 0, 1]
        )
      ).lastID
    )
    studentBId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [studentBEmail, `${marker} Alumno B`, 'user', 'hash', 0, 1]
        )
      ).lastID
    )
    studentCId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [studentCEmail, `${marker} Alumno C`, 'user', 'hash', 0, 1]
        )
      ).lastID
    )

    roadmapAwsId = Number(
      (
        await db.run(
          `INSERT INTO roadmaps (title, description, version, published_at)
           VALUES (?, 'Roadmap AWS Postgres test', 'v1.0.0', ?)`,
          [`${marker} Roadmap AWS`, nowIso]
        )
      ).lastID
    )
    roadmapDevopsId = Number(
      (
        await db.run(
          `INSERT INTO roadmaps (title, description, version, published_at)
           VALUES (?, 'Roadmap DevOps Postgres test', 'v1.0.0', ?)`,
          [`${marker} Roadmap DevOps`, nowIso]
        )
      ).lastID
    )

    const modRes = await db.run(
      'INSERT INTO modules (roadmap_id, position, title) VALUES (?, 1, ?)',
      [roadmapAwsId, `${marker} Modulo AWS`]
    )
    const moduleAwsId = Number(modRes.lastID)
    await db.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [
      moduleAwsId,
      `${marker} Leccion AWS`
    ])
    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, started_at, last_activity_at)
       VALUES (?, ?, ?, ?, ?)`,
      [studentAId, roadmapAwsId, moduleAwsId, nowIso, nowIso]
    )

    await db.run(
      'INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id, created_at) VALUES (?, ?, ?)',
      [mentor1Id, roadmapAwsId, nowIso]
    )

    courseAwsId = await courseRepo.create({
      title: `${marker} Curso AWS Security`,
      description: 'Curso SCORM restringido a grupo AWS',
      category: 'ciberseguridad',
      scormVersion: '1.2',
      manifestIdentifier: `${marker}-aws-sec`,
      launchPath: 'index.html',
      launchParameters: null,
      storageKey: `${marker}-storage`,
      packageSizeBytes: 256,
      estimatedMinutes: 15,
      isMandatory: false,
      isPublished: true,
      visibility: 'assigned',
      createdByUserId: adminId,
      nowIso
    })
  })

  afterAll(async () => {
    if (!db) return
    try {
      for (const groupId of createdGroupIds) {
        await db.run('DELETE FROM user_groups WHERE id = ?', [groupId])
      }
      if (courseAwsId) {
        await db.run('DELETE FROM training_courses WHERE id = ?', [courseAwsId])
      }
      if (roadmapAwsId || roadmapDevopsId) {
        await db.run('DELETE FROM roadmaps WHERE id IN (?, ?)', [roadmapAwsId, roadmapDevopsId])
      }
      await db.run('DELETE FROM users WHERE email IN (?, ?, ?, ?, ?, ?)', [
        adminEmail,
        mentor1Email,
        mentor2Email,
        studentAEmail,
        studentBEmail,
        studentCEmail
      ])
    } finally {
      await db.close()
    }
  })

  it('inherits access & supervision dynamically, enforces mentor sub-group RBAC, revokes cleanly and cascades deletes', async () => {
    const groupService = createGroupService(db)
    const accountRepo = createAccountRepository(db)
    const courseRepo = createCourseRepository(db)
    const activityRepo = createUserActivityRepository(db)
    const { admin: adminService } = createServices(db)

    const adminActor: GroupActor = { id: adminId, role: 'admin' }
    const mentor1Actor: GroupActor = { id: mentor1Id, role: 'mentor' }

    // 1. Admin creates base cohorts Grupo AWS and Grupo DevOps
    const groupAws = await groupService.createGroup(adminActor, {
      name: `${marker} Grupo AWS`,
      description: 'Cohorte base AWS',
      memberIds: [studentAId],
      mentorIds: [mentor1Id],
      roadmapIds: [roadmapAwsId],
      courseIds: [courseAwsId]
    })
    createdGroupIds.push(groupAws.id)

    const groupDevops = await groupService.createGroup(adminActor, {
      name: `${marker} Grupo DevOps`,
      description: 'Cohorte base DevOps',
      memberIds: [studentBId],
      mentorIds: [mentor1Id],
      roadmapIds: [roadmapDevopsId],
      courseIds: []
    })
    createdGroupIds.push(groupDevops.id)

    expect(groupAws.scope).toBe('admin')
    expect(groupAws.can_edit).toBe(true)
    expect(groupAws.member_ids).toEqual([studentAId])
    expect(groupAws.mentor_ids).toEqual([mentor1Id])
    expect(groupAws.roadmap_ids).toEqual([roadmapAwsId])
    expect(groupAws.course_ids).toEqual([courseAwsId])
    expect(groupAws.members.map((m) => m.id)).toEqual([studentAId])
    expect(groupAws.mentors.map((m) => m.id)).toEqual([mentor1Id])
    expect(groupAws.roadmaps.map((r) => r.id)).toEqual([roadmapAwsId])
    expect(groupAws.courses.map((c) => c.id)).toEqual([courseAwsId])

    // Dynamic roadmap inheritance
    expect(await accountRepo.listAccessibleRoadmapIds(studentAId)).toEqual([roadmapAwsId])
    expect(await accountRepo.listAccessibleRoadmapIds(studentBId)).toEqual([roadmapDevopsId])

    // Dynamic SCORM course inheritance & assigned_groups summary
    expect(await courseRepo.hasUserAccess(courseAwsId, studentAId)).toBe(true)
    expect(await courseRepo.findVisibleForUser(courseAwsId, studentAId)).not.toBeNull()
    const studentACourses = await courseRepo.listVisibleForUser(studentAId)
    expect(studentACourses.some((c) => c.id === courseAwsId)).toBe(true)
    expect(await courseRepo.hasUserAccess(courseAwsId, studentBId)).toBe(false)

    const adminCourses = await courseRepo.listAllForAdmin()
    expect(adminCourses.find((c) => c.id === courseAwsId)?.assigned_groups).toEqual([
      { id: groupAws.id, name: `${marker} Grupo AWS`, member_count: 1, starts_at: null, expires_at: null }
    ])
    expect((await courseRepo.findAdminById(courseAwsId))?.assigned_groups).toEqual([
      { id: groupAws.id, name: `${marker} Grupo AWS`, member_count: 1, starts_at: null, expires_at: null }
    ])

    // Admin users list exposes group memberships and inherited access/supervision grants
    const listedUsers = await adminService.listUsers()
    const studentARow = listedUsers.find((u) => u.id === studentAId)
    const mentor1Row = listedUsers.find((u) => u.id === mentor1Id)
    expect(studentARow?.groups).toEqual([
      { id: groupAws.id, name: `${marker} Grupo AWS`, scope: 'admin', membership: 'member' }
    ])
    const awsRef = { id: groupAws.id, name: `${marker} Grupo AWS` }
    const devopsRef = { id: groupDevops.id, name: `${marker} Grupo DevOps` }
    expect(studentARow?.inherited_roadmap_access).toEqual([
      {
        roadmap_id: roadmapAwsId,
        group_names: [awsRef.name],
        groups: [{ ...awsRef, starts_at: null, expires_at: null }],
        effective_status: 'active',
        active_expires_at: null,
        next_starts_at: null,
        latest_expired_at: null
      }
    ])
    expect(mentor1Row?.inherited_managed_students).toEqual([
      { student_user_id: studentAId, group_names: [awsRef.name], groups: [awsRef] },
      { student_user_id: studentBId, group_names: [devopsRef.name], groups: [devopsRef] }
    ])
    // Traceability: SCORM origin and roadmaps supervised through groups
    expect(studentARow?.course_access).toEqual([
      expect.objectContaining({ course_id: courseAwsId, direct: false, groups: [awsRef] })
    ])
    expect(mentor1Row?.group_supervised_roadmaps).toEqual(
      [
        { roadmap_id: roadmapAwsId, groups: [awsRef] },
        { roadmap_id: roadmapDevopsId, groups: [devopsRef] }
      ].sort((a, b) => a.roadmap_id - b.roadmap_id)
    )

    // Mentor-scoped listUsers hides unrelated groups and SCORM course_access on Postgres
    const privateHrGroup = await groupService.createGroup(adminActor, {
      name: `${marker} Privado RRHH`,
      memberIds: [studentAId],
      mentorIds: [],
      roadmapIds: [],
      courseIds: [courseAwsId]
    })
    createdGroupIds.push(privateHrGroup.id)
    const mentorScopedList = await adminService.listUsers({
      allowedUserIds: [studentAId],
      visibleRoadmapIdsByUser: { [studentAId]: [roadmapAwsId] },
      viewerMentorId: mentor1Id
    })
    expect(mentorScopedList[0]?.groups).toEqual([
      { id: groupAws.id, name: `${marker} Grupo AWS`, scope: 'admin', membership: 'member' }
    ])
    expect(mentorScopedList[0]?.course_access).toEqual([])
    await groupService.deleteGroup(adminActor, privateHrGroup.id)

    // Dashboard activity reflects inherited roadmap access
    const activityBefore = await activityRepo.getDetail(studentAId)
    expect(activityBefore?.roadmaps.find((r) => r.roadmap_id === roadmapAwsId)?.has_access).toBe(true)
    expect(activityBefore?.roadmaps.find((r) => r.roadmap_id === roadmapAwsId)?.access_origin).toEqual({
      direct: false,
      groups: [{ id: groupAws.id, name: `${marker} Grupo AWS` }]
    })

    // Mentor 1 dynamically inherits supervision over Grupo AWS + Grupo DevOps members only
    const managedStudentsBefore = await accountRepo.listManagedStudentIds(mentor1Id)
    expect(managedStudentsBefore).toEqual([studentAId, studentBId].sort((a, b) => a - b))
    expect(managedStudentsBefore).not.toContain(studentCId)
    expect(managedStudentsBefore).not.toContain(mentor1Id)

    // 2. Mentor views Admin groups read-only and creates ConjuntoPracticas
    const mentorVisible = await groupService.listGroups(mentor1Actor)
    const awsForMentor = mentorVisible.find((g) => g.id === groupAws.id)
    const devopsForMentor = mentorVisible.find((g) => g.id === groupDevops.id)
    expect(awsForMentor?.can_edit).toBe(false)
    expect(devopsForMentor?.can_edit).toBe(false)

    const conjunto = await groupService.createGroup(mentor1Actor, {
      name: `${marker} ConjuntoPracticas`,
      description: 'Subgrupo combinado AWS + DevOps',
      memberIds: [studentAId, studentBId],
      roadmapIds: [roadmapAwsId],
      courseIds: []
    })
    createdGroupIds.push(conjunto.id)

    expect(conjunto.scope).toBe('mentor')
    expect(conjunto.can_edit).toBe(true)
    expect(conjunto.mentor_ids).toEqual([mentor1Id])
    expect(conjunto.member_ids).toEqual([studentAId, studentBId].sort((a, b) => a - b))
    expect(conjunto.roadmap_ids).toEqual([roadmapAwsId])

    // RBAC checks on mentor boundaries
    await expect(
      groupService.updateGroup(mentor1Actor, groupAws.id, { name: 'Intento editar admin' })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' } satisfies Partial<GroupDomainError>)

    await expect(
      groupService.deleteGroup(mentor1Actor, groupAws.id)
    ).rejects.toMatchObject({ code: 'FORBIDDEN' } satisfies Partial<GroupDomainError>)

    await expect(
      groupService.updateGroup(mentor1Actor, conjunto.id, { memberIds: [studentAId, studentCId] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' } satisfies Partial<GroupDomainError>)

    await expect(
      groupService.updateGroup(mentor1Actor, conjunto.id, { roadmapIds: [roadmapDevopsId] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' } satisfies Partial<GroupDomainError>)

    await expect(
      groupService.updateGroup(mentor1Actor, conjunto.id, { courseIds: [courseAwsId] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' } satisfies Partial<GroupDomainError>)

    await expect(
      groupService.updateGroup(mentor1Actor, conjunto.id, { mentorIds: [mentor1Id, mentor2Id] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' } satisfies Partial<GroupDomainError>)

    // 3. Auto-pruning, revocation & anti-privilege-escalation:
    // removing Student A from Grupo AWS immediately prunes Student A from ConjuntoPracticas
    // and revokes supervision, roadmap & SCORM access while keeping ConjuntoPracticas editable by Mentor 1
    await groupService.updateGroup(adminActor, groupAws.id, { memberIds: [] })

    expect(await accountRepo.listManagedStudentIds(mentor1Id)).toEqual([studentBId])
    expect(await courseRepo.hasUserAccess(courseAwsId, studentAId)).toBe(false)
    expect(await accountRepo.listAccessibleRoadmapIds(studentAId)).toEqual([])

    const activityAfter = await activityRepo.getDetail(studentAId)
    expect(activityAfter?.roadmaps.find((r) => r.roadmap_id === roadmapAwsId)?.has_access).toBe(false)

    const conjuntoPruned = await groupService.updateGroup(mentor1Actor, conjunto.id, {
      name: `${marker} ConjuntoPracticas Editado`
    })
    expect(conjuntoPruned?.member_ids).toEqual([studentBId])

    // Demoting mentor1 to 'user' cleans mentor group links and turns the mentor-owned
    // ConjuntoPracticas into an admin group: Student B keeps membership and access
    const roleChangeOutcome = await adminService.updateUser(
      { id: adminId },
      mentor1Id,
      { action: 'set_role', role: 'user' }
    )
    expect(roleChangeOutcome.status).toBe('ok')
    expect((await groupService.getGroup(adminActor, groupAws.id))?.mentor_ids).toEqual([])
    const conjuntoConverted = await groupService.getGroup(adminActor, conjunto.id)
    expect(conjuntoConverted?.scope).toBe('admin')
    expect(conjuntoConverted?.member_ids).toEqual([studentBId])

    // Deleting base groups cascades all join-table rows
    expect((await groupService.deleteGroup(adminActor, groupAws.id))?.id).toBe(groupAws.id)
    expect((await groupService.deleteGroup(adminActor, groupDevops.id))?.id).toBe(groupDevops.id)
    expect((await groupService.deleteGroup(adminActor, conjunto.id))?.id).toBe(conjunto.id)

    const remainingIds = [groupAws.id, groupDevops.id, conjunto.id]
    for (const tableName of [
      'user_group_members',
      'user_group_mentors',
      'user_group_roadmaps',
      'user_group_courses'
    ]) {
      const countRow = await db.get<{ count: string | number }>(
        `SELECT COUNT(*) AS count FROM ${tableName} WHERE group_id IN (?, ?, ?)`,
        remainingIds
      )
      expect(Number(countRow?.count ?? 0)).toBe(0)
    }
  })
})

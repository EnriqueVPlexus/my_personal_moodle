import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const originalCwd = process.cwd()

async function withTempDb<T>(prefix: string, run: (db: any) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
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

async function insertUser(
  db: any,
  email: string,
  name: string,
  role: 'admin' | 'mentor' | 'user' = 'user'
): Promise<number> {
  const res = await db.run(
    `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [email, name, role]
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

async function insertModuleAndLesson(db: any, roadmapId: number): Promise<{ moduleId: number; lessonId: number }> {
  const modRes = await db.run(
    `INSERT INTO modules (roadmap_id, position, title) VALUES (?, 1, 'Módulo 1')`,
    [roadmapId]
  )
  const moduleId = Number(modRes.lastID)
  const lessonRes = await db.run(
    `INSERT INTO lessons (module_id, title, completed) VALUES (?, 'Lección 1', 0)`,
    [moduleId]
  )
  return { moduleId, lessonId: Number(lessonRes.lastID) }
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
})

describe('groupRepository & inherited access (sqlite backend)', () => {
  it('hydrates groups cleanly, enforces FK cascades, and updates members/mentors/roadmaps/courses', async () => {
    await withTempDb('moodle-groups-repo-', async (db) => {
      const { createGroupRepository } = await import('../lib/domains/groups/repositories/groupRepository')
      const { createCourseRepository } = await import('../lib/domains/courses/repositories/courseRepository')

      const groupRepo = createGroupRepository(db)
      const courseRepo = createCourseRepository(db)

      const adminId = await insertUser(db, 'admin@example.com', 'Admin', 'admin')
      const mentorId = await insertUser(db, 'mentor1@example.com', 'Mentor 1', 'mentor')
      const anaId = await insertUser(db, 'ana@example.com', 'Ana', 'user')
      const luisId = await insertUser(db, 'luis@example.com', 'Luis', 'user')

      const awsRoadmapId = await insertRoadmap(db, 'Roadmap AWS Test')
      const cyberCourseId = await courseRepo.create({
        title: 'Ciberseguridad Restringida',
        description: null,
        category: 'ciberseguridad',
        scormVersion: '1.2',
        manifestIdentifier: 'cyber-1',
        launchPath: 'index.html',
        launchParameters: null,
        storageKey: 'scorm-group-repo-1',
        packageSizeBytes: 1024,
        estimatedMinutes: 20,
        isMandatory: false,
        isPublished: true,
        visibility: 'assigned',
        createdByUserId: adminId,
        nowIso: '2026-03-01T09:00:00.000Z'
      })

      const groupId = await groupRepo.create({
        name: 'Grupo AWS',
        description: 'Cohorte cloud AWS',
        scope: 'admin',
        createdByUserId: adminId,
        nowIso: '2026-03-01T10:00:00.000Z'
      })
      await groupRepo.replaceMembers(groupId, [anaId, luisId, anaId], '2026-03-01T10:00:00.000Z')
      await groupRepo.replaceMentors(groupId, [mentorId], '2026-03-01T10:00:00.000Z')
      await groupRepo.replaceRoadmaps(groupId, [awsRoadmapId], '2026-03-01T10:00:00.000Z')
      await groupRepo.replaceCourses(groupId, [cyberCourseId], '2026-03-01T10:00:00.000Z')

      const fetched = await groupRepo.findById(groupId)
      expect(fetched).toMatchObject({
        id: groupId,
        name: 'Grupo AWS',
        description: 'Cohorte cloud AWS',
        scope: 'admin',
        member_ids: [anaId, luisId],
        mentor_ids: [mentorId],
        roadmap_ids: [awsRoadmapId],
        course_ids: [cyberCourseId]
      })
      expect(fetched?.members.map((m) => m.email)).toEqual(['ana@example.com', 'luis@example.com'])
      expect(fetched?.roadmaps[0].title).toBe('Roadmap AWS Test')
      expect(fetched?.courses[0].title).toBe('Ciberseguridad Restringida')

      expect(await groupRepo.update(groupId, { name: 'Grupo AWS 2026', description: null, updatedAt: '2026-03-02T10:00:00.000Z' })).toBe(true)
      const all = await groupRepo.listAll()
      expect(all).toHaveLength(1)
      expect(all[0].name).toBe('Grupo AWS 2026')
      expect(all[0].description).toBeNull()

      expect(await groupRepo.deleteById(groupId)).toBe(true)
      expect(await groupRepo.findById(groupId)).toBeNull()
    })
  })

  it('inherits roadmap access, SCORM course visibility, dashboard access flags, and admin-group mentor supervision dynamically', async () => {
    await withTempDb('moodle-groups-inherit-', async (db) => {
      const { createGroupRepository } = await import('../lib/domains/groups/repositories/groupRepository')
      const { createAccountRepository } = await import('../lib/domains/auth/repositories/accountRepository')
      const { createCourseRepository } = await import('../lib/domains/courses/repositories/courseRepository')
      const { createUserActivityRepository } = await import('../lib/domains/admin/repositories/userActivityRepository')

      const groupRepo = createGroupRepository(db)
      const accountRepo = createAccountRepository(db)
      const courseRepo = createCourseRepository(db)
      const activityRepo = createUserActivityRepository(db)

      const adminId = await insertUser(db, 'admin@example.com', 'Admin', 'admin')
      const mentor1Id = await insertUser(db, 'mentor1@example.com', 'Mentor 1', 'mentor')
      const anaId = await insertUser(db, 'ana@example.com', 'Ana', 'user')
      const borjaId = await insertUser(db, 'borja@example.com', 'Borja', 'user')

      const awsRoadmapId = await insertRoadmap(db, 'Roadmap AWS Cohorte')
      const devopsRoadmapId = await insertRoadmap(db, 'Roadmap DevOps Cohorte')
      await insertModuleAndLesson(db, awsRoadmapId)

      const restrictedCourseId = await courseRepo.create({
        title: 'SCORM AWS Seguridad',
        description: null,
        category: 'ciberseguridad',
        scormVersion: '1.2',
        manifestIdentifier: 'aws-sec',
        launchPath: 'index.html',
        launchParameters: null,
        storageKey: 'scorm-group-inherit-1',
        packageSizeBytes: 1024,
        estimatedMinutes: 15,
        isMandatory: true,
        isPublished: true,
        visibility: 'assigned',
        createdByUserId: adminId,
        nowIso: '2026-03-01T09:00:00.000Z'
      })

      // Admin creates Grupo AWS and Grupo DevOps assigned to Mentor 1
      const awsGroupId = await groupRepo.create({
        name: 'Grupo AWS',
        description: null,
        scope: 'admin',
        createdByUserId: adminId,
        nowIso: '2026-03-01T09:00:00.000Z'
      })
      await groupRepo.replaceMembers(awsGroupId, [anaId], '2026-03-01T09:00:00.000Z')
      await groupRepo.replaceMentors(awsGroupId, [mentor1Id], '2026-03-01T09:00:00.000Z')
      await groupRepo.replaceRoadmaps(awsGroupId, [awsRoadmapId], '2026-03-01T09:00:00.000Z')
      await groupRepo.replaceCourses(awsGroupId, [restrictedCourseId], '2026-03-01T09:00:00.000Z')

      const devopsGroupId = await groupRepo.create({
        name: 'Grupo DevOps',
        description: null,
        scope: 'admin',
        createdByUserId: adminId,
        nowIso: '2026-03-01T09:00:00.000Z'
      })
      await groupRepo.replaceMembers(devopsGroupId, [borjaId], '2026-03-01T09:00:00.000Z')
      await groupRepo.replaceMentors(devopsGroupId, [mentor1Id], '2026-03-01T09:00:00.000Z')
      await groupRepo.replaceRoadmaps(devopsGroupId, [devopsRoadmapId], '2026-03-01T09:00:00.000Z')

      // Mentor 1 creates ConjuntoPracticas combining Ana (AWS) + Borja (DevOps)
      const mentorGroupId = await groupRepo.create({
        name: 'ConjuntoPracticas',
        description: 'Prácticas mixtas',
        scope: 'mentor',
        createdByUserId: mentor1Id,
        nowIso: '2026-03-01T10:00:00.000Z'
      })
      await groupRepo.replaceMembers(mentorGroupId, [anaId, borjaId], '2026-03-01T10:00:00.000Z')
      await groupRepo.replaceMentors(mentorGroupId, [mentor1Id], '2026-03-01T10:00:00.000Z')

      // Ana inherits AWS roadmap and restricted SCORM course via Grupo AWS
      expect(await accountRepo.listAccessibleRoadmapIds(anaId)).toEqual([awsRoadmapId])
      expect(await accountRepo.listAccessibleRoadmapIds(borjaId)).toEqual([devopsRoadmapId])
      expect(await courseRepo.hasUserAccess(restrictedCourseId, anaId)).toBe(true)
      expect(await courseRepo.hasUserAccess(restrictedCourseId, borjaId)).toBe(false)
      expect((await courseRepo.listVisibleForUser(anaId)).map((c) => c.id)).toEqual([restrictedCourseId])
      expect(await courseRepo.findVisibleForUser(restrictedCourseId, anaId)).not.toBeNull()

      // Dashboard recognizes Ana's progress in awsRoadmapId as active (has_access: true)
      await db.run(
        `INSERT INTO user_roadmap_progress (
           user_id, roadmap_id, started_at, last_activity_at, completed_lessons_count, time_spent_seconds, created_at, updated_at
         ) VALUES (?, ?, '2026-03-05T10:00:00.000Z', '2026-03-05T10:15:00.000Z', 1, 900, '2026-03-05T10:00:00.000Z', '2026-03-05T10:15:00.000Z')`,
        [anaId, awsRoadmapId]
      )
      const detail = await activityRepo.getDetail(anaId, {
        now: new Date('2026-03-06T10:00:00.000Z')
      })
      expect(detail?.roadmaps.find((r) => r.roadmap_id === awsRoadmapId)?.has_access).toBe(true)
      // Staff traceability: the activity entry says which group grants the access
      expect(detail?.roadmaps.find((r) => r.roadmap_id === awsRoadmapId)?.access_origin).toEqual({
        direct: false,
        groups: [{ id: awsGroupId, name: 'Grupo AWS' }]
      })

      // Mentor 1 supervises both Ana and Borja across both Admin groups
      expect(await accountRepo.listManagedStudentIds(mentor1Id)).toEqual([anaId, borjaId])
      expect(await groupRepo.listSupervisableStudentIdsForMentor(mentor1Id)).toEqual([anaId, borjaId])

      // Removing Ana from Grupo AWS immediately revokes her roadmap/SCORM access AND Mentor 1 supervision
      // (mentor-scoped ConjuntoPracticas must NOT cause stale supervision retention!)
      await groupRepo.replaceMembers(awsGroupId, [], '2026-03-07T10:00:00.000Z')
      expect(await accountRepo.listAccessibleRoadmapIds(anaId)).toEqual([])
      expect(await courseRepo.hasUserAccess(restrictedCourseId, anaId)).toBe(false)
      expect(await accountRepo.listManagedStudentIds(mentor1Id)).toEqual([borjaId])
      expect(await groupRepo.listSupervisableStudentIdsForMentor(mentor1Id)).toEqual([borjaId])

      const detailAfterRemoval = await activityRepo.getDetail(anaId, {
        now: new Date('2026-03-07T11:00:00.000Z')
      })
      expect(detailAfterRemoval?.roadmaps.find((r) => r.roadmap_id === awsRoadmapId)?.has_access).toBe(false)
    })
  })

  it('auto-prunes orphaned mentor sub-group members, exposes admin/course group summaries and converts groups on role change', async () => {
    await withTempDb('moodle-groups-consistency-', async (db) => {
      const { createGroupService } = await import('../lib/domains/groups')
      const { createCourseRepository } = await import('../lib/domains/courses/repositories/courseRepository')
      const { createServices } = await import('../lib/container')

      const groupService = createGroupService(db)
      const courseRepo = createCourseRepository(db)
      const { admin: adminService } = createServices(db)

      const adminId = await insertUser(db, 'admin@example.com', 'Admin', 'admin')
      const mentor1Id = await insertUser(db, 'mentor1@example.com', 'Mentor 1', 'mentor')
      const anaId = await insertUser(db, 'ana@example.com', 'Ana', 'user')
      const borjaId = await insertUser(db, 'borja@example.com', 'Borja', 'user')

      const awsRoadmapId = await insertRoadmap(db, 'Roadmap AWS')
      const devopsRoadmapId = await insertRoadmap(db, 'Roadmap DevOps')
      await db.run(
        "INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id, created_at) VALUES (?, ?, '2026-03-01T09:00:00.000Z')",
        [mentor1Id, awsRoadmapId]
      )
      await db.run(
        "INSERT INTO mentor_roadmaps (mentor_user_id, roadmap_id, created_at) VALUES (?, ?, '2026-03-01T09:00:00.000Z')",
        [mentor1Id, devopsRoadmapId]
      )

      const courseId = await courseRepo.create({
        title: 'SCORM AWS Restringido',
        description: null,
        category: 'ciberseguridad',
        scormVersion: '1.2',
        manifestIdentifier: 'aws-scorm',
        launchPath: 'index.html',
        launchParameters: null,
        storageKey: 'scorm-consistency-1',
        packageSizeBytes: 512,
        estimatedMinutes: 10,
        isMandatory: false,
        isPublished: true,
        visibility: 'assigned',
        createdByUserId: adminId,
        nowIso: '2026-03-01T09:00:00.000Z'
      })

      const adminActor = { id: adminId, role: 'admin' as const }
      const mentorActor = { id: mentor1Id, role: 'mentor' as const }

      const awsGroup = await groupService.createGroup(adminActor, {
        name: 'Grupo AWS',
        memberIds: [anaId],
        mentorIds: [mentor1Id],
        roadmapIds: [awsRoadmapId],
        courseIds: [courseId]
      })
      const devopsGroup = await groupService.createGroup(adminActor, {
        name: 'Grupo DevOps',
        memberIds: [borjaId],
        mentorIds: [mentor1Id],
        roadmapIds: [devopsRoadmapId],
        courseIds: []
      })
      const conjunto = await groupService.createGroup(mentorActor, {
        name: 'ConjuntoPracticas',
        memberIds: [anaId, borjaId],
        roadmapIds: [awsRoadmapId],
        courseIds: []
      })

      // Admin courses list & detail expose assigned_groups + member_count
      const adminCourses = await courseRepo.listAllForAdmin()
      expect(adminCourses.find((c) => c.id === courseId)?.assigned_groups).toEqual([
        { id: awsGroup.id, name: 'Grupo AWS', member_count: 1, starts_at: null, expires_at: null }
      ])
      expect((await courseRepo.findAdminById(courseId))?.assigned_groups).toEqual([
        { id: awsGroup.id, name: 'Grupo AWS', member_count: 1, starts_at: null, expires_at: null }
      ])

      // Admin users list exposes group memberships + inherited roadmaps + inherited students
      const users = await adminService.listUsers()
      const anaUser = users.find((u) => u.id === anaId)
      const mentorUser = users.find((u) => u.id === mentor1Id)
      expect(anaUser?.groups?.map((g) => g.name)).toEqual(['ConjuntoPracticas', 'Grupo AWS'])
      expect(anaUser?.inherited_roadmap_access).toEqual([
        {
          roadmap_id: awsRoadmapId,
          group_names: ['ConjuntoPracticas', 'Grupo AWS'],
          groups: [
            { id: conjunto.id, name: 'ConjuntoPracticas', starts_at: null, expires_at: null },
            { id: awsGroup.id, name: 'Grupo AWS', starts_at: null, expires_at: null }
          ],
          effective_status: 'active',
          active_expires_at: null,
          next_starts_at: null,
          latest_expired_at: null
        }
      ])
      expect(mentorUser?.inherited_managed_students).toEqual([
        { student_user_id: anaId, group_names: ['Grupo AWS'], groups: [{ id: awsGroup.id, name: 'Grupo AWS' }] },
        { student_user_id: borjaId, group_names: ['Grupo DevOps'], groups: [{ id: devopsGroup.id, name: 'Grupo DevOps' }] }
      ])

      // Traceability: SCORM origin, roadmaps supervised through groups, origin in Activity
      expect(anaUser?.course_access).toEqual([
        expect.objectContaining({ course_id: courseId, direct: false, groups: [{ id: awsGroup.id, name: 'Grupo AWS' }] })
      ])
      expect(mentorUser?.group_supervised_roadmaps).toEqual([
        // The mentor who created ConjuntoPracticas is its mentor, so both groups are listed
        {
          roadmap_id: awsRoadmapId,
          groups: [
            { id: conjunto.id, name: 'ConjuntoPracticas' },
            { id: awsGroup.id, name: 'Grupo AWS' }
          ]
        },
        { roadmap_id: devopsRoadmapId, groups: [{ id: devopsGroup.id, name: 'Grupo DevOps' }] }
      ].sort((a, b) => a.roadmap_id - b.roadmap_id))

      // Mentor-scoped listUsers hides unrelated groups (e.g. private HR groups) and SCORM course_access
      const hrPrivateGroup = await groupService.createGroup(adminActor, {
        name: 'Grupo Privado RRHH',
        memberIds: [anaId],
        mentorIds: [],
        roadmapIds: [],
        courseIds: [courseId]
      })
      const mentorScopedUsers = await adminService.listUsers({
        allowedUserIds: [anaId],
        visibleRoadmapIdsByUser: { [anaId]: [awsRoadmapId] },
        viewerMentorId: mentor1Id
      })
      expect(mentorScopedUsers[0]?.groups?.map((g) => g.name)).toEqual(['ConjuntoPracticas', 'Grupo AWS'])
      expect(mentorScopedUsers[0]?.course_access).toEqual([])
      const adminUsersWithHr = await adminService.listUsers()
      expect(adminUsersWithHr.find((u) => u.id === anaId)?.groups?.map((g) => g.name)).toEqual([
        'ConjuntoPracticas',
        'Grupo AWS',
        'Grupo Privado RRHH'
      ])
      expect(adminUsersWithHr.find((u) => u.id === anaId)?.course_access?.length).toBe(1)
      await groupService.deleteGroup(adminActor, hrPrivateGroup.id)

      // Removing Ana from Grupo AWS auto-prunes Ana from ConjuntoPracticas
      await groupService.updateGroup(adminActor, awsGroup.id, { memberIds: [] })
      const conjuntoAfterMemberRemoval = await groupService.getGroup(mentorActor, conjunto.id)
      expect(conjuntoAfterMemberRemoval?.member_ids).toEqual([borjaId])

      // Deleting Grupo DevOps auto-prunes Borja from ConjuntoPracticas too
      await groupService.deleteGroup(adminActor, devopsGroup.id)
      const conjuntoAfterDelete = await groupService.getGroup(mentorActor, conjunto.id)
      expect(conjuntoAfterDelete?.member_ids).toEqual([])

      // Changing mentor1 role to 'user' removes mentor group links and turns the
      // mentor-owned ConjuntoPracticas into an admin group (nobody loses access)
      const roleOutcome = await adminService.updateUser(adminActor, mentor1Id, {
        action: 'set_role',
        role: 'user'
      })
      expect(roleOutcome.status).toBe('ok')
      expect((await groupService.getGroup(adminActor, awsGroup.id))?.mentor_ids).toEqual([])
      expect((await groupService.getGroup(adminActor, conjunto.id))?.scope).toBe('admin')
    })
  })
})

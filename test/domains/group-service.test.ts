import { describe, expect, it } from 'vitest'
import {
  GroupDomainError,
  makeGroupService,
  type GroupRecord,
  type GroupRepository,
  type GroupScope
} from '../../lib/domains/groups'

function makeInMemoryGroupDeps() {
  let nextGroupId = 1

  const users = new Map<number, { id: number; email: string; name: string | null; role: string; is_active: boolean }>([
    [1, { id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin', is_active: true }],
    [2, { id: 2, email: 'mentor1@example.com', name: 'Mentor 1', role: 'mentor', is_active: true }],
    [3, { id: 3, email: 'mentor2@example.com', name: 'Mentor 2', role: 'mentor', is_active: true }],
    [10, { id: 10, email: 'aws1@example.com', name: 'AWS 1', role: 'user', is_active: true }],
    [11, { id: 11, email: 'aws2@example.com', name: 'AWS 2', role: 'user', is_active: true }],
    [12, { id: 12, email: 'aws3@example.com', name: 'AWS 3', role: 'user', is_active: true }],
    [13, { id: 13, email: 'aws4@example.com', name: 'AWS 4', role: 'user', is_active: true }],
    [14, { id: 14, email: 'aws5@example.com', name: 'AWS 5', role: 'user', is_active: true }],
    [20, { id: 20, email: 'dev1@example.com', name: 'DevOps 1', role: 'user', is_active: true }],
    [21, { id: 21, email: 'dev2@example.com', name: 'DevOps 2', role: 'user', is_active: true }],
    [22, { id: 22, email: 'dev3@example.com', name: 'DevOps 3', role: 'user', is_active: true }],
    [23, { id: 23, email: 'dev4@example.com', name: 'DevOps 4', role: 'user', is_active: true }],
    [24, { id: 24, email: 'dev5@example.com', name: 'DevOps 5', role: 'user', is_active: true }],
    [30, { id: 30, email: 'outsider@example.com', name: 'Otro Alumno', role: 'user', is_active: true }]
  ])

  const roadmaps = new Map<number, { id: number; title: string }>([
    [100, { id: 100, title: 'Cloud AWS' }],
    [101, { id: 101, title: 'DevOps & CI/CD' }],
    [102, { id: 102, title: 'Seguridad Offensive' }]
  ])

  const courses = new Map<number, { id: number; title: string; visibility: string }>([
    [200, { id: 200, title: 'Compliance Anual', visibility: 'assigned' }]
  ])

  const directMentorStudents = new Map<number, number[]>()
  const managedRoadmapsByMentor = new Map<number, number[]>([
    [2, [100, 101]],
    [3, [102]]
  ])

  type StoredGroup = {
    id: number
    name: string
    description: string | null
    scope: GroupScope
    created_by_user_id: number | null
    created_at: string
    updated_at: string
    memberIds: number[]
    mentorIds: number[]
    roadmapIds: number[]
    courseIds: number[]
  }

  const groups = new Map<number, StoredGroup>()

  function hydrate(row: StoredGroup): GroupRecord {
    const creator = row.created_by_user_id ? users.get(row.created_by_user_id) ?? null : null
    const members = row.memberIds.map((id) => users.get(id)!).filter(Boolean)
    const mentors = row.mentorIds.map((id) => users.get(id)!).filter(Boolean)
    const groupRoadmaps = row.roadmapIds.map((id) => roadmaps.get(id)!).filter(Boolean)
    const groupCourses = row.courseIds.map((id) => courses.get(id)!).filter(Boolean)

    return {
      id: row.id,
      name: row.name,
      description: row.description,
      scope: row.scope,
      created_by_user_id: row.created_by_user_id,
      created_by_name: creator?.name ?? null,
      created_by_email: creator?.email ?? null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      member_ids: members.map((m) => m.id),
      members,
      mentor_ids: mentors.map((m) => m.id),
      mentors,
      roadmap_ids: groupRoadmaps.map((r) => r.id),
      roadmaps: groupRoadmaps,
      course_ids: groupCourses.map((c) => c.id),
      courses: groupCourses
    }
  }

  const repo: GroupRepository = {
    async create(input) {
      const id = nextGroupId++
      groups.set(id, {
        id,
        name: input.name,
        description: input.description,
        scope: input.scope,
        created_by_user_id: input.createdByUserId,
        created_at: input.nowIso,
        updated_at: input.nowIso,
        memberIds: [],
        mentorIds: [],
        roadmapIds: [],
        courseIds: []
      })
      return id
    },
    async findById(id) {
      const row = groups.get(id)
      return row ? hydrate(row) : null
    },
    async listAll() {
      return [...groups.values()].map(hydrate)
    },
    async listVisibleForMentor(mentorUserId) {
      return [...groups.values()]
        .filter((g) => g.created_by_user_id === mentorUserId || g.mentorIds.includes(mentorUserId))
        .map(hydrate)
    },
    async update(id, input) {
      const row = groups.get(id)
      if (!row) return false
      if (input.name !== undefined) row.name = input.name
      if (input.description !== undefined) row.description = input.description
      row.updated_at = input.updatedAt
      return true
    },
    async deleteById(id) {
      return groups.delete(id)
    },
    async replaceMembers(groupId, userIds) {
      const row = groups.get(groupId)
      if (row) row.memberIds = [...userIds]
    },
    async replaceMentors(groupId, mentorUserIds) {
      const row = groups.get(groupId)
      if (row) row.mentorIds = [...mentorUserIds]
    },
    async replaceRoadmaps(groupId, roadmapIds) {
      const row = groups.get(groupId)
      if (row) row.roadmapIds = [...roadmapIds]
    },
    async replaceCourses(groupId, courseIds) {
      const row = groups.get(groupId)
      if (row) row.courseIds = [...courseIds]
    },
    async findUsersByIds(ids) {
      return ids
        .map((id) => users.get(id))
        .filter(Boolean)
        .map((u) => ({ id: u!.id, role: u!.role }))
    },
    async findExistingRoadmapIds(ids) {
      return ids.filter((id) => roadmaps.has(id))
    },
    async findExistingCourseIds(ids) {
      return ids.filter((id) => courses.has(id))
    },
    async listSupervisableStudentIdsForMentor(mentorUserId) {
      const out = new Set<number>(directMentorStudents.get(mentorUserId) ?? [])
      for (const g of groups.values()) {
        if (g.scope === 'admin' && g.mentorIds.includes(mentorUserId)) {
          for (const memberId of g.memberIds) {
            if (memberId !== mentorUserId) out.add(memberId)
          }
        }
      }
      return [...out].sort((a, b) => a - b)
    },
    async listManagedRoadmapIdsForMentor(mentorUserId) {
      return managedRoadmapsByMentor.get(mentorUserId) ?? []
    }
  }

  return { repo, directMentorStudents, groups }
}

describe('makeGroupService', () => {
  const admin = { id: 1, role: 'admin' as const }
  const mentor1 = { id: 2, role: 'mentor' as const }
  const mentor2 = { id: 3, role: 'mentor' as const }

  it('supports Admin AWS + DevOps groups assigned to Mentor 1 and Mentor 1 creating ConjuntoPracticas (5 + 5 students)', async () => {
    const { repo } = makeInMemoryGroupDeps()
    const service = makeGroupService(
      { groups: repo, unitOfWork: { run: (work) => work({ groups: repo }) } },
      { now: () => new Date('2026-12-18T09:00:00.000Z') }
    )

    const awsGroup = await service.createGroup(admin, {
      name: 'Grupo AWS',
      description: 'Cohorte AWS',
      memberIds: [10, 11, 12, 13, 14],
      mentorIds: [2],
      roadmapIds: [100],
      courseIds: [200]
    })
    expect(awsGroup.scope).toBe('admin')
    expect(awsGroup.can_edit).toBe(true)

    const devopsGroup = await service.createGroup(admin, {
      name: 'Grupo DevOps',
      memberIds: [20, 21, 22, 23, 24],
      mentorIds: [2],
      roadmapIds: [101]
    })

    // Mentor 1 sees both Admin groups as read-only (`can_edit: false`)
    const visibleBefore = await service.listGroups(mentor1)
    expect(visibleBefore.map((g) => ({ name: g.name, can_edit: g.can_edit }))).toEqual([
      { name: 'Grupo AWS', can_edit: false },
      { name: 'Grupo DevOps', can_edit: false }
    ])

    // Mentor 1 combines 5 AWS + 5 DevOps students into ConjuntoPracticas
    const combined = await service.createGroup(mentor1, {
      name: 'ConjuntoPracticas',
      description: 'Prácticas conjuntas AWS + DevOps',
      memberIds: [10, 11, 12, 13, 14, 20, 21, 22, 23, 24],
      roadmapIds: [100]
    })

    expect(combined.scope).toBe('mentor')
    expect(combined.can_edit).toBe(true)
    expect(combined.mentor_ids).toEqual([2])
    expect(combined.member_ids).toEqual([10, 11, 12, 13, 14, 20, 21, 22, 23, 24])
    expect(combined.roadmap_ids).toEqual([100])

    // Both AWS and DevOps original memberships stay intact
    expect((await service.getGroup(admin, awsGroup.id))?.member_ids).toEqual([10, 11, 12, 13, 14])
    expect((await service.getGroup(admin, devopsGroup.id))?.member_ids).toEqual([20, 21, 22, 23, 24])

    // Mentor 2 cannot see Mentor 1's ConjuntoPracticas
    expect(await service.listGroups(mentor2)).toEqual([])
    expect(await service.getGroup(mentor2, combined.id)).toBeNull()
  })

  it('enforces RBAC boundaries and validation rules against privilege escalation', async () => {
    const { repo } = makeInMemoryGroupDeps()
    const service = makeGroupService({
      groups: repo,
      unitOfWork: { run: (work) => work({ groups: repo }) }
    })

    const awsGroup = await service.createGroup(admin, {
      name: 'Grupo AWS',
      memberIds: [10, 11],
      mentorIds: [2]
    })

    // Mentor cannot edit or delete an Admin-created group
    await expect(service.updateGroup(mentor1, awsGroup.id, { name: 'Hack' })).rejects.toMatchObject({
      name: 'GroupDomainError',
      code: 'FORBIDDEN'
    })
    await expect(service.deleteGroup(mentor1, awsGroup.id)).rejects.toThrow(GroupDomainError)

    // Mentor cannot include an unsupervised student (id 30)
    await expect(
      service.createGroup(mentor1, { name: 'Subgrupo', memberIds: [10, 30] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Mentor cannot assign roadmaps they do not manage (roadmap 102 belongs to mentor 2)
    await expect(
      service.createGroup(mentor1, { name: 'Subgrupo', memberIds: [10], roadmapIds: [102] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Mentor cannot assign SCORM courses
    await expect(
      service.createGroup(mentor1, { name: 'Subgrupo', memberIds: [10], courseIds: [200] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Mentor cannot assign another mentor
    await expect(
      service.createGroup(mentor1, { name: 'Subgrupo', mentorIds: [2, 3] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })

    // Admin cannot put the same user as both member and mentor of a group
    await expect(
      service.createGroup(admin, { name: 'Solapado', memberIds: [2], mentorIds: [2] })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Admin cannot add an admin user as learner member
    await expect(
      service.createGroup(admin, { name: 'Con Admin', memberIds: [1] })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Admin can edit & delete a mentor-created group
    const mentorGroup = await service.createGroup(mentor1, {
      name: 'Practicas Mentor',
      memberIds: [10]
    })
    const renamed = await service.updateGroup(admin, mentorGroup.id, { name: 'Practicas Revisadas' })
    expect(renamed?.name).toBe('Practicas Revisadas')
    expect((await service.deleteGroup(admin, mentorGroup.id))?.id).toBe(mentorGroup.id)
  })

  it('rejects group names already in use, ignoring case, accents and repeated spaces', async () => {
    const { repo, groups } = makeInMemoryGroupDeps()
    const service = makeGroupService({
      groups: repo,
      unitOfWork: { run: (work) => work({ groups: repo }) }
    })

    const aws = await service.createGroup(admin, { name: 'Cohorte Sept AWS' })
    await expect(service.createGroup(admin, { name: 'Cohorte Sept AWS' })).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(service.createGroup(mentor1, { name: '  cohorte   sépt aws ' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Ya existe un grupo llamado «Cohorte Sept AWS». Elige otro nombre para poder distinguirlos.'
    })

    // Renaming onto another group's name is rejected; renaming to a new name works
    const devops = await service.createGroup(admin, { name: 'Cohorte DevOps' })
    await expect(service.updateGroup(admin, devops.id, { name: 'COHORTE SEPT AWS' })).rejects.toMatchObject({ code: 'CONFLICT' })
    expect((await service.updateGroup(admin, devops.id, { name: 'Cohorte DevOps 2027' }))?.name).toBe('Cohorte DevOps 2027')

    // Saving a group under its own name (or a case variant of it) is not a clash
    expect((await service.updateGroup(admin, aws.id, { name: 'cohorte sept aws' }))?.name).toBe('cohorte sept aws')

    // Groups that already shared a name before the rule stay editable while the name is untouched
    groups.get(devops.id)!.name = 'cohorte sept aws'
    const legacy = await service.updateGroup(admin, devops.id, { name: 'cohorte sept aws', description: 'Legado' })
    expect(legacy?.description).toBe('Legado')
  })

  it('keeps an admin edit of a mentor sub-group within the owning mentor scope', async () => {
    const { repo } = makeInMemoryGroupDeps()
    const service = makeGroupService({
      groups: repo,
      unitOfWork: { run: (work) => work({ groups: repo }) }
    })

    await service.createGroup(admin, { name: 'Grupo AWS', memberIds: [10, 11], mentorIds: [2] })
    const subgroup = await service.createGroup(mentor1, {
      name: 'Practicas',
      memberIds: [10],
      roadmapIds: [100]
    })

    // Student 30 is not supervised by mentor 1
    await expect(
      service.updateGroup(admin, subgroup.id, { memberIds: [10, 30] })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Roadmap 102 is managed by mentor 2, not mentor 1
    await expect(
      service.updateGroup(admin, subgroup.id, { roadmapIds: [100, 102] })
    ).rejects.toMatchObject({ code: 'VALIDATION' })

    // Additions inside mentor 1's scope are still allowed
    const updated = await service.updateGroup(admin, subgroup.id, {
      memberIds: [10, 11],
      roadmapIds: [100, 101]
    })
    expect(updated?.member_ids).toEqual([10, 11])
    expect(updated?.roadmap_ids).toEqual([100, 101])
  })

  it('lets a mentor keep saving a sub-group that already holds out-of-scope entries', async () => {
    const { repo, groups } = makeInMemoryGroupDeps()
    const service = makeGroupService({
      groups: repo,
      unitOfWork: { run: (work) => work({ groups: repo }) }
    })

    await service.createGroup(admin, { name: 'Grupo AWS', memberIds: [10, 11], mentorIds: [2] })
    const subgroup = await service.createGroup(mentor1, {
      name: 'Practicas',
      memberIds: [10],
      roadmapIds: [100]
    })

    // Simulate data written before scope enforcement existed
    const stored = groups.get(subgroup.id)!
    stored.memberIds = [10, 30]
    stored.roadmapIds = [100, 102]

    // The mentor UI always resends the full member and roadmap lists
    const renamed = await service.updateGroup(mentor1, subgroup.id, {
      name: 'Practicas v2',
      memberIds: [10, 30, 11],
      roadmapIds: [100, 102]
    })
    expect(renamed?.name).toBe('Practicas v2')
    expect(renamed?.member_ids).toEqual([10, 30, 11])
    expect(renamed?.roadmap_ids).toEqual([100, 102])

    // New out-of-scope additions are still rejected
    await expect(
      service.updateGroup(mentor1, subgroup.id, { roadmapIds: [100, 102, 101, 999] })
    ).rejects.toMatchObject({ code: 'FORBIDDEN' })
  })
})

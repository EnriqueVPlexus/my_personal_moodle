import type { ReleasedMembership } from './subgroupMaintenance'
import type {
  GroupCourseAssignmentInput,
  GroupRoadmapAssignmentInput,
  GroupScope,
  UserGroupDetail
} from './types'

export type GroupRecord = Omit<UserGroupDetail, 'can_edit'>

export type MentorBaseRoadmapWindowRow = {
  member_id: number | null
  roadmap_id: number
  starts_at: string | null
  expires_at: string | null
  is_direct_pair: boolean
}

export type GroupRepository = {
  create(input: {
    name: string
    description: string | null
    scope: GroupScope
    createdByUserId: number
    nowIso: string
  }): Promise<number>
  findById(id: number): Promise<GroupRecord | null>
  listAll(): Promise<GroupRecord[]>
  listVisibleForMentor(mentorUserId: number): Promise<GroupRecord[]>
  update(
    id: number,
    input: { name?: string; description?: string | null; updatedAt: string }
  ): Promise<boolean>
  deleteById(id: number): Promise<boolean>
  replaceMembers(groupId: number, userIds: number[], nowIso: string): Promise<void>
  replaceMentors(groupId: number, mentorUserIds: number[], nowIso: string): Promise<void>
  replaceRoadmaps(
    groupId: number,
    roadmapIds: number[],
    nowIso: string,
    assignments?: GroupRoadmapAssignmentInput[]
  ): Promise<void>
  replaceCourses(
    groupId: number,
    courseIds: number[],
    nowIso: string,
    assignments?: GroupCourseAssignmentInput[]
  ): Promise<void>
  findUsersByIds(ids: number[]): Promise<Array<{ id: number; role: string }>>
  findExistingRoadmapIds(ids: number[]): Promise<number[]>
  findExistingCourseIds(ids: number[]): Promise<number[]>
  listSupervisableStudentIdsForMentor(mentorUserId: number): Promise<number[]>
  listManagedRoadmapIdsForMentor(mentorUserId: number): Promise<number[]>
  listMentorBaseGroupRoadmapWindows?(
    mentorUserId: number,
    memberIds: number[],
    roadmapIds: number[]
  ): Promise<MentorBaseRoadmapWindowRow[]>
  /** Admin removed learners from a cohort: drop stale sub-group links (access not preserved). */
  releaseStaleMentorSubgroupMembers?(nowIso: string): Promise<ReleasedMembership[]>
  /** Admin tightened base cohort windows: clamp existing mentor sub-group windows to the new ceiling. */
  clampMentorSubgroupWindows?(): Promise<void>
}

export type GroupUnitOfWork = {
  run<T>(work: (repos: { groups: GroupRepository }) => Promise<T>): Promise<T>
}

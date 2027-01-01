import type { ConvertedGroup, ReleasedGroupRoadmap, ReleasedMembership } from '../groups/subgroupMaintenance'
import type { UserRole } from '../auth/roles'
import type {
  AdminDashboardData,
  AdminUserRecord,
  MentorRoadmapAssignment,
  MentorStudentAssignment,
  UserActivityDetailResponse,
  UserActivityListResponse,
  UserCoreInsert,
  UserGroupMembershipSummary,
  UserRoadmapAccess
} from './types'

/** Persistence port for user administration. `insert` throws DuplicateEmailError. */
/** One SCORM access row: direct when group_id is null, otherwise inherited from that group. */
export type CourseAccessRow = {
  user_id: number
  course_id: number
  course_title: string
  group_id: number | null
  group_name: string | null
}

export type GroupSupervisedRoadmapRow = {
  mentor_user_id: number
  roadmap_id: number
  group_id: number
  group_name: string
}

export interface UserAdminRepository {
  findAll(): Promise<AdminUserRecord[]>
  findById(id: number): Promise<AdminUserRecord | undefined>
  findAllRoadmapAccess(): Promise<UserRoadmapAccess[]>
  findRoadmapAccessIds(userId: number): Promise<number[]>
  findRoadmapAccess?(userId: number): Promise<Array<{ roadmap_id: number; starts_at: string | null; expires_at: string | null }>>
  insert(data: UserCoreInsert): Promise<number>
  updateActive(id: number, isActive: boolean, updatedAt: string): Promise<number>
  updatePassword(id: number, passwordHash: string, updatedAt: string): Promise<number>
  updateRoadmapAccessFlag(id: number, canViewAllRoadmaps: boolean, updatedAt: string): Promise<number>
  updateRole(id: number, role: UserRole, canViewAllRoadmaps: boolean, updatedAt: string): Promise<number>
  findExistingStudentIds(ids: number[]): Promise<number[]>
  /** Number of other active admins, excluding `excludeUserId`. */
  countActiveAdmins(excludeUserId: number): Promise<number>
  deleteSessions(userId: number): Promise<void>
  deleteRoadmapAccess(userId: number): Promise<void>
  insertRoadmapAccessMany(
    userId: number,
    roadmapIds: number[],
    createdAt: string,
    windowsByRoadmapId?: Record<number, { starts_at: string | null; expires_at: string | null }>
  ): Promise<void>
  findAllMentorRoadmaps(): Promise<MentorRoadmapAssignment[]>
  findMentorRoadmapIds(mentorUserId: number): Promise<number[]>
  deleteMentorRoadmaps(mentorUserId: number): Promise<void>
  insertMentorRoadmapsMany(mentorUserId: number, roadmapIds: number[], createdAt: string): Promise<void>
  findAllMentorStudents(): Promise<MentorStudentAssignment[]>
  findMentorStudentIds(mentorUserId: number): Promise<number[]>
  deleteMentorStudents(mentorUserId: number): Promise<void>
  deleteMentorStudentLinksForStudent(studentUserId: number): Promise<void>
  insertMentorStudentsMany(mentorUserId: number, studentIds: number[], createdAt: string): Promise<void>
  findAllGroupMemberships?(): Promise<Array<{ user_id: number; id: number; name: string; scope: 'admin' | 'mentor'; membership: 'member' | 'mentor' }>>
  findGroupMembershipsForUser?(userId: number): Promise<UserGroupMembershipSummary[]>
  findAllInheritedRoadmapAccess?(): Promise<Array<{ user_id: number; roadmap_id: number; group_id: number; group_name: string; starts_at?: string | null; expires_at?: string | null }>>
  findInheritedRoadmapAccessForUser?(userId: number): Promise<Array<{ roadmap_id: number; group_id: number; group_name: string; starts_at?: string | null; expires_at?: string | null }>>
  listMentorBaseGroupWindowsForStudent?(
    mentorUserId: number,
    studentUserId: number,
    roadmapIds: number[]
  ): Promise<Array<{ roadmap_id: number; starts_at: string | null; expires_at: string | null; is_direct_pair: boolean }>>
  findAllInheritedMentorStudents?(): Promise<Array<{ mentor_user_id: number; student_user_id: number; group_id: number; group_name: string }>>
  findInheritedMentorStudentsForMentor?(mentorUserId: number): Promise<Array<{ student_user_id: number; group_id: number; group_name: string }>>
  findAllCourseAccess?(): Promise<CourseAccessRow[]>
  findCourseAccessForUser?(userId: number): Promise<CourseAccessRow[]>
  findAllGroupSupervisedRoadmaps?(): Promise<GroupSupervisedRoadmapRow[]>
  findGroupSupervisedRoadmapsForMentor?(mentorUserId: number): Promise<GroupSupervisedRoadmapRow[]>
  deleteGroupMemberLinks?(userId: number): Promise<void>
  deleteGroupMentorLinks?(userId: number): Promise<void>
  /** Mentor demoted: their sub-groups become admin groups so learners keep access. */
  convertMentorOwnedGroupsToAdmin?(mentorUserId: number, nowIso: string): Promise<ConvertedGroup[]>
  /** Mentor-side change: drop stale sub-group links, keeping learners' access as direct grants. */
  releaseMentorSubgroupMembers?(nowIso: string, mentorUserId?: number): Promise<ReleasedMembership[]>
  /** Mentor lost managed roadmaps: drop them from their sub-groups, keeping members' access. */
  releaseMentorSubgroupRoadmaps?(mentorUserId: number, nowIso: string): Promise<ReleasedGroupRoadmap[]>
}

export type DashboardOptions = {
  now?: Date
  allowedUserIds?: number[] | null
  allowedRoadmapIds?: number[] | null
  /** When set, restrict rows to this mentor's authorized (student, roadmap) pairs. */
  pairScopeMentorId?: number | null
}

export interface DashboardRepository {
  get(options: DashboardOptions): Promise<AdminDashboardData>
}

export type UserActivityListOptions = {
  now?: Date
  allowedRoles?: ('mentor' | 'user')[]
  allowedUserIds?: number[] | null
  allowedRoadmapIds?: number[] | null
  /** When set, restrict rows to this mentor's authorized (student, roadmap) pairs. */
  pairScopeMentorId?: number | null
}

export type UserActivityDetailOptions = {
  now?: Date
  allowedRoadmapIds?: number[] | null
  /** When set, restrict rows to this mentor's authorized (student, roadmap) pairs. */
  pairScopeMentorId?: number | null
}

export interface UserActivityRepository {
  list(options: UserActivityListOptions): Promise<UserActivityListResponse>
  getDetail(userId: number, options: UserActivityDetailOptions): Promise<UserActivityDetailResponse | null>
}

/** Catalog lookup needed to validate roadmap access grants. */
export interface RoadmapExistenceReader {
  findExistingIds(ids: number[]): Promise<number[]>
}

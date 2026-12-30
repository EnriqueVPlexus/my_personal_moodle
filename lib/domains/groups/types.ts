export const GROUP_SCOPES = ['admin', 'mentor'] as const
export type GroupScope = (typeof GROUP_SCOPES)[number]

export const MAX_GROUP_NAME_LENGTH = 120
export const MAX_GROUP_DESCRIPTION_LENGTH = 500

export type GroupDomainErrorCode = 'VALIDATION' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT'

/** Domain error raised for group validation or authorization failures. */
export class GroupDomainError extends Error {
  readonly code: GroupDomainErrorCode

  constructor(code: GroupDomainErrorCode, message: string) {
    super(message)
    this.name = 'GroupDomainError'
    this.code = code
  }
}

export type GroupActor = {
  id: number
  role: 'admin' | 'mentor'
}

export type GroupUserRef = {
  id: number
  email: string
  name: string | null
  role: string
  is_active: boolean
}

export type GroupRoadmapAssignmentInput = {
  roadmap_id: number
  starts_at: string | null
  expires_at: string | null
}

export type GroupRoadmapRef = {
  id: number
  title: string
  starts_at?: string | null
  expires_at?: string | null
}

export type GroupCourseAssignmentInput = {
  course_id: number
  starts_at: string | null
  expires_at: string | null
}

export type GroupCourseRef = {
  id: number
  title: string
  visibility: string
  starts_at?: string | null
  expires_at?: string | null
}

export type UserGroupDetail = {
  id: number
  name: string
  description: string | null
  scope: GroupScope
  created_by_user_id: number | null
  created_by_name: string | null
  created_by_email: string | null
  created_at: string
  updated_at: string
  member_ids: number[]
  members: GroupUserRef[]
  mentor_ids: number[]
  mentors: GroupUserRef[]
  roadmap_ids: number[]
  roadmaps: GroupRoadmapRef[]
  course_ids: number[]
  courses: GroupCourseRef[]
  can_edit: boolean
}

export type CreateGroupInput = {
  name: string
  description?: string | null
  memberIds?: number[]
  mentorIds?: number[]
  roadmapIds?: number[]
  roadmapAssignments?: GroupRoadmapAssignmentInput[]
  courseIds?: number[]
  courseAssignments?: GroupCourseAssignmentInput[]
}

export type UpdateGroupInput = {
  name?: string
  description?: string | null
  memberIds?: number[]
  mentorIds?: number[]
  roadmapIds?: number[]
  roadmapAssignments?: GroupRoadmapAssignmentInput[]
  courseIds?: number[]
  courseAssignments?: GroupCourseAssignmentInput[]
}

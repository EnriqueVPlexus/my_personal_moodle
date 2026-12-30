import { z } from 'zod'
import { timestampSchema } from './common'
import { groupScopeSchema } from '../validation/groups'

export const groupUserRefSchema = z
  .object({
    id: z.number().int(),
    email: z.string(),
    name: z.string().nullable(),
    role: z.string(),
    is_active: z.boolean()
  })
  .meta({ id: 'GroupUserRef' })

export const groupRoadmapRefSchema = z
  .object({
    id: z.number().int(),
    title: z.string(),
    starts_at: timestampSchema.nullable().optional(),
    expires_at: timestampSchema.nullable().optional()
  })
  .meta({ id: 'GroupRoadmapRef' })

export const groupCourseRefSchema = z
  .object({
    id: z.number().int(),
    title: z.string(),
    visibility: z.string(),
    starts_at: timestampSchema.nullable().optional(),
    expires_at: timestampSchema.nullable().optional()
  })
  .meta({ id: 'GroupCourseRef' })

export const userGroupDetailSchema = z
  .object({
    id: z.number().int(),
    name: z.string(),
    description: z.string().nullable(),
    scope: groupScopeSchema,
    created_by_user_id: z.number().int().nullable(),
    created_by_name: z.string().nullable(),
    created_by_email: z.string().nullable(),
    created_at: timestampSchema,
    updated_at: timestampSchema,
    member_ids: z.array(z.number().int()),
    members: z.array(groupUserRefSchema),
    mentor_ids: z.array(z.number().int()),
    mentors: z.array(groupUserRefSchema),
    roadmap_ids: z.array(z.number().int()),
    roadmaps: z.array(groupRoadmapRefSchema),
    course_ids: z.array(z.number().int()),
    courses: z.array(groupCourseRefSchema),
    can_edit: z.boolean()
  })
  .meta({ id: 'UserGroupDetail' })

export const userGroupListResponseSchema = z.array(userGroupDetailSchema)

export type GroupUserRefContract = z.infer<typeof groupUserRefSchema>
export type GroupRoadmapRefContract = z.infer<typeof groupRoadmapRefSchema>
export type GroupCourseRefContract = z.infer<typeof groupCourseRefSchema>
export type UserGroupDetailContract = z.infer<typeof userGroupDetailSchema>

import { z } from 'zod'
import { timestampSchema } from './common'
import { issueCategorySchema, issueStatusSchema } from '../validation/issues'

export const issueReportSchema = z
  .object({
    id: z.number().int(),
    reporter_user_id: z.number().int(),
    reporter_name: z.string().nullable(),
    reporter_email: z.string(),
    category: issueCategorySchema,
    title: z.string(),
    description: z.string(),
    page_path: z.string().nullable(),
    status: issueStatusSchema,
    admin_note: z.string().nullable(),
    reviewed_by_user_id: z.number().int().nullable(),
    reviewed_by_name: z.string().nullable(),
    reviewed_by_email: z.string().nullable(),
    reviewed_at: timestampSchema.nullable(),
    created_at: timestampSchema,
    updated_at: timestampSchema
  })
  .meta({ id: 'IssueReport' })

export const issueListResponseSchema = z.array(issueReportSchema)

export type IssueReportContract = z.infer<typeof issueReportSchema>

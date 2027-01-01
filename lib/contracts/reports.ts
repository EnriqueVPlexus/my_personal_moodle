import { z } from 'zod'
import {
  reportColumnGroupSchema,
  reportTypeSchema
} from '../validation/reports'

export const reportSummaryMetricSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    value: z.union([z.number(), z.string()]),
    detail: z.string().optional()
  })
  .meta({ id: 'ReportSummaryMetric' })

export const reportColumnDefinitionSchema = z
  .object({
    key: z.string(),
    label: z.string(),
    group: reportColumnGroupSchema,
    type: z.enum(['string', 'number', 'percent', 'date', 'boolean'])
  })
  .meta({ id: 'ReportColumnDefinition' })

export const reportMetadataDescriptorSchema = z
  .object({
    type: reportTypeSchema,
    label: z.string(),
    description: z.string(),
    availableColumnGroups: z.array(reportColumnGroupSchema)
  })
  .meta({ id: 'ReportMetadataDescriptor' })

export const reportFilterOptionsSchema = z
  .object({
    scope: z.enum(['admin', 'mentor']),
    report_types: z.array(reportMetadataDescriptorSchema),
    column_groups: z.array(
      z.object({
        key: reportColumnGroupSchema,
        label: z.string()
      })
    ),
    roadmaps: z.array(z.object({ id: z.number().int(), title: z.string() })),
    courses: z.array(
      z.object({
        id: z.number().int(),
        title: z.string(),
        category: z.string(),
        is_mandatory: z.boolean(),
        is_published: z.boolean()
      })
    ),
    groups: z.array(
      z.object({
        id: z.number().int(),
        name: z.string(),
        scope: z.string(),
        member_count: z.number().int()
      })
    ),
    users: z.array(
      z.object({
        id: z.number().int(),
        name: z.string().nullable(),
        email: z.string(),
        role: z.string(),
        is_active: z.boolean()
      })
    ),
    mentors: z.array(
      z.object({
        id: z.number().int(),
        name: z.string().nullable(),
        email: z.string()
      })
    )
  })
  .meta({ id: 'ReportFilterOptions' })

export const reportCellValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])

export const reportPreviewResponseSchema = z
  .object({
    type: reportTypeSchema,
    title: z.string(),
    generated_at: z.string(),
    scope: z.enum(['admin', 'mentor']),
    filters: z.record(z.string(), z.unknown()),
    active_column_groups: z.array(reportColumnGroupSchema),
    columns: z.array(reportColumnDefinitionSchema),
    summary: z.array(reportSummaryMetricSchema),
    total_rows: z.number().int(),
    page: z.number().int(),
    page_size: z.number().int(),
    total_pages: z.number().int(),
    rows: z.array(z.record(z.string(), reportCellValueSchema))
  })
  .meta({ id: 'ReportPreviewResponse' })

export const reportExportBinarySchema = z
  .custom<Buffer | string>((value) => Buffer.isBuffer(value) || typeof value === 'string')
  .meta({
    id: 'ReportExportBinary',
    type: 'string',
    format: 'binary',
    description: 'Archivo exportado en formato XLSX, CSV (UTF-8 con BOM) o JSON.'
  })

export type ReportFilterOptionsContract = z.infer<typeof reportFilterOptionsSchema>
export type ReportPreviewResponseContract = z.infer<typeof reportPreviewResponseSchema>

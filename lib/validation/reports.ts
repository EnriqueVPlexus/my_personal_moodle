import { z } from 'zod'
import {
  DEFAULT_REPORT_INACTIVITY_DAYS,
  DEFAULT_REPORT_PAGE_SIZE,
  MAX_REPORT_PAGE_SIZE,
  REPORT_ACCOUNT_STATUSES,
  REPORT_COLUMN_GROUPS,
  REPORT_EVALUATION_KINDS,
  REPORT_FORMATS,
  REPORT_PROGRESS_STATUSES,
  REPORT_TYPES,
  type ReportQueryFilters
} from '../domains/reports/types'

export const reportTypeSchema = z.enum(REPORT_TYPES)
export const reportFormatSchema = z.enum(REPORT_FORMATS)
export const reportProgressStatusSchema = z.enum(REPORT_PROGRESS_STATUSES)
export const reportColumnGroupSchema = z.enum(REPORT_COLUMN_GROUPS)
export const reportAccountStatusSchema = z.enum(REPORT_ACCOUNT_STATUSES)
export const reportEvaluationKindSchema = z.enum(REPORT_EVALUATION_KINDS)

const REPORT_USER_ROLES = ['admin', 'mentor', 'user'] as const

function flattenQueryParam(value: unknown): string[] {
  if (value === undefined || value === null || value === '') return []
  const rawList = Array.isArray(value) ? value : [value]
  const out: string[] = []
  for (const item of rawList) {
    if (typeof item !== 'string' && typeof item !== 'number') continue
    for (const part of String(item).split(',')) {
      const trimmed = part.trim()
      if (trimmed) out.push(trimmed)
    }
  }
  return out
}

const idListSchema = z
  .unknown()
  .optional()
  .transform((value, ctx): number[] | undefined => {
    const parts = flattenQueryParam(value)
    if (parts.length === 0) return undefined
    const ids: number[] = []
    const seen = new Set<number>()
    for (const part of parts) {
      if (!/^\d+$/.test(part)) {
        ctx.addIssue({ code: 'custom', message: `Identificador no válido: «${part}».` })
        return z.NEVER
      }
      const num = Number(part)
      if (!Number.isSafeInteger(num) || num <= 0) {
        ctx.addIssue({ code: 'custom', message: `El identificador debe ser positivo: «${part}».` })
        return z.NEVER
      }
      if (!seen.has(num)) {
        seen.add(num)
        ids.push(num)
      }
    }
    return ids
  })

function enumListSchema<T extends string>(allowed: readonly T[], fieldLabel: string) {
  const allowedSet = new Set<string>(allowed)
  return z
    .unknown()
    .optional()
    .transform((value, ctx): T[] | undefined => {
      const parts = flattenQueryParam(value)
      if (parts.length === 0) return undefined
      const result: T[] = []
      const seen = new Set<string>()
      for (const part of parts) {
        if (!allowedSet.has(part)) {
          ctx.addIssue({ code: 'custom', message: `Valor no válido para ${fieldLabel}: «${part}».` })
          return z.NEVER
        }
        if (!seen.has(part)) {
          seen.add(part)
          result.push(part as T)
        }
      }
      return result
    })
}

const optionalDateKeySchema = z
  .unknown()
  .optional()
  .transform((value, ctx): string | undefined => {
    const raw = Array.isArray(value) ? value[0] : value
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined
    const text = String(raw).trim()
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
    if (!match) {
      ctx.addIssue({ code: 'custom', message: 'La fecha debe tener formato AAAA-MM-DD.' })
      return z.NEVER
    }
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const parsed = new Date(year, month - 1, day)
    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.getFullYear() !== year ||
      parsed.getMonth() !== month - 1 ||
      parsed.getDate() !== day
    ) {
      ctx.addIssue({ code: 'custom', message: 'La fecha indicada no es válida.' })
      return z.NEVER
    }
    return text
  })

const optionalBooleanSchema = z
  .unknown()
  .optional()
  .transform((value, ctx): boolean | undefined => {
    const raw = Array.isArray(value) ? value[0] : value
    if (raw === undefined || raw === null || String(raw).trim() === '') return undefined
    const text = String(raw).trim().toLowerCase()
    if (text === 'true' || text === '1') return true
    if (text === 'false' || text === '0') return false
    ctx.addIssue({ code: 'custom', message: 'El parámetro booleano no es válido.' })
    return z.NEVER
  })

function optionalBoundedInt(min: number, max: number, label: string, fallback?: number) {
  return z
    .unknown()
    .optional()
    .transform((value, ctx): number | undefined => {
      const raw = Array.isArray(value) ? value[0] : value
      if (raw === undefined || raw === null || String(raw).trim() === '') return fallback
      const text = String(raw).trim()
      if (!/^-?\d+$/.test(text)) {
        ctx.addIssue({ code: 'custom', message: `${label} debe ser un número entero.` })
        return z.NEVER
      }
      const num = Number(text)
      if (!Number.isSafeInteger(num) || num < min || num > max) {
        ctx.addIssue({ code: 'custom', message: `${label} debe estar entre ${min} y ${max}.` })
        return z.NEVER
      }
      return num
    })
}

const singleStringParam = z
  .unknown()
  .optional()
  .transform((value): string | undefined => {
    const raw = Array.isArray(value) ? value[0] : value
    if (raw === undefined || raw === null) return undefined
    const text = String(raw).trim()
    return text || undefined
  })

const baseReportFilterShape = {
  type: reportTypeSchema.optional().default('roadmap_progress'),
  roadmapIds: idListSchema,
  courseIds: idListSchema,
  groupIds: idListSchema,
  userIds: idListSchema,
  mentorIds: idListSchema,
  statuses: enumListSchema(REPORT_PROGRESS_STATUSES, 'statuses'),
  roles: enumListSchema(REPORT_USER_ROLES, 'roles'),
  accountStatus: reportAccountStatusSchema.optional().default('all'),
  mandatoryOnly: optionalBooleanSchema,
  evaluationKind: reportEvaluationKindSchema.optional().default('all'),
  inactivityDays: optionalBoundedInt(1, 365, 'inactivityDays', DEFAULT_REPORT_INACTIVITY_DAYS),
  minProgress: optionalBoundedInt(0, 100, 'minProgress'),
  maxProgress: optionalBoundedInt(0, 100, 'maxProgress'),
  dateFrom: optionalDateKeySchema,
  dateTo: optionalDateKeySchema,
  search: singleStringParam.pipe(z.string().max(200).optional()),
  columnGroups: enumListSchema(REPORT_COLUMN_GROUPS, 'columnGroups')
}

function validateReportRanges(
  data: {
    dateFrom?: string
    dateTo?: string
    minProgress?: number
    maxProgress?: number
  },
  ctx: z.RefinementCtx
) {
  if (data.dateFrom && data.dateTo && data.dateFrom > data.dateTo) {
    ctx.addIssue({
      code: 'custom',
      path: ['dateFrom'],
      message: 'La fecha «Desde» no puede ser posterior a «Hasta».'
    })
  }
  if (data.minProgress !== undefined && data.maxProgress !== undefined && data.minProgress > data.maxProgress) {
    ctx.addIssue({
      code: 'custom',
      path: ['minProgress'],
      message: 'El progreso mínimo no puede ser mayor que el máximo.'
    })
  }
}

export const reportPreviewQuerySchema = z
  .object({
    ...baseReportFilterShape,
    page: optionalBoundedInt(1, 10000, 'page', 1),
    pageSize: optionalBoundedInt(1, MAX_REPORT_PAGE_SIZE, 'pageSize', DEFAULT_REPORT_PAGE_SIZE)
  })
  .superRefine(validateReportRanges)

export const reportExportQuerySchema = z
  .object({
    ...baseReportFilterShape,
    format: reportFormatSchema.optional().default('xlsx')
  })
  .superRefine(validateReportRanges)

/** Plain JSON-schema-friendly query description for OpenAPI generation. */
export const reportPreviewQueryContractSchema = z.object({
  type: reportTypeSchema.optional(),
  format: reportFormatSchema.optional(),
  roadmapIds: z.string().optional(),
  courseIds: z.string().optional(),
  groupIds: z.string().optional(),
  userIds: z.string().optional(),
  mentorIds: z.string().optional(),
  statuses: z.string().optional(),
  roles: z.string().optional(),
  accountStatus: reportAccountStatusSchema.optional(),
  mandatoryOnly: z.string().optional(),
  evaluationKind: reportEvaluationKindSchema.optional(),
  inactivityDays: z.string().optional(),
  minProgress: z.string().optional(),
  maxProgress: z.string().optional(),
  dateFrom: z.string().optional(),
  dateTo: z.string().optional(),
  search: z.string().optional(),
  columnGroups: z.string().optional(),
  page: z.string().optional(),
  pageSize: z.string().optional()
})

export type ReportPreviewQuery = z.infer<typeof reportPreviewQuerySchema>
export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>

export function toReportFilters(
  query: Pick<ReportPreviewQuery, keyof typeof baseReportFilterShape>
): ReportQueryFilters {
  return {
    type: query.type,
    roadmapIds: query.roadmapIds,
    courseIds: query.courseIds,
    groupIds: query.groupIds,
    userIds: query.userIds,
    mentorIds: query.mentorIds,
    statuses: query.statuses,
    roles: query.roles,
    accountStatus: query.accountStatus,
    mandatoryOnly: query.mandatoryOnly,
    evaluationKind: query.evaluationKind,
    inactivityDays: query.inactivityDays,
    minProgress: query.minProgress,
    maxProgress: query.maxProgress,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    search: query.search,
    columnGroups: query.columnGroups
  }
}

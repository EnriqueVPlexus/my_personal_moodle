import { z } from 'zod'
import { ISSUE_CATEGORIES, ISSUE_STATUSES } from '../domains/issues'
import { bodyObject, optionalText, positiveInt, queryObject, text } from './primitives'

const MAX_LIMIT = 500
const MAX_OFFSET = 100000

function firstQueryValue(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value
}

function optionalEnumQueryParam<T extends readonly [string, ...string[]]>(
  values: T,
  label: string,
  description: string
) {
  return z
    .unknown()
    .transform((raw, ctx): T[number] | undefined => {
      const value = firstQueryValue(raw)
      if (value === undefined || value === null || value === '') return undefined
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!trimmed) return undefined
        if ((values as readonly string[]).includes(trimmed)) {
          return trimmed as T[number]
        }
      }
      ctx.issues.push({
        code: 'custom',
        message: `El parámetro «${label}» no es válido.`,
        input: raw
      })
      return z.NEVER
    })
    .optional()
    .meta({ type: 'string', enum: [...values], description })
}

function optionalIntRangeQueryParam(
  label: string,
  min: number,
  max: number,
  description: string
) {
  return z
    .unknown()
    .transform((raw, ctx): number | undefined => {
      const value = firstQueryValue(raw)
      if (value === undefined || value === null || value === '') return undefined

      let numeric: number | null = null
      if (typeof value === 'number' && Number.isSafeInteger(value)) {
        numeric = value
      } else if (typeof value === 'string') {
        const trimmed = value.trim()
        if (!trimmed) return undefined
        if (/^\d+$/.test(trimmed)) {
          const parsed = Number(trimmed)
          if (Number.isSafeInteger(parsed)) numeric = parsed
        }
      }

      if (numeric === null || numeric < min || numeric > max) {
        ctx.issues.push({
          code: 'custom',
          message: `El parámetro «${label}» debe ser un número entero entre ${min} y ${max}.`,
          input: raw
        })
        return z.NEVER
      }
      return numeric
    })
    .optional()
    .meta({ type: 'integer', minimum: min, maximum: max, description })
}

export const issueCategorySchema = z.enum(ISSUE_CATEGORIES, {
  error: 'La categoría de incidencia no es válida.'
})

export const issueStatusSchema = z.enum(ISSUE_STATUSES, {
  error: 'El estado de incidencia no es válido.'
})

export const issueIdQuerySchema = queryObject({ id: positiveInt('id') })

export const issueListQuerySchema = queryObject({
  status: optionalEnumQueryParam(ISSUE_STATUSES, 'status', 'Filtrar por estado de la incidencia.'),
  category: optionalEnumQueryParam(ISSUE_CATEGORIES, 'category', 'Filtrar por categoría de la incidencia.'),
  search: z
    .unknown()
    .transform((raw, ctx): string | undefined => {
      const value = firstQueryValue(raw)
      if (value === undefined || value === null || value === '') return undefined
      if (typeof value !== 'string') {
        ctx.issues.push({
          code: 'custom',
          message: 'El parámetro «search» debe ser un texto.',
          input: raw
        })
        return z.NEVER
      }
      const trimmed = value.trim()
      if (!trimmed) return undefined
      if (trimmed.length > 100) {
        ctx.issues.push({
          code: 'custom',
          message: 'El parámetro «search» no puede superar 100 caracteres.',
          input: raw
        })
        return z.NEVER
      }
      return trimmed
    })
    .optional()
    .meta({ type: 'string', maxLength: 100, description: 'Texto de búsqueda en título, descripción, ruta o autor.' }),
  mine: z
    .unknown()
    .transform((raw, ctx): boolean | undefined => {
      const value = firstQueryValue(raw)
      if (value === undefined || value === null || value === '') return undefined
      if (typeof value === 'boolean') return value
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase()
        if (normalized === '1' || normalized === 'true') return true
        if (normalized === '0' || normalized === 'false') return false
      }
      ctx.issues.push({
        code: 'custom',
        message: 'El parámetro «mine» no es válido.',
        input: raw
      })
      return z.NEVER
    })
    .optional()
    .meta({ type: 'boolean', description: 'Si es `true` o `1`, devuelve únicamente los avisos propios incluso para administradores.' }),
  limit: optionalIntRangeQueryParam('limit', 1, MAX_LIMIT, 'Máximo de incidencias a devolver (1-500).'),
  offset: optionalIntRangeQueryParam('offset', 0, MAX_OFFSET, 'Desplazamiento para paginación.')
})

export const createIssueBodySchema = bodyObject({
  category: issueCategorySchema,
  title: text('título', 150),
  description: text('descripción', 3000),
  page_path: optionalText('página', 300)
})

export const updateIssueBodySchema = bodyObject({
  status: issueStatusSchema.optional(),
  admin_note: optionalText('nota', 2000)
}).refine(
  value => value.status !== undefined || value.admin_note !== undefined,
  { message: 'Debes indicar un estado o una nota para actualizar la incidencia.' }
)

export type IssueListQuery = z.infer<typeof issueListQuerySchema>
export type CreateIssueBody = z.infer<typeof createIssueBodySchema>
export type UpdateIssueBody = z.infer<typeof updateIssueBodySchema>

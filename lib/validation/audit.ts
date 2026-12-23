import { z } from 'zod'
import { queryObject } from './primitives'

export const AUDIT_LIST_DEFAULT_LIMIT = 200
export const AUDIT_LIST_MAX_LIMIT = 500
export const AUDIT_LIST_MAX_OFFSET = 100000

function parseAuditDateParam(label: 'from' | 'to', boundary: 'start' | 'end') {
  const description =
    boundary === 'start'
      ? 'Fecha o instante ISO-8601 inicial (inclusivo).'
      : 'Fecha o instante ISO-8601 final (inclusivo).'

  return z
    .unknown()
    .transform((value, ctx): string | undefined => {
      if (value === undefined || value === null || value === '') return undefined
      if (typeof value !== 'string') {
        ctx.issues.push({
          code: 'custom',
          message: `El parámetro «${label}» debe ser una fecha válida.`,
          input: value
        })
        return z.NEVER
      }

      const trimmed = value.trim()
      if (!trimmed) return undefined

      const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed)
      if (dateOnly) {
        const year = Number(dateOnly[1])
        const month = Number(dateOnly[2])
        const day = Number(dateOnly[3])
        const parsed =
          boundary === 'start'
            ? new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0))
            : new Date(Date.UTC(year, month - 1, day, 23, 59, 59, 999))

        if (
          parsed.getUTCFullYear() !== year ||
          parsed.getUTCMonth() !== month - 1 ||
          parsed.getUTCDate() !== day
        ) {
          ctx.issues.push({
            code: 'custom',
            message: `El parámetro «${label}» debe ser una fecha válida.`,
            input: value
          })
          return z.NEVER
        }
        return parsed.toISOString()
      }

      const parsed = new Date(trimmed)
      if (Number.isNaN(parsed.getTime())) {
        ctx.issues.push({
          code: 'custom',
          message: `El parámetro «${label}» debe ser una fecha válida.`,
          input: value
        })
        return z.NEVER
      }
      return parsed.toISOString()
    })
    .optional()
    .meta({ type: 'string', description })
}

function parseIntRangeParam(
  label: string,
  min: number,
  max: number,
  defaultValue: number,
  description: string
) {
  return z
    .unknown()
    .transform((value, ctx): number => {
      if (value === undefined || value === null || value === '') return defaultValue
      if (Array.isArray(value)) {
        ctx.issues.push({
          code: 'custom',
          message: `El parámetro «${label}» debe ser un número entero entre ${min} y ${max}.`,
          input: value
        })
        return z.NEVER
      }

      let numeric: number | null = null
      if (typeof value === 'number' && Number.isSafeInteger(value)) {
        numeric = value
      } else if (typeof value === 'string') {
        const trimmed = value.trim()
        if (/^\d+$/.test(trimmed)) {
          const parsed = Number(trimmed)
          if (Number.isSafeInteger(parsed)) numeric = parsed
        }
      }

      if (numeric === null || numeric < min || numeric > max) {
        ctx.issues.push({
          code: 'custom',
          message: `El parámetro «${label}» debe ser un número entero entre ${min} y ${max}.`,
          input: value
        })
        return z.NEVER
      }
      return numeric
    })
    .optional()
    .transform(value => value ?? defaultValue)
    .meta({ type: 'integer', minimum: min, maximum: max, description })
}

const includePreviousContentParam = z
  .unknown()
  .transform((value): boolean => value === 'true' || value === '1')
  .optional()
  .transform(value => value ?? false)
  .meta({
    type: 'boolean',
    description:
      'Si es `true`, incluye el Markdown anterior (`previous_content`) en los registros de material de estudio; por defecto se omite para no engordar el listado.'
  })

export const auditLogsQuerySchema = queryObject({
  include_previous_content: includePreviousContentParam,
  from: parseAuditDateParam('from', 'start'),
  to: parseAuditDateParam('to', 'end'),
  limit: parseIntRangeParam(
    'limit',
    1,
    AUDIT_LIST_MAX_LIMIT,
    AUDIT_LIST_DEFAULT_LIMIT,
    'Máximo de registros a devolver (por defecto 200, máximo 500).'
  ),
  offset: parseIntRangeParam(
    'offset',
    0,
    AUDIT_LIST_MAX_OFFSET,
    0,
    'Desplazamiento para paginación (por defecto 0).'
  )
}).superRefine((data, ctx) => {
  if (data.from && data.to && data.from > data.to) {
    ctx.addIssue({
      code: 'custom',
      path: ['from'],
      message: 'La fecha «from» no puede ser posterior a la fecha «to».'
    })
  }
})

export type AuditLogsQuery = z.infer<typeof auditLogsQuerySchema>

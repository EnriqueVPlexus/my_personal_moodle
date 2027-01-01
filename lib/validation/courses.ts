import { z } from 'zod'
import {
  COURSE_OTHER_CATEGORY_VALUE,
  COURSE_PROGRESS_STATUSES,
  COURSE_VISIBILITIES,
  MAX_COURSE_CATEGORY_LENGTH,
  SCORM_VERSIONS
} from '../domains/courses/types'
import { normalizeAccessWindow } from '../domains/access/windows'
import { courseUserAccessEntriesField, nullableAccessDateField } from './accessWindows'
import { bodyObject, optionalText, positiveInt, queryObject, text } from './primitives'

export const scormVersionSchema = z.enum(SCORM_VERSIONS, {
  error: 'La versión SCORM no es válida.'
})

export const courseCategorySchema = z
  .string({ error: 'La categoría del curso debe ser un texto.' })
  .trim()
  .min(1, 'La categoría del curso no puede estar vacía.')
  .max(MAX_COURSE_CATEGORY_LENGTH, `La categoría del curso no puede superar ${MAX_COURSE_CATEGORY_LENGTH} caracteres.`)
  .refine((val) => val !== COURSE_OTHER_CATEGORY_VALUE, {
    message: 'Debes indicar el nombre de la categoría personalizada.'
  })
  .refine((val) => !/[\u0000-\u001F\u007F]/.test(val), {
    message: 'La categoría contiene caracteres no válidos.'
  })

export const courseVisibilitySchema = z.enum(COURSE_VISIBILITIES, {
  error: 'La visibilidad del curso no es válida.'
})

export const courseProgressStatusSchema = z.enum(COURSE_PROGRESS_STATUSES, {
  error: 'El estado de progreso no es válido.'
})

export const courseIdQuerySchema = queryObject({ id: positiveInt('id') })

export const courseContentQuerySchema = queryObject({
  id: positiveInt('id'),
  file: z
    .unknown()
    .transform((raw, ctx): string[] => {
      const rawParts = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []
      const segments = rawParts
        .flatMap((part) => (typeof part === 'string' ? part.split('/') : []))
        .filter((part) => part.length > 0)

      if (segments.length === 0) {
        ctx.issues.push({
          code: 'custom',
          message: 'Falta la ruta del archivo dentro del paquete SCORM.',
          input: raw
        })
        return z.NEVER
      }

      for (const segment of segments) {
        if (segment === '.' || segment === '..' || segment.includes('\\') || segment.includes('\0')) {
          ctx.issues.push({
            code: 'custom',
            message: 'La ruta del archivo SCORM no es válida.',
            input: raw
          })
          return z.NEVER
        }
      }

      return segments
    })
    .meta({ type: 'string', description: 'Ruta relativa del archivo dentro del paquete SCORM.' })
})

const estimatedMinutesField = z
  .number({ error: 'La duración estimada debe ser un número entero.' })
  .int('La duración estimada debe ser un número entero.')
  .min(1, 'La duración estimada debe ser al menos 1 minuto.')
  .max(10000, 'La duración estimada no puede superar 10000 minutos.')
  .nullish()

const assignedUserIdsField = z
  .array(positiveInt('assigned_user_ids'), { error: 'Los usuarios asignados deben ser una lista de identificadores.' })
  .max(5000, 'No puedes asignar más de 5000 usuarios a la vez.')
  .optional()

function validateCourseGlobalWindow(
  value: { starts_at?: string | null; expires_at?: string | null },
  ctx: z.RefinementCtx
) {
  if (value.starts_at === undefined && value.expires_at === undefined) return
  const result = normalizeAccessWindow({
    starts_at: value.starts_at,
    expires_at: value.expires_at
  })
  if (!result.ok) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: result.error
    })
  }
}

const importCourseMetadataFields = {
  title: optionalText('título', 180),
  description: optionalText('descripción', 2000),
  category: courseCategorySchema.optional(),
  estimated_minutes: estimatedMinutesField,
  is_mandatory: z.boolean({ error: 'El campo «obligatorio» debe ser verdadero o falso.' }).optional(),
  is_published: z.boolean({ error: 'El campo «publicado» debe ser verdadero o falso.' }).optional(),
  visibility: courseVisibilitySchema.optional(),
  starts_at: nullableAccessDateField,
  expires_at: nullableAccessDateField,
  assigned_user_ids: assignedUserIdsField,
  assigned_user_access: courseUserAccessEntriesField('assigned_user_access', 5000).optional()
}

export const importCourseMetadataSchema = bodyObject(importCourseMetadataFields).superRefine(validateCourseGlobalWindow)

export const importCourseBodySchema = bodyObject({
  ...importCourseMetadataFields,
  zip_base64: z
    .string({ error: 'Falta el paquete SCORM (zip_base64).' })
    .trim()
    .min(1, 'El paquete SCORM no puede estar vacío.')
}).superRefine(validateCourseGlobalWindow)

export const updateCourseBodySchema = bodyObject({
  title: text('título', 180).optional(),
  description: optionalText('descripción', 2000),
  category: courseCategorySchema.optional(),
  estimated_minutes: estimatedMinutesField,
  is_mandatory: z.boolean({ error: 'El campo «obligatorio» debe ser verdadero o falso.' }).optional(),
  is_published: z.boolean({ error: 'El campo «publicado» debe ser verdadero o falso.' }).optional(),
  visibility: courseVisibilitySchema.optional(),
  starts_at: nullableAccessDateField,
  expires_at: nullableAccessDateField,
  assigned_user_ids: assignedUserIdsField,
  assigned_user_access: courseUserAccessEntriesField('assigned_user_access', 5000).optional()
}).superRefine(validateCourseGlobalWindow).refine(
  (value) =>
    value.title !== undefined ||
    value.description !== undefined ||
    value.category !== undefined ||
    value.estimated_minutes !== undefined ||
    value.is_mandatory !== undefined ||
    value.is_published !== undefined ||
    value.visibility !== undefined ||
    value.starts_at !== undefined ||
    value.expires_at !== undefined ||
    value.assigned_user_ids !== undefined ||
    value.assigned_user_access !== undefined,
  { message: 'Debes indicar al menos un campo a actualizar.' }
)

export const saveCourseProgressBodySchema = bodyObject({
  status: courseProgressStatusSchema.optional(),
  completion_percent: z
    .number({ error: 'El porcentaje de avance debe ser numérico.' })
    .min(0, 'El porcentaje de avance no puede ser negativo.')
    .max(100, 'El porcentaje de avance no puede superar 100.')
    .nullish(),
  score_raw: z.number({ error: 'La puntuación debe ser numérica.' }).min(-10000).max(10000).nullish(),
  score_min: z.number({ error: 'La puntuación mínima debe ser numérica.' }).min(-10000).max(10000).nullish(),
  score_max: z.number({ error: 'La puntuación máxima debe ser numérica.' }).min(-10000).max(10000).nullish(),
  score_scaled: z.number({ error: 'La puntuación escalada debe estar entre -1 y 1.' }).min(-1).max(1).nullish(),
  lesson_location: optionalText('ubicación', 1000),
  suspend_data: optionalText('datos de sesión', 65536),
  cmi_data: z.record(z.string(), z.string()).optional(),
  session_time_seconds: z
    .number({ error: 'El tiempo de sesión debe ser entero.' })
    .int('El tiempo de sesión debe ser entero.')
    .min(0, 'El tiempo de sesión no puede ser negativo.')
    .max(86400, 'El tiempo de sesión por petición no puede superar 24 horas.')
    .optional(),
  total_time_seconds: z
    .number({ error: 'El tiempo total debe ser entero.' })
    .int('El tiempo total debe ser entero.')
    .min(0, 'El tiempo total no puede ser negativo.')
    .max(10000000, 'El tiempo total excede el límite permitido.')
    .optional()
})

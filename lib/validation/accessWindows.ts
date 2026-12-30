import { z } from 'zod'
import { normalizeAccessWindow } from '../domains/access/windows'
import { bodyObject, positiveInt } from './primitives'

export const nullableAccessDateField = z
  .string({ error: 'Formato de fecha no válido.' })
  .max(64, 'La fecha es demasiado larga.')
  .nullable()
  .optional()

export const roadmapAccessEntrySchema = bodyObject({
  roadmap_id: positiveInt('roadmap_id'),
  starts_at: nullableAccessDateField,
  expires_at: nullableAccessDateField
})
  .superRefine((entry, ctx) => {
    const result = normalizeAccessWindow({
      starts_at: entry.starts_at,
      expires_at: entry.expires_at
    })
    if (!result.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.error
      })
    }
  })
  .transform((entry) => {
    const result = normalizeAccessWindow({
      starts_at: entry.starts_at,
      expires_at: entry.expires_at
    })
    const normalized = result.ok ? result.value : { starts_at: null, expires_at: null }
    return {
      roadmap_id: entry.roadmap_id,
      starts_at: normalized.starts_at,
      expires_at: normalized.expires_at
    }
  })
  .meta({
    type: 'object',
    properties: {
      roadmap_id: { type: 'integer', minimum: 1 },
      starts_at: { type: ['string', 'null'] },
      expires_at: { type: ['string', 'null'] }
    },
    required: ['roadmap_id']
  })

export type NormalizedRoadmapAccessEntry = z.output<typeof roadmapAccessEntrySchema>

/** Array of roadmap access windows deduplicated by `roadmap_id` (last entry wins). */
export function roadmapAccessEntriesField(fieldName: string, maxCount: number) {
  return z
    .array(roadmapAccessEntrySchema, {
      error: `El campo «${fieldName}» debe ser una lista de asignaciones.`
    })
    .max(maxCount, `No se pueden asignar más de ${maxCount} roadmaps.`)
    .transform((entries) => {
      const byRoadmap = new Map<number, NormalizedRoadmapAccessEntry>()
      for (const entry of entries) {
        byRoadmap.set(entry.roadmap_id, entry)
      }
      return Array.from(byRoadmap.values())
    })
}

export const courseUserAccessEntrySchema = bodyObject({
  user_id: positiveInt('user_id'),
  starts_at: nullableAccessDateField,
  expires_at: nullableAccessDateField
})
  .superRefine((entry, ctx) => {
    const result = normalizeAccessWindow({
      starts_at: entry.starts_at,
      expires_at: entry.expires_at
    })
    if (!result.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.error
      })
    }
  })
  .transform((entry) => {
    const result = normalizeAccessWindow({
      starts_at: entry.starts_at,
      expires_at: entry.expires_at
    })
    const normalized = result.ok ? result.value : { starts_at: null, expires_at: null }
    return {
      user_id: entry.user_id,
      starts_at: normalized.starts_at,
      expires_at: normalized.expires_at
    }
  })
  .meta({
    type: 'object',
    properties: {
      user_id: { type: 'integer', minimum: 1 },
      starts_at: { type: ['string', 'null'] },
      expires_at: { type: ['string', 'null'] }
    },
    required: ['user_id']
  })

export type NormalizedCourseUserAccessEntry = z.output<typeof courseUserAccessEntrySchema>

/** Array of direct SCORM course user access windows deduplicated by `user_id` (last entry wins). */
export function courseUserAccessEntriesField(fieldName: string, maxCount: number) {
  return z
    .array(courseUserAccessEntrySchema, {
      error: `El campo «${fieldName}» debe ser una lista de asignaciones.`
    })
    .max(maxCount, `No se pueden asignar más de ${maxCount} usuarios.`)
    .transform((entries) => {
      const byUser = new Map<number, NormalizedCourseUserAccessEntry>()
      for (const entry of entries) {
        byUser.set(entry.user_id, entry)
      }
      return Array.from(byUser.values())
    })
}

export const groupCourseAssignmentEntrySchema = bodyObject({
  course_id: positiveInt('course_id'),
  starts_at: nullableAccessDateField,
  expires_at: nullableAccessDateField
})
  .superRefine((entry, ctx) => {
    const result = normalizeAccessWindow({
      starts_at: entry.starts_at,
      expires_at: entry.expires_at
    })
    if (!result.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: result.error
      })
    }
  })
  .transform((entry) => {
    const result = normalizeAccessWindow({
      starts_at: entry.starts_at,
      expires_at: entry.expires_at
    })
    const normalized = result.ok ? result.value : { starts_at: null, expires_at: null }
    return {
      course_id: entry.course_id,
      starts_at: normalized.starts_at,
      expires_at: normalized.expires_at
    }
  })
  .meta({
    type: 'object',
    properties: {
      course_id: { type: 'integer', minimum: 1 },
      starts_at: { type: ['string', 'null'] },
      expires_at: { type: ['string', 'null'] }
    },
    required: ['course_id']
  })

export type NormalizedGroupCourseAssignmentEntry = z.output<typeof groupCourseAssignmentEntrySchema>

/** Array of group SCORM course access windows deduplicated by `course_id` (last entry wins). */
export function groupCourseAssignmentsField(fieldName: string, maxCount: number) {
  return z
    .array(groupCourseAssignmentEntrySchema, {
      error: `El campo «${fieldName}» debe ser una lista de asignaciones.`
    })
    .max(maxCount, `No se pueden asignar más de ${maxCount} cursos SCORM.`)
    .transform((entries) => {
      const byCourse = new Map<number, NormalizedGroupCourseAssignmentEntry>()
      for (const entry of entries) {
        byCourse.set(entry.course_id, entry)
      }
      return Array.from(byCourse.values())
    })
}

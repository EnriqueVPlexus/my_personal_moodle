import { z } from 'zod'
import { normalizeAccessWindow } from '../domains/access/windows'
import { bodyObject, positiveInt } from './primitives'

export const nullableAccessDateField = z
  .string({ error: 'Formato de fecha no válido.' })
  .max(64, 'La fecha es demasiado larga.')
  .nullable()
  .optional()

function createAccessWindowEntrySchema<K extends 'roadmap_id' | 'user_id' | 'course_id'>(idField: K) {
  return bodyObject({
    [idField]: positiveInt(idField),
    starts_at: nullableAccessDateField,
    expires_at: nullableAccessDateField
  } as { [P in K]: ReturnType<typeof positiveInt> } & {
    starts_at: typeof nullableAccessDateField
    expires_at: typeof nullableAccessDateField
  })
    .superRefine((entry, ctx) => {
      const windowEntry = entry as { starts_at?: string | null; expires_at?: string | null }
      const result = normalizeAccessWindow({
        starts_at: windowEntry.starts_at,
        expires_at: windowEntry.expires_at
      })
      if (!result.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: result.error
        })
      }
    })
    .transform((entry) => {
      const windowEntry = entry as Record<K, number> & { starts_at?: string | null; expires_at?: string | null }
      const result = normalizeAccessWindow({
        starts_at: windowEntry.starts_at,
        expires_at: windowEntry.expires_at
      })
      const normalized = result.ok ? result.value : { starts_at: null, expires_at: null }
      return {
        [idField]: windowEntry[idField],
        starts_at: normalized.starts_at,
        expires_at: normalized.expires_at
      } as Record<K, number> & { starts_at: string | null; expires_at: string | null }
    })
    .meta({
      type: 'object',
      properties: {
        [idField]: { type: 'integer', minimum: 1 },
        starts_at: { type: ['string', 'null'] },
        expires_at: { type: ['string', 'null'] }
      },
      required: [idField]
    })
}

function dedupeById<T extends Record<K, number>, K extends keyof T>(entries: T[], idField: K): T[] {
  const byId = new Map<number, T>()
  for (const entry of entries) {
    byId.set(entry[idField], entry)
  }
  return Array.from(byId.values())
}

export const roadmapAccessEntrySchema = createAccessWindowEntrySchema('roadmap_id')
export type NormalizedRoadmapAccessEntry = z.output<typeof roadmapAccessEntrySchema>

/** Array of roadmap access windows deduplicated by `roadmap_id` (last entry wins). */
export function roadmapAccessEntriesField(fieldName: string, maxCount: number) {
  return z
    .array(roadmapAccessEntrySchema, {
      error: `El campo «${fieldName}» debe ser una lista de asignaciones.`
    })
    .max(maxCount, `No se pueden asignar más de ${maxCount} roadmaps.`)
    .transform(entries => dedupeById(entries, 'roadmap_id'))
}

export const courseUserAccessEntrySchema = createAccessWindowEntrySchema('user_id')
export type NormalizedCourseUserAccessEntry = z.output<typeof courseUserAccessEntrySchema>

/** Array of direct SCORM course user access windows deduplicated by `user_id` (last entry wins). */
export function courseUserAccessEntriesField(fieldName: string, maxCount: number) {
  return z
    .array(courseUserAccessEntrySchema, {
      error: `El campo «${fieldName}» debe ser una lista de asignaciones.`
    })
    .max(maxCount, `No se pueden asignar más de ${maxCount} usuarios.`)
    .transform(entries => dedupeById(entries, 'user_id'))
}

export const groupCourseAssignmentEntrySchema = createAccessWindowEntrySchema('course_id')
export type NormalizedGroupCourseAssignmentEntry = z.output<typeof groupCourseAssignmentEntrySchema>

/** Array of group SCORM course access windows deduplicated by `course_id` (last entry wins). */
export function groupCourseAssignmentsField(fieldName: string, maxCount: number) {
  return z
    .array(groupCourseAssignmentEntrySchema, {
      error: `El campo «${fieldName}» debe ser una lista de asignaciones.`
    })
    .max(maxCount, `No se pueden asignar más de ${maxCount} cursos SCORM.`)
    .transform(entries => dedupeById(entries, 'course_id'))
}

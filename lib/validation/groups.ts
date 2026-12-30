import { z } from 'zod'
import {
  GROUP_SCOPES,
  MAX_GROUP_DESCRIPTION_LENGTH,
  MAX_GROUP_NAME_LENGTH
} from '../domains/groups/types'
import { groupCourseAssignmentsField, roadmapAccessEntriesField } from './accessWindows'
import { bodyObject, optionalText, positiveInt, queryObject, text } from './primitives'

export const groupScopeSchema = z.enum(GROUP_SCOPES, {
  error: 'El alcance del grupo no es válido.'
})

export const groupIdQuerySchema = queryObject({ id: positiveInt('id') })

function idArrayField(fieldName: string, label: string) {
  return z
    .array(positiveInt(fieldName), { error: `${label} debe ser una lista de identificadores.` })
    .max(2000, `${label} no puede superar 2000 elementos.`)
    .optional()
}

export const createGroupBodySchema = bodyObject({
  name: text('nombre', MAX_GROUP_NAME_LENGTH),
  description: optionalText('descripción', MAX_GROUP_DESCRIPTION_LENGTH),
  member_ids: idArrayField('member_ids', 'Alumnos'),
  mentor_ids: idArrayField('mentor_ids', 'Mentores'),
  roadmap_ids: idArrayField('roadmap_ids', 'Roadmaps'),
  roadmap_assignments: roadmapAccessEntriesField('roadmap_assignments', 2000).optional(),
  course_ids: idArrayField('course_ids', 'Cursos SCORM'),
  course_assignments: groupCourseAssignmentsField('course_assignments', 2000).optional()
})

export const updateGroupBodySchema = bodyObject({
  name: text('nombre', MAX_GROUP_NAME_LENGTH).optional(),
  description: optionalText('descripción', MAX_GROUP_DESCRIPTION_LENGTH),
  member_ids: idArrayField('member_ids', 'Alumnos'),
  mentor_ids: idArrayField('mentor_ids', 'Mentores'),
  roadmap_ids: idArrayField('roadmap_ids', 'Roadmaps'),
  roadmap_assignments: roadmapAccessEntriesField('roadmap_assignments', 2000).optional(),
  course_ids: idArrayField('course_ids', 'Cursos SCORM'),
  course_assignments: groupCourseAssignmentsField('course_assignments', 2000).optional()
}).refine(
  (value) =>
    value.name !== undefined ||
    value.description !== undefined ||
    value.member_ids !== undefined ||
    value.mentor_ids !== undefined ||
    value.roadmap_ids !== undefined ||
    value.roadmap_assignments !== undefined ||
    value.course_ids !== undefined ||
    value.course_assignments !== undefined,
  {
    message: 'Debes indicar al menos un campo para actualizar el grupo.'
  }
)

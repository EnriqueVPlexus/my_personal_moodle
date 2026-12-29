import { z } from 'zod'
import { roadmapAccessEntriesField } from './accessWindows'
import {
  bodyObject,
  emailField,
  newPasswordField,
  optionalText,
  positiveInt,
  queryObject,
  strictBoolean
} from './primitives'

const MAX_ROADMAP_ACCESS_IDS = 1000
const MAX_MENTOR_STUDENT_IDS = 1000

export const userIdQuerySchema = queryObject({ id: positiveInt('id') })

export const createUserBodySchema = bodyObject({
  email: emailField,
  name: optionalText('nombre', 120),
  // Unknown or missing roles fall back to 'user' (long-standing behavior; see VALIDATION.md follow-ups).
  role: z.unknown().transform(value => (
    value === 'admin' ? 'admin' as const : value === 'mentor' ? 'mentor' as const : 'user' as const
  ))
    .meta({ type: 'string', enum: ['admin', 'mentor', 'user'], description: "Rol; cualquier otro valor se trata como `user`." })
    .optional(),
  password: newPasswordField
})

export type CreateUserBody = z.infer<typeof createUserBodySchema>

const roadmapIdsField = z
  .array(positiveInt('roadmap_ids'), { error: 'El campo «roadmap_ids» debe ser una lista de identificadores.' })
  .max(MAX_ROADMAP_ACCESS_IDS, `No se pueden asignar más de ${MAX_ROADMAP_ACCESS_IDS} roadmaps.`)
  .transform(ids => Array.from(new Set(ids)))

const studentIdsField = z
  .array(positiveInt('student_ids'), { error: 'El campo «student_ids» debe ser una lista de identificadores.' })
  .max(MAX_MENTOR_STUDENT_IDS, `No se pueden asignar más de ${MAX_MENTOR_STUDENT_IDS} alumnos.`)
  .transform(ids => Array.from(new Set(ids)))

const roleField = z.enum(['admin', 'mentor', 'user'], { error: 'El rol debe ser admin, mentor o user.' })

export const updateUserBodySchema = z.discriminatedUnion(
  'action',
  [
    bodyObject({
      action: z.literal('set_active'),
      is_active: strictBoolean('is_active')
    }),
    bodyObject({
      action: z.literal('reset_password'),
      password: newPasswordField
    }),
    bodyObject({
      action: z.literal('set_role'),
      role: roleField
    }),
    bodyObject({
      action: z.literal('set_roadmap_access'),
      can_view_all_roadmaps: strictBoolean('can_view_all_roadmaps').optional(),
      roadmap_ids: roadmapIdsField.optional(),
      roadmap_access: roadmapAccessEntriesField('roadmap_access', MAX_ROADMAP_ACCESS_IDS).optional()
    }),
    bodyObject({
      action: z.literal('set_mentor_roadmaps'),
      roadmap_ids: roadmapIdsField
    }),
    bodyObject({
      action: z.literal('set_mentor_students'),
      student_ids: studentIdsField
    })
  ],
  { error: 'Acción no admitida.' }
)

export type UpdateUserBody = z.infer<typeof updateUserBodySchema>

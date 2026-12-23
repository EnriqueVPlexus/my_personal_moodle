import { z } from 'zod'
import { LESSON_CONTENT_MAX_LENGTH } from '../domains/content/lessonContent'
import { bodyObject, optionalText, positiveInt, queryObject, strictBoolean, text } from './primitives'

export const lessonIdQuerySchema = queryObject({ id: positiveInt('id') })
export const lessonListQuerySchema = queryObject({ module_id: positiveInt('module_id') })

export const createLessonBodySchema = bodyObject({
  title: text('título', 200),
  description: optionalText('descripción', 5000),
  content: optionalText('contenido', LESSON_CONTENT_MAX_LENGTH),
  module_id: positiveInt('module_id')
})

export const updateLessonBodySchema = bodyObject({
  title: text('título', 200),
  description: optionalText('descripción', 5000),
  content: optionalText('contenido', LESSON_CONTENT_MAX_LENGTH),
  completed: strictBoolean('completed').optional()
})

export type CreateLessonBody = z.infer<typeof createLessonBodySchema>
export type UpdateLessonBody = z.infer<typeof updateLessonBodySchema>

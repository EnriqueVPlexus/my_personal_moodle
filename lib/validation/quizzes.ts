import { z } from 'zod'
import type { EditableQuizQuestion } from '../domains/content/types'
import { bodyObject, positiveInt, queryObject } from './primitives'

const MAX_QUIZ_ANSWERS = 200
const MAX_ATTEMPT_ID_LENGTH = 64
const MAX_QUIZ_BANK_QUESTIONS = 50
const MAX_QUIZ_OPTIONS = 6

export const quizModuleQuerySchema = queryObject({ id: positiveInt('id') })

// Per-question rules (known question ids, option ranges) depend on the stored
// quiz, so the handler keeps them; here we only guarantee the payload shape.
export const quizAttemptBodySchema = bodyObject({
  attempt_id: z
    .string({ error: 'El campo «attempt_id» debe ser un texto.' })
    .max(MAX_ATTEMPT_ID_LENGTH, `El campo «attempt_id» no puede superar ${MAX_ATTEMPT_ID_LENGTH} caracteres.`)
    .regex(/^[A-Za-z0-9-]+$/, 'El campo «attempt_id» no es válido.')
    .optional()
    .meta({ description: 'Identificador del intento devuelto por `GET /api/quizzes/modules/{id}`. Sin él (clientes antiguos) se corrige el cuestionario determinista de siempre, sin intento.' }),
  answers: z
    .record(z.string().max(100), z.unknown().meta({ type: 'integer', minimum: 0, description: 'Índice de la opción elegida.' }), { error: 'El campo «answers» debe ser un objeto con las respuestas.' })
    .refine(value => Object.keys(value).length <= MAX_QUIZ_ANSWERS, `No se pueden enviar más de ${MAX_QUIZ_ANSWERS} respuestas.`)
})

function optionalIntInRange(label: string, min: number, max: number) {
  return z
    .unknown()
    .optional()
    .transform((raw, ctx) => {
      if (raw === undefined || raw === null || raw === '') return null
      const parsed = typeof raw === 'number'
        ? raw
        : typeof raw === 'string' && raw.trim() !== ''
          ? Number(raw.trim())
          : Number.NaN
      if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
        ctx.issues.push({
          code: 'custom',
          message: `El campo «${label}» debe ser un número entero entre ${min} y ${max}.`,
          input: raw
        })
        return z.NEVER
      }
      return parsed
    })
    .meta({ type: 'integer', nullable: true, minimum: min, maximum: max })
}

const quizBankQuestionInputSchema = z.object(
  {
    type: z
      .enum(['multiple_choice', 'true_false', 'code_snippet'], {
        error: 'El tipo de pregunta no es válido.'
      })
      .default('multiple_choice'),
    question: z
      .string({ error: 'El enunciado de la pregunta es obligatorio.' })
      .trim()
      .min(1, 'El enunciado de la pregunta no puede estar vacío.')
      .max(500, 'El enunciado de la pregunta no puede superar 500 caracteres.'),
    options: z
      .array(
        z
          .string({ error: 'Cada opción debe ser un texto.' })
          .trim()
          .min(1, 'Las opciones no pueden estar vacías.')
          .max(300, 'Cada opción no puede superar 300 caracteres.'),
        { error: 'El campo «options» debe ser una lista de opciones.' }
      )
      .max(MAX_QUIZ_OPTIONS, `No puede haber más de ${MAX_QUIZ_OPTIONS} opciones por pregunta.`)
      .optional(),
    answer: z
      .string({ error: 'La respuesta correcta es obligatoria.' })
      .trim()
      .min(1, 'La respuesta correcta no puede estar vacía.')
      .max(300, 'La respuesta correcta no puede superar 300 caracteres.'),
    explanation: z
      .string({ error: 'La explicación debe ser un texto.' })
      .trim()
      .max(1000, 'La explicación no puede superar 1000 caracteres.')
      .optional()
      .default('')
  },
  { error: 'Cada pregunta debe ser un objeto válido.' }
).transform((raw, ctx): EditableQuizQuestion => {
  if (raw.type === 'true_false') {
    const normalizedAnswer = raw.answer.toLowerCase() === 'verdadero'
      ? 'Verdadero'
      : raw.answer.toLowerCase() === 'falso'
        ? 'Falso'
        : null
    if (!normalizedAnswer) {
      ctx.issues.push({
        code: 'custom',
        message: 'En preguntas de Verdadero / Falso la respuesta debe ser «Verdadero» o «Falso».',
        input: raw.answer,
        path: ['answer']
      })
      return z.NEVER
    }
    return {
      type: raw.type,
      question: raw.question,
      options: ['Verdadero', 'Falso'],
      answer: normalizedAnswer,
      explanation: raw.explanation
    }
  }

  const options = raw.options ?? []
  if (options.length < 2) {
    ctx.issues.push({
      code: 'custom',
      message: 'Añade al menos 2 opciones válidas por pregunta.',
      input: raw.options,
      path: ['options']
    })
    return z.NEVER
  }

  const seen = new Set<string>()
  for (const option of options) {
    const key = option.toLowerCase()
    if (seen.has(key)) {
      ctx.issues.push({
        code: 'custom',
        message: 'Las opciones de una misma pregunta no pueden repetirse.',
        input: raw.options,
        path: ['options']
      })
      return z.NEVER
    }
    seen.add(key)
  }

  const matchedAnswer = options.find(option => option.toLowerCase() === raw.answer.toLowerCase())
  if (!matchedAnswer) {
    ctx.issues.push({
      code: 'custom',
      message: 'La respuesta correcta debe coincidir con una de las opciones.',
      input: raw.answer,
      path: ['answer']
    })
    return z.NEVER
  }

  return {
    type: raw.type,
    question: raw.question,
    options,
    answer: matchedAnswer,
    explanation: raw.explanation
  }
})

export const updateModuleQuizBankBodySchema = bodyObject({
  questions: z
    .array(quizBankQuestionInputSchema, {
      error: 'El campo «questions» debe ser una lista de preguntas.'
    })
    .max(MAX_QUIZ_BANK_QUESTIONS, `No se pueden guardar más de ${MAX_QUIZ_BANK_QUESTIONS} preguntas en un módulo.`),
  pass_percentage: optionalIntInRange('porcentaje mínimo', 1, 100),
  max_attempts: optionalIntInRange('máximo de intentos', 1, 100),
  cooldown_minutes: optionalIntInRange('tiempo de espera (minutos)', 1, 10080)
})

export type QuizAttemptBody = z.infer<typeof quizAttemptBodySchema>
export type UpdateModuleQuizBankBody = z.infer<typeof updateModuleQuizBankBodySchema>

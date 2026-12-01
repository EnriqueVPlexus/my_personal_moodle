import { z } from 'zod'
import { normalizeModuleLevel } from '../domains/content/metadata'
import { resolveCreateDurationWeeks, resolveUpdateDurationWeeks, weeksField } from './duration'
import { bodyObject, optionalPositiveInt, optionalText, positiveInt, queryObject, text } from './primitives'

export const moduleIdQuerySchema = queryObject({ id: positiveInt('id') })
export const moduleListQuerySchema = queryObject({ // An empty `?roadmap_id=` has always meant "no filter".
  roadmap_id: z.preprocess(value => (value === '' ? undefined : value), optionalPositiveInt('roadmap_id'))
    .meta({ type: 'integer', minimum: 1, description: 'Filtra por roadmap. Vacío equivale a sin filtro.' })
})

const moduleShape = {
  title: text('título', 200),
  level: z.union([z.string(), z.null()], { error: 'El campo «nivel» debe ser un texto.' }).optional(),
  duration: optionalText('duración', 100),
  duration_weeks_min: weeksField,
  duration_weeks_max: weeksField
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

function textListField(label: string, maxItems: number, maxItemLength: number) {
  return z
    .array(
      z
        .string({ error: `Cada elemento de «${label}» debe ser un texto.` })
        .trim()
        .max(maxItemLength, `Cada elemento de «${label}» no puede superar ${maxItemLength} caracteres.`),
      { error: `El campo «${label}» debe ser una lista de textos.` }
    )
    .max(maxItems, `El campo «${label}» no puede contener más de ${maxItems} elementos.`)
    .nullish()
}

function learningLinkSchema(label: string) {
  return z.object(
    {
      label: text(`título en ${label}`, 300),
      url: z
        .string({ error: `La URL en «${label}» debe ser un texto.` })
        .trim()
        .max(2000, `La URL en «${label}» no puede superar 2000 caracteres.`)
        .refine(v => v === '' || isValidHttpUrl(v), 'La URL debe comenzar por http:// o https://.')
        .nullish()
    },
    { error: `Cada enlace de «${label}» debe ser un objeto con título y URL opcional.` }
  )
}

const moduleContentShape = {
  objective: optionalText('objetivo', 5000),
  importance: optionalText('importancia', 5000),
  evaluation: optionalText('evaluación', 2000),
  contents: textListField('contenidos', 100, 500),
  practical_activity: textListField('actividad práctica', 100, 1000),
  deliverable_evidence: textListField('evidencia entregable', 100, 1000),
  official_resources: z
    .array(learningLinkSchema('recursos oficiales'), {
      error: 'El campo «recursos oficiales» debe ser una lista de recursos.'
    })
    .max(50, 'No puede contener más de 50 recursos oficiales.')
    .nullish(),
  support_videos: z
    .array(learningLinkSchema('recursos complementarios'), {
      error: 'El campo «recursos complementarios» debe ser una lista de recursos.'
    })
    .max(50, 'No puede contener más de 50 recursos complementarios.')
    .nullish()
}

function normalizeOptionalText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined
  return value ? value : null
}

function normalizeOptionalTextList(value: string[] | null | undefined): string[] | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  return value.filter(item => item.length > 0)
}

function normalizeOptionalLinks(
  value: Array<{ label: string; url?: string | null }> | null | undefined
): Array<{ label: string; url?: string }> | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  return value.map(item => (item.url ? { label: item.label, url: item.url } : { label: item.label }))
}

// `level: undefined` means "not sent"; `null` means "sent but empty".
function resolveLevel(level: string | null | undefined, ctx: z.core.$RefinementCtx<unknown>) {
  const normalized = level === undefined ? undefined : normalizeModuleLevel(level)
  if (level && !normalized) {
    ctx.issues.push({ code: 'custom', message: 'El nivel del módulo no es válido.', input: level, path: ['level'] })
  }
  return normalized
}

export const createModuleBodySchema = bodyObject({
  ...moduleShape,
  roadmap_id: positiveInt('roadmap_id')
}).transform((data, ctx) => {
  const level = resolveLevel(data.level, ctx)
  const durationWeeks = resolveCreateDurationWeeks(data, ctx)
  if (ctx.issues.length > 0) return z.NEVER
  return {
    title: data.title,
    roadmap_id: data.roadmap_id,
    level: level ?? null,
    duration: data.duration,
    durationWeeks
  }
})

export const updateModuleBodySchema = bodyObject({
  ...moduleShape,
  ...moduleContentShape
}).transform((data, ctx) => {
  const level = resolveLevel(data.level, ctx)
  const durationWeeks = resolveUpdateDurationWeeks(data, ctx)
  if (ctx.issues.length > 0) return z.NEVER
  return {
    title: data.title,
    level,
    duration: data.duration,
    durationWeeks,
    objective: normalizeOptionalText(data.objective),
    importance: normalizeOptionalText(data.importance),
    evaluation: normalizeOptionalText(data.evaluation),
    contents: normalizeOptionalTextList(data.contents),
    practical_activity: normalizeOptionalTextList(data.practical_activity),
    deliverable_evidence: normalizeOptionalTextList(data.deliverable_evidence),
    official_resources: normalizeOptionalLinks(data.official_resources),
    support_videos: normalizeOptionalLinks(data.support_videos)
  }
})

export type CreateModuleBody = z.infer<typeof createModuleBodySchema>
export type UpdateModuleBody = z.infer<typeof updateModuleBodySchema>

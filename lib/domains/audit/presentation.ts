import type { AuditLogEntryContract } from '../../contracts'

export type AuditTone = 'positive' | 'info' | 'warning' | 'danger' | 'neutral'

export type AuditDetailField = {
  label: string
  value: string
}

export type AuditEventPresentation = {
  title: string
  tone: AuditTone
  entityBadge: string
  actorLabel: string
  entityRef: string
  entityHref: string | null
  summary: string | null
  fields: AuditDetailField[]
  plainDetails: string | null
  rawJson: string | null
  formattedDate: string
  exactDate: string
  searchableText: string
}

export const ENTITY_LABELS: Record<string, string> = {
  user: 'Usuarios',
  roadmap: 'Roadmaps',
  module: 'Módulos',
  lesson: 'Lecciones',
  evidence: 'Evidencias'
}

export const ENTITY_SINGULAR_LABELS: Record<string, string> = {
  user: 'Usuario',
  roadmap: 'Roadmap',
  module: 'Módulo',
  lesson: 'Lección',
  evidence: 'Evidencia'
}

export const ACTION_LABELS: Record<string, string> = {
  'auth.setup_admin': 'Setup admin inicial',
  'user.create': 'Usuario creado',
  'user.activate': 'Usuario reactivado',
  'user.deactivate': 'Usuario desactivado',
  'user.reset_password': 'Contraseña reseteada',
  'user.update_roadmap_access': 'Acceso a roadmaps actualizado',
  'roadmap.create': 'Roadmap creado',
  'roadmap.update': 'Roadmap editado',
  'roadmap.delete': 'Roadmap eliminado',
  'roadmap.import_create': 'Roadmap importado (nuevo)',
  'roadmap.import_update': 'Roadmap importado (actualizado)',
  'module.create': 'Módulo creado',
  'module.update': 'Módulo editado',
  'module.delete': 'Módulo eliminado',
  'lesson.create': 'Lección creada',
  'lesson.update': 'Lección editada',
  'lesson.delete': 'Lección eliminada',
  'evidence.review': 'Evidencia revisada'
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  user: 'Alumno'
}

const LEVEL_LABELS: Record<string, string> = {
  beginner: 'Inicial',
  intermediate: 'Intermedio',
  advanced: 'Avanzado'
}

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pendiente: 'Pendiente',
  aprobado: 'Aprobado',
  requiere_cambios: 'Requiere cambios'
}

const FIELD_LABELS: Record<string, string> = {
  email: 'Correo',
  role: 'Rol',
  can_view_all_roadmaps: 'Acceso a roadmaps',
  roadmap_ids: 'Roadmaps asignados',
  title: 'Título',
  category: 'Categoría',
  topics: 'Temas',
  level: 'Nivel',
  roadmap_id: 'Roadmap',
  module_id: 'Módulo',
  user_id: 'Alumno',
  modules: 'Módulos totales',
  created_modules: 'Módulos creados',
  updated_modules: 'Módulos actualizados',
  completed: 'Completada',
  previous_review_status: 'Estado anterior',
  review_status: 'Veredicto',
  admin_comment: 'Comentario'
}

const FIELD_ORDER = Object.keys(FIELD_LABELS)

type JsonRecord = Record<string, unknown>

export function entityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType] || (entityType ? entityType.charAt(0).toUpperCase() + entityType.slice(1) : 'Otro')
}

export function entitySingularLabel(entityType: string): string {
  return (
    ENTITY_SINGULAR_LABELS[entityType] ||
    (entityType ? entityType.charAt(0).toUpperCase() + entityType.slice(1) : 'Otro')
  )
}

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] || action.replace(/[._]/g, ' ')
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function translateRole(value: unknown): string | null {
  const str = asString(value)
  return str ? ROLE_LABELS[str] || str : null
}

function translateLevel(value: unknown): string | null {
  const str = asString(value)
  return str ? LEVEL_LABELS[str] || str : null
}

function translateReviewStatus(value: unknown, fallbackForNull?: string): string | null {
  if (value === null) return fallbackForNull ?? null
  const str = asString(value)
  return str ? REVIEW_STATUS_LABELS[str] || str : null
}

function parseDetailsPayload(details: string | null | undefined): {
  record: JsonRecord | null
  plainDetails: string | null
  rawJson: string | null
} {
  if (!details) return { record: null, plainDetails: null, rawJson: null }
  const trimmed = details.trim()
  if (!trimmed) return { record: null, plainDetails: null, rawJson: null }

  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return {
        record: parsed as JsonRecord,
        plainDetails: null,
        rawJson: JSON.stringify(parsed, null, 2)
      }
    }
    return {
      record: null,
      plainDetails: String(parsed),
      rawJson: JSON.stringify(parsed, null, 2)
    }
  } catch {
    return { record: null, plainDetails: details, rawJson: null }
  }
}

function resolveTone(action: string, record: JsonRecord | null): AuditTone {
  if (action === 'evidence.review') {
    const status = asString(record?.review_status)
    if (status === 'aprobado') return 'positive'
    if (status === 'requiere_cambios') return 'warning'
    return 'info'
  }
  if (action.endsWith('.delete') || action === 'user.deactivate') return 'danger'
  if (action === 'user.reset_password') return 'warning'
  if (
    action.endsWith('.create') ||
    action.endsWith('.import_create') ||
    action === 'user.activate' ||
    action === 'auth.setup_admin'
  ) {
    return 'positive'
  }
  if (
    action.endsWith('.update') ||
    action.endsWith('.import_update') ||
    action === 'user.update_roadmap_access'
  ) {
    return 'info'
  }
  return 'neutral'
}

function resolveEntityHref(entityType: string, entityId: string | null, action: string): string | null {
  if (!entityId || action.endsWith('.delete')) return null
  if (entityType === 'roadmap') return `/roadmaps/${entityId}`
  if (entityType === 'module') return `/modules/${entityId}`
  return null
}

function buildSummary(action: string, record: JsonRecord | null): string | null {
  const email = asString(record?.email)
  const title = asString(record?.title)

  const builders: Record<string, () => string | null> = {
    'auth.setup_admin': () =>
      email ? `Se creó la cuenta administradora inicial (${email}).` : 'Se completó el setup inicial del administrador.',
    'user.create': () => {
      const role = translateRole(record?.role)
      if (email && role) return `Se dio de alta a ${email} con rol ${role}.`
      if (email) return `Se dio de alta la cuenta de ${email}.`
      return null
    },
    'user.activate': () =>
      email ? `Se reactivó la cuenta de ${email}.` : 'Se reactivó la cuenta de usuario.',
    'user.deactivate': () =>
      email ? `Se desactivó la cuenta de ${email} y se cerraron sus sesiones.` : 'Se desactivó la cuenta de usuario.',
    'user.reset_password': () =>
      email ? `Se restableció la contraseña de ${email} y se cerraron sus sesiones.` : 'Se restableció la contraseña del usuario.',
    'user.update_roadmap_access': () => {
      const target = email || 'el usuario'
      if (record?.can_view_all_roadmaps === true) {
        return `Se concedió acceso a todos los roadmaps para ${target}.`
      }
      if (record?.can_view_all_roadmaps === false) {
        const ids = Array.isArray(record.roadmap_ids) ? record.roadmap_ids : []
        return ids.length > 0
          ? `Se restringió el acceso de ${target} a ${ids.length} ${ids.length === 1 ? 'roadmap' : 'roadmaps'}.`
          : `Se retiró el acceso a roadmaps específicos de ${target}.`
      }
      return `Se actualizó el acceso a roadmaps de ${target}.`
    },
    'roadmap.create': () => (title ? `Se creó el roadmap «${title}».` : 'Se creó un nuevo roadmap.'),
    'roadmap.update': () => (title ? `Se editó el roadmap «${title}».` : 'Se editó el roadmap.'),
    'roadmap.delete': () => (title ? `Se eliminó el roadmap «${title}».` : 'Se eliminó el roadmap.'),
    'roadmap.import_create': () => {
      const count = asNumber(record?.created_modules) ?? asNumber(record?.modules)
      if (title && count !== null) return `Se importó el nuevo roadmap «${title}» con ${count} módulos.`
      return title ? `Se importó el nuevo roadmap «${title}».` : 'Se importó un nuevo roadmap.'
    },
    'roadmap.import_update': () => {
      const created = asNumber(record?.created_modules)
      const updated = asNumber(record?.updated_modules)
      if (title && created !== null && updated !== null) {
        return `Se actualizó por JSON el roadmap «${title}» (${created} módulos creados, ${updated} actualizados).`
      }
      return title ? `Se actualizó por JSON el roadmap «${title}».` : 'Se actualizó un roadmap por JSON.'
    },
    'module.create': () => (title ? `Se añadió el módulo «${title}».` : 'Se añadió un nuevo módulo.'),
    'module.update': () => (title ? `Se actualizó el módulo «${title}».` : 'Se actualizó el módulo.'),
    'module.delete': () => (title ? `Se eliminó el módulo «${title}».` : 'Se eliminó el módulo.'),
    'lesson.create': () => (title ? `Se añadió la lección «${title}».` : 'Se añadió una nueva lección.'),
    'lesson.update': () => {
      if (title && typeof record?.completed === 'boolean') {
        return `Se editó la lección «${title}» (${record.completed ? 'marcada como completada' : 'marcada como pendiente'}).`
      }
      return title ? `Se editó la lección «${title}».` : 'Se editó la lección.'
    },
    'lesson.delete': () => (title ? `Se eliminó la lección «${title}».` : 'Se eliminó la lección.'),
    'evidence.review': () => {
      const verdict = translateReviewStatus(record?.review_status)
      const userId = record?.user_id
      const moduleId = record?.module_id
      const target =
        userId !== undefined && userId !== null && moduleId !== undefined && moduleId !== null
          ? ` del alumno #${userId} en el módulo #${moduleId}`
          : ''
      return verdict
        ? `Revisión marcada como «${verdict}»${target}.`
        : `Se revisó la entrega${target}.`
    }
  }

  return builders[action]?.() ?? null
}

function formatFieldValue(key: string, value: unknown, action: string, record: JsonRecord): string | null {
  if (key === 'previous_review_status' && action === 'evidence.review') {
    return translateReviewStatus(value, 'Sin revisar')
  }
  if (value === null || value === undefined || value === '') return null

  if (key === 'role') return translateRole(value)
  if (key === 'level') return translateLevel(value)
  if (key === 'review_status' || key === 'previous_review_status') return translateReviewStatus(value)

  if (key === 'can_view_all_roadmaps' && typeof value === 'boolean') {
    return value ? 'Todos los roadmaps' : 'Solo seleccionados'
  }
  if (key === 'roadmap_ids' && Array.isArray(value)) {
    if (value.length === 0) {
      return record.can_view_all_roadmaps === false ? 'Ninguno' : null
    }
    return value.map(id => `#${String(id)}`).join(', ')
  }
  if (key === 'completed' && typeof value === 'boolean') {
    return value ? 'Sí' : 'No'
  }
  if (key === 'roadmap_id' || key === 'module_id' || key === 'user_id') {
    return `#${String(value)}`
  }
  if (key === 'topics' && Array.isArray(value)) {
    return value.length > 0 ? value.map(String).join(', ') : null
  }

  if (Array.isArray(value)) {
    return value.length > 0 ? value.map(String).join(', ') : null
  }
  if (typeof value === 'boolean') {
    return value ? 'Sí' : 'No'
  }
  if (typeof value === 'object') {
    return JSON.stringify(value)
  }
  return String(value)
}

function buildFields(action: string, record: JsonRecord | null): AuditDetailField[] {
  if (!record) return []

  const knownKeys = FIELD_ORDER.filter(key => key in record)
  const extraKeys = Object.keys(record).filter(key => !FIELD_ORDER.includes(key))
  const orderedKeys = [...knownKeys, ...extraKeys]

  const fields: AuditDetailField[] = []
  for (const key of orderedKeys) {
    const formatted = formatFieldValue(key, record[key], action, record)
    if (formatted === null) continue
    fields.push({
      label: FIELD_LABELS[key] || key.replace(/_/g, ' '),
      value: formatted
    })
  }
  return fields
}

export function formatAuditDate(value: string | Date): { formattedDate: string; exactDate: string } {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    const raw = String(value)
    return { formattedDate: raw, exactDate: raw }
  }

  const formattedDate = new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(parsed)

  const exactDate = new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'full',
    timeStyle: 'medium'
  }).format(parsed)

  return { formattedDate, exactDate }
}

export function getAuditEventPresentation(log: AuditLogEntryContract): AuditEventPresentation {
  const { record, plainDetails, rawJson } = parseDetailsPayload(log.details)
  const title = actionLabel(log.action)
  const tone = resolveTone(log.action, record)
  const entityBadge = entitySingularLabel(log.entity_type)
  const actorLabel = log.actor_email || 'Sistema'
  const entityId = log.entity_id ?? null
  const entityRef = `${entityBadge}${entityId ? ` #${entityId}` : ''}`
  const entityHref = resolveEntityHref(log.entity_type, entityId, log.action)
  const summary = buildSummary(log.action, record)
  const fields = buildFields(log.action, record)
  const { formattedDate, exactDate } = formatAuditDate(log.created_at)

  const searchableText = [
    title,
    entityBadge,
    actorLabel,
    entityRef,
    summary ?? '',
    plainDetails ?? '',
    ...fields.map(field => `${field.label} ${field.value}`)
  ]
    .filter(Boolean)
    .join(' ')

  return {
    title,
    tone,
    entityBadge,
    actorLabel,
    entityRef,
    entityHref,
    summary,
    fields,
    plainDetails,
    rawJson,
    formattedDate,
    exactDate,
    searchableText
  }
}

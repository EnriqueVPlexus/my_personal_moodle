import type { AuditLogEntryContract } from '../../contracts'

export type AuditTone = 'positive' | 'info' | 'warning' | 'danger' | 'neutral'

export type AuditDetailField = {
  label: string
  value: string
}

/**
 * Optional id -> display name maps so details read "Ana García" instead of "#4".
 * Unknown ids (e.g. deleted rows) fall back to "#id".
 */
export type AuditNameLookup = {
  users?: ReadonlyMap<number, string>
  roadmaps?: ReadonlyMap<number, string>
  courses?: ReadonlyMap<number, string>
}

const NO_NAMES: AuditNameLookup = {}

function nameOf(map: ReadonlyMap<number, string> | undefined, id: unknown): string {
  const name = map?.get(Number(id))
  return name ? name : `#${String(id)}`
}

function namesOf(map: ReadonlyMap<number, string> | undefined, ids: unknown[]): string {
  return ids.map(id => nameOf(map, id)).join(', ')
}

export type AuditEventPresentation = {
  title: string
  tone: AuditTone
  entityBadge: string
  actorLabel: string
  entityRef: string
  entityHref: string | null
  targetSummary: string
  summary: string | null
  fields: AuditDetailField[]
  extraFields: AuditDetailField[]
  plainDetails: string | null
  rawJson: string | null
  formattedDate: string
  formattedTime: string
  exactDate: string
  searchableText: string
}

export const ENTITY_LABELS: Record<string, string> = {
  user: 'Usuarios',
  roadmap: 'Roadmaps',
  module: 'Módulos',
  lesson: 'Lecciones',
  evidence: 'Evidencias',
  issue: 'Incidencias',
  course: 'Cursos de formación',
  group: 'Grupos',
  report: 'Reportes'
}

export const ENTITY_SINGULAR_LABELS: Record<string, string> = {
  user: 'Usuario',
  roadmap: 'Roadmap',
  module: 'Módulo',
  lesson: 'Lección',
  evidence: 'Evidencia',
  issue: 'Incidencia',
  course: 'Curso',
  group: 'Grupo',
  report: 'Reporte'
}

export const ACTION_LABELS: Record<string, string> = {
  'auth.setup_admin': 'Setup admin inicial',
  'user.create': 'Usuario creado',
  'user.activate': 'Usuario reactivado',
  'user.deactivate': 'Usuario desactivado',
  'user.reset_password': 'Contraseña reseteada',
  'user.update_role': 'Rol actualizado',
  'user.update_roadmap_access': 'Acceso a roadmaps actualizado',
  'mentor.update_roadmaps': 'Roadmaps de mentor actualizados',
  'mentor.update_students': 'Alumnos de mentor actualizados',
  'roadmap.create': 'Roadmap creado',
  'roadmap.update': 'Roadmap editado',
  'roadmap.delete': 'Roadmap eliminado',
  'roadmap.seed_added': 'Roadmap incluido añadido al catálogo',
  'roadmap.import_create': 'Roadmap importado (nuevo)',
  'roadmap.import_update': 'Roadmap importado (actualizado)',
  'module.create': 'Módulo creado',
  'module.update': 'Módulo editado',
  'module.update_quiz': 'Quiz del módulo editado',
  'module.delete': 'Módulo eliminado',
  'lesson.create': 'Lección creada',
  'lesson.update': 'Lección editada',
  'lesson.delete': 'Lección eliminada',
  'lesson.content_update': 'Material de estudio editado',
  'evidence.review': 'Evidencia revisada',
  'issue.create': 'Incidencia reportada',
  'issue.update': 'Incidencia actualizada',
  'course.import': 'Curso SCORM importado',
  'course.update': 'Curso SCORM actualizado',
  'course.delete': 'Curso SCORM eliminado',
  'group.create': 'Grupo creado',
  'group.update': 'Grupo actualizado',
  'group.delete': 'Grupo eliminado',
  'report.export': 'Reporte exportado'
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  mentor: 'Mentor',
  user: 'Alumno'
}

const LEVEL_LABELS: Record<string, string> = {
  beginner: 'Inicial',
  intermediate: 'Intermedio',
  advanced: 'Avanzado',
  capstone: 'Proyecto final'
}

const REVIEW_STATUS_LABELS: Record<string, string> = {
  pendiente: 'Pendiente',
  aprobado: 'Aprobado',
  requiere_cambios: 'Requiere cambios'
}

const FIELD_LABELS: Record<string, string> = {
  email: 'Correo',
  role: 'Rol',
  previous_role: 'Rol anterior',
  can_view_all_roadmaps: 'Acceso a roadmaps',
  roadmap_ids: 'Roadmaps asignados',
  roadmap_access: 'Acceso a roadmaps (vigencia)',
  roadmap_assignments: 'Roadmaps del grupo (vigencia)',
  student_ids: 'Alumnos asignados',
  converted_groups_to_admin: 'Subgrupos convertidos en grupos admin',
  released_subgroup_memberships: 'Alumnos sacados de subgrupos de mentor',
  released_subgroup_roadmaps: 'Roadmaps retirados de subgrupos de mentor',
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
  change: 'Cambio',
  chars_before: 'Caracteres antes',
  chars_after: 'Caracteres después',
  chars: 'Caracteres',
  description_changed: 'Descripción modificada',
  lessons_content_added: 'Lecciones con material añadido',
  lessons_content_modified: 'Lecciones con material modificado',
  questions_count: 'Preguntas',
  pass_percentage: 'Aprobado mínimo (%)',
  max_attempts: 'Máximo de intentos',
  cooldown_minutes: 'Espera entre intentos (min)',
  cleared_open_sessions: 'Sesiones abiertas reiniciadas',
  previous_review_status: 'Estado anterior',
  review_status: 'Veredicto',
  admin_comment: 'Comentario',
  page_path: 'Página',
  previous_status: 'Estado anterior',
  status: 'Estado',
  admin_note: 'Nota',
  scorm_version: 'Versión SCORM',
  visibility: 'Visibilidad',
  is_mandatory: 'Obligatorio',
  is_published: 'Publicado',
  assigned_user_ids: 'Usuarios asignados',
  assigned_user_access: 'Usuarios asignados (vigencia)',
  course_assignments: 'Cursos SCORM del grupo (vigencia)',
  starts_at: 'Disponible desde',
  expires_at: 'Caduca el',
  name: 'Nombre',
  scope: 'Tipo de grupo',
  member_ids: 'Alumnos',
  mentor_ids: 'Mentores',
  course_ids: 'Cursos SCORM',
  report_type: 'Tipo de reporte',
  format: 'Formato',
  total_rows: 'Registros exportados',
  filename: 'Archivo'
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
  if (action === 'lesson.content_update') return record?.change === 'removed' ? 'warning' : 'info'
  if (action === 'report.export') return 'info'
  if (action === 'user.reset_password') return 'warning'
  if (
    action.endsWith('.create') ||
    action.endsWith('.import_create') ||
    action === 'user.activate' ||
    action === 'auth.setup_admin' ||
    action === 'course.import'
  ) {
    return 'positive'
  }
  if (
    action.endsWith('.update') ||
    action.endsWith('.import_update') ||
    action === 'user.update_roadmap_access' ||
    action === 'user.update_role' ||
    action === 'mentor.update_roadmaps' ||
    action === 'mentor.update_students'
  ) {
    return 'info'
  }
  return 'neutral'
}

function resolveEntityHref(entityType: string, entityId: string | null, action: string): string | null {
  if (!entityId || action.endsWith('.delete')) return null
  if (entityType === 'roadmap') return `/roadmaps/${entityId}`
  if (entityType === 'module') return `/modules/${entityId}`
  if (entityType === 'course') return `/courses/${entityId}`
  if (entityType === 'group') return `/admin/groups?group=${entityId}`
  return null
}

function buildSummary(action: string, record: JsonRecord | null): string | null {
  const email = asString(record?.email)
  const title = asString(record?.title)
  const name = asString(record?.name)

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
    'user.update_role': () => {
      const target = email || 'el usuario'
      const prevRole = translateRole(record?.previous_role)
      const nextRole = translateRole(record?.role)
      if (prevRole && nextRole) {
        return `Se cambió el rol de ${target} de ${prevRole} a ${nextRole} y se cerraron sus sesiones.`
      }
      return nextRole
        ? `Se actualizó el rol de ${target} a ${nextRole}.`
        : `Se actualizó el rol de ${target}.`
    },
    'mentor.update_roadmaps': () => {
      const target = email || 'el mentor'
      const ids = Array.isArray(record?.roadmap_ids) ? record.roadmap_ids : []
      return ids.length > 0
        ? `Se asignaron ${ids.length} ${ids.length === 1 ? 'roadmap' : 'roadmaps'} al mentor ${target}.`
        : `Se retiraron los roadmaps asignados al mentor ${target}.`
    },
    'mentor.update_students': () => {
      const target = email || 'el mentor'
      const ids = Array.isArray(record?.student_ids) ? record.student_ids : []
      return ids.length > 0
        ? `Se asignaron ${ids.length} ${ids.length === 1 ? 'alumno' : 'alumnos'} al mentor ${target}.`
        : `Se retiraron los alumnos asignados al mentor ${target}.`
    },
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
    'roadmap.seed_added': () => (title ? `Se añadió al catálogo el roadmap incluido «${title}».` : 'Se añadió un roadmap incluido al catálogo.'),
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
    'lesson.content_update': () => {
      const verb =
        record?.change === 'added' ? 'añadió' : record?.change === 'removed' ? 'eliminó' : 'modificó'
      const before = asNumber(record?.chars_before)
      const after = asNumber(record?.chars_after)
      const counts = before !== null && after !== null ? ` (${before} → ${after} caracteres)` : ''
      const lesson = title ? `la lección «${title}»` : 'una lección'
      return `Se ${verb} el material de estudio de ${lesson}${counts}.`
    },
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
    },
    'course.import': () => {
      const version = asString(record?.scorm_version)
      if (title && version) return `Se importó el curso «${title}» (SCORM ${version}).`
      return title ? `Se importó el curso «${title}».` : 'Se importó un nuevo curso SCORM.'
    },
    'course.update': () => (title ? `Se actualizó la configuración del curso «${title}».` : 'Se actualizó un curso SCORM.'),
    'course.delete': () => (title ? `Se eliminó el curso SCORM «${title}».` : 'Se eliminó un curso SCORM.'),
    'group.create': () => (name ? `Se creó el grupo «${name}».` : 'Se creó un nuevo grupo.'),
    'group.update': () => (name ? `Se actualizó el grupo «${name}».` : 'Se actualizó un grupo.'),
    'group.delete': () => (name ? `Se eliminó el grupo «${name}».` : 'Se eliminó un grupo.'),
    'report.export': () => {
      const reportType = asString(record?.report_type)
      const fmt = asString(record?.format)?.toUpperCase()
      const total = asNumber(record?.total_rows)
      const label = reportType || 'reporte'
      const countText = total !== null ? ` (${total} ${total === 1 ? 'registro' : 'registros'})` : ''
      return `Se exportó el reporte «${label}»${fmt ? ` en formato ${fmt}` : ''}${countText}.`
    }
  }

  return builders[action]?.() ?? null
}

function buildTargetSummary(
  action: string,
  record: JsonRecord | null,
  entityRef: string,
  plainDetails: string | null,
  fields: AuditDetailField[],
  names: AuditNameLookup = NO_NAMES
): string {
  const email = asString(record?.email)
  const title = asString(record?.title)

  const builders: Record<string, () => string> = {
    'auth.setup_admin': () => email || entityRef,
    'user.create': () => [email, translateRole(record?.role)].filter(Boolean).join(' · ') || entityRef,
    'user.activate': () => email || entityRef,
    'user.deactivate': () => email || entityRef,
    'user.reset_password': () => email || entityRef,
    'user.update_role': () => {
      const prevRole = translateRole(record?.previous_role)
      const nextRole = translateRole(record?.role)
      const roleText = prevRole && nextRole ? `${prevRole} → ${nextRole}` : nextRole
      return [email, roleText].filter(Boolean).join(' · ') || entityRef
    },
    'mentor.update_roadmaps': () => {
      const ids = Array.isArray(record?.roadmap_ids) ? record.roadmap_ids : []
      const countText = ids.length > 0 ? `${ids.length} ${ids.length === 1 ? 'roadmap' : 'roadmaps'}` : 'Sin roadmaps'
      return [email, countText].filter(Boolean).join(' · ') || entityRef
    },
    'mentor.update_students': () => {
      const ids = Array.isArray(record?.student_ids) ? record.student_ids : []
      const countText = ids.length > 0 ? `${ids.length} ${ids.length === 1 ? 'alumno' : 'alumnos'}` : 'Sin alumnos'
      return [email, countText].filter(Boolean).join(' · ') || entityRef
    },
    'user.update_roadmap_access': () => {
      if (record?.can_view_all_roadmaps === true) {
        return [email, 'Todos los roadmaps'].filter(Boolean).join(' · ') || entityRef
      }
      if (record?.can_view_all_roadmaps === false) {
        const ids = Array.isArray(record.roadmap_ids) ? record.roadmap_ids : []
        const accessText =
          ids.length > 0 ? `${ids.length} ${ids.length === 1 ? 'roadmap' : 'roadmaps'}` : 'Sin roadmaps'
        return [email, accessText].filter(Boolean).join(' · ') || entityRef
      }
      return email || entityRef
    },
    'roadmap.create': () => [title, asString(record?.category)].filter(Boolean).join(' · ') || entityRef,
    'roadmap.update': () => [title, asString(record?.category)].filter(Boolean).join(' · ') || entityRef,
    'roadmap.delete': () => title || entityRef,
    'roadmap.seed_added': () => title || entityRef,
    'roadmap.import_create': () => {
      const count = asNumber(record?.created_modules) ?? asNumber(record?.modules)
      return [title, count !== null ? `${count} módulos` : null].filter(Boolean).join(' · ') || entityRef
    },
    'roadmap.import_update': () => {
      const created = asNumber(record?.created_modules)
      const updated = asNumber(record?.updated_modules)
      const counts = created !== null && updated !== null ? `+${created} / ${updated} act.` : null
      return [title, counts].filter(Boolean).join(' · ') || entityRef
    },
    'module.create': () => [title, translateLevel(record?.level)].filter(Boolean).join(' · ') || entityRef,
    'module.update': () => [title, translateLevel(record?.level)].filter(Boolean).join(' · ') || entityRef,
    'module.delete': () => title || entityRef,
    'lesson.create': () => title || entityRef,
    'lesson.update': () => {
      const statusText =
        typeof record?.completed === 'boolean'
          ? record.completed
            ? 'Completada'
            : 'Pendiente'
          : null
      return [title, statusText].filter(Boolean).join(' · ') || entityRef
    },
    'lesson.delete': () => title || entityRef,
    'lesson.content_update': () => {
      const change =
        record?.change === 'added' ? 'Añadido' : record?.change === 'removed' ? 'Eliminado' : 'Modificado'
      return [title, change].filter(Boolean).join(' · ') || entityRef
    },
    'evidence.review': () => {
      const verdict = translateReviewStatus(record?.review_status)
      const userId = record?.user_id
      const moduleId = record?.module_id
      return (
        [
          verdict,
          userId !== undefined && userId !== null ? `Alumno ${nameOf(names.users, userId)}` : null,
          moduleId !== undefined && moduleId !== null ? `Módulo #${moduleId}` : null
        ]
          .filter(Boolean)
          .join(' · ') || entityRef
      )
    },
    'group.create': () => {
      const groupName = asString(record?.name)
      const members = Array.isArray(record?.member_ids) ? record.member_ids.length : null
      const roadmaps = Array.isArray(record?.roadmap_assignments)
        ? record.roadmap_assignments.length
        : Array.isArray(record?.roadmap_ids)
          ? record.roadmap_ids.length
          : null
      const membersText = members !== null ? `${members} ${members === 1 ? 'alumno' : 'alumnos'}` : null
      const roadmapsText = roadmaps !== null ? `${roadmaps} ${roadmaps === 1 ? 'roadmap' : 'roadmaps'}` : null
      return [groupName, membersText, roadmapsText].filter(Boolean).join(' · ') || entityRef
    },
    'group.update': () => {
      const groupName = asString(record?.name)
      const members = Array.isArray(record?.member_ids) ? record.member_ids.length : null
      const roadmaps = Array.isArray(record?.roadmap_assignments)
        ? record.roadmap_assignments.length
        : Array.isArray(record?.roadmap_ids)
          ? record.roadmap_ids.length
          : null
      const membersText = members !== null ? `${members} ${members === 1 ? 'alumno' : 'alumnos'}` : null
      const roadmapsText = roadmaps !== null ? `${roadmaps} ${roadmaps === 1 ? 'roadmap' : 'roadmaps'}` : null
      return [groupName, membersText, roadmapsText].filter(Boolean).join(' · ') || entityRef
    },
    'group.delete': () => asString(record?.name) || entityRef,
    'report.export': () => {
      const reportType = asString(record?.report_type)
      const fmt = asString(record?.format)?.toUpperCase()
      const total = asNumber(record?.total_rows)
      const countText = total !== null ? `${total} ${total === 1 ? 'registro' : 'registros'}` : null
      return [reportType, fmt, countText].filter(Boolean).join(' · ') || entityRef
    }
  }

  if (builders[action]) return builders[action]()
  if (plainDetails) return plainDetails
  if (fields.length > 0) return fields.slice(0, 2).map(field => field.value).join(' · ')
  return entityRef
}

function formatAuditShortDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim())
  if (!match) return null
  return `${match[3]}/${match[2]}/${match[1]}`
}

function formatAuditWindowItem(item: unknown, names: AuditNameLookup): string {
  if (!item || typeof item !== 'object') return String(item)
  const obj = item as JsonRecord
  const title = nameOf(names.roadmaps, obj.roadmap_id)
  const start = formatAuditShortDate(obj.starts_at)
  const end = formatAuditShortDate(obj.expires_at)
  if (start && end) return `${title} (${start} – ${end})`
  if (start) return `${title} (desde ${start})`
  if (end) return `${title} (hasta ${end})`
  return `${title} (sin límite)`
}

function formatAuditScopedWindowItem(
  item: unknown,
  label: string
): string {
  if (!item || typeof item !== 'object') return String(item)
  const obj = item as JsonRecord
  const start = formatAuditShortDate(obj.starts_at)
  const end = formatAuditShortDate(obj.expires_at)
  if (start && end) return `${label} (${start} – ${end})`
  if (start) return `${label} (desde ${start})`
  if (end) return `${label} (hasta ${end})`
  return `${label} (sin límite)`
}

function formatFieldValue(
  key: string,
  value: unknown,
  action: string,
  record: JsonRecord,
  names: AuditNameLookup = NO_NAMES
): string | null {
  if (key === 'previous_review_status' && action === 'evidence.review') {
    return translateReviewStatus(value, 'Sin revisar')
  }
  if (value === null || value === undefined || value === '') return null
  // Full previous Markdown is kept in the stored entry for recovery; never rendered as a field.
  if (key === 'previous_content') return null
  if (key === 'change') {
    return value === 'added' ? 'Añadido' : value === 'removed' ? 'Eliminado' : value === 'modified' ? 'Modificado' : String(value)
  }

  if (key === 'role' || key === 'previous_role') return translateRole(value)
  if (key === 'level') return translateLevel(value)
  if (key === 'review_status' || key === 'previous_review_status') return translateReviewStatus(value)

  if (key === 'can_view_all_roadmaps' && typeof value === 'boolean') {
    return value ? 'Todos los roadmaps' : 'Solo seleccionados'
  }
  if (key === 'roadmap_ids' && Array.isArray(value)) {
    if (value.length === 0) {
      return record.can_view_all_roadmaps === false || action === 'mentor.update_roadmaps' ? 'Ninguno' : null
    }
    return namesOf(names.roadmaps, value)
  }
  if (key === 'student_ids' && Array.isArray(value)) {
    if (value.length === 0) return 'Ninguno'
    return namesOf(names.users, value)
  }
  if ((key === 'member_ids' || key === 'mentor_ids' || key === 'assigned_user_ids') && Array.isArray(value)) {
    return value.length > 0 ? namesOf(names.users, value) : null
  }
  if (key === 'course_ids' && Array.isArray(value)) {
    return value.length > 0 ? namesOf(names.courses, value) : null
  }
  if (key === 'converted_groups_to_admin' && Array.isArray(value)) {
    return value.map(item => {
      const group = item as JsonRecord
      const members = Array.isArray(group.member_ids) ? group.member_ids.length : 0
      return `«${String(group.name ?? '')}» (${members} ${members === 1 ? 'alumno' : 'alumnos'})`
    }).join('; ')
  }
  if (key === 'released_subgroup_memberships' && Array.isArray(value)) {
    return value.map(item => {
      const released = item as JsonRecord
      const roadmaps = Array.isArray(released.roadmap_ids) ? namesOf(names.roadmaps, released.roadmap_ids) : ''
      const outcome = released.access_preserved === true
        ? (roadmaps ? `conserva ${roadmaps} como acceso directo` : 'sin accesos que conservar')
        : (roadmaps ? `pierde ${roadmaps}` : 'sin accesos asociados')
      return `${nameOf(names.users, released.user_id)} de «${String(released.group_name ?? '')}» (${outcome})`
    }).join('; ')
  }
  if (key === 'released_subgroup_roadmaps' && Array.isArray(value)) {
    return value.map(item => {
      const released = item as JsonRecord
      const kept = Array.isArray(released.preserved_for_user_ids) ? released.preserved_for_user_ids.length : 0
      return `${nameOf(names.roadmaps, released.roadmap_id)} de «${String(released.group_name ?? '')}» (${kept} ${kept === 1 ? 'alumno lo conserva' : 'alumnos lo conservan'} como acceso directo)`
    }).join('; ')
  }
  if (key === 'completed' && typeof value === 'boolean') {
    return value ? 'Sí' : 'No'
  }
  if (key === 'roadmap_id') return nameOf(names.roadmaps, value)
  if (key === 'user_id') return nameOf(names.users, value)
  if (key === 'module_id') return `#${String(value)}`
  if (key === 'topics' && Array.isArray(value)) {
    return value.length > 0 ? value.map(String).join(', ') : null
  }

  if ((key === 'starts_at' || key === 'expires_at') && typeof value === 'string') {
    return formatAuditShortDate(value) ?? value
  }
  if ((key === 'roadmap_access' || key === 'roadmap_assignments') && Array.isArray(value)) {
    return value.length > 0
      ? value.map(item => formatAuditWindowItem(item, names)).join('; ')
      : 'Ninguno'
  }
  if (key === 'assigned_user_access' && Array.isArray(value)) {
    return value.length > 0
      ? value.map(item => {
        const obj = item as JsonRecord
        return formatAuditScopedWindowItem(item, nameOf(names.users, obj?.user_id))
      }).join('; ')
      : 'Ninguno'
  }
  if (key === 'course_assignments' && Array.isArray(value)) {
    return value.length > 0
      ? value.map(item => {
        const obj = item as JsonRecord
        return formatAuditScopedWindowItem(item, nameOf(names.courses, obj?.course_id))
      }).join('; ')
      : 'Ninguno'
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

const ROW_SHOWN_KEYS_BY_ACTION: Record<string, readonly string[]> = {
  'auth.setup_admin': ['email'],
  'user.create': ['email', 'role'],
  'user.activate': ['email'],
  'user.deactivate': ['email'],
  'user.reset_password': ['email'],
  'user.update_role': ['email', 'previous_role', 'role'],
  'user.update_roadmap_access': ['email', 'can_view_all_roadmaps'],
  'mentor.update_roadmaps': ['email'],
  'mentor.update_students': ['email'],
  'roadmap.create': ['title', 'category'],
  'roadmap.update': ['title', 'category'],
  'roadmap.delete': ['title'],
  'roadmap.seed_added': ['title'],
  'roadmap.import_create': ['title'],
  'roadmap.import_update': ['title'],
  'module.create': ['title', 'level'],
  'module.update': ['title', 'level'],
  'module.delete': ['title', 'level'],
  'lesson.create': ['title'],
  'lesson.update': ['title', 'completed'],
  'lesson.delete': ['title'],
  'lesson.content_update': ['title', 'change'],
  'evidence.review': ['review_status', 'user_id', 'module_id'],
  'group.create': ['name'],
  'group.update': ['name'],
  'group.delete': ['name']
}

function buildFields(
  action: string,
  record: JsonRecord | null,
  excludeKeys: ReadonlySet<string> = new Set(),
  names: AuditNameLookup = NO_NAMES
): AuditDetailField[] {
  if (!record) return []

  const knownKeys = FIELD_ORDER.filter(key => key in record)
  const extraKeys = Object.keys(record).filter(key => !FIELD_ORDER.includes(key))
  const orderedKeys = [...knownKeys, ...extraKeys]

  const fields: AuditDetailField[] = []
  for (const key of orderedKeys) {
    if (excludeKeys.has(key)) continue
    const formatted = formatFieldValue(key, record[key], action, record, names)
    if (formatted === null) continue
    fields.push({
      label: FIELD_LABELS[key] || key.replace(/_/g, ' '),
      value: formatted
    })
  }
  return fields
}

export function formatAuditDate(value: string | Date): {
  formattedDate: string
  formattedTime: string
  exactDate: string
} {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    const raw = String(value)
    return { formattedDate: raw, formattedTime: '', exactDate: raw }
  }

  const formattedDate = new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(parsed)

  const formattedTime = new Intl.DateTimeFormat('es-ES', {
    timeStyle: 'short'
  }).format(parsed)

  const exactDate = new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'full',
    timeStyle: 'medium'
  }).format(parsed)

  return { formattedDate, formattedTime, exactDate }
}

export function formatAuditDayHeading(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) return 'Fecha desconocida'

  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(year, month - 1, day)
  if (
    Number.isNaN(date.getTime()) ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return 'Fecha desconocida'
  }

  return new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium' }).format(date)
}

export function getAuditEventPresentation(
  log: AuditLogEntryContract,
  names: AuditNameLookup = NO_NAMES
): AuditEventPresentation {
  const { record, plainDetails, rawJson } = parseDetailsPayload(log.details)
  const title = actionLabel(log.action)
  const tone = resolveTone(log.action, record)
  const entityBadge = entitySingularLabel(log.entity_type)
  const actorLabel = log.actor_email || 'Sistema'
  const entityId = log.entity_id ?? null
  const entityRef = `${entityBadge}${entityId ? ` #${entityId}` : ''}`
  const entityHref = resolveEntityHref(log.entity_type, entityId, log.action)
  const summary = buildSummary(log.action, record)
  const fields = buildFields(log.action, record, new Set(), names)
  const extraFields = buildFields(log.action, record, new Set(ROW_SHOWN_KEYS_BY_ACTION[log.action] ?? []), names)
  const targetSummary = buildTargetSummary(log.action, record, entityRef, plainDetails, fields, names)
  const { formattedDate, formattedTime, exactDate } = formatAuditDate(log.created_at)

  const searchableText = [
    title,
    entityBadge,
    actorLabel,
    entityRef,
    targetSummary,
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
    targetSummary,
    summary,
    fields,
    extraFields,
    plainDetails,
    rawJson,
    formattedDate,
    formattedTime,
    exactDate,
    searchableText
  }
}

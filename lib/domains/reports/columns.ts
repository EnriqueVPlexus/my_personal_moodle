import {
  REPORT_COLUMN_GROUPS,
  type ReportColumnDefinition,
  type ReportColumnGroup,
  type ReportMetadataDescriptor,
  type ReportProgressStatus,
  type ReportType
} from './types'

export const REPORT_COLUMN_GROUP_LABELS: Record<ReportColumnGroup, string> = {
  identity: 'Identificación',
  groups_access: 'Grupos y acceso',
  progress: 'Progreso',
  activity_time: 'Actividad y tiempo',
  quizzes: 'Quizzes',
  evidences: 'Evidencias'
}

export const REPORT_PROGRESS_STATUS_LABELS: Record<ReportProgressStatus, string> = {
  not_started: 'No empezado',
  in_progress: 'En curso',
  inactive: 'Inactivo',
  completed: 'Completado',
  passed: 'Superado',
  failed: 'Suspenso'
}

export const REPORT_ROLE_LABELS: Record<string, string> = {
  admin: 'Administrador',
  mentor: 'Mentor',
  user: 'Alumno'
}

export const REPORT_REVIEW_STATUS_LABELS: Record<string, string> = {
  pendiente: 'Pendiente',
  aprobado: 'Aprobado',
  requiere_cambios: 'Requiere cambios'
}

export const REPORT_TYPE_DESCRIPTORS: ReportMetadataDescriptor[] = [
  {
    type: 'roadmap_progress',
    label: 'Progreso por roadmap',
    description: '1 fila por usuario × roadmap: no empezados, en curso, inactivos y completados.',
    availableColumnGroups: ['identity', 'groups_access', 'progress', 'activity_time', 'quizzes', 'evidences']
  },
  {
    type: 'user_summary',
    label: 'Resumen por usuario',
    description: 'Foto global de cada persona: roadmaps, SCORM, tiempo dedicado, quizzes y evidencias.',
    availableColumnGroups: ['identity', 'groups_access', 'progress', 'activity_time', 'quizzes', 'evidences']
  },
  {
    type: 'module_detail',
    label: 'Detalle por módulo',
    description: 'Granularidad usuario × módulo para detectar cuellos de botella, quizzes y evidencias.',
    availableColumnGroups: ['identity', 'groups_access', 'progress', 'activity_time', 'quizzes', 'evidences']
  },
  {
    type: 'course_compliance',
    label: 'Cumplimiento SCORM',
    description: 'Seguimiento de cursos de formación (Igualdad, Ciberseguridad, etc.) por usuario.',
    availableColumnGroups: ['identity', 'groups_access', 'progress', 'activity_time']
  },
  {
    type: 'group_summary',
    label: 'Resumen por grupo',
    description: 'Comparativa agregada entre grupos/cohortes: avance medio, finalización e inactividad.',
    availableColumnGroups: ['identity', 'groups_access', 'progress', 'activity_time']
  },
  {
    type: 'evaluations',
    label: 'Evaluaciones y evidencias',
    description: 'Histórico detallado de entregas de evidencias e intentos de quiz con estado y tiempos.',
    availableColumnGroups: ['identity', 'groups_access', 'quizzes', 'evidences', 'activity_time']
  }
]

const DESCRIPTORS_BY_TYPE = new Map<ReportType, ReportMetadataDescriptor>(
  REPORT_TYPE_DESCRIPTORS.map(descriptor => [descriptor.type, descriptor])
)

export function getReportDescriptor(type: ReportType): ReportMetadataDescriptor {
  return DESCRIPTORS_BY_TYPE.get(type) ?? REPORT_TYPE_DESCRIPTORS[0]
}

const COLUMNS_BY_TYPE: Record<ReportType, ReportColumnDefinition[]> = {
  roadmap_progress: [
    { key: 'user_name', label: 'Usuario', group: 'identity', type: 'string' },
    { key: 'user_email', label: 'Email', group: 'identity', type: 'string' },
    { key: 'user_role', label: 'Rol', group: 'identity', type: 'string' },
    { key: 'account_status', label: 'Estado cuenta', group: 'identity', type: 'string' },
    { key: 'roadmap_title', label: 'Roadmap', group: 'identity', type: 'string' },

    { key: 'groups', label: 'Grupos', group: 'groups_access', type: 'string' },
    { key: 'mentors', label: 'Mentores', group: 'groups_access', type: 'string' },
    { key: 'access_origin', label: 'Origen acceso', group: 'groups_access', type: 'string' },

    { key: 'status_label', label: 'Estado progreso', group: 'progress', type: 'string' },
    { key: 'progress_percent', label: 'Progreso (%)', group: 'progress', type: 'percent' },
    { key: 'completed_lessons', label: 'Lecciones completadas', group: 'progress', type: 'number' },
    { key: 'total_lessons', label: 'Total lecciones', group: 'progress', type: 'number' },
    { key: 'current_module', label: 'Módulo actual', group: 'progress', type: 'string' },
    { key: 'current_lesson', label: 'Lección actual', group: 'progress', type: 'string' },

    { key: 'time_spent_minutes', label: 'Tiempo estudio (min)', group: 'activity_time', type: 'number' },
    { key: 'started_at', label: 'Fecha inicio', group: 'activity_time', type: 'date' },
    { key: 'last_activity_at', label: 'Última actividad', group: 'activity_time', type: 'date' },
    { key: 'completed_at', label: 'Fecha finalización', group: 'activity_time', type: 'date' },
    { key: 'inactivity_days', label: 'Días inactividad', group: 'activity_time', type: 'number' },

    { key: 'quiz_attempts_count', label: 'Intentos quiz', group: 'quizzes', type: 'number' },
    { key: 'quiz_avg_percent', label: 'Nota media quiz (%)', group: 'quizzes', type: 'percent' },

    { key: 'evidences_approved', label: 'Evidencias aprobadas', group: 'evidences', type: 'number' },
    { key: 'evidences_pending', label: 'Evidencias pendientes', group: 'evidences', type: 'number' },
    { key: 'evidences_changes_requested', label: 'Evidencias con cambios', group: 'evidences', type: 'number' },
    { key: 'evidences_total', label: 'Total evidencias', group: 'evidences', type: 'number' }
  ],

  user_summary: [
    { key: 'user_name', label: 'Usuario', group: 'identity', type: 'string' },
    { key: 'user_email', label: 'Email', group: 'identity', type: 'string' },
    { key: 'user_role', label: 'Rol', group: 'identity', type: 'string' },
    { key: 'account_status', label: 'Estado cuenta', group: 'identity', type: 'string' },
    { key: 'created_at', label: 'Fecha alta', group: 'identity', type: 'date' },

    { key: 'groups', label: 'Grupos', group: 'groups_access', type: 'string' },
    { key: 'mentors', label: 'Mentores', group: 'groups_access', type: 'string' },
    { key: 'roadmaps_assigned', label: 'Roadmaps asignados', group: 'groups_access', type: 'number' },

    { key: 'roadmaps_not_started', label: 'Roadmaps sin empezar', group: 'progress', type: 'number' },
    { key: 'roadmaps_in_progress', label: 'Roadmaps en curso', group: 'progress', type: 'number' },
    { key: 'roadmaps_inactive', label: 'Roadmaps inactivos', group: 'progress', type: 'number' },
    { key: 'roadmaps_completed', label: 'Roadmaps completados', group: 'progress', type: 'number' },
    { key: 'avg_roadmap_progress_percent', label: 'Progreso medio roadmaps (%)', group: 'progress', type: 'percent' },
    { key: 'courses_assigned', label: 'SCORM asignados', group: 'progress', type: 'number' },
    { key: 'courses_mandatory_pending', label: 'SCORM obligatorios pendientes', group: 'progress', type: 'number' },
    { key: 'courses_completed', label: 'SCORM superados/completados', group: 'progress', type: 'number' },

    { key: 'connected_minutes_30d', label: 'Tiempo conectado 30d (min)', group: 'activity_time', type: 'number' },
    { key: 'study_minutes_total', label: 'Tiempo estudio total (min)', group: 'activity_time', type: 'number' },
    { key: 'last_connected_at', label: 'Última conexión', group: 'activity_time', type: 'date' },
    { key: 'last_activity_at', label: 'Última actividad formativa', group: 'activity_time', type: 'date' },
    { key: 'inactivity_days', label: 'Días inactividad', group: 'activity_time', type: 'number' },

    { key: 'quiz_attempts_count', label: 'Intentos quiz', group: 'quizzes', type: 'number' },
    { key: 'quiz_avg_percent', label: 'Nota media quiz (%)', group: 'quizzes', type: 'percent' },

    { key: 'evidences_submitted', label: 'Evidencias entregadas', group: 'evidences', type: 'number' },
    { key: 'evidences_approved', label: 'Evidencias aprobadas', group: 'evidences', type: 'number' },
    { key: 'evidences_pending', label: 'Evidencias pendientes', group: 'evidences', type: 'number' }
  ],

  module_detail: [
    { key: 'roadmap_title', label: 'Roadmap', group: 'identity', type: 'string' },
    { key: 'module_position', label: 'Orden', group: 'identity', type: 'number' },
    { key: 'module_title', label: 'Módulo', group: 'identity', type: 'string' },
    { key: 'user_name', label: 'Usuario', group: 'identity', type: 'string' },
    { key: 'user_email', label: 'Email', group: 'identity', type: 'string' },

    { key: 'groups', label: 'Grupos', group: 'groups_access', type: 'string' },
    { key: 'access_origin', label: 'Origen acceso', group: 'groups_access', type: 'string' },

    { key: 'status_label', label: 'Estado módulo', group: 'progress', type: 'string' },
    { key: 'progress_percent', label: 'Progreso (%)', group: 'progress', type: 'percent' },
    { key: 'completed_lessons', label: 'Lecciones completadas', group: 'progress', type: 'number' },
    { key: 'total_lessons', label: 'Total lecciones', group: 'progress', type: 'number' },

    { key: 'time_spent_minutes', label: 'Tiempo estudio (min)', group: 'activity_time', type: 'number' },
    { key: 'last_activity_at', label: 'Última actividad', group: 'activity_time', type: 'date' },

    { key: 'quiz_attempts_count', label: 'Intentos quiz', group: 'quizzes', type: 'number' },
    { key: 'quiz_best_percent', label: 'Mejor nota quiz (%)', group: 'quizzes', type: 'percent' },
    { key: 'quiz_pass_percentage', label: 'Umbral aprobado (%)', group: 'quizzes', type: 'percent' },
    { key: 'quiz_passed', label: 'Quiz superado', group: 'quizzes', type: 'boolean' },

    { key: 'evidence_status', label: 'Estado evidencia', group: 'evidences', type: 'string' },
    { key: 'evidence_type', label: 'Tipo evidencia', group: 'evidences', type: 'string' },
    { key: 'evidence_reviewed_at', label: 'Fecha revisión evidencia', group: 'evidences', type: 'date' }
  ],

  course_compliance: [
    { key: 'course_title', label: 'Curso SCORM', group: 'identity', type: 'string' },
    { key: 'course_category', label: 'Categoría', group: 'identity', type: 'string' },
    { key: 'is_mandatory', label: 'Obligatorio', group: 'identity', type: 'boolean' },
    { key: 'scorm_version', label: 'Versión SCORM', group: 'identity', type: 'string' },
    { key: 'user_name', label: 'Usuario', group: 'identity', type: 'string' },
    { key: 'user_email', label: 'Email', group: 'identity', type: 'string' },
    { key: 'account_status', label: 'Estado cuenta', group: 'identity', type: 'string' },

    { key: 'groups', label: 'Grupos', group: 'groups_access', type: 'string' },
    { key: 'access_origin', label: 'Origen asignación', group: 'groups_access', type: 'string' },

    { key: 'status_label', label: 'Estado', group: 'progress', type: 'string' },
    { key: 'completion_percent', label: 'Avance (%)', group: 'progress', type: 'percent' },
    { key: 'score_raw', label: 'Puntuación', group: 'progress', type: 'number' },
    { key: 'score_max', label: 'Puntuación máx.', group: 'progress', type: 'number' },

    { key: 'time_spent_minutes', label: 'Tiempo dedicado (min)', group: 'activity_time', type: 'number' },
    { key: 'started_at', label: 'Fecha inicio', group: 'activity_time', type: 'date' },
    { key: 'last_accessed_at', label: 'Último acceso', group: 'activity_time', type: 'date' },
    { key: 'completed_at', label: 'Fecha finalización', group: 'activity_time', type: 'date' }
  ],

  group_summary: [
    { key: 'group_name', label: 'Grupo', group: 'identity', type: 'string' },
    { key: 'group_scope', label: 'Ámbito', group: 'identity', type: 'string' },
    { key: 'created_by', label: 'Creado por', group: 'identity', type: 'string' },
    { key: 'created_at', label: 'Fecha creación', group: 'identity', type: 'date' },

    { key: 'mentors', label: 'Mentores', group: 'groups_access', type: 'string' },
    { key: 'members_total', label: 'Miembros totales', group: 'groups_access', type: 'number' },
    { key: 'members_active', label: 'Miembros activos', group: 'groups_access', type: 'number' },
    { key: 'roadmaps_count', label: 'Roadmaps vinculados', group: 'groups_access', type: 'number' },
    { key: 'courses_count', label: 'SCORM vinculados', group: 'groups_access', type: 'number' },

    { key: 'avg_roadmap_progress_percent', label: 'Progreso medio roadmaps (%)', group: 'progress', type: 'percent' },
    { key: 'roadmaps_completed_count', label: 'Participaciones completadas', group: 'progress', type: 'number' },
    { key: 'roadmaps_in_progress_count', label: 'Participaciones en curso', group: 'progress', type: 'number' },
    { key: 'roadmaps_not_started_count', label: 'Participaciones sin empezar', group: 'progress', type: 'number' },
    { key: 'courses_completed_rate_percent', label: 'Tasa cumplimiento SCORM (%)', group: 'progress', type: 'percent' },

    { key: 'inactive_members_count', label: 'Miembros inactivos', group: 'activity_time', type: 'number' },
    { key: 'total_study_minutes', label: 'Tiempo estudio total (min)', group: 'activity_time', type: 'number' }
  ],

  evaluations: [
    { key: 'evaluation_kind', label: 'Tipo', group: 'identity', type: 'string' },
    { key: 'roadmap_title', label: 'Roadmap', group: 'identity', type: 'string' },
    { key: 'module_title', label: 'Módulo', group: 'identity', type: 'string' },
    { key: 'user_name', label: 'Usuario', group: 'identity', type: 'string' },
    { key: 'user_email', label: 'Email', group: 'identity', type: 'string' },

    { key: 'groups', label: 'Grupos', group: 'groups_access', type: 'string' },

    { key: 'score', label: 'Puntuación', group: 'quizzes', type: 'number' },
    { key: 'max_score', label: 'Puntuación máx.', group: 'quizzes', type: 'number' },
    { key: 'score_percent', label: 'Nota (%)', group: 'quizzes', type: 'percent' },
    { key: 'pass_percentage', label: 'Umbral (%)', group: 'quizzes', type: 'percent' },
    { key: 'passed', label: 'Superado', group: 'quizzes', type: 'boolean' },

    { key: 'evidence_type', label: 'Tipo evidencia', group: 'evidences', type: 'string' },
    { key: 'review_status', label: 'Estado revisión', group: 'evidences', type: 'string' },
    { key: 'reviewer_name', label: 'Revisado por', group: 'evidences', type: 'string' },
    { key: 'admin_comment', label: 'Comentario revisor', group: 'evidences', type: 'string' },
    { key: 'url', label: 'Enlace / referencia', group: 'evidences', type: 'string' },

    { key: 'submitted_at', label: 'Fecha envío', group: 'activity_time', type: 'date' },
    { key: 'reviewed_at', label: 'Fecha revisión', group: 'activity_time', type: 'date' },
    { key: 'review_wait_days', label: 'Días en revisión', group: 'activity_time', type: 'number' }
  ]
}

export function resolveActiveColumnGroups(
  type: ReportType,
  selectedGroups?: ReportColumnGroup[]
): ReportColumnGroup[] {
  const descriptor = getReportDescriptor(type)
  const available = descriptor.availableColumnGroups
  if (!selectedGroups || selectedGroups.length === 0) {
    return [...available]
  }
  const allowedSet = new Set<ReportColumnGroup>(available)
  const selected = REPORT_COLUMN_GROUPS.filter(group => allowedSet.has(group) && selectedGroups.includes(group))
  return selected.length > 0 ? selected : ['identity']
}

export function getReportColumns(
  type: ReportType,
  selectedGroups?: ReportColumnGroup[]
): { activeGroups: ReportColumnGroup[]; columns: ReportColumnDefinition[] } {
  const activeGroups = resolveActiveColumnGroups(type, selectedGroups)
  const activeSet = new Set<ReportColumnGroup>(activeGroups)
  const columns = COLUMNS_BY_TYPE[type].filter(column => activeSet.has(column.group))
  return { activeGroups, columns }
}

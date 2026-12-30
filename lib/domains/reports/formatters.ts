import {
  REPORT_PROGRESS_STATUS_LABELS,
  REPORT_ROLE_LABELS,
  getReportDescriptor
} from './columns'
import type {
  ReportCellValue,
  ReportColumnCellType,
  ReportFormat,
  ReportResult,
  ReportType
} from './types'
import {
  buildXlsxBuffer,
  neutralizeSpreadsheetFormula,
  type XlsxCell,
  type XlsxSheetSpec
} from './xlsxWriter'

const FILENAME_SLUGS: Record<ReportType, string> = {
  roadmap_progress: 'progreso-roadmaps',
  user_summary: 'resumen-usuarios',
  module_detail: 'detalle-modulos',
  course_compliance: 'cumplimiento-scorm',
  group_summary: 'resumen-grupos',
  evaluations: 'evaluaciones-evidencias'
}

const FILTER_LABELS: Record<string, string> = {
  roadmapIds: 'Roadmaps (IDs)',
  courseIds: 'Cursos SCORM (IDs)',
  groupIds: 'Grupos (IDs)',
  userIds: 'Usuarios (IDs)',
  mentorIds: 'Mentores (IDs)',
  statuses: 'Estados',
  roles: 'Roles',
  accountStatus: 'Estado de cuenta',
  mandatoryOnly: 'Solo obligatorios',
  evaluationKind: 'Tipo de evaluación',
  inactivityDays: 'Umbral de inactividad (días)',
  minProgress: 'Progreso mínimo (%)',
  maxProgress: 'Progreso máximo (%)',
  dateFrom: 'Desde',
  dateTo: 'Hasta',
  search: 'Búsqueda'
}

function formatDateForExport(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'short',
    timeStyle: 'short'
  }).format(date)
}

function formatFilterValue(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (Array.isArray(value)) {
    if (value.length === 0) return ''
    if (key === 'statuses') {
      return value
        .map(item => REPORT_PROGRESS_STATUS_LABELS[item as keyof typeof REPORT_PROGRESS_STATUS_LABELS] ?? String(item))
        .join(', ')
    }
    if (key === 'roles') {
      return value.map(item => REPORT_ROLE_LABELS[String(item)] ?? String(item)).join(', ')
    }
    return value.map(String).join(', ')
  }
  if (key === 'accountStatus') {
    if (value === 'active') return 'Activas'
    if (value === 'inactive') return 'Desactivadas'
    return 'Todas'
  }
  if (key === 'evaluationKind') {
    if (value === 'evidences') return 'Solo evidencias'
    if (value === 'quizzes') return 'Solo quizzes'
    return 'Evidencias y quizzes'
  }
  return String(value)
}

function formatDisplayValue(
  value: ReportCellValue | undefined,
  type: ReportColumnCellType
): string | number | boolean | null {
  if (value === null || value === undefined || value === '') return null
  if (type === 'boolean') {
    return Boolean(value) ? 'Sí' : 'No'
  }
  if (type === 'date' && typeof value === 'string') {
    return formatDateForExport(value)
  }
  if (type === 'number' || type === 'percent') {
    const num = Number(value)
    return Number.isFinite(num) ? num : null
  }
  return String(value)
}

/**
 * Formats one CSV cell with formula-injection neutralization and RFC 4180 quoting.
 */
export function csvCell(value: ReportCellValue | undefined): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'boolean') return value ? 'Sí' : 'No'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  const safe = neutralizeSpreadsheetFormula(String(value))
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** UTF-8 BOM + CRLF so Spanish accents and columns open cleanly in Excel. */
export function formatReportCsv(result: ReportResult): string {
  const header = result.columns.map(col => csvCell(col.label)).join(',')
  const lines = [header]

  for (const row of result.rows) {
    lines.push(
      result.columns
        .map(col => csvCell(formatDisplayValue(row[col.key], col.type)))
        .join(',')
    )
  }

  return `\uFEFF${lines.join('\r\n')}\r\n`
}

export function formatReportXlsx(result: ReportResult): Buffer {
  const descriptor = getReportDescriptor(result.type)
  const summaryRows: XlsxCell[][] = [
    [{ value: descriptor.label, style: 'title' }],
    [{ value: descriptor.description }],
    [],
    [{ value: 'Generado el', style: 'label' }, { value: formatDateForExport(result.generated_at) }],
    [{ value: 'Ámbito', style: 'label' }, { value: result.scope === 'admin' ? 'Administrador (global)' : 'Mentor (ámbito asignado)' }],
    [{ value: 'Total registros', style: 'label' }, { value: result.total_rows }],
    [],
    [{ value: 'Métrica', style: 'header' }, { value: 'Valor', style: 'header' }, { value: 'Detalle', style: 'header' }]
  ]

  for (const metric of result.summary) {
    summaryRows.push([
      { value: metric.label, style: 'label' },
      { value: metric.value },
      { value: metric.detail ?? '' }
    ])
  }

  const activeFilters = Object.entries(result.filters)
    .map(([key, value]) => ({
      label: FILTER_LABELS[key] ?? key,
      text: formatFilterValue(key, value)
    }))
    .filter(item => item.text !== '')

  summaryRows.push([])
  summaryRows.push([{ value: 'Filtros aplicados', style: 'header' }, { value: 'Valor', style: 'header' }])
  if (activeFilters.length === 0) {
    summaryRows.push([{ value: 'Sin filtros adicionales', style: 'normal' }, { value: 'Todos los datos autorizados' }])
  } else {
    for (const filter of activeFilters) {
      summaryRows.push([{ value: filter.label, style: 'label' }, { value: filter.text }])
    }
  }

  const dataRows: XlsxCell[][] = [
    result.columns.map(col => ({ value: col.label, style: 'header' }))
  ]

  for (const row of result.rows) {
    dataRows.push(
      result.columns.map(col => {
        const display = formatDisplayValue(row[col.key], col.type)
        return {
          value: display,
          style: col.type === 'percent' && typeof display === 'number' ? 'percent' : 'normal'
        }
      })
    )
  }

  const sheets: XlsxSheetSpec[] = [
    {
      name: 'Resumen',
      rows: summaryRows,
      columnWidths: [32, 30, 36]
    },
    {
      name: 'Datos',
      rows: dataRows,
      freezeFirstRow: true,
      autoFilter: true
    }
  ]

  const generatedDate = new Date(result.generated_at)
  return buildXlsxBuffer(sheets, Number.isNaN(generatedDate.getTime()) ? new Date() : generatedDate)
}

export function formatReportJson(result: ReportResult): string {
  return JSON.stringify(result, null, 2)
}

export function buildReportFilename(type: ReportType, format: ReportFormat, generatedAt: Date): string {
  const datePart = Number.isNaN(generatedAt.getTime())
    ? new Date().toISOString().slice(0, 10)
    : generatedAt.toISOString().slice(0, 10)
  return `reporte-${FILENAME_SLUGS[type]}-${datePart}.${format}`
}

export function reportContentType(format: ReportFormat): string {
  if (format === 'xlsx') {
    return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }
  if (format === 'csv') {
    return 'text/csv; charset=utf-8'
  }
  return 'application/json; charset=utf-8'
}

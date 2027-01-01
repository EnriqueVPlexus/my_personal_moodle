import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import Layout from '../../components/Layout'
import { useAuth } from '../../components/AuthProvider'
import { branding } from '../../lib/branding'
import type {
  ReportFilterOptionsContract,
  ReportPreviewResponseContract
} from '../../lib/contracts/reports'
import {
  REPORT_PROGRESS_STATUS_LABELS,
  REPORT_TYPE_DESCRIPTORS
} from '../../lib/domains/reports/columns'
import {
  DEFAULT_REPORT_INACTIVITY_DAYS,
  DEFAULT_REPORT_PAGE_SIZE,
  REPORT_TYPES,
  type ReportAccountStatus,
  type ReportCellValue,
  type ReportColumnCellType,
  type ReportColumnGroup,
  type ReportEvaluationKind,
  type ReportFormat,
  type ReportProgressStatus,
  type ReportType
} from '../../lib/domains/reports/types'

type FilterOptionItem = {
  id: number
  label: string
  hint?: string
}

type ReportPreset = {
  id: string
  label: string
  description: string
  type: ReportType
  statuses?: ReportProgressStatus[]
  accountStatus?: ReportAccountStatus
  mandatoryOnly?: boolean
  evaluationKind?: ReportEvaluationKind
}

const REPORT_PRESETS: ReportPreset[] = [
  {
    id: 'mandatory-scorm',
    label: 'Cumplimiento SCORM obligatorio',
    description: 'Cursos obligatorios de RRHH pendientes, en curso o superados.',
    type: 'course_compliance',
    mandatoryOnly: true
  },
  {
    id: 'roadmaps-stalled',
    label: 'Sin empezar o inactivos',
    description: 'Usuarios con acceso que no empezaron o llevan días sin avanzar.',
    type: 'roadmap_progress',
    statuses: ['not_started', 'inactive']
  },
  {
    id: 'roadmaps-in-progress',
    label: 'A medias (en curso)',
    description: 'Participaciones activas en roadmaps sin finalizar.',
    type: 'roadmap_progress',
    statuses: ['in_progress']
  },
  {
    id: 'roadmaps-completed',
    label: 'Roadmaps completados',
    description: 'Usuarios que ya finalizaron un roadmap completo.',
    type: 'roadmap_progress',
    statuses: ['completed']
  },
  {
    id: 'users-global',
    label: 'Resumen global de usuarios',
    description: 'Foto consolidada de cuentas activas, avance y tiempos.',
    type: 'user_summary',
    accountStatus: 'active'
  },
  {
    id: 'groups-overview',
    label: 'Comparativa por grupos',
    description: 'Avance medio, finalización e inactividad por cohorte.',
    type: 'group_summary'
  },
  {
    id: 'pending-evidences',
    label: 'Evidencias pendientes',
    description: 'Entregas enviadas a la espera de revisión.',
    type: 'evaluations',
    evaluationKind: 'evidences',
    statuses: ['in_progress']
  }
]

const STATUSES_BY_TYPE: Record<ReportType, ReportProgressStatus[]> = {
  roadmap_progress: ['not_started', 'in_progress', 'inactive', 'completed'],
  user_summary: ['not_started', 'in_progress', 'inactive', 'completed'],
  module_detail: ['not_started', 'in_progress', 'completed'],
  course_compliance: ['not_started', 'in_progress', 'completed', 'passed', 'failed'],
  group_summary: [],
  evaluations: ['in_progress', 'passed', 'failed']
}

const STATUS_BADGE_CLASSES: Record<string, string> = {
  Completado: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Superado: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  Aprobado: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  'En curso': 'border-sky-200 bg-sky-50 text-sky-800',
  Pendiente: 'border-amber-200 bg-amber-50 text-amber-800',
  Inactivo: 'border-amber-200 bg-amber-50 text-amber-800',
  'No empezado': 'border-slate-200 bg-slate-100 text-slate-700',
  'Sin entregar': 'border-slate-200 bg-slate-100 text-slate-600',
  Suspenso: 'border-rose-200 bg-rose-50 text-rose-800',
  'Requiere cambios': 'border-rose-200 bg-rose-50 text-rose-800'
}

const KPI_GRID_CLASSES: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-2 sm:grid-cols-3',
  4: 'grid-cols-2 sm:grid-cols-4',
  5: 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-5'
}

function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function parseQueryIdList(value: string | string[] | undefined): number[] {
  if (!value) return []
  const raw = Array.isArray(value) ? value.join(',') : value
  return Array.from(
    new Set(
      raw
        .split(',')
        .map(part => Number(part.trim()))
        .filter(n => Number.isInteger(n) && n > 0)
    )
  )
}

function parseQueryStatusList(value: string | string[] | undefined): ReportProgressStatus[] {
  if (!value) return []
  const allowed = new Set(Object.keys(REPORT_PROGRESS_STATUS_LABELS))
  const raw = Array.isArray(value) ? value.join(',') : value
  return Array.from(
    new Set(
      raw
        .split(',')
        .map(part => part.trim())
        .filter((part): part is ReportProgressStatus => allowed.has(part))
    )
  )
}

function formatCellValue(value: ReportCellValue | undefined, type: ReportColumnCellType): string {
  if (value === null || value === undefined || value === '') return '—'
  if (type === 'boolean') return Boolean(value) ? 'Sí' : 'No'
  if (type === 'percent') return `${value}%`
  if (type === 'date' && typeof value === 'string') {
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) return value
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'short',
      timeStyle: 'short'
    }).format(parsed)
  }
  return String(value)
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback
  const match = /filename="([^"]+)"/i.exec(header)
  return match?.[1] || fallback
}

function MultiFilterDropdown({
  id,
  label,
  placeholder,
  items,
  selectedIds,
  onChange,
  compact = false
}: {
  id: string
  label: string
  placeholder: string
  items: FilterOptionItem[]
  selectedIds: number[]
  onChange: (next: number[]) => void
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const wrapperRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const filteredItems = useMemo(() => {
    const q = normalizeText(query)
    if (!q) return items
    return items.filter(item =>
      normalizeText(`${item.label} ${item.hint ?? ''}`).includes(q)
    )
  }, [items, query])

  function toggle(itemId: number) {
    onChange(
      selectedIds.includes(itemId)
        ? selectedIds.filter(current => current !== itemId)
        : [...selectedIds, itemId]
    )
  }

  const buttonText =
    selectedIds.length === 0
      ? placeholder
      : selectedIds.length === 1
        ? (items.find(item => item.id === selectedIds[0])?.label ?? '1 sel.')
        : `${selectedIds.length} sel.`

  return (
    <div ref={wrapperRef} className="relative min-w-0">
      {!compact && (
        <label htmlFor={id} className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
          {label}
        </label>
      )}
      <button
        id={id}
        type="button"
        aria-label={compact ? label : undefined}
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className={`${compact ? 'h-[38px]' : 'mt-1'} flex w-full items-center justify-between gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-left text-sm text-slate-800 shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500`}
      >
        <span className={`truncate ${selectedIds.length === 0 ? 'text-slate-500' : 'font-medium text-slate-900'}`}>
          {buttonText}
        </span>
        {selectedIds.length > 0 && compact && (
          <span className="shrink-0 rounded-full bg-sky-100 px-1.5 py-0.5 text-[11px] font-semibold text-sky-800">
            {selectedIds.length}
          </span>
        )}
        <span aria-hidden="true" className="shrink-0 text-[10px] text-slate-400">
          {open ? '▲' : '▼'}
        </span>
      </button>

      {open && (
        <div className="absolute left-0 z-30 mt-1 w-full min-w-[16rem] rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={`Buscar en ${label.toLowerCase()}...`}
            className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-800 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          />
          <div className="mt-2 max-h-52 space-y-0.5 overflow-y-auto">
            {filteredItems.length === 0 ? (
              <p className="px-2 py-2 text-xs text-slate-500">Sin coincidencias.</p>
            ) : (
              filteredItems.map(item => {
                const checked = selectedIds.includes(item.id)
                return (
                  <label
                    key={item.id}
                    className={`flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 text-xs transition ${
                      checked ? 'bg-sky-50 text-sky-900' : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(item.id)}
                      className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{item.label}</span>
                      {item.hint && <span className="block truncate text-[11px] text-slate-500">{item.hint}</span>}
                    </span>
                  </label>
                )
              })
            )}
          </div>
          {selectedIds.length > 0 && (
            <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-2">
              <span className="text-[11px] text-slate-500">{selectedIds.length} sel.</span>
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[11px] font-semibold text-sky-700 hover:underline"
              >
                Limpiar
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function PresetsDropdown({ onSelect }: { onSelect: (preset: ReportPreset) => void }) {
  const [open, setOpen] = useState(false)
  const wrapperRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false)
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  return (
    <div ref={wrapperRef} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500"
      >
        <span>Plantillas rápidas</span>
        <span aria-hidden="true" className="text-[10px] text-slate-400">
          {open ? '▲' : '▼'}
        </span>
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Plantillas rápidas"
          className="absolute right-0 z-30 mt-1.5 w-80 overflow-hidden rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg"
        >
          {REPORT_PRESETS.map(preset => (
            <button
              key={preset.id}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                onSelect(preset)
              }}
              className="w-full rounded-md px-3 py-2 text-left transition hover:bg-sky-50 focus:bg-sky-50 focus:outline-none"
            >
              <span className="block text-xs font-semibold text-slate-900">{preset.label}</span>
              <span className="mt-0.5 block text-[11px] leading-4 text-slate-500">{preset.description}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export default function AdminReportsPage() {
  const router = useRouter()
  const { isAdmin, isMentor, loading: authLoading } = useAuth()
  const canAccess = isAdmin || isMentor

  const [options, setOptions] = useState<ReportFilterOptionsContract | null>(null)
  const [optionsError, setOptionsError] = useState('')

  const [reportType, setReportType] = useState<ReportType>('roadmap_progress')
  const [roadmapIds, setRoadmapIds] = useState<number[]>([])
  const [courseIds, setCourseIds] = useState<number[]>([])
  const [groupIds, setGroupIds] = useState<number[]>([])
  const [userIds, setUserIds] = useState<number[]>([])
  const [mentorIds, setMentorIds] = useState<number[]>([])
  const [statuses, setStatuses] = useState<ReportProgressStatus[]>([])
  const [roleFilter, setRoleFilter] = useState<'all' | 'user' | 'mentor' | 'admin'>('all')
  const [accountStatus, setAccountStatus] = useState<ReportAccountStatus>('all')
  const [mandatoryOnly, setMandatoryOnly] = useState(false)
  const [evaluationKind, setEvaluationKind] = useState<ReportEvaluationKind>('all')
  const [inactivityDays, setInactivityDays] = useState<number>(DEFAULT_REPORT_INACTIVITY_DAYS)
  const [minProgress, setMinProgress] = useState('')
  const [maxProgress, setMaxProgress] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [search, setSearch] = useState('')
  const [columnGroups, setColumnGroups] = useState<ReportColumnGroup[]>([
    'identity',
    'groups_access',
    'progress',
    'activity_time',
    'quizzes',
    'evidences'
  ])

  const [advancedFiltersOpen, setAdvancedFiltersOpen] = useState(false)
  const [columnsOpen, setColumnsOpen] = useState(false)

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_REPORT_PAGE_SIZE)
  const [initializedFromQuery, setInitializedFromQuery] = useState(false)

  const [preview, setPreview] = useState<ReportPreviewResponseContract | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState('')

  const [exportingFormat, setExportingFormat] = useState<ReportFormat | null>(null)
  const [exportFeedback, setExportFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const previewSeqRef = useRef(0)

  const descriptor = useMemo(
    () =>
      (options?.report_types ?? REPORT_TYPE_DESCRIPTORS).find(item => item.type === reportType) ??
      REPORT_TYPE_DESCRIPTORS[0],
    [options, reportType]
  )

  const availableColumnGroups = descriptor.availableColumnGroups
  const activeColumnGroups = useMemo(() => {
    const allowed = new Set(availableColumnGroups)
    const filtered = columnGroups.filter(group => allowed.has(group))
    return filtered.length > 0 ? filtered : [...availableColumnGroups]
  }, [availableColumnGroups, columnGroups])

  const hasCustomColumns = activeColumnGroups.length < availableColumnGroups.length

  useEffect(() => {
    if (!router.isReady || initializedFromQuery) return
    const qType = typeof router.query.type === 'string' ? router.query.type : ''
    if (REPORT_TYPES.includes(qType as ReportType)) {
      const nextType = qType as ReportType
      setReportType(nextType)
      const nextDescriptor = REPORT_TYPE_DESCRIPTORS.find(item => item.type === nextType)
      if (nextDescriptor) setColumnGroups([...nextDescriptor.availableColumnGroups])
    }
    const rIds = parseQueryIdList(router.query.roadmapIds)
    if (rIds.length) setRoadmapIds(rIds)
    const cIds = parseQueryIdList(router.query.courseIds)
    if (cIds.length) setCourseIds(cIds)
    const gIds = parseQueryIdList(router.query.groupIds)
    if (gIds.length) setGroupIds(gIds)
    const uIds = parseQueryIdList(router.query.userIds)
    if (uIds.length) setUserIds(uIds)
    const qStatuses = parseQueryStatusList(router.query.statuses)
    if (qStatuses.length) setStatuses(qStatuses)
    if (router.query.mandatoryOnly === 'true' || router.query.mandatoryOnly === '1') {
      setMandatoryOnly(true)
    }
    setInitializedFromQuery(true)
  }, [router.isReady, router.query, initializedFromQuery])

  useEffect(() => {
    if (!canAccess) return
    let cancelled = false
    setOptionsError('')
    fetch('/api/admin/reports/options')
      .then(async res => {
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok) {
          setOptionsError(data?.error || 'No se pudieron cargar las opciones de filtrado.')
          return
        }
        setOptions(data as ReportFilterOptionsContract)
      })
      .catch(() => {
        if (!cancelled) setOptionsError('No se pudo conectar con el servidor.')
      })
    return () => {
      cancelled = true
    }
  }, [canAccess])

  const parsedMinProgress = minProgress.trim() === '' ? undefined : Number(minProgress)
  const parsedMaxProgress = maxProgress.trim() === '' ? undefined : Number(maxProgress)

  const validationError = useMemo(() => {
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return 'La fecha «Desde» no puede ser posterior a «Hasta».'
    }
    if (
      parsedMinProgress !== undefined &&
      (!Number.isFinite(parsedMinProgress) || parsedMinProgress < 0 || parsedMinProgress > 100)
    ) {
      return 'El progreso mínimo debe estar entre 0 y 100.'
    }
    if (
      parsedMaxProgress !== undefined &&
      (!Number.isFinite(parsedMaxProgress) || parsedMaxProgress < 0 || parsedMaxProgress > 100)
    ) {
      return 'El progreso máximo debe estar entre 0 y 100.'
    }
    if (
      parsedMinProgress !== undefined &&
      parsedMaxProgress !== undefined &&
      parsedMinProgress > parsedMaxProgress
    ) {
      return 'El progreso mínimo no puede ser mayor que el máximo.'
    }
    return ''
  }, [dateFrom, dateTo, parsedMinProgress, parsedMaxProgress])

  const filterParams = useMemo(() => {
    const params = new URLSearchParams()
    params.set('type', reportType)
    if (roadmapIds.length) params.set('roadmapIds', roadmapIds.join(','))
    if (courseIds.length) params.set('courseIds', courseIds.join(','))
    if (groupIds.length) params.set('groupIds', groupIds.join(','))
    if (userIds.length) params.set('userIds', userIds.join(','))
    if (mentorIds.length) params.set('mentorIds', mentorIds.join(','))
    if (statuses.length) params.set('statuses', statuses.join(','))
    if (roleFilter !== 'all') params.set('roles', roleFilter)
    if (accountStatus !== 'all') params.set('accountStatus', accountStatus)
    if (mandatoryOnly && reportType === 'course_compliance') params.set('mandatoryOnly', 'true')
    if (reportType === 'evaluations' && evaluationKind !== 'all') {
      params.set('evaluationKind', evaluationKind)
    }
    if (
      (reportType === 'roadmap_progress' || reportType === 'user_summary' || reportType === 'group_summary') &&
      Number.isInteger(inactivityDays) &&
      inactivityDays >= 1 &&
      inactivityDays <= 365
    ) {
      params.set('inactivityDays', String(inactivityDays))
    }
    if (parsedMinProgress !== undefined) params.set('minProgress', String(Math.round(parsedMinProgress)))
    if (parsedMaxProgress !== undefined) params.set('maxProgress', String(Math.round(parsedMaxProgress)))
    if (dateFrom) params.set('dateFrom', dateFrom)
    if (dateTo) params.set('dateTo', dateTo)
    if (search.trim()) params.set('search', search.trim())
    if (hasCustomColumns) {
      params.set('columnGroups', activeColumnGroups.join(','))
    }
    return params
  }, [
    reportType,
    roadmapIds,
    courseIds,
    groupIds,
    userIds,
    mentorIds,
    statuses,
    roleFilter,
    accountStatus,
    mandatoryOnly,
    evaluationKind,
    inactivityDays,
    parsedMinProgress,
    parsedMaxProgress,
    dateFrom,
    dateTo,
    search,
    hasCustomColumns,
    activeColumnGroups
  ])

  const loadPreview = useCallback(async () => {
    if (!canAccess || !initializedFromQuery || validationError) return
    previewSeqRef.current += 1
    const seq = previewSeqRef.current

    const params = new URLSearchParams(filterParams)
    params.set('page', String(page))
    params.set('pageSize', String(pageSize))

    setLoadingPreview(true)
    setPreviewError('')
    try {
      const res = await fetch(`/api/admin/reports/preview?${params.toString()}`)
      const data = await res.json().catch(() => null)
      if (seq !== previewSeqRef.current) return
      if (!res.ok) {
        setPreviewError(data?.error || 'No se pudo cargar la previsualización del reporte.')
        return
      }
      setPreview(data as ReportPreviewResponseContract)
    } catch {
      if (seq !== previewSeqRef.current) return
      setPreviewError('No se pudo conectar con el servidor.')
    } finally {
      if (seq === previewSeqRef.current) {
        setLoadingPreview(false)
      }
    }
  }, [canAccess, initializedFromQuery, validationError, filterParams, page, pageSize])

  useEffect(() => {
    void loadPreview()
  }, [loadPreview])

  function handleSelectType(nextType: ReportType) {
    setReportType(nextType)
    setStatuses([])
    setMandatoryOnly(false)
    setEvaluationKind('all')
    setPage(1)
    setExportFeedback(null)
    const nextDescriptor = (options?.report_types ?? REPORT_TYPE_DESCRIPTORS).find(item => item.type === nextType)
    if (nextDescriptor) {
      setColumnGroups([...nextDescriptor.availableColumnGroups])
    }
  }

  function applyPreset(preset: ReportPreset) {
    setReportType(preset.type)
    setRoadmapIds([])
    setCourseIds([])
    setGroupIds([])
    setUserIds([])
    setMentorIds([])
    setStatuses(preset.statuses ? [...preset.statuses] : [])
    setRoleFilter('all')
    setAccountStatus(preset.accountStatus ?? 'all')
    setMandatoryOnly(Boolean(preset.mandatoryOnly))
    setEvaluationKind(preset.evaluationKind ?? 'all')
    setMinProgress('')
    setMaxProgress('')
    setDateFrom('')
    setDateTo('')
    setSearch('')
    setPage(1)
    setExportFeedback(null)
    const nextDescriptor = (options?.report_types ?? REPORT_TYPE_DESCRIPTORS).find(item => item.type === preset.type)
    if (nextDescriptor) {
      setColumnGroups([...nextDescriptor.availableColumnGroups])
    }
  }

  function clearFilters() {
    setRoadmapIds([])
    setCourseIds([])
    setGroupIds([])
    setUserIds([])
    setMentorIds([])
    setStatuses([])
    setRoleFilter('all')
    setAccountStatus('all')
    setMandatoryOnly(false)
    setEvaluationKind('all')
    setInactivityDays(DEFAULT_REPORT_INACTIVITY_DAYS)
    setMinProgress('')
    setMaxProgress('')
    setDateFrom('')
    setDateTo('')
    setSearch('')
    setPage(1)
    setExportFeedback(null)
    setColumnGroups([...availableColumnGroups])
  }

  function toggleStatus(status: ReportProgressStatus) {
    setPage(1)
    setStatuses(current =>
      current.includes(status) ? current.filter(item => item !== status) : [...current, status]
    )
  }

  function toggleColumnGroup(group: ReportColumnGroup) {
    setColumnGroups(current => {
      const allowed = new Set(availableColumnGroups)
      const normalized = current.filter(item => allowed.has(item))
      if (normalized.includes(group)) {
        if (normalized.length <= 1) return normalized
        return normalized.filter(item => item !== group)
      }
      return [...normalized, group]
    })
  }

  async function handleExport(format: ReportFormat) {
    if (validationError) return
    setExportingFormat(format)
    setExportFeedback(null)

    const params = new URLSearchParams(filterParams)
    params.set('format', format)

    try {
      const res = await fetch(`/api/admin/reports/export?${params.toString()}`)
      if (!res.ok) {
        const data = await res.json().catch(() => null)
        setExportFeedback({
          type: 'error',
          message: data?.error || 'No se pudo generar el archivo de reporte.'
        })
        return
      }

      const blob = await res.blob()
      const fallbackName = `reporte-${reportType}.${format}`
      const filename = parseFilenameFromDisposition(res.headers?.get?.('Content-Disposition') ?? null, fallbackName)
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)

      const totalRows = res.headers?.get?.('X-Report-Total-Rows')
      setExportFeedback({
        type: 'success',
        message: `Descargado ${filename}${totalRows ? ` (${totalRows} registros)` : ''}.`
      })
    } catch {
      setExportFeedback({
        type: 'error',
        message: 'No se pudo conectar con el servidor para exportar el reporte.'
      })
    } finally {
      setExportingFormat(null)
    }
  }

  const showCourseInMainRow = reportType === 'course_compliance'
  const showEvalKindInMainRow = reportType === 'evaluations'
  const showCourseInAdvanced = reportType === 'user_summary' || reportType === 'group_summary'
  const showRoadmapFilter = reportType !== 'course_compliance' && reportType !== 'evaluations'
  const showRoadmapInAdvanced = reportType === 'evaluations'
  const showProgressRange = reportType !== 'evaluations'
  const showInactivityThreshold =
    reportType === 'roadmap_progress' || reportType === 'user_summary' || reportType === 'group_summary'
  const availableStatuses = STATUSES_BY_TYPE[reportType]

  const advancedFilterCount =
    statuses.length +
    userIds.length +
    mentorIds.length +
    (showCourseInAdvanced ? courseIds.length : 0) +
    (showRoadmapInAdvanced ? roadmapIds.length : 0) +
    (roleFilter !== 'all' ? 1 : 0) +
    (accountStatus !== 'all' ? 1 : 0) +
    (mandatoryOnly && reportType === 'course_compliance' ? 1 : 0) +
    (showInactivityThreshold && inactivityDays !== DEFAULT_REPORT_INACTIVITY_DAYS ? 1 : 0) +
    (minProgress ? 1 : 0) +
    (maxProgress ? 1 : 0) +
    (dateFrom ? 1 : 0) +
    (dateTo ? 1 : 0)

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = []
    if (mandatoryOnly && reportType === 'course_compliance') {
      chips.push({
        key: 'mandatory',
        label: 'Solo obligatorios',
        onRemove: () => {
          setMandatoryOnly(false)
          setPage(1)
        }
      })
    }
    for (const status of statuses) {
      chips.push({
        key: `status-${status}`,
        label: `Estado: ${REPORT_PROGRESS_STATUS_LABELS[status]}`,
        onRemove: () => toggleStatus(status)
      })
    }
    if (accountStatus !== 'all') {
      chips.push({
        key: 'account',
        label: accountStatus === 'active' ? 'Cuentas activas' : 'Cuentas desactivadas',
        onRemove: () => {
          setAccountStatus('all')
          setPage(1)
        }
      })
    }
    if (roleFilter !== 'all') {
      const labels = { user: 'Solo alumnos', mentor: 'Solo mentores', admin: 'Solo admins' }
      chips.push({
        key: 'role',
        label: labels[roleFilter],
        onRemove: () => {
          setRoleFilter('all')
          setPage(1)
        }
      })
    }
    if (inactivityDays !== DEFAULT_REPORT_INACTIVITY_DAYS && showInactivityThreshold) {
      chips.push({
        key: 'inactivity',
        label: `Inactivo > ${inactivityDays}d`,
        onRemove: () => {
          setInactivityDays(DEFAULT_REPORT_INACTIVITY_DAYS)
          setPage(1)
        }
      })
    }
    if (minProgress || maxProgress) {
      chips.push({
        key: 'progress-range',
        label: `Progreso: ${minProgress || 0}% – ${maxProgress || 100}%`,
        onRemove: () => {
          setMinProgress('')
          setMaxProgress('')
          setPage(1)
        }
      })
    }
    if (dateFrom || dateTo) {
      chips.push({
        key: 'date-range',
        label: `Fecha: ${dateFrom || '…'} → ${dateTo || '…'}`,
        onRemove: () => {
          setDateFrom('')
          setDateTo('')
          setPage(1)
        }
      })
    }
    if (userIds.length > 0) {
      chips.push({
        key: 'users',
        label: `${userIds.length} ${userIds.length === 1 ? 'usuario' : 'usuarios'}`,
        onRemove: () => {
          setUserIds([])
          setPage(1)
        }
      })
    }
    if (mentorIds.length > 0) {
      chips.push({
        key: 'mentors',
        label: `${mentorIds.length} ${mentorIds.length === 1 ? 'mentor' : 'mentores'}`,
        onRemove: () => {
          setMentorIds([])
          setPage(1)
        }
      })
    }
    if (hasCustomColumns) {
      chips.push({
        key: 'columns',
        label: `Columnas: ${activeColumnGroups.length}/${availableColumnGroups.length}`,
        onRemove: () => setColumnGroups([...availableColumnGroups])
      })
    }
    return chips
  }, [
    mandatoryOnly,
    reportType,
    statuses,
    accountStatus,
    roleFilter,
    inactivityDays,
    showInactivityThreshold,
    minProgress,
    maxProgress,
    dateFrom,
    dateTo,
    userIds.length,
    mentorIds.length,
    hasCustomColumns,
    activeColumnGroups.length,
    availableColumnGroups
  ])

  const hasActiveFilters = Boolean(
    roadmapIds.length ||
      courseIds.length ||
      groupIds.length ||
      search.trim() ||
      (showEvalKindInMainRow && evaluationKind !== 'all') ||
      advancedFilterCount > 0 ||
      hasCustomColumns
  )

  const roadmapOptions: FilterOptionItem[] = useMemo(
    () => (options?.roadmaps ?? []).map(item => ({ id: item.id, label: item.title })),
    [options]
  )
  const courseOptions: FilterOptionItem[] = useMemo(
    () =>
      (options?.courses ?? []).map(item => ({
        id: item.id,
        label: item.title,
        hint: item.is_mandatory ? `${item.category} · Obligatorio` : item.category
      })),
    [options]
  )
  const groupOptions: FilterOptionItem[] = useMemo(
    () =>
      (options?.groups ?? []).map(item => ({
        id: item.id,
        label: item.name,
        hint: `${item.member_count} ${item.member_count === 1 ? 'miembro' : 'miembros'}`
      })),
    [options]
  )
  const userOptions: FilterOptionItem[] = useMemo(
    () =>
      (options?.users ?? []).map(item => ({
        id: item.id,
        label: item.name || item.email,
        hint: item.name ? item.email : undefined
      })),
    [options]
  )
  const mentorOptions: FilterOptionItem[] = useMemo(
    () =>
      (options?.mentors ?? []).map(item => ({
        id: item.id,
        label: item.name || item.email,
        hint: item.name ? item.email : undefined
      })),
    [options]
  )

  if (authLoading) {
    return (
      <Layout>
        <main className="container py-8 text-sm text-slate-600">Comprobando permisos...</main>
      </Layout>
    )
  }

  if (!canAccess) {
    return (
      <Layout>
        <main className="container py-8">
          <section className="rounded-lg border border-red-200 bg-red-50 p-6 text-red-800">
            <h1 className="text-xl font-bold">No autorizado</h1>
            <p className="mt-2 text-sm">Necesitas una cuenta de mentor o administrador para acceder a reportes.</p>
            <Link href="/login" className="mt-4 inline-flex rounded-md bg-red-700 px-3 py-2 text-sm font-semibold text-white">
              Entrar
            </Link>
          </section>
        </main>
      </Layout>
    )
  }

  const summaryColsClass = preview ? (KPI_GRID_CLASSES[preview.summary.length] ?? 'grid-cols-2 sm:grid-cols-4') : ''

  return (
    <Layout>
      <Head>
        <title>{`Reportes | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container flex flex-col gap-4 py-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-sky-700">
                {isAdmin ? 'Admin · Reportes y exportación' : 'Mentor · Reportes de tu ámbito'}
              </p>
              <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-slate-950">Centro de reportes</h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">
                {descriptor.description}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={Boolean(exportingFormat || validationError)}
                onClick={() => void handleExport('xlsx')}
                className="rounded-md bg-slate-950 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exportingFormat === 'xlsx' ? 'Generando...' : 'Descargar Excel (.xlsx)'}
              </button>
              <div className="inline-flex overflow-hidden rounded-md border border-slate-300 bg-white shadow-sm">
                <button
                  type="button"
                  disabled={Boolean(exportingFormat || validationError)}
                  onClick={() => void handleExport('csv')}
                  className="border-r border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {exportingFormat === 'csv' ? '...' : 'CSV'}
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingFormat || validationError)}
                  onClick={() => void handleExport('json')}
                  className="px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {exportingFormat === 'json' ? '...' : 'JSON'}
                </button>
              </div>
            </div>
          </div>
        </section>

        <div className="container space-y-4 py-6">
          {optionsError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3.5 text-sm text-red-700">
              {optionsError}
            </div>
          )}

          {exportFeedback && (
            <div
              role={exportFeedback.type === 'error' ? 'alert' : 'status'}
              className={`rounded-lg border px-4 py-2.5 text-sm ${
                exportFeedback.type === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
              }`}
            >
              {exportFeedback.message}
            </div>
          )}

          {/* Compact configuration card */}
          <section className="panel space-y-3 p-4">
            {/* Row 1: Report type segmented tabs + Presets dropdown */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div
                role="tablist"
                aria-label="Tipo de reporte"
                className="inline-flex flex-wrap gap-0.5 rounded-lg border border-slate-200 bg-slate-100/80 p-1"
              >
                {(options?.report_types ?? REPORT_TYPE_DESCRIPTORS).map(item => {
                  const selected = reportType === item.type
                  return (
                    <button
                      key={item.type}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => handleSelectType(item.type)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-sky-500 ${
                        selected
                          ? 'bg-white text-slate-950 shadow-sm'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {item.label}
                    </button>
                  )
                })}
              </div>
              <PresetsDropdown onSelect={applyPreset} />
            </div>

            {/* Row 2: Minimal main toolbar */}
            <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
              <input
                id="reports-search"
                type="search"
                aria-label="Buscar"
                value={search}
                onChange={e => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                placeholder="Buscar usuario, email, roadmap, grupo..."
                className="h-[38px] min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm placeholder:text-slate-400 focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:flex lg:shrink-0 lg:items-center">
                {showRoadmapFilter && (
                  <div className="lg:w-48">
                    <MultiFilterDropdown
                      id="reports-roadmaps"
                      label="Roadmaps"
                      placeholder="Todos los roadmaps"
                      items={roadmapOptions}
                      selectedIds={roadmapIds}
                      compact
                      onChange={next => {
                        setRoadmapIds(next)
                        setPage(1)
                      }}
                    />
                  </div>
                )}

                {showCourseInMainRow && (
                  <div className="lg:w-48">
                    <MultiFilterDropdown
                      id="reports-courses"
                      label="Cursos SCORM"
                      placeholder="Todos los cursos"
                      items={courseOptions}
                      selectedIds={courseIds}
                      compact
                      onChange={next => {
                        setCourseIds(next)
                        setPage(1)
                      }}
                    />
                  </div>
                )}

                {showEvalKindInMainRow && (
                  <select
                    id="reports-eval-kind"
                    aria-label="Tipo de evaluación"
                    value={evaluationKind}
                    onChange={e => {
                      setEvaluationKind(e.target.value as ReportEvaluationKind)
                      setPage(1)
                    }}
                    className="h-[38px] rounded-md border border-slate-300 bg-white px-3 text-sm text-slate-800 shadow-sm focus:border-sky-500 focus:outline-none focus:ring-2 focus:ring-sky-500 lg:w-48"
                  >
                    <option value="all">Evidencias y quizzes</option>
                    <option value="evidences">Solo evidencias</option>
                    <option value="quizzes">Solo quizzes</option>
                  </select>
                )}

                <div className="lg:w-44">
                  <MultiFilterDropdown
                    id="reports-groups"
                    label="Grupos"
                    placeholder="Todos los grupos"
                    items={groupOptions}
                    selectedIds={groupIds}
                    compact
                    onChange={next => {
                      setGroupIds(next)
                      setPage(1)
                    }}
                  />
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  aria-expanded={advancedFiltersOpen}
                  aria-controls="reports-advanced-filters"
                  onClick={() => {
                    setAdvancedFiltersOpen(current => !current)
                    setColumnsOpen(false)
                  }}
                  className={`inline-flex h-[38px] items-center gap-1.5 rounded-md border px-3 text-xs font-semibold shadow-sm transition focus:outline-none focus:ring-2 focus:ring-sky-500 ${
                    advancedFiltersOpen || advancedFilterCount > 0
                      ? 'border-sky-300 bg-sky-50 text-sky-900'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>Más filtros</span>
                  {advancedFilterCount > 0 && (
                    <span className="rounded-full bg-sky-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {advancedFilterCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  aria-expanded={columnsOpen}
                  aria-controls="reports-columns-panel"
                  onClick={() => {
                    setColumnsOpen(current => !current)
                    setAdvancedFiltersOpen(false)
                  }}
                  className={`inline-flex h-[38px] items-center gap-1.5 rounded-md border px-3 text-xs font-semibold shadow-sm transition focus:outline-none focus:ring-2 focus:ring-sky-500 ${
                    columnsOpen || hasCustomColumns
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span>Columnas</span>
                  {hasCustomColumns && (
                    <span className="text-[10px] opacity-80">
                      {activeColumnGroups.length}/{availableColumnGroups.length}
                    </span>
                  )}
                </button>
              </div>
            </div>

            {/* Collapsible: Advanced filters */}
            {advancedFiltersOpen && (
              <div
                id="reports-advanced-filters"
                className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/70 p-4"
              >
                {(availableStatuses.length > 0 || reportType === 'course_compliance') && (
                  <div className="flex flex-wrap items-center gap-3 border-b border-slate-200/80 pb-3">
                    {reportType === 'course_compliance' && (
                      <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={mandatoryOnly}
                          onChange={e => {
                            setMandatoryOnly(e.target.checked)
                            setPage(1)
                          }}
                          className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
                        />
                        Solo cursos obligatorios
                      </label>
                    )}

                    {availableStatuses.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="mr-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Estado:
                        </span>
                        {availableStatuses.map(status => {
                          const active = statuses.includes(status)
                          return (
                            <button
                              key={status}
                              type="button"
                              aria-pressed={active}
                              onClick={() => toggleStatus(status)}
                              className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                                active
                                  ? 'border-sky-600 bg-sky-600 text-white'
                                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {REPORT_PROGRESS_STATUS_LABELS[status]}
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <MultiFilterDropdown
                    id="reports-users"
                    label="Usuarios"
                    placeholder="Todos los usuarios"
                    items={userOptions}
                    selectedIds={userIds}
                    onChange={next => {
                      setUserIds(next)
                      setPage(1)
                    }}
                  />

                  {isAdmin && mentorOptions.length > 0 && (
                    <MultiFilterDropdown
                      id="reports-mentors"
                      label="Mentor responsable"
                      placeholder="Todos los mentores"
                      items={mentorOptions}
                      selectedIds={mentorIds}
                      onChange={next => {
                        setMentorIds(next)
                        setPage(1)
                      }}
                    />
                  )}

                  {showCourseInAdvanced && (
                    <MultiFilterDropdown
                      id="reports-courses-adv"
                      label="Cursos SCORM"
                      placeholder="Todos los cursos"
                      items={courseOptions}
                      selectedIds={courseIds}
                      onChange={next => {
                        setCourseIds(next)
                        setPage(1)
                      }}
                    />
                  )}

                  {showRoadmapInAdvanced && (
                    <MultiFilterDropdown
                      id="reports-roadmaps-adv"
                      label="Roadmaps"
                      placeholder="Todos los roadmaps"
                      items={roadmapOptions}
                      selectedIds={roadmapIds}
                      onChange={next => {
                        setRoadmapIds(next)
                        setPage(1)
                      }}
                    />
                  )}

                  <div>
                    <label htmlFor="reports-account-status" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Estado de cuenta
                    </label>
                    <select
                      id="reports-account-status"
                      value={accountStatus}
                      onChange={e => {
                        setAccountStatus(e.target.value as ReportAccountStatus)
                        setPage(1)
                      }}
                      className="mt-1 form-field bg-white"
                    >
                      <option value="all">Todas</option>
                      <option value="active">Solo activas</option>
                      <option value="inactive">Solo desactivadas</option>
                    </select>
                  </div>

                  {isAdmin && reportType !== 'group_summary' && (
                    <div>
                      <label htmlFor="reports-role" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Rol
                      </label>
                      <select
                        id="reports-role"
                        value={roleFilter}
                        onChange={e => {
                          setRoleFilter(e.target.value as 'all' | 'user' | 'mentor' | 'admin')
                          setPage(1)
                        }}
                        className="mt-1 form-field bg-white"
                      >
                        <option value="all">Alumnos y mentores</option>
                        <option value="user">Solo alumnos</option>
                        <option value="mentor">Solo mentores</option>
                        <option value="admin">Solo administradores</option>
                      </select>
                    </div>
                  )}

                  {showInactivityThreshold && (
                    <div>
                      <label htmlFor="reports-inactivity-days" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                        Inactivo tras (días)
                      </label>
                      <input
                        id="reports-inactivity-days"
                        type="number"
                        min={1}
                        max={365}
                        value={inactivityDays}
                        onChange={e => {
                          const val = Number(e.target.value)
                          setInactivityDays(Number.isFinite(val) ? Math.max(1, Math.min(365, val)) : DEFAULT_REPORT_INACTIVITY_DAYS)
                          setPage(1)
                        }}
                        className="mt-1 form-field bg-white"
                      />
                    </div>
                  )}

                  {showProgressRange && (
                    <>
                      <div>
                        <label htmlFor="reports-min-progress" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                          Progreso mín. (%)
                        </label>
                        <input
                          id="reports-min-progress"
                          type="number"
                          min={0}
                          max={100}
                          placeholder="0"
                          value={minProgress}
                          onChange={e => {
                            setMinProgress(e.target.value)
                            setPage(1)
                          }}
                          className="mt-1 form-field bg-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="reports-max-progress" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                          Progreso máx. (%)
                        </label>
                        <input
                          id="reports-max-progress"
                          type="number"
                          min={0}
                          max={100}
                          placeholder="100"
                          value={maxProgress}
                          onChange={e => {
                            setMaxProgress(e.target.value)
                            setPage(1)
                          }}
                          className="mt-1 form-field bg-white"
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label htmlFor="reports-date-from" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Desde
                    </label>
                    <input
                      id="reports-date-from"
                      type="date"
                      value={dateFrom}
                      max={dateTo || undefined}
                      onChange={e => {
                        setDateFrom(e.target.value)
                        setPage(1)
                      }}
                      className="mt-1 form-field bg-white"
                    />
                  </div>

                  <div>
                    <label htmlFor="reports-date-to" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Hasta
                    </label>
                    <input
                      id="reports-date-to"
                      type="date"
                      value={dateTo}
                      min={dateFrom || undefined}
                      onChange={e => {
                        setDateTo(e.target.value)
                        setPage(1)
                      }}
                      className="mt-1 form-field bg-white"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Collapsible: Column groups */}
            {columnsOpen && (
              <div
                id="reports-columns-panel"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
              >
                <div className="space-y-1.5">
                  <p className="text-xs text-slate-600">
                    Elige qué bloques se muestran en la tabla y se incluyen en el archivo exportado.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {availableColumnGroups.map(groupKey => {
                      const meta = options?.column_groups.find(item => item.key === groupKey)
                      const label = meta?.label ?? groupKey
                      const checked = activeColumnGroups.includes(groupKey)
                      return (
                        <label
                          key={groupKey}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition ${
                            checked
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleColumnGroup(groupKey)}
                            className="sr-only"
                          />
                          <span>{label}</span>
                        </label>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Active filter chips */}
            {hasActiveFilters && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {activeChips.map(chip => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={chip.onRemove}
                    className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-800 transition hover:bg-sky-100"
                  >
                    <span>{chip.label}</span>
                    <span aria-hidden="true" className="text-sky-500">×</span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={clearFilters}
                  className="ml-1 text-xs font-semibold text-slate-500 hover:text-slate-800 hover:underline"
                >
                  Limpiar todo
                </button>
              </div>
            )}

            {validationError && (
              <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                {validationError}
              </p>
            )}
          </section>

          {/* Compact single-bar KPI summary */}
          {preview && !validationError && (
            <section
              aria-label="Resumen de métricas"
              className={`panel grid divide-y divide-slate-100 overflow-hidden sm:divide-x sm:divide-y-0 ${summaryColsClass}`}
            >
              {preview.summary.map(metric => (
                <div key={metric.key} className="px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-500">{metric.label}</p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-xl font-bold tabular-nums text-slate-950">{metric.value}</span>
                    {metric.detail && <span className="text-xs font-medium text-slate-500">{metric.detail}</span>}
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* Preview table */}
          <section className="panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-2.5">
              <div className="text-sm text-slate-600">
                {loadingPreview ? (
                  'Actualizando vista previa...'
                ) : preview ? (
                  <>
                    <strong className="font-semibold text-slate-900">{preview.total_rows}</strong>{' '}
                    {preview.total_rows === 1 ? 'registro' : 'registros'}
                  </>
                ) : (
                  'Vista previa del reporte'
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-600">
                <label htmlFor="reports-page-size" className="font-medium">
                  Mostrar
                </label>
                <select
                  id="reports-page-size"
                  value={pageSize}
                  onChange={e => {
                    setPageSize(Number(e.target.value))
                    setPage(1)
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700"
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>
            </div>

            {previewError ? (
              <div role="alert" className="flex flex-wrap items-center justify-between gap-3 bg-red-50 p-4 text-sm text-red-700">
                <span>{previewError}</span>
                <button
                  type="button"
                  onClick={() => void loadPreview()}
                  className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-800"
                >
                  Reintentar
                </button>
              </div>
            ) : !preview && loadingPreview ? (
              <p className="p-6 text-sm text-slate-500">Cargando datos del reporte...</p>
            ) : preview && preview.rows.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">
                No hay registros que coincidan con los filtros seleccionados.
              </p>
            ) : preview ? (
              <>
                <div className={`overflow-x-auto transition-opacity ${loadingPreview ? 'opacity-60' : ''}`}>
                  <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        {preview.columns.map(col => (
                          <th
                            key={col.key}
                            scope="col"
                            className="whitespace-nowrap px-3.5 py-2.5 font-semibold uppercase tracking-wide text-slate-600"
                          >
                            {col.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {preview.rows.map((row, rowIndex) => (
                        <tr key={rowIndex} className="hover:bg-slate-50/80">
                          {preview.columns.map(col => {
                            const raw = row[col.key]
                            const text = formatCellValue(raw, col.type)
                            const isStatusCell =
                              col.key === 'status_label' || col.key === 'evidence_status' || col.key === 'review_status'
                            const badgeClass =
                              isStatusCell && typeof raw === 'string' ? STATUS_BADGE_CLASSES[raw] : undefined

                            return (
                              <td
                                key={col.key}
                                className="max-w-xs truncate whitespace-nowrap px-3.5 py-2.5 text-slate-800"
                                title={text !== '—' ? text : undefined}
                              >
                                {badgeClass ? (
                                  <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${badgeClass}`}>
                                    {text}
                                  </span>
                                ) : (
                                  text
                                )}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-2.5 text-xs text-slate-600">
                  <span>
                    Página <strong className="text-slate-900">{preview.page}</strong> de{' '}
                    <strong className="text-slate-900">{preview.total_pages}</strong>
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={preview.page <= 1 || loadingPreview}
                      onClick={() => setPage(current => Math.max(1, current - 1))}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Anterior
                    </button>
                    <button
                      type="button"
                      disabled={preview.page >= preview.total_pages || loadingPreview}
                      onClick={() => setPage(current => current + 1)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Siguiente
                    </button>
                  </div>
                </div>
              </>
            ) : null}
          </section>
        </div>
      </main>
    </Layout>
  )
}

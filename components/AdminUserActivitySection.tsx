import React, { useCallback, useMemo, useState } from 'react'
import Link from 'next/link'
import { formatShortDateEs } from './AccessWindowEditor'
import type {
  UserActivityDetailResponseContract,
  UserActivityListResponseContract,
  UserActivitySummaryContract
} from '../lib/contracts'

type RoleFilter = 'all' | 'user' | 'mentor'
type StatusFilter = 'all' | 'online' | 'connected_30d' | 'never'
type SortKey = 'last_connected' | 'connected_30d' | 'lessons' | 'name'
export type OfflineDurationUnit = 'days' | 'hours'
export type AdvanceFilter = 'all' | 'evidence_submitted' | 'quiz_attempt' | 'lesson_completed'

type RecentAdvanceEntry = UserActivityDetailResponseContract['recent_advances'][number]

export type GroupedAdvanceItem =
  | {
      type: 'single'
      key: string
      kind: 'quiz_attempt' | 'evidence_submitted'
      advance: RecentAdvanceEntry
    }
  | {
      type: 'lesson_group'
      key: string
      kind: 'lesson_completed'
      occurred_at: string
      roadmap_id: number | null
      roadmap_title: string | null
      module_id: number | null
      module_title: string | null
      count: number
      lessons: string[]
    }

const DEFAULT_VISIBLE_COUNT = 10
const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

/** Groups consecutive/same-day completed lessons in the same module into one summary item while keeping quizzes and evidences individual. */
export function groupRecentAdvances(advances: RecentAdvanceEntry[]): GroupedAdvanceItem[] {
  const result: GroupedAdvanceItem[] = []
  const lessonGroupByKey = new Map<string, Extract<GroupedAdvanceItem, { type: 'lesson_group' }>>()

  for (let index = 0; index < advances.length; index += 1) {
    const advance = advances[index]
    if (advance.kind !== 'lesson_completed') {
      result.push({
        type: 'single',
        key: `${advance.kind}-${advance.occurred_at}-${index}`,
        kind: advance.kind,
        advance
      })
      continue
    }

    const day = advance.occurred_at.slice(0, 10)
    const groupKey = `${day}|${advance.roadmap_id ?? advance.roadmap_title ?? 'none'}|${advance.module_id ?? advance.module_title ?? 'none'}`
    const existing = lessonGroupByKey.get(groupKey)
    if (existing) {
      existing.count += 1
      if (advance.lesson_title && !existing.lessons.includes(advance.lesson_title)) {
        existing.lessons.push(advance.lesson_title)
      }
      continue
    }

    const group: Extract<GroupedAdvanceItem, { type: 'lesson_group' }> = {
      type: 'lesson_group',
      key: `lessons-${groupKey}`,
      kind: 'lesson_completed',
      occurred_at: advance.occurred_at,
      roadmap_id: advance.roadmap_id,
      roadmap_title: advance.roadmap_title,
      module_id: advance.module_id,
      module_title: advance.module_title,
      count: 1,
      lessons: advance.lesson_title ? [advance.lesson_title] : []
    }
    lessonGroupByKey.set(groupKey, group)
    result.push(group)
  }

  return result
}

/** Evaluates whether a user has been offline for at least `minAmount` in the chosen unit. */
export function matchesOfflineThreshold(
  user: UserActivitySummaryContract,
  referenceNowMs: number,
  minAmount: number | null,
  unit: OfflineDurationUnit
): boolean {
  if (minAmount === null || !Number.isFinite(minAmount) || minAmount <= 0) return true
  if (user.is_online) return false
  if (!user.last_connected_at) return true

  const lastMs = Date.parse(user.last_connected_at)
  if (!Number.isFinite(lastMs)) return true

  const thresholdMs = minAmount * (unit === 'hours' ? HOUR_MS : DAY_MS)
  return referenceNowMs - lastMs >= thresholdMs
}

function formatAdvanceSummary(user: UserActivitySummaryContract): string {
  const parts: string[] = []
  if (user.roadmaps_in_progress_count > 0 || user.roadmaps_completed_count > 0) {
    const roadmapParts: string[] = []
    if (user.roadmaps_in_progress_count > 0) roadmapParts.push(`${user.roadmaps_in_progress_count} en curso`)
    if (user.roadmaps_completed_count > 0) roadmapParts.push(`${user.roadmaps_completed_count} comp.`)
    parts.push(roadmapParts.join(' · '))
  }
  if (user.quiz_attempts_count > 0) {
    parts.push(`${user.quiz_attempts_count} ${user.quiz_attempts_count === 1 ? 'quiz' : 'quizzes'} (${user.quiz_avg_percentage ?? 0}%)`)
  }
  if (user.evidences_submitted_count > 0) {
    parts.push(`${user.evidences_submitted_count} ev.`)
  }
  return parts.length > 0 ? parts.join(' · ') : 'Sin avance todavía'
}

const ROADMAP_STATUS_BADGE: Record<string, { label: string; className: string }> = {
  completed: { label: 'Completado', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  in_progress: { label: 'En curso', className: 'bg-sky-50 text-sky-700 border-sky-200' },
  paused: { label: 'Sin actividad (+14 días)', className: 'bg-amber-50 text-amber-800 border-amber-200' },
  started: { label: 'Iniciado', className: 'bg-slate-100 text-slate-700 border-slate-200' }
}

const ADVANCE_KIND_BADGE: Record<string, { label: string; className: string }> = {
  lesson_completed: { label: 'Lección completada', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  quiz_attempt: { label: 'Cuestionario', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
  evidence_submitted: { label: 'Evidencia', className: 'bg-amber-50 text-amber-800 border-amber-200' }
}

const EVIDENCE_REVIEW_BADGE: Record<string, { label: string; className: string }> = {
  aprobado: { label: 'Aprobada', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  requiere_cambios: { label: 'Requiere cambios', className: 'bg-red-50 text-red-700 border-red-200' },
  pendiente: { label: 'Pendiente', className: 'bg-slate-100 text-slate-700 border-slate-200' }
}

/** Formats a session or cumulative duration in seconds into concise Spanish text. */
export function formatDurationSeconds(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '—'
  if (seconds < 60) return '< 1 min'
  const totalMinutes = Math.floor(seconds / 60)
  if (totalMinutes < 60) return `${totalMinutes} min`
  const hours = Math.floor(totalMinutes / 60)
  const remainingMinutes = totalMinutes % 60
  return remainingMinutes > 0 ? `${hours} h ${remainingMinutes} min` : `${hours} h`
}

/** Formats an ISO timestamp for user connection/activity displays. */
export function formatActivityDateTime(value: string | null): string {
  if (!value) return 'Nunca'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Nunca'
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date)
}

function parseTimestampMs(value: string | null): number {
  if (!value) return -1
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : -1
}

function compareUsers(a: UserActivitySummaryContract, b: UserActivitySummaryContract, sortBy: SortKey): number {
  if (sortBy === 'connected_30d') {
    if (b.total_connected_seconds_30d !== a.total_connected_seconds_30d) {
      return b.total_connected_seconds_30d - a.total_connected_seconds_30d
    }
  } else if (sortBy === 'lessons') {
    if (b.completed_lessons_count !== a.completed_lessons_count) {
      return b.completed_lessons_count - a.completed_lessons_count
    }
  } else if (sortBy === 'last_connected') {
    if (a.is_online !== b.is_online) return a.is_online ? -1 : 1
    const diff = parseTimestampMs(b.last_connected_at) - parseTimestampMs(a.last_connected_at)
    if (diff !== 0) return diff
  }

  const labelA = (a.name || a.email).toLowerCase()
  const labelB = (b.name || b.email).toLowerCase()
  return labelA.localeCompare(labelB, 'es')
}

type DetailDrawerProps = {
  userId: number
  detail?: UserActivityDetailResponseContract
  loading: boolean
  error?: string
  onRefresh: () => void
}

function UserActivityDetailDrawer({ userId, detail, loading, error, onRefresh }: DetailDrawerProps) {
  const [advanceFilter, setAdvanceFilter] = useState<AdvanceFilter>('all')

  const groupedAdvances = useMemo(
    () => groupRecentAdvances(detail?.recent_advances || []),
    [detail]
  )

  const advanceFilterCounts = useMemo(() => {
    const items = detail?.recent_advances || []
    let evidences = 0
    let quizzes = 0
    let lessons = 0
    for (const item of items) {
      if (item.kind === 'evidence_submitted') evidences += 1
      else if (item.kind === 'quiz_attempt') quizzes += 1
      else lessons += 1
    }
    return { all: groupedAdvances.length, evidences, quizzes, lessons }
  }, [detail, groupedAdvances.length])

  const visibleAdvances = useMemo(() => {
    if (advanceFilter === 'all') return groupedAdvances
    return groupedAdvances.filter(item => item.kind === advanceFilter)
  }, [advanceFilter, groupedAdvances])

  if (loading && !detail) {
    return (
      <div className="mt-4 border-t border-slate-200 pt-4 text-sm text-slate-600">
        Cargando detalle de actividad...
      </div>
    )
  }

  if (error) {
    return (
      <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-red-200 pt-4 text-sm text-red-700">
        <span>{error}</span>
        <button
          type="button"
          onClick={onRefresh}
          className="rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50"
        >
          Reintentar
        </button>
      </div>
    )
  }

  if (!detail) return null

  const advanceTabs: Array<{ id: AdvanceFilter; label: string; count: number }> = [
    { id: 'all', label: 'Todos', count: advanceFilterCounts.all },
    { id: 'evidence_submitted', label: 'Evidencias', count: advanceFilterCounts.evidences },
    { id: 'quiz_attempt', label: 'Quizzes', count: advanceFilterCounts.quizzes },
    { id: 'lesson_completed', label: 'Lecciones', count: advanceFilterCounts.lessons }
  ]

  return (
    <div className="mt-4 border-t border-slate-200 pt-4" data-testid={`user-activity-detail-${userId}`}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-slate-500">
          Detalle actualizado el {formatActivityDateTime(detail.generated_at)}
        </p>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {loading ? 'Actualizando...' : 'Actualizar detalle'}
        </button>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <h4 className="text-sm font-semibold text-slate-900">Sesiones recientes</h4>
          {detail.recent_sessions.length > 0 ? (
            <ul className="mt-3 max-h-80 space-y-2.5 overflow-y-auto pr-1">
              {detail.recent_sessions.map(session => (
                <li key={session.id} className="rounded border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {formatDurationSeconds(session.duration_seconds)}
                    </span>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-semibold ${
                        session.is_open
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      {session.is_open ? 'En curso' : 'Finalizada'}
                    </span>
                  </div>
                  <p className="mt-1 text-slate-600">Inicio: {formatActivityDateTime(session.started_at)}</p>
                  <p className="text-slate-500">Última señal: {formatActivityDateTime(session.last_seen_at)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-slate-500">Todavía no hay sesiones registradas.</p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <h4 className="text-sm font-semibold text-slate-900">Progreso por roadmap</h4>
          {detail.roadmaps.length > 0 ? (
            <ul className="mt-3 max-h-80 space-y-2.5 overflow-y-auto pr-1">
              {detail.roadmaps.map(roadmap => {
                const statusBadge = ROADMAP_STATUS_BADGE[roadmap.status] || ROADMAP_STATUS_BADGE.started
                return (
                  <li key={roadmap.roadmap_id} className="rounded border border-slate-100 bg-slate-50 p-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <Link href={`/roadmaps/${roadmap.roadmap_id}`} className="font-semibold text-slate-900 hover:text-sky-700">
                        {roadmap.roadmap_title}
                      </Link>
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                        {roadmap.access_status === 'expired' ? (
                          <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                            {formatShortDateEs(roadmap.access_expires_at)
                              ? `Caducado · ${formatShortDateEs(roadmap.access_expires_at)}`
                              : 'Caducado'}
                          </span>
                        ) : roadmap.access_status === 'scheduled' ? (
                          <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-800">
                            {formatShortDateEs(roadmap.access_starts_at)
                              ? `Programado · desde ${formatShortDateEs(roadmap.access_starts_at)}`
                              : 'Programado'}
                          </span>
                        ) : roadmap.has_access === false ? (
                          <span className="rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 font-semibold text-rose-700">
                            Sin acceso
                          </span>
                        ) : roadmap.access_expires_at ? (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-semibold text-amber-800">
                            {`Hasta ${formatShortDateEs(roadmap.access_expires_at)}`}
                          </span>
                        ) : null}
                        <span className={`rounded-full border px-2 py-0.5 font-semibold ${statusBadge.className}`}>
                          {statusBadge.label}
                        </span>
                      </div>
                    </div>
                    {roadmap.access_origin && (roadmap.access_origin.direct || roadmap.access_origin.groups.length > 0) && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Acceso:{' '}
                        {roadmap.access_origin.direct && <span>asignación directa</span>}
                        {roadmap.access_origin.direct && roadmap.access_origin.groups.length > 0 && ' · '}
                        {roadmap.access_origin.groups.length > 0 && (
                          <span>
                            por grupo{' '}
                            {roadmap.access_origin.groups.map((group, index) => (
                              <React.Fragment key={group.id}>
                                {index > 0 && ', '}
                                <Link
                                  href={`/admin/groups?group=${group.id}`}
                                  className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
                                >
                                  {group.name}
                                </Link>
                              </React.Fragment>
                            ))}
                          </span>
                        )}
                      </p>
                    )}
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full rounded-full bg-sky-600"
                        style={{ width: `${Math.max(0, Math.min(100, roadmap.progress_percentage))}%` }}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-slate-600">
                      <span>
                        {roadmap.completed_lessons_count}/{roadmap.total_lessons_count} lecciones ({roadmap.progress_percentage}%)
                      </span>
                    </div>
                    <p className="mt-1 text-slate-500">Última actividad: {formatActivityDateTime(roadmap.last_activity_at)}</p>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="mt-3 text-xs text-slate-500">Sin progreso en roadmaps asignados.</p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <h4 className="text-sm font-semibold text-slate-900">Últimos avances</h4>
          {detail.recent_advances.length > 0 ? (
            <>
              <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar últimos avances">
                {advanceTabs.map(tab => {
                  const active = advanceFilter === tab.id
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setAdvanceFilter(tab.id)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                        active
                          ? 'border-sky-600 bg-sky-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {tab.count > 0 ? `${tab.label} (${tab.count})` : tab.label}
                    </button>
                  )
                })}
              </div>

              {visibleAdvances.length > 0 ? (
                <ul className="mt-3 max-h-80 space-y-2.5 overflow-y-auto pr-1">
                  {visibleAdvances.map(item => {
                    if (item.type === 'lesson_group') {
                      const badge = ADVANCE_KIND_BADGE.lesson_completed
                      return (
                        <li key={item.key} className="rounded border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className={`rounded-full border px-2 py-0.5 font-semibold ${badge.className}`}>
                              {item.count === 1 ? badge.label : `${item.count} lecciones completadas`}
                            </span>
                            <span className="text-slate-500">{formatActivityDateTime(item.occurred_at)}</span>
                          </div>
                          {item.module_title && (
                            <p className="mt-1 font-medium text-slate-900">{item.module_title}</p>
                          )}
                          {item.roadmap_title && (
                            <p className="text-[11px] text-slate-500">{item.roadmap_title}</p>
                          )}
                          {item.count === 1 && item.lessons[0] && (
                            <p className="mt-1 text-slate-600">{item.lessons[0]}</p>
                          )}
                          {item.count > 1 && item.lessons.length > 0 && (
                            <details className="mt-1.5">
                              <summary className="cursor-pointer font-semibold text-sky-700 hover:underline">
                                Ver lecciones ({item.lessons.length})
                              </summary>
                              <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-slate-600">
                                {item.lessons.map(title => (
                                  <li key={title}>{title}</li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </li>
                      )
                    }

                    const { advance } = item
                    const badge = ADVANCE_KIND_BADGE[advance.kind] || ADVANCE_KIND_BADGE.quiz_attempt
                    const reviewBadge = advance.review_status
                      ? (EVIDENCE_REVIEW_BADGE[advance.review_status] || EVIDENCE_REVIEW_BADGE.pendiente)
                      : null
                    return (
                      <li key={item.key} className="rounded border border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className={`rounded-full border px-2 py-0.5 font-semibold ${badge.className}`}>
                            {badge.label}
                          </span>
                          <span className="text-slate-500">{formatActivityDateTime(advance.occurred_at)}</span>
                        </div>
                        {advance.module_title && (
                          <p className="mt-1 font-medium text-slate-900">{advance.module_title}</p>
                        )}
                        {advance.roadmap_title && (
                          <p className="text-[11px] text-slate-500">{advance.roadmap_title}</p>
                        )}
                        {advance.kind === 'quiz_attempt' && (
                          <p className="mt-1 text-slate-600">
                            Resultado: {advance.score ?? 0}/{advance.max_score ?? 0} ({advance.percentage ?? 0}%)
                          </p>
                        )}
                        {advance.kind === 'evidence_submitted' && reviewBadge && (
                          <p className="mt-1">
                            <span className={`inline-block rounded-full border px-2 py-0.5 font-semibold ${reviewBadge.className}`}>
                              Estado: {reviewBadge.label}
                            </span>
                          </p>
                        )}
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="mt-3 text-xs text-slate-500">Sin avances de este tipo.</p>
              )}
            </>
          ) : (
            <p className="mt-3 text-xs text-slate-500">Sin avances registrados recientemente.</p>
          )}
        </div>
      </div>
    </div>
  )
}

type AdminUserActivitySectionProps = {
  isAdmin: boolean
  activity: UserActivityListResponseContract | null
  loading: boolean
  error: string
  onRetry: () => void
}

export default function AdminUserActivitySection({
  isAdmin,
  activity,
  loading,
  error,
  onRetry
}: AdminUserActivitySectionProps) {
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [minOfflineValue, setMinOfflineValue] = useState('')
  const [minOfflineUnit, setMinOfflineUnit] = useState<OfflineDurationUnit>('days')
  const [sortBy, setSortBy] = useState<SortKey>('last_connected')
  const [showAll, setShowAll] = useState(false)
  const [expandedUserIds, setExpandedUserIds] = useState<Record<number, boolean>>({})
  const [detailsByUserId, setDetailsByUserId] = useState<Record<number, UserActivityDetailResponseContract>>({})
  const [detailLoadingByUserId, setDetailLoadingByUserId] = useState<Record<number, boolean>>({})
  const [detailErrorByUserId, setDetailErrorByUserId] = useState<Record<number, string>>({})

  const fetchUserDetail = useCallback(async (userId: number) => {
    setDetailLoadingByUserId(prev => ({ ...prev, [userId]: true }))
    setDetailErrorByUserId(prev => {
      if (!prev[userId]) return prev
      const next = { ...prev }
      delete next[userId]
      return next
    })

    try {
      const res = await fetch(`/api/admin/users/${userId}/activity`)
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setDetailErrorByUserId(prev => ({
          ...prev,
          [userId]: data?.error || 'No se pudo cargar el detalle de actividad.'
        }))
        return
      }
      setDetailsByUserId(prev => ({ ...prev, [userId]: data }))
    } catch {
      setDetailErrorByUserId(prev => ({
        ...prev,
        [userId]: 'No se pudo conectar con el servidor.'
      }))
    } finally {
      setDetailLoadingByUserId(prev => ({ ...prev, [userId]: false }))
    }
  }, [])

  const toggleDetail = useCallback((userId: number) => {
    const currentlyOpen = Boolean(expandedUserIds[userId])
    setExpandedUserIds(prev => ({ ...prev, [userId]: !currentlyOpen }))
    if (!currentlyOpen && !detailsByUserId[userId] && !detailLoadingByUserId[userId]) {
      void fetchUserDetail(userId)
    }
  }, [detailLoadingByUserId, detailsByUserId, expandedUserIds, fetchUserDetail])

  const counts = useMemo(() => {
    const users = activity?.users || []
    let onlineCount = 0
    let connected30dCount = 0
    for (const user of users) {
      if (user.is_online) onlineCount += 1
      if (user.sessions_count_30d > 0) connected30dCount += 1
    }
    return {
      total: users.length,
      online: onlineCount,
      connected30d: connected30dCount
    }
  }, [activity])

  const parsedMinOffline = useMemo(() => {
    const trimmed = minOfflineValue.trim()
    if (!trimmed) return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }, [minOfflineValue])

  const hasActiveFilters = Boolean(
    search.trim() || roleFilter !== 'all' || statusFilter !== 'all' || minOfflineValue.trim()
  )

  const clearFilters = useCallback(() => {
    setSearch('')
    setRoleFilter('all')
    setStatusFilter('all')
    setMinOfflineValue('')
  }, [])

  const filteredUsers = useMemo(() => {
    const users = activity?.users || []
    const normalizedSearch = search.trim().toLowerCase()
    const generatedMs = parseTimestampMs(activity?.generated_at ?? null)
    const referenceNowMs = generatedMs >= 0 ? generatedMs : Date.now()

    return users
      .filter(user => {
        if (isAdmin && roleFilter !== 'all' && user.role !== roleFilter) return false
        if (statusFilter === 'online' && !user.is_online) return false
        if (statusFilter === 'connected_30d' && user.sessions_count_30d <= 0) return false
        if (statusFilter === 'never' && user.last_connected_at !== null) return false
        if (!matchesOfflineThreshold(user, referenceNowMs, parsedMinOffline, minOfflineUnit)) return false

        if (normalizedSearch) {
          const hayName = (user.name || '').toLowerCase().includes(normalizedSearch)
          const hayEmail = user.email.toLowerCase().includes(normalizedSearch)
          if (!hayName && !hayEmail) return false
        }
        return true
      })
      .slice()
      .sort((a, b) => compareUsers(a, b, sortBy))
  }, [activity, isAdmin, minOfflineUnit, parsedMinOffline, roleFilter, search, sortBy, statusFilter])

  const visibleUsers = useMemo(
    () => (showAll ? filteredUsers : filteredUsers.slice(0, DEFAULT_VISIBLE_COUNT)),
    [filteredUsers, showAll]
  )

  return (
    <section className="panel mt-6 p-5" aria-labelledby="user-activity-title">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-sm font-semibold uppercase tracking-[0.14em] text-sky-700">Seguimiento</p>
          <h2 id="user-activity-title" className="mt-1 text-xl font-semibold text-slate-950">
            {isAdmin ? 'Actividad y conexiones de usuarios' : 'Actividad y conexiones de tus alumnos'}
          </h2>
        </div>
        {activity && (
          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-emerald-700">
              {counts.online} en línea
            </span>
            <span className="rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-sky-700">
              {counts.connected30d} conectados ({activity.activity_window_days} d)
            </span>
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-slate-700">
              {counts.total} total
            </span>
          </div>
        )}
      </div>

      {error ? (
        <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          <span>{error}</span>
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Reintentar
          </button>
        </div>
      ) : loading ? (
        <p className="mt-4 text-sm text-slate-600">Cargando conexiones y actividad...</p>
      ) : activity ? (
        <>
          <div className="mt-4 flex flex-wrap items-center gap-2.5">
            <input
              type="search"
              value={search}
              onChange={event => setSearch(event.target.value)}
              aria-label="Buscar usuario por nombre o correo"
              placeholder="Buscar por nombre o correo..."
              className="min-w-[200px] flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400"
            />
            {isAdmin && (
              <select
                value={roleFilter}
                onChange={event => setRoleFilter(event.target.value as RoleFilter)}
                aria-label="Filtrar por rol"
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
              >
                <option value="all">Todos los roles</option>
                <option value="user">Alumnos</option>
                <option value="mentor">Mentores</option>
              </select>
            )}
            <select
              value={statusFilter}
              onChange={event => setStatusFilter(event.target.value as StatusFilter)}
              aria-label="Filtrar por estado de conexión"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
            >
              <option value="all">Todos los estados</option>
              <option value="online">En línea</option>
              <option value="connected_30d">Conectados ({activity.activity_window_days} d)</option>
              <option value="never">Sin conexiones</option>
            </select>
            <div className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-900">
              <span className="whitespace-nowrap text-xs font-medium text-slate-600">Sin conexión ≥</span>
              <input
                type="number"
                min={1}
                step={1}
                inputMode="numeric"
                value={minOfflineValue}
                onChange={event => setMinOfflineValue(event.target.value)}
                aria-label="Tiempo mínimo sin conexión"
                placeholder="Ej. 7"
                className="w-16 border-0 bg-transparent p-0.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <select
                value={minOfflineUnit}
                onChange={event => setMinOfflineUnit(event.target.value as OfflineDurationUnit)}
                aria-label="Unidad de tiempo sin conexión"
                className="border-l border-slate-200 bg-transparent pl-1.5 text-xs font-medium text-slate-700 focus:outline-none"
              >
                <option value="days">días</option>
                <option value="hours">horas</option>
              </select>
            </div>
            <select
              value={sortBy}
              onChange={event => setSortBy(event.target.value as SortKey)}
              aria-label="Ordenar actividad"
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
            >
              <option value="last_connected">Ordenar: Última conexión</option>
              <option value="connected_30d">Ordenar: Tiempo conectado (30 d)</option>
              <option value="lessons">Ordenar: Lecciones completadas</option>
              <option value="name">Ordenar: Nombre (A-Z)</option>
            </select>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Limpiar filtros
              </button>
            )}
          </div>

          <div className="mt-4">
            {activity.users.length === 0 ? (
              <p className="text-sm text-slate-500">
                {isAdmin
                  ? 'Todavía no hay mentores ni alumnos registrados.'
                  : 'Todavía no tienes alumnos asignados.'}
              </p>
            ) : filteredUsers.length === 0 ? (
              <p className="text-sm text-slate-500">
                No hay usuarios que coincidan con los filtros actuales.
              </p>
            ) : (
              <>
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                  {visibleUsers.map(user => {
                    const isExpanded = Boolean(expandedUserIds[user.user_id])
                    return (
                      <article
                        key={user.user_id}
                        data-testid={`activity-user-row-${user.user_id}`}
                      >
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleDetail(user.user_id)}
                          className="grid w-full cursor-pointer gap-2.5 px-4 py-3 text-left transition hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1.15fr)_minmax(0,1.15fr)_auto] lg:items-center lg:gap-4"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                aria-hidden="true"
                                className={`h-2 w-2 shrink-0 rounded-full ${user.is_online ? 'bg-emerald-500' : 'bg-slate-300'}`}
                              />
                              <span className="truncate font-semibold text-slate-950">{user.name || user.email}</span>
                              {user.is_online && (
                                <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                  En línea
                                </span>
                              )}
                              {isAdmin && user.role === 'mentor' && (
                                <span className="rounded-full border border-purple-200 bg-purple-50 px-2 py-0.5 text-[11px] font-semibold text-purple-700">
                                  Mentor
                                </span>
                              )}
                              {!user.is_active && (
                                <span className="rounded-full border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                                  Inactivo
                                </span>
                              )}
                            </div>
                            {user.name && (
                              <p className="mt-0.5 truncate pl-4 text-xs text-slate-500">{user.email}</p>
                            )}
                          </div>

                          <div className="text-xs text-slate-600">
                            <p className="font-medium text-slate-900">
                              {user.last_connected_at ? formatActivityDateTime(user.last_connected_at) : 'Sin conexiones'}
                            </p>
                            <p className="mt-0.5 text-slate-500">
                              Última sesión: <strong className="font-semibold text-slate-700">{formatDurationSeconds(user.last_session_duration_seconds)}</strong>
                              {' · '}30 d: <strong className="font-semibold text-slate-700">{formatDurationSeconds(user.total_connected_seconds_30d)}</strong> ({user.sessions_count_30d})
                            </p>
                          </div>

                          <div className="text-xs text-slate-600">
                            <p className="font-medium text-slate-900">
                              {user.completed_lessons_count}/{user.total_lessons_count} lecciones
                            </p>
                            <p className="mt-0.5 truncate text-slate-500">
                              {formatAdvanceSummary(user)}
                            </p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-slate-500 lg:justify-end">
                            <span>{isExpanded ? 'Ocultar detalle' : 'Ver detalle'}</span>
                            <span aria-hidden="true" className="text-[11px]">{isExpanded ? '▲' : '▼'}</span>
                          </div>
                        </button>

                        {isExpanded && (
                          <div className="px-4 pb-3">
                            <UserActivityDetailDrawer
                              userId={user.user_id}
                              detail={detailsByUserId[user.user_id]}
                              loading={Boolean(detailLoadingByUserId[user.user_id])}
                              error={detailErrorByUserId[user.user_id]}
                              onRefresh={() => { void fetchUserDetail(user.user_id) }}
                            />
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>

                {filteredUsers.length > DEFAULT_VISIBLE_COUNT && (
                  <div className="mt-3 flex justify-center">
                    <button
                      type="button"
                      onClick={() => setShowAll(prev => !prev)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {showAll ? 'Mostrar menos' : `Mostrar todos (${filteredUsers.length})`}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </>
      ) : null}
    </section>
  )
}

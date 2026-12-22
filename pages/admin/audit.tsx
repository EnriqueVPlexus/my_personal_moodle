import React, { useEffect, useMemo, useRef, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import Layout from '../../components/Layout'
import { useAuth } from '../../components/AuthProvider'
import { branding } from '../../lib/branding'
import type { AuditLogEntryContract } from '../../lib/contracts'
import {
  actionLabel,
  entityLabel,
  formatAuditDayHeading,
  getAuditEventPresentation,
  type AuditEventPresentation,
  type AuditNameLookup
} from '../../lib/domains/audit/presentation'

type AuditRow = AuditLogEntryContract

const SYSTEM_ACTOR_KEY = '__system__'
const AUDIT_PAGE_SIZE = 200

function normalizeSearchText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function toLocalDateKey(value: string | Date): string | null {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return null

  const year = parsed.getFullYear()
  const month = String(parsed.getMonth() + 1).padStart(2, '0')
  const day = String(parsed.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function localDateBoundaryToIso(dateKey: string, boundary: 'start' | 'end'): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const local =
    boundary === 'start'
      ? new Date(year, month - 1, day, 0, 0, 0, 0)
      : new Date(year, month - 1, day, 23, 59, 59, 999)
  return Number.isNaN(local.getTime()) ? null : local.toISOString()
}

function buildAuditLogsUrl(dateFrom: string, dateTo: string, offset: number): string {
  const params = new URLSearchParams()
  if (dateFrom) {
    const fromIso = localDateBoundaryToIso(dateFrom, 'start')
    if (fromIso) params.set('from', fromIso)
  }
  if (dateTo) {
    const toIso = localDateBoundaryToIso(dateTo, 'end')
    if (toIso) params.set('to', toIso)
  }
  if (offset > 0) {
    params.set('limit', String(AUDIT_PAGE_SIZE))
    params.set('offset', String(offset))
  }
  const qs = params.toString()
  return qs ? `/api/audit-logs?${qs}` : '/api/audit-logs'
}

export default function AuditPage() {
  const { isAdmin, loading } = useAuth()
  const [logs, setLogs] = useState<AuditRow[]>([])
  const [searchQuery, setSearchQuery] = useState('')
  const [entityFilter, setEntityFilter] = useState('all')
  const [actionFilter, setActionFilter] = useState('all')
  const [actorFilter, setActorFilter] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [isFetching, setIsFetching] = useState(false)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [fetchError, setFetchError] = useState<string | null>(null)
  const [loadedOffset, setLoadedOffset] = useState(0)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [expandedLogIds, setExpandedLogIds] = useState<Record<number, boolean>>({})
  const requestSeqRef = useRef(0)
  const [names, setNames] = useState<AuditNameLookup>({})

  function toggleLogExpanded(id: number) {
    setExpandedLogIds(current => ({ ...current, [id]: !current[id] }))
  }

  const isDateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo)

  // Resolve ids in event details to names; best effort, ids stay as "#id" if a list fails.
  useEffect(() => {
    if (!isAdmin) return
    let cancelled = false
    async function loadList(url: string): Promise<Array<Record<string, unknown>>> {
      try {
        const res = await fetch(url)
        if (!res.ok) return []
        const data: unknown = await res.json()
        return Array.isArray(data) ? (data as Array<Record<string, unknown>>) : []
      } catch {
        return []
      }
    }
    function toMap(rows: Array<Record<string, unknown>>, label: (row: Record<string, unknown>) => unknown) {
      const map = new Map<number, string>()
      for (const row of rows) {
        const value = label(row)
        if (row.id != null && typeof value === 'string' && value) map.set(Number(row.id), value)
      }
      return map
    }
    void Promise.all([loadList('/api/users'), loadList('/api/roadmaps'), loadList('/api/admin/courses')])
      .then(([users, roadmaps, courses]) => {
        if (cancelled) return
        setNames({
          users: toMap(users, row => row.name || row.email),
          roadmaps: toMap(roadmaps, row => row.title),
          courses: toMap(courses, row => row.title)
        })
      })
    return () => {
      cancelled = true
    }
  }, [isAdmin])

  useEffect(() => {
    if (!isAdmin || isDateRangeInvalid) return

    requestSeqRef.current += 1
    const seq = requestSeqRef.current

    setIsFetching(true)
    setFetchError(null)

    fetch(buildAuditLogsUrl(dateFrom, dateTo, 0))
      .then(async res => {
        if (seq !== requestSeqRef.current) return
        if (!res.ok) {
          setFetchError('No se pudieron cargar los eventos de auditoría.')
          setLogs([])
          setHasMore(false)
          setLoadedOffset(0)
          setIsFetching(false)
          return
        }
        const data: AuditRow[] = await res.json()
        if (seq !== requestSeqRef.current) return
        const hasMoreHeader = res.headers?.get?.('X-Has-More')
        setLogs(data)
        setLoadedOffset(data.length)
        setHasMore(hasMoreHeader === 'true' || (hasMoreHeader == null && data.length >= AUDIT_PAGE_SIZE))
        setIsFetching(false)
      })
      .catch(() => {
        if (seq !== requestSeqRef.current) return
        setFetchError('No se pudieron cargar los eventos de auditoría.')
        setLogs([])
        setHasMore(false)
        setLoadedOffset(0)
        setIsFetching(false)
      })
  }, [isAdmin, dateFrom, dateTo, isDateRangeInvalid, reloadNonce])

  async function handleLoadMore() {
    if (!hasMore || isFetching || isLoadingMore || isDateRangeInvalid) return

    const seq = requestSeqRef.current
    setIsLoadingMore(true)
    setFetchError(null)

    try {
      const res = await fetch(buildAuditLogsUrl(dateFrom, dateTo, loadedOffset))
      if (seq !== requestSeqRef.current) return
      if (!res.ok) {
        setFetchError('No se pudieron cargar más eventos de auditoría.')
        setIsLoadingMore(false)
        return
      }
      const batch: AuditRow[] = await res.json()
      if (seq !== requestSeqRef.current) return
      const hasMoreHeader = res.headers?.get?.('X-Has-More')
      const nextHasMore =
        hasMoreHeader === 'true' || (hasMoreHeader == null && batch.length >= AUDIT_PAGE_SIZE)

      setLogs(prev => {
        const seenIds = new Set(prev.map(item => item.id))
        const uniqueNew = batch.filter(item => !seenIds.has(item.id))
        return [...prev, ...uniqueNew]
      })
      setLoadedOffset(prev => prev + batch.length)
      setHasMore(nextHasMore)
    } catch {
      if (seq !== requestSeqRef.current) return
      setFetchError('No se pudieron cargar más eventos de auditoría.')
    } finally {
      if (seq === requestSeqRef.current) {
        setIsLoadingMore(false)
      }
    }
  }

  const entityOptions = useMemo(
    () => Array.from(new Set(logs.map(log => log.entity_type).filter(Boolean))).sort(),
    [logs]
  )

  const actionOptions = useMemo(
    () => Array.from(new Set(logs.map(log => log.action).filter(Boolean))).sort(),
    [logs]
  )

  const actorOptions = useMemo(
    () => Array.from(new Set(logs.map(log => log.actor_email || SYSTEM_ACTOR_KEY))).sort(),
    [logs]
  )

  const presentationsById = useMemo(() => {
    const map = new Map<number, AuditEventPresentation>()
    for (const log of logs) {
      map.set(log.id, getAuditEventPresentation(log, names))
    }
    return map
  }, [logs, names])

  const hasActiveFilters = Boolean(
    searchQuery.trim() || entityFilter !== 'all' || actionFilter !== 'all' || actorFilter !== 'all' || dateFrom || dateTo
  )

  const filteredLogs = useMemo(() => {
    if (isDateRangeInvalid) return []

    const normalizedQuery = normalizeSearchText(searchQuery)
    return logs.filter(log => {
      if (entityFilter !== 'all' && log.entity_type !== entityFilter) return false
      if (actionFilter !== 'all' && log.action !== actionFilter) return false
      if (actorFilter !== 'all') {
        const logActorKey = log.actor_email || SYSTEM_ACTOR_KEY
        if (logActorKey !== actorFilter) return false
      }
      if (dateFrom || dateTo) {
        const logDate = toLocalDateKey(log.created_at)
        if (!logDate) return false
        if (dateFrom && logDate < dateFrom) return false
        if (dateTo && logDate > dateTo) return false
      }
      if (normalizedQuery) {
        const view = presentationsById.get(log.id)
        const haystack = [
          view?.searchableText ?? '',
          log.actor_email || 'sistema',
          log.action,
          actionLabel(log.action),
          log.entity_type,
          entityLabel(log.entity_type),
          log.entity_id ?? '',
          log.details ?? '',
          log.ip_address ?? ''
        ].join(' ')
        if (!normalizeSearchText(haystack).includes(normalizedQuery)) return false
      }
      return true
    })
  }, [logs, presentationsById, searchQuery, entityFilter, actionFilter, actorFilter, dateFrom, dateTo, isDateRangeInvalid])

  const groupedLogs = useMemo(() => {
    const groups: Array<{ dateKey: string; label: string; items: AuditRow[] }> = []
    const byKey = new Map<string, { dateKey: string; label: string; items: AuditRow[] }>()
    for (const log of filteredLogs) {
      const dateKey = toLocalDateKey(log.created_at) ?? 'unknown'
      let group = byKey.get(dateKey)
      if (!group) {
        group = { dateKey, label: formatAuditDayHeading(dateKey), items: [] }
        byKey.set(dateKey, group)
        groups.push(group)
      }
      group.items.push(log)
    }
    return groups
  }, [filteredLogs])

  function clearFilters() {
    setSearchQuery('')
    setEntityFilter('all')
    setActionFilter('all')
    setActorFilter('all')
    setDateFrom('')
    setDateTo('')
  }

  if (loading) {
    return (
      <Layout>
        <main className="container py-8 text-sm text-slate-600">Comprobando permisos...</main>
      </Layout>
    )
  }

  if (!isAdmin) {
    return (
      <Layout>
        <main className="container py-8">
          <section className="rounded-lg border border-red-200 bg-red-50 p-6 text-red-800">
            <h1 className="text-xl font-bold">No autorizado</h1>
            <p className="mt-2 text-sm">Necesitas una cuenta admin para consultar auditoría.</p>
            <Link href="/login" className="mt-4 inline-flex rounded-md bg-red-700 px-3 py-2 text-sm font-semibold text-white">Entrar</Link>
          </section>
        </main>
      </Layout>
    )
  }

  return (
    <Layout>
      <Head>
        <title>{`Auditoría | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container py-8">
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Admin</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Auditoría</h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Últimas acciones sensibles realizadas por usuarios admin.
            </p>
          </div>
        </section>

        <section className="container grid gap-3 py-8">
          <div className="panel grid gap-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-slate-600">
                {hasActiveFilters
                  ? `Mostrando ${filteredLogs.length} de ${logs.length} ${logs.length === 1 ? 'evento' : 'eventos'}`
                  : `${logs.length} ${logs.length === 1 ? 'evento' : 'eventos'}`}
                {hasMore ? ' (hay más disponibles)' : ''}
              </span>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setReloadNonce(prev => prev + 1)}
                  disabled={isFetching || isLoadingMore}
                  className="text-sm font-semibold text-slate-600 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {isFetching ? 'Actualizando...' : 'Actualizar'}
                </button>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-sm font-semibold text-sky-700 hover:text-sky-900"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
            </div>
            <input
              type="search"
              aria-label="Buscar en auditoría"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Buscar por actor, acción, entidad, ID o detalles..."
              className="form-field"
            />
            <div className="grid gap-2 sm:grid-cols-3">
              <select
                aria-label="Filtrar por entidad"
                value={entityFilter}
                onChange={e => setEntityFilter(e.target.value)}
                className="form-field"
              >
                <option value="all">Todas las entidades</option>
                {entityOptions.map(option => (
                  <option key={option} value={option}>{entityLabel(option)}</option>
                ))}
              </select>
              <select
                aria-label="Filtrar por acción"
                value={actionFilter}
                onChange={e => setActionFilter(e.target.value)}
                className="form-field"
              >
                <option value="all">Todas las acciones</option>
                {actionOptions.map(option => (
                  <option key={option} value={option}>{actionLabel(option)}</option>
                ))}
              </select>
              <select
                aria-label="Filtrar por actor"
                value={actorFilter}
                onChange={e => setActorFilter(e.target.value)}
                className="form-field"
              >
                <option value="all">Todos los actores</option>
                {actorOptions.map(option => (
                  <option key={option} value={option}>{option === SYSTEM_ACTOR_KEY ? 'Sistema' : option}</option>
                ))}
              </select>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-slate-600">
                Desde
                <input
                  type="date"
                  aria-label="Filtrar desde fecha"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={e => setDateFrom(e.target.value)}
                  className="form-field"
                />
              </label>
              <label className="grid gap-1 text-xs font-medium text-slate-600">
                Hasta
                <input
                  type="date"
                  aria-label="Filtrar hasta fecha"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={e => setDateTo(e.target.value)}
                  className="form-field"
                />
              </label>
            </div>
            {isDateRangeInvalid && (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                La fecha «Desde» no puede ser posterior a la fecha «Hasta».
              </p>
            )}
            {fetchError && (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                {fetchError}
              </p>
            )}
          </div>

          {isFetching && logs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">
              Cargando eventos de auditoría...
            </p>
          ) : logs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">
              {hasActiveFilters
                ? 'No hay eventos que coincidan con los filtros actuales.'
                : 'Todavía no hay eventos de auditoría.'}
            </p>
          ) : filteredLogs.length === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">
              No hay eventos que coincidan con los filtros actuales.
            </p>
          ) : (
            <>
              <div className="grid gap-5">
                {groupedLogs.map(group => (
                  <div key={group.dateKey} className="grid gap-2">
                    <div className="flex items-center justify-between gap-2 px-1">
                      <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                        {group.label}
                      </h2>
                      <span className="text-xs text-slate-400">
                        {group.items.length} {group.items.length === 1 ? 'evento' : 'eventos'}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
                      {group.items.map(log => {
                        const view = presentationsById.get(log.id) ?? getAuditEventPresentation(log, names)
                        const isExpanded = Boolean(expandedLogIds[log.id])
                        const isoTimestamp =
                          typeof log.created_at === 'string' ? log.created_at : new Date(log.created_at).toISOString()

                        return (
                          <article key={log.id} className={isExpanded ? 'bg-slate-50/50' : 'bg-white'}>
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() => toggleLogExpanded(log.id)}
                              className="flex w-full flex-col gap-1 px-4 py-3 text-left transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-sky-500 md:grid md:grid-cols-[4rem_13.5rem_minmax(0,1fr)_12rem_1.25rem] md:items-center md:gap-3"
                            >
                              <div className="flex items-center justify-between gap-2 md:contents">
                                <time
                                  dateTime={isoTimestamp}
                                  title={view.exactDate}
                                  className="text-xs font-medium tabular-nums text-slate-500"
                                >
                                  {view.formattedTime || view.formattedDate}
                                </time>
                                <h3 className="truncate text-sm font-semibold text-slate-950">
                                  {view.title}
                                </h3>
                                <span aria-hidden="true" className="text-xs text-slate-400 md:order-last md:text-right">
                                  {isExpanded ? '▲' : '▼'}
                                </span>
                              </div>
                              <p className="truncate text-sm text-slate-700">
                                {view.targetSummary}
                              </p>
                              <span className="truncate text-xs text-slate-500 md:text-right">
                                {view.actorLabel}
                              </span>
                            </button>

                            {isExpanded && (() => {
                              const hasExtraContent = Boolean(
                                view.entityHref || view.extraFields.length > 0 || view.plainDetails
                              )

                              return (
                                <div className="grid gap-3 border-t border-slate-200/80 bg-slate-50/70 px-4 py-3">
                                  {view.entityHref && (
                                    <div>
                                      <Link
                                        href={view.entityHref}
                                        className="text-xs font-semibold text-sky-700 hover:underline"
                                      >
                                        Abrir {view.entityRef}
                                      </Link>
                                    </div>
                                  )}

                                  {view.extraFields.length > 0 && (
                                    <dl className="flex flex-wrap gap-2">
                                      {view.extraFields.map(field => (
                                        <div
                                          key={`${field.label}-${field.value}`}
                                          className="inline-flex flex-wrap items-baseline gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs"
                                        >
                                          <dt className="font-medium text-slate-500">{field.label}:</dt>
                                          <dd className="text-slate-800">{field.value}</dd>
                                        </div>
                                      ))}
                                    </dl>
                                  )}

                                  {view.plainDetails && (
                                    <p className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
                                      {view.plainDetails}
                                    </p>
                                  )}

                                  <div
                                    className={`${hasExtraContent ? 'border-t border-slate-200/70 pt-3 ' : ''}text-xs text-slate-500`}
                                  >
                                    <p className="font-medium text-slate-600">Detalle técnico</p>
                                    <div className="mt-2 grid gap-2 rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-700">
                                      <div className="flex flex-wrap gap-x-4 gap-y-1">
                                        <span>
                                          <strong>Evento:</strong> <code>{log.action}</code>
                                        </span>
                                        <span>
                                          <strong>Entidad:</strong>{' '}
                                          <code>
                                            {log.entity_type}
                                            {log.entity_id ? ` #${log.entity_id}` : ''}
                                          </code>
                                        </span>
                                        <span>
                                          <strong>Fecha:</strong> <span>{view.formattedDate}</span>
                                        </span>
                                        {log.ip_address && (
                                          <span>
                                            <strong>IP:</strong> <code>{log.ip_address}</code>
                                          </span>
                                        )}
                                      </div>
                                      {view.rawJson && (
                                        <pre className="overflow-x-auto rounded border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-700">
                                          {view.rawJson}
                                        </pre>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              )
                            })()}
                          </article>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
              {!isDateRangeInvalid && hasMore && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={isFetching || isLoadingMore}
                    className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {isLoadingMore ? 'Cargando más eventos...' : 'Cargar más eventos'}
                  </button>
                </div>
              )}
            </>
          )}
        </section>
      </main>
    </Layout>
  )
}

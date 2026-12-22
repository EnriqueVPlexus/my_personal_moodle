import React, { useCallback, useEffect, useMemo, useState } from 'react'
import Head from 'next/head'
import Layout from '../../components/Layout'
import { useAuth } from '../../components/AuthProvider'
import { branding } from '../../lib/branding'
import {
  ISSUE_CATEGORIES,
  ISSUE_STATUSES,
  type IssueCategory,
  type IssueReport,
  type IssueStatus
} from '../../lib/domains/issues/types'
import {
  formatIssueDate,
  formatIssueDayHeading,
  formatIssueTime,
  ISSUE_CATEGORY_BADGE_CLASSES,
  ISSUE_CATEGORY_LABELS,
  ISSUE_STATUS_BADGE_CLASSES,
  ISSUE_STATUS_LABELS
} from '../../lib/domains/issues/presentation'

const MAX_ADMIN_NOTE_LENGTH = 2000

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function toLocalDateKey(value: string): string | null {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function parseTimestamp(value: string): number {
  const time = Date.parse(value)
  return Number.isFinite(time) ? time : 0
}

type IssueSortOrder = 'newest' | 'oldest'

type IssueDraft = {
  status: IssueStatus
  admin_note: string
}

export default function AdminIssuesPage() {
  const { isAdmin, loading: authLoading } = useAuth()

  const [issues, setIssues] = useState<IssueReport[]>([])
  const [loadingRows, setLoadingRows] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [statusFilter, setStatusFilter] = useState<'all' | IssueStatus>('all')
  const [categoryFilter, setCategoryFilter] = useState<'all' | IssueCategory>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sortOrder, setSortOrder] = useState<IssueSortOrder>('newest')

  const [expandedIds, setExpandedIds] = useState<Record<number, boolean>>({})
  const [drafts, setDrafts] = useState<Record<number, IssueDraft>>({})
  const [savingId, setSavingId] = useState<number | null>(null)
  const [cardFeedback, setCardFeedback] = useState<Record<number, { type: 'error' | 'success'; message: string } | undefined>>({})

  const load = useCallback(async () => {
    setLoadingRows(true)
    setLoadError('')
    try {
      const res = await fetch('/api/issues')
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setLoadError(data?.error || 'No se pudieron cargar las incidencias.')
        return
      }
      const list = Array.isArray(data) ? (data as IssueReport[]) : []
      setIssues(list)
      const nextDrafts: Record<number, IssueDraft> = {}
      list.forEach(item => {
        nextDrafts[item.id] = {
          status: item.status,
          admin_note: item.admin_note || ''
        }
      })
      setDrafts(nextDrafts)
    } catch {
      setLoadError('No se pudo conectar con el servidor.')
    } finally {
      setLoadingRows(false)
    }
  }, [])

  useEffect(() => {
    if (isAdmin) {
      load()
    }
  }, [isAdmin, load])

  const statusCounts = useMemo(() => {
    const counts: Record<IssueStatus, number> = {
      open: 0,
      in_review: 0,
      resolved: 0,
      dismissed: 0
    }
    issues.forEach(item => {
      counts[item.status] = (counts[item.status] || 0) + 1
    })
    return counts
  }, [issues])

  const isDateRangeInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo)

  const hasActiveFilters = Boolean(
    statusFilter !== 'all' ||
      categoryFilter !== 'all' ||
      searchQuery.trim() ||
      dateFrom ||
      dateTo ||
      sortOrder !== 'newest'
  )

  const filteredIssues = useMemo(() => {
    if (isDateRangeInvalid) return []

    const normalized = normalizeSearchText(searchQuery)
    const matching = issues.filter(item => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false
      if (dateFrom || dateTo) {
        const createdKey = toLocalDateKey(item.created_at)
        if (!createdKey) return false
        if (dateFrom && createdKey < dateFrom) return false
        if (dateTo && createdKey > dateTo) return false
      }
      if (normalized) {
        const haystack = [
          item.title,
          item.description,
          item.page_path || '',
          item.reporter_name || '',
          item.reporter_email,
          `#${item.id}`
        ]
          .map(normalizeSearchText)
          .join(' ')
        if (!haystack.includes(normalized)) return false
      }
      return true
    })

    return [...matching].sort((a, b) => {
      const diff = parseTimestamp(a.created_at) - parseTimestamp(b.created_at)
      if (diff !== 0) {
        return sortOrder === 'newest' ? -diff : diff
      }
      return sortOrder === 'newest' ? b.id - a.id : a.id - b.id
    })
  }, [issues, statusFilter, categoryFilter, searchQuery, dateFrom, dateTo, sortOrder, isDateRangeInvalid])

  const groupedIssues = useMemo(() => {
    const groups: Array<{ dateKey: string; label: string; items: IssueReport[] }> = []
    const byKey = new Map<string, { dateKey: string; label: string; items: IssueReport[] }>()
    for (const issue of filteredIssues) {
      const dateKey = toLocalDateKey(issue.created_at) ?? 'unknown'
      let group = byKey.get(dateKey)
      if (!group) {
        group = { dateKey, label: formatIssueDayHeading(dateKey), items: [] }
        byKey.set(dateKey, group)
        groups.push(group)
      }
      group.items.push(issue)
    }
    return groups
  }, [filteredIssues])

  function clearFilters() {
    setStatusFilter('all')
    setCategoryFilter('all')
    setSearchQuery('')
    setDateFrom('')
    setDateTo('')
    setSortOrder('newest')
  }

  function toggleExpanded(issueId: number) {
    setExpandedIds(current => ({ ...current, [issueId]: !current[issueId] }))
  }

  function updateDraft(issue: IssueReport, patch: Partial<IssueDraft>) {
    setDrafts(current => {
      const base = current[issue.id] ?? { status: issue.status, admin_note: issue.admin_note || '' }
      return {
        ...current,
        [issue.id]: { ...base, ...patch }
      }
    })
    setCardFeedback(current => ({ ...current, [issue.id]: undefined }))
  }

  async function handleSaveIssue(issue: IssueReport) {
    const draft = drafts[issue.id] ?? { status: issue.status, admin_note: issue.admin_note || '' }
    setSavingId(issue.id)
    setCardFeedback(current => ({ ...current, [issue.id]: undefined }))

    try {
      const res = await fetch(`/api/issues/${issue.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: draft.status,
          admin_note: draft.admin_note.trim() || null
        })
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setCardFeedback(current => ({
          ...current,
          [issue.id]: { type: 'error', message: data?.error || 'No se pudo actualizar la incidencia.' }
        }))
        return
      }

      const updated = data as IssueReport
      setIssues(current => current.map(item => (item.id === updated.id ? updated : item)))
      setDrafts(current => ({
        ...current,
        [updated.id]: {
          status: updated.status,
          admin_note: updated.admin_note || ''
        }
      }))
      setCardFeedback(current => ({
        ...current,
        [updated.id]: { type: 'success', message: 'Cambios guardados.' }
      }))
    } catch {
      setCardFeedback(current => ({
        ...current,
        [issue.id]: { type: 'error', message: 'No se pudo conectar con el servidor.' }
      }))
    } finally {
      setSavingId(null)
    }
  }

  if (authLoading) {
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
            <p className="mt-2 text-sm">Necesitas una cuenta de administrador para gestionar incidencias.</p>
          </section>
        </main>
      </Layout>
    )
  }

  return (
    <Layout>
      <Head>
        <title>{`Gestión de incidencias | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container flex flex-col gap-4 py-8 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Administración</p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Gestión de incidencias</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
                Revisa errores técnicos, erratas y sugerencias enviadas por los usuarios internos y actualiza su estado.
              </p>
            </div>
            <button
              type="button"
              onClick={load}
              disabled={loadingRows}
              className="self-start rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 md:self-auto"
            >
              Actualizar
            </button>
          </div>
        </section>

        <section className="container py-8 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {ISSUE_STATUSES.map(status => {
              const active = statusFilter === status
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(current => (current === status ? 'all' : status))}
                  className={`panel p-4 text-left transition hover:border-sky-300 ${
                    active ? 'ring-2 ring-sky-500 border-sky-400' : ''
                  }`}
                >
                  <span className="block text-2xl font-bold text-slate-950">{statusCounts[status]}</span>
                  <span className="mt-1 inline-block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    {ISSUE_STATUS_LABELS[status]}
                  </span>
                </button>
              )
            })}
          </div>

          <div className="panel p-4 space-y-3">
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label htmlFor="admin-issues-search" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Buscar
                </label>
                <input
                  id="admin-issues-search"
                  type="search"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Título, autor, ruta o descripción..."
                  className="mt-1 form-field bg-white"
                />
              </div>

              <div>
                <label htmlFor="admin-issues-status" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Estado
                </label>
                <select
                  id="admin-issues-status"
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value as 'all' | IssueStatus)}
                  className="mt-1 form-field bg-white"
                >
                  <option value="all">Todos los estados</option>
                  {ISSUE_STATUSES.map(status => (
                    <option key={status} value={status}>
                      {ISSUE_STATUS_LABELS[status]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="admin-issues-category" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Categoría
                </label>
                <select
                  id="admin-issues-category"
                  value={categoryFilter}
                  onChange={e => setCategoryFilter(e.target.value as 'all' | IssueCategory)}
                  className="mt-1 form-field bg-white"
                >
                  <option value="all">Todas las categorías</option>
                  {ISSUE_CATEGORIES.map(category => (
                    <option key={category} value={category}>
                      {ISSUE_CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label htmlFor="admin-issues-date-from" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Desde
                </label>
                <input
                  id="admin-issues-date-from"
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={e => setDateFrom(e.target.value)}
                  className="mt-1 form-field bg-white"
                />
              </div>

              <div>
                <label htmlFor="admin-issues-date-to" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Hasta
                </label>
                <input
                  id="admin-issues-date-to"
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={e => setDateTo(e.target.value)}
                  className="mt-1 form-field bg-white"
                />
              </div>

              <div>
                <label htmlFor="admin-issues-sort" className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Ordenar por fecha
                </label>
                <select
                  id="admin-issues-sort"
                  value={sortOrder}
                  onChange={e => setSortOrder(e.target.value as IssueSortOrder)}
                  className="mt-1 form-field bg-white"
                >
                  <option value="newest">Más recientes primero</option>
                  <option value="oldest">Más antiguas primero</option>
                </select>
              </div>
            </div>

            {isDateRangeInvalid && (
              <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
                La fecha «Desde» no puede ser posterior a «Hasta».
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
              <span>
                Mostrando {filteredIssues.length} de {issues.length} incidencias
              </span>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="font-semibold text-sky-700 hover:underline"
                >
                  Limpiar filtros
                </button>
              )}
            </div>
          </div>

          {loadingRows ? (
            <p className="text-sm text-slate-600">Cargando incidencias...</p>
          ) : loadError ? (
            <div role="alert" className="panel flex flex-wrap items-center justify-between gap-3 border-red-200 bg-red-50 p-4 text-sm text-red-700">
              <span>{loadError}</span>
              <button
                type="button"
                onClick={load}
                className="rounded-md bg-red-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-red-800"
              >
                Reintentar
              </button>
            </div>
          ) : issues.length === 0 ? (
            <div className="panel p-6 text-sm text-slate-600">
              No hay incidencias registradas todavía.
            </div>
          ) : filteredIssues.length === 0 ? (
            <div className="panel p-6 text-sm text-slate-600">
              No hay incidencias que coincidan con los filtros actuales.
            </div>
          ) : (
            <div className="grid gap-5">
              {groupedIssues.map(group => (
                <section key={group.dateKey} aria-label={group.label} className="grid gap-2.5">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                      {group.label}
                    </h2>
                    <span className="text-xs text-slate-400">
                      {group.items.length} {group.items.length === 1 ? 'incidencia' : 'incidencias'}
                    </span>
                  </div>
                  <div className="grid gap-3">
                    {group.items.map(issue => {
                const isExpanded = Boolean(expandedIds[issue.id])
                const draft = drafts[issue.id] ?? { status: issue.status, admin_note: issue.admin_note || '' }
                const feedback = cardFeedback[issue.id]
                const isSaving = savingId === issue.id
                const hasUnsavedChanges =
                  draft.status !== issue.status ||
                  draft.admin_note.trim() !== (issue.admin_note || '').trim()
                const reporterLabel = issue.reporter_name
                  ? `${issue.reporter_name} (${issue.reporter_email})`
                  : issue.reporter_email

                return (
                  <div
                    key={issue.id}
                    className={`overflow-hidden rounded-lg border bg-white transition ${
                      isExpanded ? 'border-sky-200 shadow-md' : 'border-slate-200 shadow-sm'
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleExpanded(issue.id)}
                      className={`flex w-full items-start justify-between gap-4 p-4 text-left transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500 ${
                        isExpanded ? 'rounded-t-lg' : 'rounded-lg'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-500">#{issue.id}</span>
                          <span className="font-semibold text-slate-950">{issue.title}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          <span>{reporterLabel}</span>
                          <span aria-hidden="true">·</span>
                          <time
                            dateTime={issue.created_at}
                            title={formatIssueDate(issue.created_at)}
                            className="tabular-nums"
                          >
                            {formatIssueTime(issue.created_at) || formatIssueDate(issue.created_at)}
                          </time>
                          {issue.page_path && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="max-w-xs truncate rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                                {issue.page_path}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${ISSUE_CATEGORY_BADGE_CLASSES[issue.category]}`}
                        >
                          {ISSUE_CATEGORY_LABELS[issue.category]}
                        </span>
                        <span
                          className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${ISSUE_STATUS_BADGE_CLASSES[issue.status]}`}
                        >
                          {ISSUE_STATUS_LABELS[issue.status]}
                        </span>
                        <span aria-hidden="true" className="ml-1 text-xs text-slate-500">
                          {isExpanded ? '▲' : '▼'}
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="space-y-4 border-t border-slate-200 bg-slate-50/80 p-5 text-sm">
                        <div className="rounded-lg border border-slate-200 bg-white p-4">
                          <dl className="grid gap-3 border-b border-slate-100 pb-3 text-xs sm:grid-cols-3">
                            <div>
                              <dt className="font-semibold uppercase tracking-wider text-slate-500">Reportado por</dt>
                              <dd className="mt-1 font-medium text-slate-900">
                                {issue.reporter_name || 'Sin nombre'}
                              </dd>
                              <dd className="truncate text-slate-500">{issue.reporter_email}</dd>
                            </div>
                            <div>
                              <dt className="font-semibold uppercase tracking-wider text-slate-500">Fecha de envío</dt>
                              <dd className="mt-1 font-medium text-slate-900">{formatIssueDate(issue.created_at)}</dd>
                            </div>
                            <div>
                              <dt className="font-semibold uppercase tracking-wider text-slate-500">Lugar afectado</dt>
                              <dd className="mt-1">
                                {issue.page_path ? (
                                  <span className="inline-block break-words rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-800">
                                    {issue.page_path}
                                  </span>
                                ) : (
                                  <span className="italic text-slate-400">No especificado</span>
                                )}
                              </dd>
                            </div>
                          </dl>

                          <div className="pt-3">
                            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                              Descripción del aviso
                            </h3>
                            <p className="mt-1.5 whitespace-pre-wrap leading-6 text-slate-800">{issue.description}</p>
                          </div>
                        </div>

                        <div className="rounded-lg border border-slate-200 bg-white p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                              Gestión y respuesta
                            </h3>
                            {issue.reviewed_at && (
                              <span className="text-xs text-slate-500">
                                Última revisión: {formatIssueDate(issue.reviewed_at)}
                                {issue.reviewed_by_email ? ` · por ${issue.reviewed_by_name || issue.reviewed_by_email}` : ''}
                              </span>
                            )}
                          </div>

                          <div className="mt-3 space-y-4">
                            <div className="sm:max-w-xs">
                              <label
                                htmlFor={`issue-status-${issue.id}`}
                                className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                              >
                                Estado
                              </label>
                              <select
                                id={`issue-status-${issue.id}`}
                                value={draft.status}
                                onChange={e => updateDraft(issue, { status: e.target.value as IssueStatus })}
                                className="mt-1 form-field bg-white"
                              >
                                {ISSUE_STATUSES.map(status => (
                                  <option key={status} value={status}>
                                    {ISSUE_STATUS_LABELS[status]}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <label
                                  htmlFor={`issue-note-${issue.id}`}
                                  className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                                >
                                  Nota de administración
                                </label>
                                <span className="text-xs text-slate-500">
                                  {draft.admin_note.length}/{MAX_ADMIN_NOTE_LENGTH}
                                </span>
                              </div>
                              <textarea
                                id={`issue-note-${issue.id}`}
                                rows={3}
                                maxLength={MAX_ADMIN_NOTE_LENGTH}
                                value={draft.admin_note}
                                onChange={e => updateDraft(issue, { admin_note: e.target.value })}
                                placeholder="Respuesta visible para el autor o notas internas de resolución..."
                                className="mt-1 form-field bg-white"
                              />
                            </div>
                          </div>

                          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-1">
                            <div className="min-w-0 flex-1">
                              {feedback ? (
                                <p
                                  role={feedback.type === 'error' ? 'alert' : 'status'}
                                  className={`rounded-md p-2.5 text-sm ${
                                    feedback.type === 'error'
                                      ? 'bg-red-50 text-red-700'
                                      : 'bg-emerald-50 text-emerald-800'
                                  }`}
                                >
                                  {feedback.message}
                                </p>
                              ) : hasUnsavedChanges ? (
                                <span className="text-xs font-medium text-amber-700">Cambios sin guardar</span>
                              ) : null}
                            </div>

                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => handleSaveIssue(issue)}
                              className="shrink-0 rounded-md bg-slate-950 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {isSaving ? 'Guardando...' : 'Guardar cambios'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </section>
      </main>
    </Layout>
  )
}

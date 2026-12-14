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
  ISSUE_CATEGORY_BADGE_CLASSES,
  ISSUE_CATEGORY_LABELS,
  ISSUE_STATUS_BADGE_CLASSES,
  ISSUE_STATUS_LABELS
} from '../../lib/domains/issues/presentation'

const MAX_ADMIN_NOTE_LENGTH = 2000

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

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

  const hasActiveFilters = Boolean(
    statusFilter !== 'all' || categoryFilter !== 'all' || searchQuery.trim()
  )

  const filteredIssues = useMemo(() => {
    const normalized = normalizeSearchText(searchQuery)
    return issues.filter(item => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false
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
  }, [issues, statusFilter, categoryFilter, searchQuery])

  function clearFilters() {
    setStatusFilter('all')
    setCategoryFilter('all')
    setSearchQuery('')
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
            <div className="grid gap-3">
              {filteredIssues.map(issue => {
                const isExpanded = Boolean(expandedIds[issue.id])
                const draft = drafts[issue.id] ?? { status: issue.status, admin_note: issue.admin_note || '' }
                const feedback = cardFeedback[issue.id]
                const isSaving = savingId === issue.id
                const reporterLabel = issue.reporter_name
                  ? `${issue.reporter_name} (${issue.reporter_email})`
                  : issue.reporter_email

                return (
                  <div key={issue.id} className="rounded-lg border border-slate-200 bg-white shadow-sm">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleExpanded(issue.id)}
                      className="flex w-full items-start justify-between gap-4 rounded-lg p-4 text-left transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-500">#{issue.id}</span>
                          <span className="font-semibold text-slate-950">{issue.title}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                          <span>{reporterLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatIssueDate(issue.created_at)}</span>
                          {issue.page_path && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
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
                      <div className="space-y-4 border-t border-slate-200 bg-slate-50/70 p-4 text-sm">
                        <div>
                          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                            Descripción del aviso
                          </h2>
                          <p className="mt-1 whitespace-pre-wrap leading-6 text-slate-800">{issue.description}</p>
                        </div>

                        {issue.reviewed_at && (
                          <p className="text-xs text-slate-500">
                            Última revisión: {formatIssueDate(issue.reviewed_at)}
                            {issue.reviewed_by_email ? ` · por ${issue.reviewed_by_name || issue.reviewed_by_email}` : ''}
                          </p>
                        )}

                        <div className="grid gap-4 md:grid-cols-[220px_1fr]">
                          <div>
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

                        {feedback && (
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
                        )}

                        <div className="flex justify-end">
                          <button
                            type="button"
                            disabled={isSaving}
                            onClick={() => handleSaveIssue(issue)}
                            className="rounded-md bg-slate-950 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {isSaving ? 'Guardando...' : 'Guardar cambios'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </section>
      </main>
    </Layout>
  )
}

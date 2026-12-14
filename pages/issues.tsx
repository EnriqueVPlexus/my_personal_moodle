import React, { useCallback, useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import Layout from '../components/Layout'
import { useAuth } from '../components/AuthProvider'
import { branding } from '../lib/branding'
import {
  ISSUE_CATEGORIES,
  type IssueCategory,
  type IssueReport
} from '../lib/domains/issues/types'
import {
  formatIssueDate,
  ISSUE_CATEGORY_BADGE_CLASSES,
  ISSUE_CATEGORY_DESCRIPTIONS,
  ISSUE_CATEGORY_LABELS,
  ISSUE_STATUS_BADGE_CLASSES,
  ISSUE_STATUS_LABELS
} from '../lib/domains/issues/presentation'

const MAX_TITLE_LENGTH = 150
const MAX_PAGE_PATH_LENGTH = 300
const MAX_DESCRIPTION_LENGTH = 3000

export default function IssuesPage() {
  const router = useRouter()
  const routerRef = useRef(router)
  routerRef.current = router
  const prefilledFromRef = useRef(false)
  const { user, loading: authLoading } = useAuth()

  const [issues, setIssues] = useState<IssueReport[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [category, setCategory] = useState<IssueCategory>('bug')
  const [title, setTitle] = useState('')
  const [pagePath, setPagePath] = useState('')
  const [description, setDescription] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitSuccess, setSubmitSuccess] = useState('')

  const redirectToLogin = useCallback(() => {
    const nextPath = routerRef.current.asPath || '/issues'
    routerRef.current.push(`/login?next=${encodeURIComponent(nextPath)}`)
  }, [])

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const res = await fetch('/api/issues?mine=1')
      if (res.status === 401) {
        redirectToLogin()
        return
      }
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setLoadError(data?.error || 'No se pudieron cargar tus avisos.')
        return
      }
      setIssues(Array.isArray(data) ? data : [])
    } catch {
      setLoadError('No se pudo conectar con el servidor.')
    } finally {
      setLoading(false)
    }
  }, [redirectToLogin])

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      redirectToLogin()
      return
    }
    load()
  }, [authLoading, user, load, redirectToLogin])

  useEffect(() => {
    if (prefilledFromRef.current || !router.isReady) return
    const rawFrom = router.query.from
    if (typeof rawFrom === 'string') {
      const trimmed = rawFrom.trim()
      if (trimmed) {
        setPagePath(trimmed.slice(0, MAX_PAGE_PATH_LENGTH))
        prefilledFromRef.current = true
      }
    }
  }, [router.isReady, router.query.from])

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitError('')
    setSubmitSuccess('')

    const trimmedTitle = title.trim()
    const trimmedDescription = description.trim()
    const trimmedPagePath = pagePath.trim()

    if (!trimmedTitle) {
      setSubmitError('El título es obligatorio.')
      return
    }
    if (!trimmedDescription) {
      setSubmitError('La descripción es obligatoria.')
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch('/api/issues', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          title: trimmedTitle,
          description: trimmedDescription,
          page_path: trimmedPagePath || null
        })
      })
      if (res.status === 401) {
        redirectToLogin()
        return
      }
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        setSubmitError(data?.error || 'No se pudo enviar el aviso.')
        return
      }
      if (data) {
        setIssues(prev => [data as IssueReport, ...prev])
      }
      setCategory('bug')
      setTitle('')
      setPagePath('')
      setDescription('')
      setSubmitSuccess('Aviso enviado correctamente. El equipo de administración lo revisará.')
    } catch {
      setSubmitError('No se pudo conectar con el servidor.')
    } finally {
      setSubmitting(false)
    }
  }

  if (authLoading || !user) {
    return (
      <Layout>
        <main className="container py-8 text-sm text-slate-600">Cargando avisos...</main>
      </Layout>
    )
  }

  return (
    <Layout>
      <Head>
        <title>{`Avisos e incidencias | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container py-8">
            <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Soporte interno</p>
            <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Avisos e incidencias</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
              Comunica errores técnicos, erratas en los contenidos o sugerencias de mejora y consulta el estado de tus avisos enviados.
            </p>
          </div>
        </section>

        <section className="container py-8 space-y-8">
          <div className="panel p-6">
            <h2 className="text-xl font-bold text-slate-950">Nuevo aviso</h2>
            <p className="mt-1 text-sm text-slate-600">
              Describe lo ocurrido con el mayor detalle posible para que el equipo pueda revisarlo rápidamente.
            </p>

            <form onSubmit={handleSubmit} className="mt-4 space-y-4">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <label htmlFor="issue-category" className="block text-sm font-medium text-slate-800">
                    Categoría
                  </label>
                  <select
                    id="issue-category"
                    value={category}
                    onChange={e => setCategory(e.target.value as IssueCategory)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
                  >
                    {ISSUE_CATEGORIES.map(option => (
                      <option key={option} value={option}>
                        {ISSUE_CATEGORY_LABELS[option]}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1 text-xs text-slate-500">{ISSUE_CATEGORY_DESCRIPTIONS[category]}</p>
                </div>

                <div>
                  <label htmlFor="issue-page-path" className="block text-sm font-medium text-slate-800">
                    Página o módulo afectado (opcional)
                  </label>
                  <input
                    id="issue-page-path"
                    type="text"
                    maxLength={MAX_PAGE_PATH_LENGTH}
                    value={pagePath}
                    onChange={e => setPagePath(e.target.value)}
                    placeholder="Ej. /modules/4 o /roadmaps/1"
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="issue-title" className="block text-sm font-medium text-slate-800">
                  Título
                </label>
                <input
                  id="issue-title"
                  type="text"
                  required
                  maxLength={MAX_TITLE_LENGTH}
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Resumen breve del problema o sugerencia"
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
                />
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="issue-description" className="block text-sm font-medium text-slate-800">
                    Descripción
                  </label>
                  <span className="text-xs text-slate-500">
                    {description.length}/{MAX_DESCRIPTION_LENGTH}
                  </span>
                </div>
                <textarea
                  id="issue-description"
                  rows={4}
                  required
                  maxLength={MAX_DESCRIPTION_LENGTH}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Pasos para reproducir el problema, errata detectada o detalle de la propuesta..."
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
                />
              </div>

              {submitError && (
                <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
                  {submitError}
                </p>
              )}

              {submitSuccess && (
                <p role="status" className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800">
                  {submitSuccess}
                </p>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-md bg-slate-950 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting ? 'Enviando...' : 'Enviar aviso'}
                </button>
              </div>
            </form>
          </div>

          <section aria-labelledby="my-issues-heading" className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h2 id="my-issues-heading" className="text-xl font-bold text-slate-950">
                  Mis avisos
                </h2>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                  {issues.length}
                </span>
              </div>
              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Actualizar
              </button>
            </div>

            {loading ? (
              <p className="text-sm text-slate-600">Cargando tus avisos...</p>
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
                Todavía no has enviado ningún aviso.
              </div>
            ) : (
              <div className="space-y-4">
                {issues.map(issue => (
                  <article key={issue.id} className="panel p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-slate-500">#{issue.id}</span>
                          <h3 className="text-base font-bold text-slate-950">{issue.title}</h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span>{formatIssueDate(issue.created_at)}</span>
                          {issue.page_path && (
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-slate-700">
                              {issue.page_path}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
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
                      </div>
                    </div>

                    <p className="whitespace-pre-wrap text-sm leading-6 text-slate-700">{issue.description}</p>

                    {issue.admin_note && (
                      <div className="rounded-md border border-sky-200 bg-sky-50/70 p-3 text-sm text-slate-800">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold uppercase tracking-wide text-sky-800">
                            Respuesta del equipo
                          </span>
                          {issue.reviewed_at && (
                            <span className="text-xs text-slate-500">{formatIssueDate(issue.reviewed_at)}</span>
                          )}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{issue.admin_note}</p>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </section>
      </main>
    </Layout>
  )
}

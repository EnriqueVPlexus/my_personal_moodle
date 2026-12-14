import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import Layout from '../components/Layout'
import IssueLocationCombobox, {
  CUSTOM_LOCATION_KEY,
  type IssueLocationOption
} from '../components/IssueLocationCombobox'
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

type CatalogRoadmapSummary = {
  id: number
  title: string
}

type CatalogModuleSummary = {
  id: number
  roadmap_id: number
  position?: number | null
  title: string
}

function buildSectionOptions(isAdmin: boolean, isMentor: boolean): IssueLocationOption[] {
  const options: IssueLocationOption[] = [
    { key: 'section:home', path: '/', label: 'Inicio', group: 'section', storedValue: 'Inicio (/)' },
    { key: 'section:roadmaps', path: '/roadmaps', label: 'Catálogo de Roadmaps', group: 'section', storedValue: 'Catálogo de Roadmaps (/roadmaps)' },
    { key: 'section:my-roadmaps', path: '/my-roadmaps', label: 'Mi progreso', group: 'section', storedValue: 'Mi progreso (/my-roadmaps)' },
    { key: 'section:portfolio', path: '/portfolio', label: 'Mi Portfolio', group: 'section', storedValue: 'Mi Portfolio (/portfolio)' },
    { key: 'section:profile', path: '/profile', label: 'Mi perfil', group: 'section', storedValue: 'Mi perfil (/profile)' }
  ]

  if (isAdmin || isMentor) {
    options.push(
      { key: 'section:admin-dashboard', path: '/admin', label: 'Dashboard de administración', group: 'section', storedValue: 'Dashboard (/admin)' },
      { key: 'section:admin-users', path: '/admin/users', label: isAdmin ? 'Gestión de usuarios' : 'Mis alumnos', group: 'section', storedValue: 'Usuarios (/admin/users)' },
      { key: 'section:admin-evidences', path: '/admin/evidences', label: 'Revisión de evidencias', group: 'section', storedValue: 'Evidencias (/admin/evidences)' }
    )
  }

  if (isAdmin) {
    options.push(
      { key: 'section:admin-import', path: '/admin/import-roadmap', label: 'Importar roadmap JSON', group: 'section', storedValue: 'Importar JSON (/admin/import-roadmap)' },
      { key: 'section:admin-audit', path: '/admin/audit', label: 'Registro de auditoría', group: 'section', storedValue: 'Auditoría (/admin/audit)' }
    )
  }

  return options
}

export default function IssuesPage() {
  const router = useRouter()
  const routerRef = useRef(router)
  routerRef.current = router
  const userTouchedLocationRef = useRef(false)
  const { user, isAdmin, isMentor, loading: authLoading } = useAuth()

  const [issues, setIssues] = useState<IssueReport[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [catalogRoadmaps, setCatalogRoadmaps] = useState<CatalogRoadmapSummary[]>([])
  const [catalogModules, setCatalogModules] = useState<CatalogModuleSummary[]>([])

  const [category, setCategory] = useState<IssueCategory>('bug')
  const [title, setTitle] = useState('')
  const [selectedLocationKey, setSelectedLocationKey] = useState('')
  const [customLocation, setCustomLocation] = useState('')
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

  const loadLocations = useCallback(async () => {
    try {
      const [roadmapsRes, modulesRes] = await Promise.all([
        fetch('/api/roadmaps'),
        fetch('/api/modules')
      ])
      if (roadmapsRes.ok) {
        const data = await roadmapsRes.json().catch(() => null)
        if (Array.isArray(data)) {
          setCatalogRoadmaps(data)
        }
      }
      if (modulesRes.ok) {
        const data = await modulesRes.json().catch(() => null)
        if (Array.isArray(data)) {
          setCatalogModules(data)
        }
      }
    } catch {
      // Non-blocking: sections and manual entry remain available even if catalog lookup fails.
    }
  }, [])

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      redirectToLogin()
      return
    }
    load()
    loadLocations()
  }, [authLoading, user, load, loadLocations, redirectToLogin])

  const locationOptions = useMemo<IssueLocationOption[]>(() => {
    const sections = buildSectionOptions(isAdmin, isMentor)
    const roadmapTitleById = new Map<number, string>()
    const roadmapOptions: IssueLocationOption[] = catalogRoadmaps.map(roadmap => {
      roadmapTitleById.set(roadmap.id, roadmap.title)
      const path = `/roadmaps/${roadmap.id}`
      return {
        key: `roadmap:${roadmap.id}`,
        path,
        label: roadmap.title,
        group: 'roadmap',
        storedValue: `Roadmap: ${roadmap.title} (${path})`.slice(0, MAX_PAGE_PATH_LENGTH)
      }
    })
    const moduleOptions: IssueLocationOption[] = [...catalogModules]
      .sort((a, b) => (a.position ?? a.id) - (b.position ?? b.id) || a.id - b.id)
      .map(mod => {
        const path = `/modules/${mod.id}`
        const roadmapTitle = roadmapTitleById.get(mod.roadmap_id)
        return {
          key: `module:${mod.id}`,
          path,
          label: mod.title,
          sublabel: roadmapTitle,
          group: 'module',
          parentKey: `roadmap:${mod.roadmap_id}`,
          storedValue: `${roadmapTitle ? `${roadmapTitle} · ` : ''}${mod.title} (${path})`.slice(0, MAX_PAGE_PATH_LENGTH)
        }
      })
    return [...sections, ...roadmapOptions, ...moduleOptions]
  }, [isAdmin, isMentor, catalogRoadmaps, catalogModules])

  useEffect(() => {
    if (userTouchedLocationRef.current || !router.isReady) return
    const rawFrom = router.query.from
    if (typeof rawFrom !== 'string') return

    const trimmedFrom = rawFrom.trim()
    if (!trimmedFrom) return

    const basePath = trimmedFrom.split(/[?#]/)[0] || trimmedFrom
    const matched = locationOptions.find(option => option.path === basePath)
    if (matched) {
      setSelectedLocationKey(matched.key)
      setCustomLocation('')
    } else {
      setSelectedLocationKey(CUSTOM_LOCATION_KEY)
      setCustomLocation(trimmedFrom.slice(0, MAX_PAGE_PATH_LENGTH))
    }
  }, [router.isReady, router.query.from, locationOptions])

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSubmitError('')
    setSubmitSuccess('')

    const trimmedTitle = title.trim()
    const trimmedDescription = description.trim()
    const selectedOption = selectedLocationKey && selectedLocationKey !== CUSTOM_LOCATION_KEY
      ? locationOptions.find(option => option.key === selectedLocationKey) ?? null
      : null
    const resolvedPagePath = selectedLocationKey === CUSTOM_LOCATION_KEY
      ? (customLocation.trim() || null)
      : (selectedOption?.storedValue ?? null)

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
          page_path: resolvedPagePath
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
      setSelectedLocationKey('')
      setCustomLocation('')
      userTouchedLocationRef.current = false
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

                <IssueLocationCombobox
                  options={locationOptions}
                  selectedKey={selectedLocationKey}
                  customValue={customLocation}
                  maxLength={MAX_PAGE_PATH_LENGTH}
                  onSelectKey={key => {
                    userTouchedLocationRef.current = true
                    setSelectedLocationKey(key)
                  }}
                  onCustomValueChange={value => {
                    userTouchedLocationRef.current = true
                    setCustomLocation(value)
                  }}
                />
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
                            <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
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

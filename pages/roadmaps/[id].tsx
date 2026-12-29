import React, { useCallback, useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import Link from 'next/link'
import Layout from '../../components/Layout'
import { formatShortDateEs } from '../../components/AccessWindowEditor'
import ModuleLearningContent from '../../components/ModuleLearningContent'
import { getDeliveryStatusPresentation } from '../../components/ModuleEvidencePanel'
import ModuleForm from '../../components/ModuleForm'
import { useAuth } from '../../components/AuthProvider'
import { branding } from '../../lib/branding'
import type { RoadmapDetailModule, RoadmapDetailProgress, RoadmapDetailResponse } from '../../lib/contracts'
import {
  LearningModule,
  asEvaluationWeights,
  asTextList
} from '../../lib/domains/content/presentation'

type ModuleProgress = NonNullable<RoadmapDetailModule['progress']>
type ModuleProgressStatus = ModuleProgress['status']
type RoadmapProgress = RoadmapDetailProgress
type RoadmapModule = LearningModule & Pick<RoadmapDetailModule, 'progress' | 'has_evidence' | 'evidence_review_status'>
type RoadmapDetail = Omit<RoadmapDetailResponse, 'modules'> & { modules?: RoadmapModule[] }

function formatWeekCount(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '')
}

function formatDuration(min: number, max: number) {
  if (min === max) return `${formatWeekCount(min)} ${min === 1 ? 'semana' : 'semanas'}`
  return `${formatWeekCount(min)}-${formatWeekCount(max)} semanas`
}

function parseWeekDuration(duration: string) {
  const normalized = duration.toLowerCase().replace(/,/g, '.')
  const range = normalized.match(/(\d+(?:\.\d+)?)\s*(?:-|–|a|o)\s*(\d+(?:\.\d+)?)\s*seman/)
  if (range) return [Number(range[1]), Number(range[2])]

  const single = normalized.match(/(\d+(?:\.\d+)?)\s*seman/)
  if (single) return [Number(single[1]), Number(single[1])]

  return null
}

function estimateDuration(modules: LearningModule[]) {
  let min = 0
  let max = 0

  modules.forEach(module => {
    const parsed = parseWeekDuration(module.duration || '')
    if (!parsed) return
    min += parsed[0]
    max += parsed[1]
  })

  if (!min) return 'Por definir'
  return formatDuration(min, max)
}

function moduleDisclosureKey(module: LearningModule, index: number) {
  return String(module.id ?? `${module.position ?? index}-${module.title}`)
}

function formatStudyTime(totalSeconds: number) {
  if (!totalSeconds) return '0 min'
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)

  if (!hours) return `${Math.max(1, minutes)} min`
  if (!minutes) return `${hours} h`
  return `${hours} h ${minutes} min`
}

function roadmapStatusLabel(status: RoadmapProgress['status']) {
  if (status === 'completed') return 'Completado'
  if (status === 'paused') return 'Sin actividad (+14 días)'
  if (status === 'in_progress') return 'En curso'
  return 'Iniciado'
}

function moduleStatusLabel(status: ModuleProgressStatus) {
  if (status === 'completed') return 'Completado'
  if (status === 'in_progress') return 'En curso'
  return 'No iniciado'
}

function moduleStatusClass(status: ModuleProgressStatus) {
  if (status === 'completed') return 'bg-emerald-50 text-emerald-700'
  if (status === 'in_progress') return 'bg-sky-50 text-sky-700'
  return 'bg-slate-100 text-slate-600'
}

function moduleLevelLabel(level: LearningModule['level']) {
  if (level === 'beginner') return 'Inicial'
  if (level === 'intermediate') return 'Intermedio'
  if (level === 'advanced') return 'Avanzado'
  if (level === 'capstone') return 'Proyecto final'
  return 'Sin clasificar'
}

function formatPublishedAt(value?: string) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString('es-ES')
}

export default function RoadmapDetailPage() {
  const router = useRouter()
  const { id } = router.query
  const {
    isAdmin,
    user,
    loading: authLoading,
    canManageRoadmap,
    canParticipateInRoadmap,
    roadmapAccessWindows = []
  } = useAuth()
  const currentRoadmapWindow = roadmapAccessWindows.find(w => w.roadmap_id === Number(id))
  const [roadmap, setRoadmap] = useState<RoadmapDetail | null>(null)
  const [openModuleKeys, setOpenModuleKeys] = useState<Set<string>>(new Set())
  const [showRoadmapGuide, setShowRoadmapGuide] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [editingRoadmap, setEditingRoadmap] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editCategory, setEditCategory] = useState('')
  const [editTopics, setEditTopics] = useState('')
  const [editDuration, setEditDuration] = useState('')
  const [editDurationMin, setEditDurationMin] = useState('')
  const [editDurationMax, setEditDurationMax] = useState('')
  const [editVersion, setEditVersion] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [adminActionBusy, setAdminActionBusy] = useState(false)
  const [adminActionError, setAdminActionError] = useState('')
  const routerRef = useRef(router)
  routerRef.current = router

  const load = useCallback(async () => {
    if (!id) return
    setLoadError('')
    try {
      const res = await fetch(`/api/roadmaps/${id}`)
      if (res.status === 401) {
        routerRef.current.push(`/login?next=${encodeURIComponent(routerRef.current.asPath)}`)
        return
      }
      if (!res.ok) {
        setRoadmap(null)
        if (res.status === 404) {
          if (currentRoadmapWindow?.status === 'scheduled') {
            const startLabel = formatShortDateEs(currentRoadmapWindow.next_starts_at)
            setLoadError(
              startLabel
                ? `Este roadmap está programado y estará disponible a partir del ${startLabel}.`
                : 'Este roadmap está programado y todavía no está disponible.'
            )
          } else if (currentRoadmapWindow?.status === 'expired') {
            const endLabel = formatShortDateEs(currentRoadmapWindow.latest_expired_at)
            setLoadError(
              endLabel
                ? `Tu acceso a este roadmap caducó el ${endLabel}. Tu progreso y entregas anteriores se conservan en tu historial.`
                : 'Tu acceso a este roadmap ha caducado. Tu progreso y entregas anteriores se conservan en tu historial.'
            )
          } else {
            setLoadError('El roadmap no existe o no tienes acceso.')
          }
        } else {
          setLoadError('No se pudo cargar el roadmap.')
        }
        return
      }
      const data = await res.json()
      setRoadmap(data)
    } catch {
      setLoadError('No se pudo conectar con el servidor.')
    }
  }, [currentRoadmapWindow, id])

  useEffect(() => {
    if (!authLoading && !user) {
      void routerRef.current.push(`/login?next=${encodeURIComponent(routerRef.current.asPath)}`)
    }
  }, [authLoading, user])

  useEffect(() => {
    if (authLoading || !user) return
    void load()
  }, [authLoading, load, user])

  useEffect(() => {
    setOpenModuleKeys(new Set())
    setShowRoadmapGuide(false)
  }, [roadmap?.id])

  function openEditForm() {
    if (!roadmap) return
    setEditTitle(roadmap.title || '')
    setEditCategory(roadmap.category?.label || '')
    setEditTopics((roadmap.topics || []).map(t => t.label).join(', '))
    setEditDuration(roadmap.duration || '')
    setEditDurationMin(roadmap.duration_weeks_min !== null && roadmap.duration_weeks_min !== undefined ? String(roadmap.duration_weeks_min) : '')
    setEditDurationMax(roadmap.duration_weeks_max !== null && roadmap.duration_weeks_max !== undefined ? String(roadmap.duration_weeks_max) : '')
    setEditVersion(roadmap.version || 'v1.0.0')
    setEditDescription(roadmap.description || '')
    setAdminActionError('')
    setEditingRoadmap(true)
  }

  async function handleUpdateRoadmap(event: React.FormEvent) {
    event.preventDefault()
    if (!roadmap) return
    setAdminActionBusy(true)
    setAdminActionError('')
    try {
      const res = await fetch(`/api/roadmaps/${roadmap.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle,
          description: editDescription,
          category: editCategory,
          topics: editTopics,
          duration: editDuration,
          duration_weeks_min: editDurationMin,
          duration_weeks_max: editDurationMax,
          version: editVersion
        })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setAdminActionError(data.error || 'No se pudo actualizar el roadmap.')
        return
      }
      setEditingRoadmap(false)
      await load()
    } catch {
      setAdminActionError('No se pudo conectar con el servidor.')
    } finally {
      setAdminActionBusy(false)
    }
  }

  async function handleDeleteRoadmap() {
    if (!roadmap) return
    if (!window.confirm(`¿Eliminar el roadmap "${roadmap.title}" y todos sus módulos y progresos? Esta acción no se puede deshacer.`)) return
    setAdminActionBusy(true)
    setAdminActionError('')
    try {
      const res = await fetch(`/api/roadmaps/${roadmap.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setAdminActionError(data.error || 'No se pudo eliminar el roadmap.')
        return
      }
      await routerRef.current.push('/roadmaps')
    } catch {
      setAdminActionError('No se pudo conectar con el servidor.')
    } finally {
      setAdminActionBusy(false)
    }
  }

  function handleModuleToggle(key: string) {
    setOpenModuleKeys(previous => {
      const next = new Set(previous)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  if (authLoading || !user) return (
    <Layout>
      <Head><title>{`Roadmap | ${branding.productName}`}</title></Head>
      <main className="container py-8 text-sm text-slate-600">
        {authLoading ? 'Comprobando sesión...' : 'Redirigiendo al inicio de sesión...'}
      </main>
    </Layout>
  )

  if (!roadmap) return (
    <Layout>
      <main className="container py-8 text-sm text-slate-600">
        {loadError ? (
          <div role="alert" className="rounded-md border border-red-200 bg-red-50 p-4 text-red-700">
            <p>{loadError}</p>
            <div className="mt-3 flex flex-wrap gap-4">
              {!(currentRoadmapWindow?.status === 'scheduled' || currentRoadmapWindow?.status === 'expired') && (
                <button className="font-semibold underline" onClick={() => load()}>Reintentar</button>
              )}
              <Link href="/roadmaps" className="font-semibold underline">Volver al catálogo</Link>
            </div>
          </div>
        ) : 'Cargando...'}
      </main>
    </Layout>
  )

  const canManageThisRoadmap = canManageRoadmap ? canManageRoadmap(roadmap.id) : isAdmin
  const canParticipateInThisRoadmap = Boolean(
    user && (
      user.role === 'admin'
        ? true
        : user.role === 'mentor'
          ? (canParticipateInRoadmap ? canParticipateInRoadmap(roadmap.id) : false)
          : (user.enrolled_roadmap_ids !== undefined && canParticipateInRoadmap
            ? canParticipateInRoadmap(roadmap.id)
            : true)
    )
  )

  return (
    <Layout>
      <Head>
        <title>{`${roadmap.title} | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container grid gap-6 py-8 lg:grid-cols-[1fr_auto] lg:items-end">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Roadmap</p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">{roadmap.title}</h1>
              {(roadmap.version || roadmap.published_at) && (
                <p className="mt-2 text-sm font-medium text-slate-500">
                  {roadmap.version || 'v1.0.0'}
                  {formatPublishedAt(roadmap.published_at) && ` · Publicado el ${formatPublishedAt(roadmap.published_at)}`}
                </p>
              )}
              {roadmap.description && <p className="mt-3 max-w-3xl text-base leading-7 text-slate-600">{roadmap.description}</p>}
              <div className="mt-4 flex flex-wrap gap-2 text-xs">
                <span className="rounded-md bg-sky-100 px-2.5 py-1 font-semibold text-sky-800">
                  {roadmap.category?.label || 'Sin clasificar'}
                </span>
                {roadmap.topics?.map(topic => (
                  <span key={topic.key} className="rounded-md bg-white px-2.5 py-1 text-slate-600 shadow-sm">{topic.label}</span>
                ))}
                {!canManageThisRoadmap && currentRoadmapWindow?.status === 'active' && currentRoadmapWindow.active_expires_at && (
                  <span className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                    {`Disponible hasta ${formatShortDateEs(currentRoadmapWindow.active_expires_at)}`}
                  </span>
                )}
                {user.role === 'mentor' && (
                  <span
                    className={`rounded-md px-2.5 py-1 font-semibold ${
                      canManageThisRoadmap
                        ? 'border border-indigo-200 bg-indigo-50 text-indigo-800'
                        : canParticipateInThisRoadmap
                          ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {canManageThisRoadmap
                      ? 'Modo mentor'
                      : canParticipateInThisRoadmap
                        ? 'Cursando como alumno'
                        : 'Solo lectura'}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-col items-start gap-3 md:items-end">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-lg border border-sky-100 bg-sky-50 p-4">
                  <span className="block text-2xl font-bold text-sky-800">{roadmap.modules?.length || 0}</span>
                  <span className="text-sky-950">{(roadmap.modules?.length || 0) === 1 ? 'módulo' : 'módulos'}</span>
                </div>
                <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-4">
                  <span className="block text-2xl font-bold text-emerald-700">{roadmap.duration || estimateDuration(roadmap.modules || [])}</span>
                  <span className="text-emerald-900">duración</span>
                </div>
              </div>
              {(canManageThisRoadmap || isAdmin) && (
                <div className="flex flex-wrap gap-2">
                  {canManageThisRoadmap && (
                    <button
                      type="button"
                      disabled={adminActionBusy}
                      onClick={() => (editingRoadmap ? setEditingRoadmap(false) : openEditForm())}
                      className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      {editingRoadmap ? 'Cancelar edición' : 'Editar roadmap'}
                    </button>
                  )}
                  {isAdmin && (
                    <>
                      <button
                        type="button"
                        disabled={adminActionBusy}
                        onClick={() => void handleDeleteRoadmap()}
                        className="inline-flex items-center rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 shadow-sm transition hover:bg-red-100 disabled:opacity-50"
                      >
                        Eliminar roadmap
                      </button>
                      <a
                        href={`/api/roadmaps/${roadmap.id}/export`}
                        download
                        className="inline-flex items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2"
                      >
                        <svg className="h-4 w-4 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                        Exportar JSON
                      </a>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        <div className="container py-8">
          {adminActionError && (
            <div role="alert" className="mb-6 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              {adminActionError}
            </div>
          )}
          {canManageThisRoadmap && editingRoadmap && (
            <section className="panel mb-6 p-5">
              <h2 className="text-lg font-semibold text-slate-950">Editar roadmap</h2>
              <form onSubmit={handleUpdateRoadmap} className="mt-4 grid gap-3">
                <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Título
                    <input
                      value={editTitle}
                      onChange={e => setEditTitle(e.target.value)}
                      required
                      className="form-field"
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Versión
                    <input
                      value={editVersion}
                      onChange={e => setEditVersion(e.target.value)}
                      placeholder="v1.0.0"
                      className="form-field"
                    />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Categoría principal
                    <input
                      value={editCategory}
                      onChange={e => setEditCategory(e.target.value)}
                      className="form-field"
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Temas (separados por comas)
                    <input
                      value={editTopics}
                      onChange={e => setEditTopics(e.target.value)}
                      className="form-field"
                    />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Duración visible
                    <input
                      value={editDuration}
                      onChange={e => setEditDuration(e.target.value)}
                      className="form-field"
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Mínimo (semanas)
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={editDurationMin}
                      onChange={e => setEditDurationMin(e.target.value)}
                      className="form-field"
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Máximo (semanas)
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      value={editDurationMax}
                      onChange={e => setEditDurationMax(e.target.value)}
                      className="form-field"
                    />
                  </label>
                </div>
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Descripción
                  <textarea
                    value={editDescription}
                    onChange={e => setEditDescription(e.target.value)}
                    className="form-field min-h-24"
                  />
                </label>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={adminActionBusy || !editTitle.trim()} className="primary-action">
                    {adminActionBusy ? 'Guardando...' : 'Guardar cambios'}
                  </button>
                  <button type="button" onClick={() => setEditingRoadmap(false)} className="secondary-action">
                    Cancelar
                  </button>
                </div>
              </form>
            </section>
          )}
          {roadmap.progress && (
            <section className="panel mb-6 p-5">
              <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                      {roadmapStatusLabel(roadmap.progress.status)}
                    </span>
                    <span className="rounded-md bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700">
                      {roadmap.progress.progress_percentage}% completado
                    </span>
                  </div>
                  <h2 className="mt-3 text-lg font-semibold text-slate-950">Tu progreso en este roadmap</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    {roadmap.progress.completed_lessons_count}/{roadmap.progress.total_lessons} lecciones completadas
                    · {formatStudyTime(roadmap.progress.time_spent_seconds)} acumulado.
                  </p>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-sky-600 transition-all"
                      style={{ width: `${roadmap.progress.progress_percentage}%` }}
                    />
                  </div>
                </div>

                <div className="min-w-[220px] rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
                  <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Siguiente paso</span>
                  <span className="mt-1 block font-semibold text-slate-950">{roadmap.progress.next_step_label}</span>
                  {roadmap.progress.next_href !== `/roadmaps/${roadmap.id}` && (
                    <Link
                      href={roadmap.progress.next_href}
                      className="mt-4 inline-flex rounded-md bg-slate-950 px-3 py-2 text-sm font-semibold text-white transition hover:bg-slate-700"
                    >
                      Continuar
                    </Link>
                  )}
                </div>
              </div>
            </section>
          )}

          <section className="panel overflow-hidden">
            <button
              type="button"
              aria-expanded={showRoadmapGuide}
              onClick={() => setShowRoadmapGuide(current => !current)}
              className="flex w-full items-center justify-between gap-4 p-5 text-left transition hover:bg-slate-50"
            >
              <div>
                <h2 className="text-lg font-semibold text-slate-950">Información del itinerario</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Objetivos generales, metodología y pesos de evaluación.
                </p>
              </div>
              <span className="shrink-0 text-sm font-semibold text-sky-700">
                {showRoadmapGuide ? 'Ocultar guía ▴' : 'Ver guía ▾'}
              </span>
            </button>

            {showRoadmapGuide && (
              <div className="space-y-6 border-t border-slate-200 p-5">
                <div className="grid gap-4 lg:grid-cols-[1fr_0.8fr]">
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-5">
                    <h3 className="text-base font-semibold text-slate-950">Objetivos generales</h3>
                    <div className="mt-4 flex flex-wrap gap-2">
                      {asTextList(roadmap.objectives).map(item => (
                        <span key={item} className="rounded-md bg-white px-3 py-2 text-sm text-slate-700 shadow-sm">
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-5">
                    <h3 className="text-base font-semibold text-slate-950">Metodología</h3>
                    <ul className="mt-4 space-y-2 text-sm text-slate-700">
                      {asTextList(roadmap.methodology).map(item => (
                        <li key={item} className="flex gap-2">
                          <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-600" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="rounded-lg border border-amber-200 bg-amber-50 p-5">
                  <h3 className="text-base font-semibold text-amber-950">Pesos de evaluación</h3>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {asEvaluationWeights(roadmap.evaluation_weights).map(item => (
                      <div key={item.label} className="rounded-md bg-white p-4 shadow-sm">
                        <span className="block text-2xl font-bold text-amber-700">{item.value}</span>
                        <span className="text-sm text-slate-700">{item.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>

          <section className="mt-8">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Timeline</p>
                <h2 className="mt-1 text-2xl font-bold text-slate-950">Módulos en orden</h2>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              {roadmap.modules && roadmap.modules.length > 0 ? (
                roadmap.modules.map((module, index) => {
                  const disclosureKey = moduleDisclosureKey(module, index)
                  const isOpen = openModuleKeys.has(disclosureKey)

                  return (
                    <details
                      key={disclosureKey}
                      className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm"
                      open={isOpen}
                    >
                      <summary
                        className="cursor-pointer list-none"
                        onClick={event => {
                          event.preventDefault()
                          handleModuleToggle(disclosureKey)
                        }}
                        onKeyDown={event => {
                          if ((event.target as HTMLElement)?.closest('a, button')) return
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault()
                            handleModuleToggle(disclosureKey)
                          }
                        }}
                      >
                        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                          <div className="flex min-w-0 flex-1 gap-4">
                            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-sm font-bold ${module.progress?.status === 'completed'
                                ? 'bg-emerald-600 text-white'
                                : module.progress?.status === 'in_progress'
                                  ? 'bg-sky-600 text-white'
                                  : 'bg-slate-950 text-white'
                              }`}>
                              {module.position}
                            </span>
                            <div className="min-w-0">
                              {module.progress && (
                                <span className={`inline-flex rounded-md px-2.5 py-1 text-xs font-semibold ${moduleStatusClass(module.progress.status)}`}>
                                  {moduleStatusLabel(module.progress.status)}
                                </span>
                              )}
                              {canParticipateInThisRoadmap && (() => {
                                const delivery = getDeliveryStatusPresentation(
                                  Boolean(module.has_evidence),
                                  module.evidence_review_status
                                )
                                return (
                                  <span className={`ml-2 inline-flex rounded-md px-2.5 py-1 text-xs font-semibold ${delivery.badgeClass}`}>
                                    {delivery.label}
                                  </span>
                                )
                              })()}
                              <h3 className="text-lg font-semibold text-slate-950">{module.title}</h3>
                              {module.objective && <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-600">{module.objective}</p>}
                              {module.progress && (
                                <div className="mt-3 max-w-xl">
                                  <div className="flex items-center justify-between gap-3 text-xs font-medium text-slate-600">
                                    <span>{module.progress.completed_lessons_count}/{module.progress.total_lessons} lecciones</span>
                                    <span>{module.progress.progress_percentage}%</span>
                                  </div>
                                  <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200">
                                    <div
                                      className="h-full rounded-full bg-sky-600"
                                      style={{ width: `${module.progress.progress_percentage}%` }}
                                    />
                                  </div>
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-col items-start gap-2.5 text-sm md:items-end">
                            <div className="flex flex-wrap items-center gap-2 md:justify-end">
                              {module.duration && (
                                <span className="whitespace-nowrap rounded-md bg-emerald-50 px-3 py-1 font-medium text-emerald-700">{module.duration}</span>
                              )}
                              <span className="whitespace-nowrap rounded-md bg-slate-100 px-3 py-1 font-medium text-slate-600">
                                {moduleLevelLabel(module.level)}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 md:justify-end">
                              {module.id && (
                                <>
                                  <Link
                                    href={`/modules/${module.id}`}
                                    aria-label={`Abrir módulo ${module.title}`}
                                    onClick={event => event.stopPropagation()}
                                    className="inline-flex whitespace-nowrap items-center rounded-md bg-slate-950 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-700"
                                  >
                                    Abrir módulo
                                  </Link>
                                  {canManageThisRoadmap && (
                                    <Link
                                      href={`/modules/${module.id}?edit=1`}
                                      aria-label={`Editar módulo ${module.title}`}
                                      onClick={event => event.stopPropagation()}
                                      className="inline-flex whitespace-nowrap items-center rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                                    >
                                      Editar
                                    </Link>
                                  )}
                                </>
                              )}
                              <span className="whitespace-nowrap pl-1 font-medium text-sky-700">
                                {isOpen ? 'Ocultar detalle' : 'Ver detalle'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </summary>

                      <div className="mt-5 border-t border-slate-100 pt-5">
                        <ModuleLearningContent module={module} />
                        {module.id && (
                          <Link href={`/modules/${module.id}`} className="mt-4 inline-flex rounded-md border border-sky-200 px-3 py-2 text-sm font-semibold text-sky-700 transition hover:bg-sky-50">
                            Abrir página del módulo
                          </Link>
                        )}
                      </div>
                    </details>
                  )
                })
              ) : (
                <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">
                  No hay módulos todavía.
                </p>
              )}
            </div>
          </section>

          {canManageThisRoadmap && (
            <section className="panel mt-8 p-5">
              <h3 className="text-lg font-semibold text-slate-950">Añadir módulo</h3>
              <p className="mt-1 text-sm text-slate-600">Puedes ampliar este roadmap con módulos internos propios.</p>
              <div className="mt-4">
                <ModuleForm roadmapId={Number(id)} onCreate={() => load()} />
              </div>
            </section>
          )}
        </div>
      </main>
    </Layout>
  )
}

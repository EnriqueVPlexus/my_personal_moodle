import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../components/AuthProvider'
import { AccessWindowBadge } from '../../components/AccessWindowEditor'
import Layout from '../../components/Layout'
import ProgressBar from '../../components/ProgressBar'
import type { TrainingCourseWithProgressContract } from '../../lib/contracts/courses'
import {
  COURSE_PROGRESS_STATUS_BADGE_CLASSES,
  COURSE_PROGRESS_STATUS_LABELS,
  SCORM_VERSION_LABELS,
  buildCourseCategoryFilterOptions,
  formatCourseDuration,
  formatTimeSpent,
  getCourseCategoryBadgeClass,
  getCourseCategoryLabel
} from '../../lib/domains/courses/presentation'
import {
  isCourseProgressPerfectlyCompleted,
  type CourseProgressStatus
} from '../../lib/domains/courses/types'
import { branding } from '../../lib/branding'

type StatusFilter = 'all' | 'mandatory' | 'pending' | 'in_progress' | 'completed'

function isCompletedStatus(status: CourseProgressStatus | undefined): boolean {
  return status === 'completed' || status === 'passed'
}

export default function CoursesCatalogPage() {
  const router = useRouter()
  const { user, loading: authLoading, isAdmin } = useAuth()

  const [courses, setCourses] = useState<TrainingCourseWithProgressContract[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')

  const loadCourses = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/courses')
      if (res.status === 401) {
        router.push('/login?next=%2Fcourses')
        return
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || 'No se pudieron cargar los cursos de formación.')
      }
      const data = (await res.json()) as TrainingCourseWithProgressContract[]
      setCourses(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar los cursos de formación.')
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      router.push('/login?next=%2Fcourses')
      return
    }
    void loadCourses()
  }, [authLoading, user, router, loadCourses])

  const stats = useMemo(() => {
    let mandatoryPending = 0
    let inProgress = 0
    let completed = 0
    for (const course of courses) {
      const st = course.progress?.status ?? 'not_started'
      const accessStatus = course.access_status ?? 'active'
      const isBlocked = !isAdmin && (accessStatus === 'scheduled' || accessStatus === 'expired')
      if (isCompletedStatus(st)) {
        completed += 1
      } else {
        if (course.is_mandatory && !isBlocked) mandatoryPending += 1
        if (st === 'incomplete' || st === 'failed') inProgress += 1
      }
    }
    return {
      total: courses.length,
      mandatoryPending,
      inProgress,
      completed
    }
  }, [courses, isAdmin])

  const categoryFilterOptions = useMemo(() => buildCourseCategoryFilterOptions(courses), [courses])

  const filteredCourses = useMemo(() => {
    const query = search.trim().toLowerCase()
    return courses.filter((course) => {
      if (categoryFilter !== 'all' && course.category !== categoryFilter) {
        return false
      }
      const st = course.progress?.status ?? 'not_started'
      if (statusFilter === 'mandatory' && !course.is_mandatory) return false
      if (statusFilter === 'pending' && st !== 'not_started') return false
      if (statusFilter === 'in_progress' && st !== 'incomplete' && st !== 'failed') return false
      if (statusFilter === 'completed' && !isCompletedStatus(st)) return false

      if (query) {
        const titleMatch = course.title.toLowerCase().includes(query)
        const descMatch = (course.description ?? '').toLowerCase().includes(query)
        const catLabel = getCourseCategoryLabel(course.category).toLowerCase()
        if (!titleMatch && !descMatch && !catLabel.includes(query)) {
          return false
        }
      }
      return true
    })
  }, [courses, search, categoryFilter, statusFilter])

  const hasFilters = Boolean(search.trim()) || categoryFilter !== 'all' || statusFilter !== 'all'

  return (
    <Layout>
      <Head>
        <title>{`Cursos de formación | ${branding.productName}`}</title>
      </Head>

      <main className="app-band py-8">
        <div className="container space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-sky-700">Formación corporativa</p>
              <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-950">Cursos de formación</h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">
                Catálogo de formación transversal de la empresa en formato SCORM: igualdad, ciberseguridad, prevención,
                compliance y habilidades.
              </p>
            </div>
            {isAdmin && (
              <Link
                href="/admin/courses"
                className="inline-flex items-center rounded-md bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-700"
              >
                Gestionar cursos SCORM
              </Link>
            )}
          </div>

          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cursos disponibles</p>
              <p className="mt-2 text-2xl font-bold text-slate-950">{stats.total}</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Obligatorios pendientes</p>
              <p className="mt-2 text-2xl font-bold text-rose-700">{stats.mandatoryPending}</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">En progreso</p>
              <p className="mt-2 text-2xl font-bold text-amber-700">{stats.inProgress}</p>
            </div>
            <div className="panel p-4">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Completados</p>
              <p className="mt-2 text-2xl font-bold text-emerald-700">{stats.completed}</p>
            </div>
          </section>

          <section className="panel p-4">
            <div className="grid gap-3 md:grid-cols-[1fr_220px_220px_auto]">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por título, descripción o temática…"
                aria-label="Buscar cursos"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filtrar por categoría"
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                <option value="all">Todas las categorías</option>
                {categoryFilterOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                aria-label="Filtrar por estado"
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                <option value="all">Todos los estados</option>
                <option value="mandatory">Solo obligatorios</option>
                <option value="pending">Sin empezar</option>
                <option value="in_progress">En progreso</option>
                <option value="completed">Completados</option>
              </select>
              {hasFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('')
                    setCategoryFilter('all')
                    setStatusFilter('all')
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  Limpiar
                </button>
              )}
            </div>
          </section>

          {loading ? (
            <div className="panel p-8 text-center text-sm text-slate-500">Cargando cursos de formación…</div>
          ) : error ? (
            <div role="alert" className="panel flex flex-wrap items-center justify-between gap-4 border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadCourses()}
                className="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
              >
                Reintentar
              </button>
            </div>
          ) : filteredCourses.length === 0 ? (
            <div className="panel p-8 text-center">
              <p className="text-base font-semibold text-slate-900">
                {courses.length === 0
                  ? 'Todavía no hay cursos disponibles.'
                  : 'No hay cursos que coincidan con estos filtros.'}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {courses.length === 0
                  ? isAdmin
                    ? 'Importa tu primer paquete SCORM desde el panel de administración.'
                    : 'Cuando RRHH o administración publiquen nuevos cursos aparecerán aquí.'
                  : 'Prueba a limpiar los filtros o cambiar la búsqueda.'}
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {filteredCourses.map((course) => {
                const status = course.progress?.status ?? 'not_started'
                const percent = course.progress?.completion_percent ?? 0
                const durationLabel = formatCourseDuration(course.estimated_minutes)
                const isPerfect = isCourseProgressPerfectlyCompleted(course.progress)
                const accessStatus = course.access_status ?? 'active'
                const isBlocked = !isAdmin && (accessStatus === 'scheduled' || accessStatus === 'expired')
                const windowStartsAt = accessStatus === 'scheduled'
                  ? (course.access_starts_at ?? course.starts_at ?? null)
                  : (course.starts_at ?? null)
                const windowExpiresAt = accessStatus === 'active'
                  ? (course.access_expires_at ?? course.expires_at ?? null)
                  : (course.access_expires_at ?? course.expires_at ?? null)
                const showWindowBadge = Boolean(
                  windowStartsAt || windowExpiresAt || accessStatus === 'scheduled' || accessStatus === 'expired'
                )
                const ctaLabel = isPerfect
                  ? 'Ver resultado'
                  : isCompletedStatus(status)
                    ? 'Repasar curso'
                    : status === 'not_started'
                      ? 'Empezar curso'
                      : 'Continuar curso'

                return (
                  <article key={course.id} className="panel flex flex-col justify-between p-5">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${getCourseCategoryBadgeClass(
                            course.category
                          )}`}
                        >
                          {getCourseCategoryLabel(course.category)}
                        </span>
                        {course.is_mandatory && (
                          <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">
                            Obligatorio
                          </span>
                        )}
                        {!course.is_published && (
                          <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                            Borrador
                          </span>
                        )}
                        <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-600">
                          {SCORM_VERSION_LABELS[course.scorm_version]}
                        </span>
                        {showWindowBadge && (
                          <AccessWindowBadge
                            startsAt={windowStartsAt}
                            expiresAt={windowExpiresAt}
                            status={accessStatus}
                          />
                        )}
                      </div>

                      <h2 className="mt-3 text-lg font-bold text-slate-950">{course.title}</h2>
                      {course.description && (
                        <p className="mt-1.5 line-clamp-3 text-sm leading-6 text-slate-600">{course.description}</p>
                      )}
                    </div>

                    <div className="mt-5 space-y-3 border-t border-slate-100 pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 font-semibold ${
                            COURSE_PROGRESS_STATUS_BADGE_CLASSES[status]
                          }`}
                        >
                          {COURSE_PROGRESS_STATUS_LABELS[status]}
                        </span>
                        <span className="text-slate-500">
                          {[durationLabel ? `Duración aprox. ${durationLabel}` : null, course.progress?.total_time_seconds ? `Dedicado ${formatTimeSpent(course.progress.total_time_seconds)}` : null]
                            .filter(Boolean)
                            .join(' · ') || 'Sin tiempo registrado'}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="flex-1">
                          <ProgressBar value={percent} />
                        </div>
                        <span className="text-xs font-semibold text-slate-700">{percent}%</span>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        {course.progress?.score_raw !== null && course.progress?.score_raw !== undefined ? (
                          <span className="text-xs font-medium text-slate-600">
                            Puntuación: {course.progress.score_raw}
                            {course.progress.score_max !== null && course.progress.score_max !== undefined
                              ? ` / ${course.progress.score_max}`
                              : ''}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {course.visibility === 'assigned' ? 'Curso asignado' : 'Disponible para toda la empresa'}
                          </span>
                        )}
                        {isBlocked ? (
                          <span
                            aria-disabled="true"
                            className="inline-flex cursor-not-allowed items-center rounded-md border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500"
                          >
                            {accessStatus === 'scheduled' ? 'No disponible aún' : 'Acceso caducado'}
                          </span>
                        ) : (
                          <Link
                            href={`/courses/${course.id}`}
                            className="inline-flex items-center rounded-md bg-slate-950 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-slate-700"
                          >
                            {ctaLabel}
                          </Link>
                        )}
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </main>
    </Layout>
  )
}

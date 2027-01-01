import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../components/AuthProvider'
import { AccessWindowBadge } from '../../components/AccessWindowEditor'
import Layout from '../../components/Layout'
import ScormPlayer from '../../components/ScormPlayer'
import type {
  TrainingCourseWithProgressContract,
  UserCourseProgressContract
} from '../../lib/contracts/courses'
import {
  SCORM_VERSION_LABELS,
  formatCourseDuration,
  getCourseCategoryBadgeClass,
  getCourseCategoryLabel
} from '../../lib/domains/courses/presentation'
import { branding } from '../../lib/branding'

export default function CoursePlayerPage() {
  const router = useRouter()
  const { user, loading: authLoading, isAdmin } = useAuth()
  const courseIdParam = Array.isArray(router.query.id) ? router.query.id[0] : router.query.id

  const [course, setCourse] = useState<TrainingCourseWithProgressContract | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [blockedMessage, setBlockedMessage] = useState('')
  const [error, setError] = useState('')
  const [showDescription, setShowDescription] = useState(false)

  const loadCourse = useCallback(async (id: string) => {
    setLoading(true)
    setError('')
    setNotFound(false)
    setBlockedMessage('')
    setShowDescription(false)
    try {
      const res = await fetch(`/api/courses/${encodeURIComponent(id)}`)
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/courses/${id}`)}`)
        return
      }
      if (res.status === 403) {
        const body = await res.json().catch(() => ({}))
        setBlockedMessage(body.error || 'No tienes acceso a este curso en este momento.')
        setCourse(null)
        return
      }
      if (res.status === 404) {
        setNotFound(true)
        setCourse(null)
        return
      }
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || 'No se pudo cargar el curso.')
      }
      const data = (await res.json()) as TrainingCourseWithProgressContract
      setCourse(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar el curso.')
    } finally {
      setLoading(false)
    }
  }, [router])

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      const nextTarget = router.asPath && router.asPath !== '/courses/[id]' ? router.asPath : '/courses'
      router.push(`/login?next=${encodeURIComponent(nextTarget)}`)
      return
    }
    if (!router.isReady || !courseIdParam) return
    void loadCourse(courseIdParam)
  }, [authLoading, user, router, router.isReady, courseIdParam, loadCourse])

  function handleProgressSaved(progress: UserCourseProgressContract) {
    setCourse((prev) => (prev ? { ...prev, progress } : prev))
  }

  return (
    <Layout fullHeight>
      <Head>
        <title>{`${course?.title || 'Curso de formación'} | ${branding.productName}`}</title>
      </Head>

      {course && user && !loading && !notFound && !error ? (
        <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-slate-50">
          <section className="shrink-0 border-b border-slate-200 bg-white">
            <div className="container flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 py-2.5">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Link
                  href="/courses"
                  aria-label="Volver a Cursos de formación"
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-600 transition hover:text-slate-950 sm:text-sm"
                >
                  ← Cursos
                </Link>
                <span className="text-slate-300" aria-hidden="true">
                  |
                </span>
                <h1 className="truncate text-base font-bold tracking-tight text-slate-950 sm:text-lg">
                  {course.title}
                </h1>
                <span
                  className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${getCourseCategoryBadgeClass(
                    course.category
                  )}`}
                >
                  {getCourseCategoryLabel(course.category)}
                </span>
                {course.is_mandatory && (
                  <span className="inline-flex shrink-0 items-center rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">
                    Obligatorio
                  </span>
                )}
                {!course.is_published && (
                  <span className="inline-flex shrink-0 items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                    Borrador
                  </span>
                )}
                <span className="inline-flex shrink-0 items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-600">
                  {SCORM_VERSION_LABELS[course.scorm_version]}
                </span>
                {(course.access_expires_at || course.expires_at || course.starts_at) && (
                  <AccessWindowBadge
                    startsAt={course.starts_at}
                    expiresAt={course.access_expires_at ?? course.expires_at}
                    status={course.access_status ?? 'active'}
                    className="shrink-0"
                  />
                )}
                {formatCourseDuration(course.estimated_minutes) && (
                  <span className="shrink-0 text-xs text-slate-500">
                    {formatCourseDuration(course.estimated_minutes)}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {course.description && (
                  <button
                    type="button"
                    aria-expanded={showDescription}
                    onClick={() => setShowDescription((prev) => !prev)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  >
                    {showDescription ? 'Ocultar detalles' : 'Detalles'}
                  </button>
                )}
                {isAdmin && (
                  <Link
                    href="/admin/courses"
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                  >
                    Administrar
                  </Link>
                )}
              </div>
            </div>

            {course.description && showDescription && (
              <div className="border-t border-slate-100 bg-slate-50/70">
                <div className="container py-2">
                  <p className="max-w-4xl text-sm leading-6 text-slate-600">{course.description}</p>
                </div>
              </div>
            )}
          </section>

          <div className="flex min-h-0 flex-1 flex-col p-2 sm:p-3">
            <div className="mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col">
              <ScormPlayer
                course={course}
                learner={{ id: user.id, name: user.name, email: user.email }}
                onProgressSaved={handleProgressSaved}
                fillViewport
              />
            </div>
          </div>
        </main>
      ) : (
        <main className="flex-1 overflow-y-auto py-6">
          <div className="container space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Link
                href="/courses"
                className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 transition hover:text-slate-950"
              >
                ← Volver a Cursos de formación
              </Link>
              {isAdmin && (
                <Link
                  href="/admin/courses"
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Administrar cursos
                </Link>
              )}
            </div>

            {loading ? (
              <div className="panel p-8 text-center text-sm text-slate-500">Cargando curso SCORM…</div>
            ) : blockedMessage ? (
              <div role="alert" className="panel border-amber-200 bg-amber-50 p-8 text-center">
                <h1 className="text-xl font-bold text-slate-950">Acceso no disponible</h1>
                <p className="mt-2 text-sm text-slate-700">{blockedMessage}</p>
                <Link
                  href="/courses"
                  className="mt-4 inline-flex items-center rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  Ir al catálogo de cursos
                </Link>
              </div>
            ) : notFound ? (
              <div className="panel p-8 text-center">
                <h1 className="text-xl font-bold text-slate-950">Curso no encontrado</h1>
                <p className="mt-1 text-sm text-slate-600">
                  Es posible que el curso haya sido eliminado o que no tengas permisos asignados para verlo.
                </p>
                <Link
                  href="/courses"
                  className="mt-4 inline-flex items-center rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
                >
                  Ir al catálogo de cursos
                </Link>
              </div>
            ) : error ? (
              <div role="alert" className="panel flex flex-wrap items-center justify-between gap-4 border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
                <span>{error}</span>
                {courseIdParam && (
                  <button
                    type="button"
                    onClick={() => void loadCourse(courseIdParam)}
                    className="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
                  >
                    Reintentar
                  </button>
                )}
              </div>
            ) : null}
          </div>
        </main>
      )}
    </Layout>
  )
}

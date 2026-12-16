import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../../components/AuthProvider'
import Layout from '../../components/Layout'
import ScormPlayer from '../../components/ScormPlayer'
import type {
  TrainingCourseWithProgressContract,
  UserCourseProgressContract
} from '../../lib/contracts/courses'
import {
  COURSE_CATEGORY_BADGE_CLASSES,
  COURSE_CATEGORY_LABELS,
  SCORM_VERSION_LABELS,
  formatCourseDuration
} from '../../lib/domains/courses/presentation'
import { branding } from '../../lib/branding'

export default function CoursePlayerPage() {
  const router = useRouter()
  const { user, loading: authLoading, isAdmin } = useAuth()
  const courseIdParam = Array.isArray(router.query.id) ? router.query.id[0] : router.query.id

  const [course, setCourse] = useState<TrainingCourseWithProgressContract | null>(null)
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState('')

  const loadCourse = useCallback(async (id: string) => {
    setLoading(true)
    setError('')
    setNotFound(false)
    try {
      const res = await fetch(`/api/courses/${encodeURIComponent(id)}`)
      if (res.status === 401) {
        router.push(`/login?next=${encodeURIComponent(`/courses/${id}`)}`)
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
    <Layout>
      <Head>
        <title>{`${course?.title || 'Curso de formación'} | ${branding.productName}`}</title>
      </Head>

      <main className="app-band py-6">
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
          ) : course && user ? (
            <>
              <section className="panel p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
                      COURSE_CATEGORY_BADGE_CLASSES[course.category]
                    }`}
                  >
                    {COURSE_CATEGORY_LABELS[course.category]}
                  </span>
                  {course.is_mandatory && (
                    <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                      Obligatorio
                    </span>
                  )}
                  {!course.is_published && (
                    <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                      Borrador (solo visible para administración)
                    </span>
                  )}
                  <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                    {SCORM_VERSION_LABELS[course.scorm_version]}
                  </span>
                  {formatCourseDuration(course.estimated_minutes) && (
                    <span className="text-xs text-slate-500">
                      Duración aprox. {formatCourseDuration(course.estimated_minutes)}
                    </span>
                  )}
                </div>

                <h1 className="mt-3 text-2xl font-bold tracking-tight text-slate-950">{course.title}</h1>
                {course.description && (
                  <p className="mt-1.5 max-w-3xl text-sm leading-6 text-slate-600">{course.description}</p>
                )}
              </section>

              <ScormPlayer
                course={course}
                learner={{ id: user.id, name: user.name, email: user.email }}
                onProgressSaved={handleProgressSaved}
              />
            </>
          ) : null}
        </div>
      </main>
    </Layout>
  )
}

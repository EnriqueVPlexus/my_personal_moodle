import React, { useCallback, useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import Layout from '../../components/Layout'
import LessonForm from '../../components/LessonForm'
import MarkdownContent from '../../components/MarkdownContent'
import ModuleEvidencePanel, { ModuleEvidence, getDeliveryStatusPresentation } from '../../components/ModuleEvidencePanel'
import ModuleLearningContent from '../../components/ModuleLearningContent'
import ModuleQuizEditor from '../../components/ModuleQuizEditor'
import { useAuth } from '../../components/AuthProvider'
import {
  LearningModule,
  asLearningLinks,
  asTextList
} from '../../lib/domains/content/presentation'
import { branding } from '../../lib/branding'
import type {
  ModuleLesson,
  ModuleProgress as ContractModuleProgress,
  ModuleQuiz,
  ModuleQuizResponse,
  QuizAttemptResponse,
  QuizSummary
} from '../../lib/contracts'

type ModuleProgress = Pick<
  ContractModuleProgress,
  'total_lessons' | 'completed_lessons_count' | 'progress_percentage' | 'status' | 'next_lesson_title' | 'time_spent_seconds'
>

type QuizResult = QuizAttemptResponse

type ModuleDetail = LearningModule & {
  roadmap_id?: number | null
  progress?: ModuleProgress | null
  quiz?: ModuleQuiz | null
  quiz_summary?: QuizSummary | null
}

type LessonWithProgress = ModuleLesson

function formatStudyTime(totalSeconds: number) {
  if (!totalSeconds) return '0 min'
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)

  if (!hours) return `${Math.max(1, minutes)} min`
  if (!minutes) return `${hours} h`
  return `${hours} h ${minutes} min`
}

function statusLabel(status: ModuleProgress['status']) {
  if (status === 'completed') return 'Completado'
  if (status === 'in_progress') return 'En curso'
  return 'No iniciado'
}

function formatDateTime(value: string) {
  return new Date(value).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })
}

/** One line about the learner's attempts left or the cooldown, if the server reports any. */
function describeEligibility(eligibility: ModuleQuizResponse['eligibility']) {
  if (!eligibility) return ''
  if (!eligibility.allowed) {
    return eligibility.cooldown_ends_at
      ? `Podrás volver a intentarlo a partir del ${formatDateTime(eligibility.cooldown_ends_at)}.`
      : 'Has alcanzado el límite de intentos de este módulo.'
  }
  const remaining = eligibility.remaining_attempts
  if (remaining === null || remaining === undefined) return ''
  return remaining === 1 ? 'Te queda 1 intento.' : `Te quedan ${remaining} intentos.`
}

function formatQuizPercentage(value?: number | null) {
  return value === null || value === undefined ? 'Sin nota' : `${value}%`
}

type EditableLink = {
  label: string
  url: string
}

function linesToList(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line.length > 0)
}

function prepareLinks(links: EditableLink[]): Array<{ label: string; url?: string }> {
  return links
    .map(item => ({ label: item.label.trim(), url: item.url.trim() }))
    .filter(item => item.label.length > 0 || item.url.length > 0)
    .map(item => (item.url ? { label: item.label, url: item.url } : { label: item.label }))
}

function ResourceListEditor({
  heading,
  singularLabel,
  addButtonLabel,
  items,
  onChange
}: {
  heading: string
  singularLabel: string
  addButtonLabel: string
  items: EditableLink[]
  onChange: (next: EditableLink[]) => void
}) {
  function updateItem(index: number, patch: Partial<EditableLink>) {
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  function removeItem(index: number) {
    onChange(items.filter((_, i) => i !== index))
  }

  return (
    <div className="grid gap-2 rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-medium text-slate-700">{heading}</span>
        <button
          type="button"
          onClick={() => onChange([...items, { label: '', url: '' }])}
          className="secondary-action px-2.5 py-1 text-xs"
        >
          {addButtonLabel}
        </button>
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-slate-500">Sin enlaces añadidos.</p>
      ) : (
        <div className="grid gap-2">
          {items.map((item, index) => (
            <div key={index} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
              <input
                aria-label={`Título del ${singularLabel} ${index + 1}`}
                value={item.label}
                onChange={e => updateItem(index, { label: e.target.value })}
                placeholder="Título del recurso"
                className="form-field"
              />
              <input
                aria-label={`URL del ${singularLabel} ${index + 1}`}
                value={item.url}
                onChange={e => updateItem(index, { url: e.target.value })}
                placeholder="https://..."
                className="form-field"
              />
              <button
                type="button"
                aria-label={`Quitar ${singularLabel} ${index + 1}`}
                onClick={() => removeItem(index)}
                className="secondary-action px-2.5 py-1.5 text-xs text-red-700 hover:bg-red-50"
              >
                Quitar
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function fallbackProgress(lessons: LessonWithProgress[]): ModuleProgress {
  const completedLessonsCount = lessons.filter(lesson => Number(lesson.completed) === 1).length
  const totalLessons = lessons.length
  const progressPercentage = totalLessons > 0
    ? Math.min(100, Math.round((completedLessonsCount / totalLessons) * 100))
    : 0
  const nextLesson = lessons.find(lesson => Number(lesson.completed) !== 1)
  const status = totalLessons > 0 && completedLessonsCount >= totalLessons
    ? 'completed'
    : completedLessonsCount > 0
      ? 'in_progress'
      : 'not_started'

  return {
    total_lessons: totalLessons,
    completed_lessons_count: completedLessonsCount,
    progress_percentage: progressPercentage,
    status,
    next_lesson_title: nextLesson?.title ?? null,
    time_spent_seconds: lessons.reduce((sum, lesson) => (
      sum + Number(lesson.progress_time_spent_seconds || 0)
    ), 0)
  }
}

function resolveCanParticipate(
  user: { role?: string | null; enrolled_roadmap_ids?: number[] } | null | undefined,
  roadmapId: number | null | undefined,
  canParticipateInRoadmap?: (roadmapId: number | string | null | undefined) => boolean
) {
  if (!user) return false
  if (user.role === 'admin') return true
  if (user.role === 'mentor') {
    return Boolean(canParticipateInRoadmap && roadmapId != null && canParticipateInRoadmap(roadmapId))
  }
  if (user.enrolled_roadmap_ids !== undefined && roadmapId != null && canParticipateInRoadmap) {
    return canParticipateInRoadmap(roadmapId)
  }
  return true
}

export default function ModulePage() {
  const router = useRouter()
  const { id, edit } = router.query
  const moduleId = Array.isArray(id) ? id[0] : id
  const shouldAutoEdit = (Array.isArray(edit) ? edit[0] : edit) === '1' || (Array.isArray(edit) ? edit[0] : edit) === 'true'
  const { isAdmin, user, loading: authLoading, canManageRoadmap, canParticipateInRoadmap } = useAuth()
  const userId = user?.id ?? null
  const routerRef = useRef(router)
  routerRef.current = router
  const [module, setModule] = useState<ModuleDetail | null>(null)
  const [lessons, setLessons] = useState<LessonWithProgress[]>([])
  const [evidence, setEvidence] = useState<ModuleEvidence | null>(null)
  // Logged-in learners answer the quiz of an attempt session (`attempt_id`), not the module-detail preview.
  const [attemptQuiz, setAttemptQuiz] = useState<ModuleQuizResponse | null>(null)
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({})
  const [quizResult, setQuizResult] = useState<QuizResult | null>(null)
  const [quizError, setQuizError] = useState('')
  const [quizSubmitting, setQuizSubmitting] = useState(false)
  const [progressError, setProgressError] = useState('')
  const [lessonUpdatingId, setLessonUpdatingId] = useState<number | null>(null)
  const [loadError, setLoadError] = useState('')
  const [editingModule, setEditingModule] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editLevel, setEditLevel] = useState('')
  const [editDuration, setEditDuration] = useState('')
  const [editDurationMin, setEditDurationMin] = useState('')
  const [editDurationMax, setEditDurationMax] = useState('')
  const [editObjective, setEditObjective] = useState('')
  const [editImportance, setEditImportance] = useState('')
  const [editEvaluation, setEditEvaluation] = useState('')
  const [editContents, setEditContents] = useState('')
  const [editPracticalActivity, setEditPracticalActivity] = useState('')
  const [editDeliverableEvidence, setEditDeliverableEvidence] = useState('')
  const [editOfficialResources, setEditOfficialResources] = useState<EditableLink[]>([])
  const [editSupportVideos, setEditSupportVideos] = useState<EditableLink[]>([])
  const [moduleActionBusy, setModuleActionBusy] = useState(false)
  const [moduleActionError, setModuleActionError] = useState('')
  const [editingLessonId, setEditingLessonId] = useState<number | null>(null)
  const [editLessonTitle, setEditLessonTitle] = useState('')
  const [editLessonDescription, setEditLessonDescription] = useState('')
  const [editLessonContent, setEditLessonContent] = useState('')
  const [lessonAdminBusyId, setLessonAdminBusyId] = useState<number | null>(null)
  const [lessonAdminError, setLessonAdminError] = useState('')
  const [expandedLessonIds, setExpandedLessonIds] = useState<number[]>([])
  const [showModuleGuide, setShowModuleGuide] = useState(false)
  const [editingQuiz, setEditingQuiz] = useState(false)
  const moduleOpenedAt = useRef(Date.now())
  const autoEditAppliedRef = useRef<string | null>(null)

  function toggleLessonExpanded(lessonId: number) {
    setExpandedLessonIds(current => (
      current.includes(lessonId)
        ? current.filter(id => id !== lessonId)
        : [...current, lessonId]
    ))
  }

  /** Fetches the learner's active attempt (or a new one) and resets the answers. */
  const loadAttemptQuiz = useCallback(async () => {
    if (!moduleId) return
    // Drop the previous attempt first: if the reload fails the learner must not
    // keep submitting a dead `attempt_id`.
    setAttemptQuiz(null)
    setQuizAnswers({})
    setQuizResult(null)
    try {
      const res = await fetch(`/api/quizzes/modules/${moduleId}`)
      if (!res.ok) {
        setQuizError('No se pudo cargar el cuestionario.')
        return
      }
      setAttemptQuiz(await res.json())
    } catch {
      setQuizError('No se pudo conectar con el servidor.')
    }
  }, [moduleId])

  const load = useCallback(async () => {
    if (!moduleId) return
    setLoadError('')
    try {
      const res = await fetch(`/api/modules/${moduleId}`)
      if (res.status === 401) {
        routerRef.current.push(`/login?next=${encodeURIComponent(routerRef.current.asPath)}`)
        return
      }
      if (!res.ok) {
        setModule(null)
        setLoadError(res.status === 404 ? 'El módulo no existe o no tienes acceso actualmente.' : 'No se pudo cargar el módulo.')
        return
      }
      const data = await res.json()
      setModule(data)
      setLessons(data.lessons || [])
      const canParticipateForModule = resolveCanParticipate(user, data.roadmap_id, canParticipateInRoadmap)
      if (userId !== null && canParticipateForModule) {
        const evidenceRes = await fetch(`/api/evidences/modules/${moduleId}`)
        if (evidenceRes.ok) {
          const evidenceData = await evidenceRes.json()
          setEvidence(evidenceData.evidence || null)
        }
      } else {
        setEvidence(null)
      }
      setQuizAnswers({})
      setQuizResult(null)
      setQuizError('')
      setProgressError('')
      if (userId !== null && canParticipateForModule) await loadAttemptQuiz()
      else setAttemptQuiz(null)
      moduleOpenedAt.current = Date.now()
    } catch {
      setLoadError('No se pudo conectar con el servidor.')
    }
  }, [moduleId, userId, user, canParticipateInRoadmap, loadAttemptQuiz])

  useEffect(() => {
    setShowModuleGuide(false)
    setExpandedLessonIds([])
    setEditingQuiz(false)
  }, [moduleId])

  useEffect(() => {
    if (!authLoading && !user) {
      void routerRef.current.push(`/login?next=${encodeURIComponent(routerRef.current.asPath)}`)
    }
  }, [authLoading, user])

  useEffect(() => {
    if (authLoading || !user) return
    void load()
  }, [authLoading, load, user])

  const populateModuleEditForm = useCallback((target: ModuleDetail) => {
    setEditTitle(target.title || '')
    setEditLevel(target.level || '')
    setEditDuration(target.duration || '')
    setEditDurationMin(target.duration_weeks_min !== null && target.duration_weeks_min !== undefined ? String(target.duration_weeks_min) : '')
    setEditDurationMax(target.duration_weeks_max !== null && target.duration_weeks_max !== undefined ? String(target.duration_weeks_max) : '')
    setEditObjective(target.objective || '')
    setEditImportance(target.importance || '')
    setEditEvaluation(target.evaluation || '')
    setEditContents(asTextList(target.contents).join('\n'))
    setEditPracticalActivity(asTextList(target.practical_activity).join('\n'))
    setEditDeliverableEvidence(asTextList(target.deliverable_evidence).join('\n'))
    setEditOfficialResources(asLearningLinks(target.official_resources).map(item => ({ label: item.label, url: item.url || '' })))
    setEditSupportVideos(asLearningLinks(target.support_videos).map(item => ({ label: item.label, url: item.url || '' })))
    setModuleActionError('')
  }, [])

  useEffect(() => {
    if (!module || !moduleId || !shouldAutoEdit) return
    const allowed = canManageRoadmap ? canManageRoadmap(module.roadmap_id) : isAdmin
    if (!allowed) return
    if (autoEditAppliedRef.current === moduleId) return
    autoEditAppliedRef.current = moduleId
    populateModuleEditForm(module)
    setEditingModule(true)
  }, [isAdmin, canManageRoadmap, module, moduleId, shouldAutoEdit, populateModuleEditForm])

  async function toggleComplete(lesson: LessonWithProgress) {
    const elapsedSeconds = Math.max(30, Math.min(1800, Math.round((Date.now() - moduleOpenedAt.current) / 1000)))
    setLessonUpdatingId(lesson.id)
    setProgressError('')
    try {
      const res = await fetch(`/api/progress/lessons/${lesson.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          completed: !lesson.completed,
          time_spent_seconds: lesson.completed ? 0 : elapsedSeconds
        })
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setProgressError(data.error || 'No se pudo actualizar la lección.')
        return
      }
      await load()
    } catch {
      setProgressError('No se pudo conectar con el servidor.')
    } finally {
      setLessonUpdatingId(null)
    }
  }

  function openModuleEditForm() {
    if (!module) return
    populateModuleEditForm(module)
    setEditingModule(true)
  }

  async function handleUpdateModule(event: React.FormEvent) {
    event.preventDefault()
    if (!module?.id) return
    setModuleActionBusy(true)
    setModuleActionError('')
    try {
      const res = await fetch(`/api/modules/${module.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editTitle,
          level: editLevel,
          duration: editDuration,
          duration_weeks_min: editDurationMin,
          duration_weeks_max: editDurationMax,
          objective: editObjective,
          importance: editImportance,
          evaluation: editEvaluation,
          contents: linesToList(editContents),
          practical_activity: linesToList(editPracticalActivity),
          deliverable_evidence: linesToList(editDeliverableEvidence),
          official_resources: prepareLinks(editOfficialResources),
          support_videos: prepareLinks(editSupportVideos)
        })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setModuleActionError(data.error || 'No se pudo actualizar el módulo.')
        return
      }
      setEditingModule(false)
      await load()
    } catch {
      setModuleActionError('No se pudo conectar con el servidor.')
    } finally {
      setModuleActionBusy(false)
    }
  }

  async function handleDeleteModule() {
    if (!module?.id) return
    if (!window.confirm(`¿Eliminar el módulo "${module.title}" y todas sus lecciones y progresos? Esta acción no se puede deshacer.`)) return
    setModuleActionBusy(true)
    setModuleActionError('')
    try {
      const res = await fetch(`/api/modules/${module.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setModuleActionError(data.error || 'No se pudo eliminar el módulo.')
        return
      }
      await routerRef.current.push(module.roadmap_id ? `/roadmaps/${module.roadmap_id}` : '/roadmaps')
    } catch {
      setModuleActionError('No se pudo conectar con el servidor.')
    } finally {
      setModuleActionBusy(false)
    }
  }

  function startEditLesson(lesson: LessonWithProgress) {
    setEditingLessonId(lesson.id)
    setEditLessonTitle(lesson.title)
    setEditLessonDescription(lesson.description || '')
    setEditLessonContent(lesson.content || '')
    setLessonAdminError('')
  }

  function cancelEditLesson() {
    setEditingLessonId(null)
    setEditLessonTitle('')
    setEditLessonDescription('')
    setEditLessonContent('')
    setLessonAdminError('')
  }

  async function handleUpdateLesson(event: React.FormEvent, lessonId: number) {
    event.preventDefault()
    setLessonAdminBusyId(lessonId)
    setLessonAdminError('')
    try {
      const res = await fetch(`/api/lessons/${lessonId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editLessonTitle,
          description: editLessonDescription,
          content: editLessonContent
        })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setLessonAdminError(data.error || 'No se pudo actualizar la lección.')
        return
      }
      setEditingLessonId(null)
      setEditLessonTitle('')
      setEditLessonDescription('')
      setEditLessonContent('')
      await load()
    } catch {
      setLessonAdminError('No se pudo conectar con el servidor.')
    } finally {
      setLessonAdminBusyId(null)
    }
  }

  async function handleDeleteLesson(lesson: LessonWithProgress) {
    if (!window.confirm(`¿Eliminar la lección "${lesson.title}"? Esta acción no se puede deshacer.`)) return
    setLessonAdminBusyId(lesson.id)
    setLessonAdminError('')
    try {
      const res = await fetch(`/api/lessons/${lesson.id}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setLessonAdminError(data.error || 'No se pudo eliminar la lección.')
        return
      }
      if (editingLessonId === lesson.id) setEditingLessonId(null)
      await load()
    } catch {
      setLessonAdminError('No se pudo conectar con el servidor.')
    } finally {
      setLessonAdminBusyId(null)
    }
  }

  async function startNewAttempt() {
    setQuizError('')
    setQuizSubmitting(true)
    await loadAttemptQuiz()
    setQuizSubmitting(false)
  }

  async function submitQuiz() {
    if (!attemptQuiz || !module) return
    setQuizSubmitting(true)
    setQuizError('')

    try {
      const res = await fetch(`/api/quizzes/modules/${module.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          answers: quizAnswers,
          ...(attemptQuiz.attempt_id ? { attempt_id: attemptQuiz.attempt_id } : {})
        })
      })

      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        if (res.status === 409) {
          // The attempt was already sent or expired: start over with a fresh one.
          await loadAttemptQuiz()
        }
        setQuizError(data.error || 'No se pudo guardar el intento.')
        return
      }

      const data: QuizResult = await res.json()
      setQuizResult(data)
      setAttemptQuiz(current => current ? { ...current, eligibility: data.eligibility ?? current.eligibility } : current)
      setModule(current => current ? { ...current, quiz_summary: data.summary } : current)
    } catch {
      setQuizError('No se pudo conectar con el servidor.')
    } finally {
      setQuizSubmitting(false)
    }
  }

  if (authLoading || !user) return (
    <Layout>
      <Head><title>{`Módulo | ${branding.productName}`}</title></Head>
      <main className="container py-8 text-sm text-slate-600">
        {authLoading ? 'Comprobando sesión...' : 'Redirigiendo al inicio de sesión...'}
      </main>
    </Layout>
  )

  if (!module) return (
    <Layout>
      <main className="container py-8 text-sm text-slate-600">
        {loadError ? (
          <div className="rounded-md border border-red-200 bg-red-50 p-4 text-red-700">
            <p>{loadError}</p>
            <div className="mt-3 flex flex-wrap gap-4">
              <button className="font-semibold underline" onClick={() => load()}>Reintentar</button>
              <Link href="/roadmaps" className="font-semibold underline">Volver al catálogo</Link>
            </div>
          </div>
        ) : 'Cargando...'}
      </main>
    </Layout>
  )

  const canManageThisModule = canManageRoadmap ? canManageRoadmap(module.roadmap_id) : isAdmin
  const canParticipateInThisModule = resolveCanParticipate(user, module.roadmap_id, canParticipateInRoadmap)
  const progress = canParticipateInThisModule ? module.progress || fallbackProgress(lessons) : null
  const deliveryStatus = canParticipateInThisModule ? getDeliveryStatusPresentation(Boolean(evidence), evidence?.review_status) : null
  const quiz = canParticipateInThisModule ? attemptQuiz?.quiz : module.quiz
  const eligibilityNote = canParticipateInThisModule ? describeEligibility(attemptQuiz?.eligibility ?? null) : ''
  const canAttempt = canParticipateInThisModule && (!attemptQuiz?.eligibility || attemptQuiz.eligibility.allowed)
  const quizSummary = canParticipateInThisModule ? module.quiz_summary : null
  const quizComplete = Boolean(quiz?.questions.every(question => Number.isInteger(quizAnswers[question.id])))
  const moduleContentsList = asTextList(module.contents)
  const moduleOfficialResources = asLearningLinks(module.official_resources)
  const moduleSupportVideos = asLearningLinks(module.support_videos)
  const modulePracticalActivities = asTextList(module.practical_activity)
  const moduleDeliverables = asTextList(module.deliverable_evidence)
  const hasLearningContent = Boolean(
    module.objective ||
    moduleContentsList.length > 0 ||
    module.importance ||
    moduleOfficialResources.length > 0 ||
    moduleSupportVideos.length > 0 ||
    modulePracticalActivities.length > 0 ||
    moduleDeliverables.length > 0 ||
    module.evaluation
  )
  const allLessonsExpanded = lessons.length > 0 && lessons.every(l => expandedLessonIds.includes(l.id))

  return (
    <Layout>
      <Head>
        <title>{`${module.title} | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container grid gap-5 py-8 lg:grid-cols-[1fr_auto] lg:items-start">
            <div>
              <Link
                href={module.roadmap_id ? `/roadmaps/${module.roadmap_id}` : '/roadmaps'}
                className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-sky-700 transition hover:text-sky-900"
              >
                ← {module.roadmap_id ? 'Volver al roadmap' : 'Volver al catálogo'}
              </Link>
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Módulo {module.position ?? ''}</p>
                {user.role === 'mentor' && (
                  <span
                    className={`rounded-md px-2.5 py-0.5 text-xs font-semibold ${
                      canManageThisModule
                        ? 'border border-indigo-200 bg-indigo-50 text-indigo-800'
                        : canParticipateInThisModule
                          ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'border border-slate-200 bg-slate-100 text-slate-700'
                    }`}
                  >
                    {canManageThisModule
                      ? 'Modo mentor'
                      : canParticipateInThisModule
                        ? 'Cursando como alumno'
                        : 'Solo lectura'}
                  </span>
                )}
              </div>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">{module.title}</h1>
              {module.objective && <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">{module.objective}</p>}
            </div>
            <div className="flex flex-col items-start gap-3 lg:items-end">
              <div className="grid gap-3 text-sm sm:grid-cols-2 lg:w-[340px]">
                {module.duration && (
                  <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-4">
                    <span className="block text-lg font-bold text-emerald-700">{module.duration}</span>
                    <span className="text-emerald-900">duración</span>
                  </div>
                )}
                {progress && (
                  <div className="rounded-lg border border-sky-100 bg-sky-50 p-4">
                    <span className="block text-lg font-bold text-sky-800">{progress.progress_percentage}%</span>
                    <span className="text-sky-950">progreso</span>
                  </div>
                )}
              </div>
              {canManageThisModule && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={moduleActionBusy}
                    onClick={() => (editingModule ? setEditingModule(false) : openModuleEditForm())}
                    className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    {editingModule ? 'Cancelar edición' : 'Editar módulo'}
                  </button>
                  <button
                    type="button"
                    disabled={moduleActionBusy}
                    onClick={() => void handleDeleteModule()}
                    className="inline-flex items-center rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-700 shadow-sm transition hover:bg-red-100 disabled:opacity-50"
                  >
                    Eliminar módulo
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        <div className="container py-8">
          {moduleActionError && (
            <div role="alert" className="mb-6 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
              {moduleActionError}
            </div>
          )}
          {canManageThisModule && editingModule && (
            <section className="panel mb-6 p-5">
              <h2 className="text-lg font-semibold text-slate-950">Editar módulo</h2>
              <form onSubmit={handleUpdateModule} className="mt-4 grid gap-3">
                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Título
                  <input
                    value={editTitle}
                    onChange={e => setEditTitle(e.target.value)}
                    required
                    className="form-field"
                  />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Nivel
                    <select value={editLevel} onChange={e => setEditLevel(e.target.value)} className="form-field">
                      <option value="">Sin clasificar</option>
                      <option value="beginner">Inicial</option>
                      <option value="intermediate">Intermedio</option>
                      <option value="advanced">Avanzado</option>
                      <option value="capstone">Proyecto final</option>
                    </select>
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Duración visible
                    <input
                      value={editDuration}
                      onChange={e => setEditDuration(e.target.value)}
                      placeholder="Ej. 2 semanas"
                      className="form-field"
                    />
                  </label>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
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
                <div className="mt-2 grid gap-3 border-t border-slate-200 pt-4">
                  <h3 className="text-sm font-semibold uppercase tracking-[0.12em] text-slate-500">Contenido didáctico</h3>
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Objetivo
                    <textarea
                      rows={2}
                      value={editObjective}
                      onChange={e => setEditObjective(e.target.value)}
                      className="form-field"
                    />
                  </label>
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Importancia
                    <textarea
                      rows={2}
                      value={editImportance}
                      onChange={e => setEditImportance(e.target.value)}
                      className="form-field"
                    />
                  </label>
                  <div className="grid gap-1">
                    <label className="grid gap-1 text-sm font-medium text-slate-700">
                      Contenidos (uno por línea)
                      <textarea
                        rows={4}
                        value={editContents}
                        onChange={e => setEditContents(e.target.value)}
                        className="form-field"
                      />
                    </label>
                    <p className="text-xs text-slate-500">
                      Las líneas nuevas se añaden como lecciones. Al crear, renombrar o eliminar lecciones abajo, esta lista también se actualiza automáticamente.
                    </p>
                  </div>
                  <div className="grid gap-3 lg:grid-cols-2">
                    <label className="grid gap-1 text-sm font-medium text-slate-700">
                      Actividad práctica (uno por línea)
                      <textarea
                        rows={3}
                        value={editPracticalActivity}
                        onChange={e => setEditPracticalActivity(e.target.value)}
                        className="form-field"
                      />
                    </label>
                    <label className="grid gap-1 text-sm font-medium text-slate-700">
                      Evidencia entregable (uno por línea)
                      <textarea
                        rows={3}
                        value={editDeliverableEvidence}
                        onChange={e => setEditDeliverableEvidence(e.target.value)}
                        className="form-field"
                      />
                    </label>
                  </div>
                  <ResourceListEditor
                    heading="Recursos oficiales"
                    singularLabel="recurso oficial"
                    addButtonLabel="+ Añadir recurso oficial"
                    items={editOfficialResources}
                    onChange={setEditOfficialResources}
                  />
                  <ResourceListEditor
                    heading="Recursos complementarios"
                    singularLabel="recurso complementario"
                    addButtonLabel="+ Añadir recurso complementario"
                    items={editSupportVideos}
                    onChange={setEditSupportVideos}
                  />
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Evaluación
                    <textarea
                      rows={2}
                      value={editEvaluation}
                      onChange={e => setEditEvaluation(e.target.value)}
                      className="form-field"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={moduleActionBusy || !editTitle.trim()} className="primary-action">
                    {moduleActionBusy ? 'Guardando...' : 'Guardar cambios'}
                  </button>
                  <button type="button" onClick={() => setEditingModule(false)} className="secondary-action">
                    Cancelar
                  </button>
                </div>
              </form>
            </section>
          )}
          {progress && (
            <section className="panel mb-6 p-5">
              <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-center">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">
                      {statusLabel(progress.status)}
                    </span>
                    <span className="rounded-md bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700">
                      {progress.completed_lessons_count}/{progress.total_lessons} lecciones
                    </span>
                  </div>
                  <h2 className="mt-3 text-lg font-semibold text-slate-950">Progreso del módulo</h2>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    {formatStudyTime(progress.time_spent_seconds)} acumulado en este módulo.
                  </p>
                  <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-200">
                    <div
                      className="h-full rounded-full bg-sky-600 transition-all"
                      style={{ width: `${progress.progress_percentage}%` }}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:w-[460px]">
                  <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
                    <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Siguiente lección</span>
                    <span className="mt-1 block font-semibold text-slate-950">
                      {progress.next_lesson_title || 'Módulo completado'}
                    </span>
                  </div>

                  {deliveryStatus && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-4 text-sm">
                      <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Estado de la entrega</span>
                      <span className={`mt-1.5 inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${deliveryStatus.badgeClass}`}>
                        {deliveryStatus.label}
                      </span>
                      <p className="mt-1.5 text-xs leading-5 text-slate-600">{deliveryStatus.summary}</p>
                      {evidence?.admin_comment && (evidence.review_status === 'aprobado' || evidence.review_status === 'requiere_cambios') && (
                        <p className="mt-1 text-xs font-medium text-slate-700">Con comentario del mentor</p>
                      )}
                      <a
                        href="#entrega-modulo"
                        className="mt-2 inline-block text-xs font-semibold text-sky-700 hover:text-sky-900 underline"
                      >
                        {!evidence
                          ? 'Hacer entrega ↓'
                          : evidence.review_status === 'requiere_cambios'
                            ? 'Ver corrección ↓'
                            : 'Ver entrega ↓'}
                      </a>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {hasLearningContent && (
            <section className="panel overflow-hidden">
              <button
                type="button"
                aria-expanded={showModuleGuide}
                onClick={() => setShowModuleGuide(current => !current)}
                className="flex w-full items-center justify-between gap-4 p-5 text-left transition hover:bg-slate-50"
              >
                <div>
                  <h2 className="text-lg font-semibold text-slate-950">Guía y recursos del módulo</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Objetivo, contenidos, recursos oficiales, práctica y evaluación.
                  </p>
                </div>
                <span className="shrink-0 text-sm font-semibold text-sky-700">
                  {showModuleGuide ? 'Ocultar guía ▴' : 'Ver guía ▾'}
                </span>
              </button>

              {showModuleGuide && (
                <div className="border-t border-slate-200 p-5">
                  <ModuleLearningContent module={module} />
                </div>
              )}
            </section>
          )}

        <section className="panel mt-6 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-slate-950">Lecciones</h2>
              {lessons.length > 0 && (
                <p className="mt-1 text-xs text-slate-500">
                  Pulsa sobre una lección para ver sus directrices.
                </p>
              )}
            </div>
            {lessons.length > 1 && (
              <button
                type="button"
                onClick={() => setExpandedLessonIds(allLessonsExpanded ? [] : lessons.map(l => l.id))}
                className="secondary-action px-3 py-1.5 text-xs"
              >
                {allLessonsExpanded ? 'Colapsar todas' : 'Expandir todas'}
              </button>
            )}
          </div>
          <div className="mt-3 space-y-2">
            {progressError && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{progressError}</p>
            )}
            {lessonAdminError && (
              <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{lessonAdminError}</p>
            )}
            {lessons.length > 0 ? (
              lessons.map((l, lessonIndex) => {
                const isExpanded = expandedLessonIds.includes(l.id)
                const lessonDescription = l.description?.trim() || ''
                const lessonContent = l.content?.trim() || ''

                return (
                  <div key={l.id} className="overflow-hidden rounded-md border border-slate-200 bg-slate-50">
                    <div className="flex flex-col gap-3 p-3 md:flex-row md:items-center md:justify-between">
                      {canManageThisModule && editingLessonId === l.id ? (
                        <form onSubmit={event => void handleUpdateLesson(event, l.id)} className="grid flex-1 gap-2">
                          <input
                            aria-label="Editar título de la lección"
                            value={editLessonTitle}
                            onChange={e => setEditLessonTitle(e.target.value)}
                            required
                            className="form-field w-full"
                          />
                          <textarea
                            aria-label="Editar directrices de la lección"
                            value={editLessonDescription}
                            onChange={e => setEditLessonDescription(e.target.value)}
                            rows={3}
                            placeholder="Directrices para el alumno (ej. Haz una búsqueda sobre X e Y y compáralos entre sí)"
                            className="form-field w-full"
                          />
                          <textarea
                            aria-label="Editar material de estudio (Markdown)"
                            value={editLessonContent}
                            onChange={e => setEditLessonContent(e.target.value)}
                            rows={12}
                            maxLength={50000}
                            placeholder="Material de estudio en Markdown (títulos, listas, enlaces, bloques de código...). No se admite HTML."
                            className="form-field w-full font-mono text-xs"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="submit"
                              disabled={lessonAdminBusyId !== null || !editLessonTitle.trim()}
                              className="primary-action px-3 py-1.5 text-sm"
                            >
                              {lessonAdminBusyId === l.id ? 'Guardando...' : 'Guardar'}
                            </button>
                            <button
                              type="button"
                              disabled={lessonAdminBusyId !== null}
                              onClick={cancelEditLesson}
                              className="secondary-action px-3 py-1.5 text-sm"
                            >
                              Cancelar
                            </button>
                          </div>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-expanded={isExpanded}
                            onClick={() => toggleLessonExpanded(l.id)}
                            className="min-w-0 flex-1 text-left transition hover:opacity-90"
                          >
                            <div className="mb-1 flex flex-wrap items-center gap-2">
                              {canParticipateInThisModule && (
                                <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-semibold ${
                                  l.completed ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                                }`}>
                                  {l.completed ? 'Completada' : 'Pendiente'}
                                </span>
                              )}
                              <span className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                                Lección {lessonIndex + 1}
                              </span>
                              <span className="text-xs font-medium text-sky-700">
                                {lessonContent
                                  ? (isExpanded ? 'Ocultar material ▴' : 'Ver material ▾')
                                  : lessonDescription
                                  ? (isExpanded ? 'Ocultar directrices ▴' : 'Ver directrices ▾')
                                  : (isExpanded ? 'Ocultar ▴' : 'Ver detalle ▾')}
                              </span>
                            </div>
                            <div className={`text-sm font-medium ${canParticipateInThisModule && l.completed ? 'line-through text-slate-500' : 'text-slate-800'}`}>
                              {l.title}
                            </div>
                          </button>
                          {(canParticipateInThisModule || canManageThisModule) && (
                            <div className="flex flex-wrap items-center gap-3 shrink-0">
                              {canParticipateInThisModule && (
                                <button
                                  type="button"
                                  className="text-sm font-medium text-emerald-700 disabled:cursor-not-allowed disabled:text-slate-400"
                                  disabled={lessonUpdatingId !== null || lessonAdminBusyId !== null}
                                  onClick={() => toggleComplete(l)}
                                >
                                  {lessonUpdatingId === l.id
                                    ? 'Guardando...'
                                    : l.completed ? 'Marcar como pendiente' : 'Marcar completada'}
                                </button>
                              )}
                              {canManageThisModule && (
                                <>
                                  <button
                                    type="button"
                                    aria-label={`Editar lección ${l.title}`}
                                    disabled={lessonAdminBusyId !== null || lessonUpdatingId !== null}
                                    onClick={() => startEditLesson(l)}
                                    className="text-sm font-medium text-sky-700 hover:text-sky-900 disabled:cursor-not-allowed disabled:text-slate-400"
                                  >
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Eliminar lección ${l.title}`}
                                    disabled={lessonAdminBusyId !== null || lessonUpdatingId !== null}
                                    onClick={() => void handleDeleteLesson(l)}
                                    className="text-sm font-medium text-red-700 hover:text-red-900 disabled:cursor-not-allowed disabled:text-slate-400"
                                  >
                                    {lessonAdminBusyId === l.id ? 'Eliminando...' : 'Eliminar'}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {isExpanded && editingLessonId !== l.id && (
                      <div className="border-t border-slate-200 bg-white p-4 text-sm text-slate-700">
                        {lessonContent || lessonDescription ? (
                          <div className="space-y-4">
                            {lessonDescription && (
                              <div>
                                <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
                                  Directrices de la lección
                                </h3>
                                <p className="mt-1.5 whitespace-pre-wrap leading-6 text-slate-700">{lessonDescription}</p>
                              </div>
                            )}
                            {lessonContent && (
                              <div>
                                <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">
                                  Material de estudio
                                </h3>
                                <MarkdownContent className="mt-1.5">{lessonContent}</MarkdownContent>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="text-slate-600">
                              {canParticipateInThisModule
                                ? 'Esta lección todavía no tiene material de estudio. Apóyate en la guía y recursos del módulo y marca la lección como completada al terminar.'
                                : 'Esta lección todavía no tiene material de estudio.'}
                            </p>
                            {canManageThisModule && (
                              <button
                                type="button"
                                onClick={() => startEditLesson(l)}
                                className="secondary-action px-3 py-1.5 text-xs shrink-0"
                              >
                                Añadir material
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })
            ) : (
              <p className="text-sm text-slate-500">No hay lecciones todavía.</p>
            )}
          </div>

          {canManageThisModule ? (
            <div className="mt-4">
              <h3 className="font-semibold text-slate-950">Añadir lección</h3>
              <div className="mt-2">
                <LessonForm moduleId={Number(id)} onCreate={() => load()} />
              </div>
            </div>
          ) : !user ? (
            <p className="mt-4 text-sm text-slate-500">Inicia sesión para guardar tu progreso en las lecciones.</p>
          ) : null}
        </section>

        {canParticipateInThisModule ? (
          <ModuleEvidencePanel
            moduleId={Number(module.id)}
            evidence={evidence}
            onChange={setEvidence}
          />
        ) : user ? (
          <section className="panel mt-6 p-5">
            <h2 className="text-lg font-semibold text-slate-950">Evidencia y portfolio</h2>
            <p className="mt-2 text-sm text-slate-600">
              {canManageThisModule
                ? 'Eres mentor de este roadmap: las entregas solo están habilitadas para usuarios matriculados como alumnos.'
                : 'No estás matriculado como alumno en este roadmap. Un administrador o mentor asignado puede matricularte para realizar entregas.'}
            </p>
          </section>
        ) : (
          <section className="panel mt-6 p-5">
            <h2 className="text-lg font-semibold text-slate-950">Evidencia y portfolio</h2>
            <p className="mt-2 text-sm text-slate-600">
              Inicia sesión para registrar el entregable de este módulo.
            </p>
          </section>
        )}

        {canParticipateInThisModule && !quiz && quizError && (
          <section className="panel mt-6 p-5">
            <h2 className="text-lg font-semibold text-slate-950">Quiz del módulo</h2>
            <p className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{quizError}</p>
            <button
              className="mt-3 text-sm font-semibold underline"
              onClick={async () => { setQuizError(''); await loadAttemptQuiz() }}
            >
              Reintentar
            </button>
          </section>
        )}

        {!(canParticipateInThisModule && !quiz && quizError) && ((quiz && quiz.questions.length > 0) || canManageThisModule) && (
          <section className="panel mt-6 p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
              <div>
                <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Evaluación</p>
                <h2 className="mt-1 text-lg font-semibold text-slate-950">Quiz del módulo</h2>
              </div>
              <div className="flex flex-col items-start gap-3 lg:items-end">
                {canManageThisModule && (
                  <button
                    type="button"
                    onClick={() => setEditingQuiz(current => !current)}
                    className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50"
                  >
                    {editingQuiz ? 'Cerrar editor' : 'Editar quiz'}
                  </button>
                )}
                {!editingQuiz && canParticipateInThisModule && (
                  <div className="grid gap-3 text-sm sm:grid-cols-3 lg:w-[520px]">
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                      <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Intentos</span>
                      <span className="mt-1 block text-xl font-bold text-slate-950">{quizSummary?.attempts_count || 0}</span>
                    </div>
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                      <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Mejor</span>
                      <span className="mt-1 block text-xl font-bold text-slate-950">{formatQuizPercentage(quizSummary?.best_score_percentage)}</span>
                    </div>
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3">
                      <span className="block text-xs font-semibold uppercase tracking-[0.14em] text-slate-500">Media</span>
                      <span className="mt-1 block text-xl font-bold text-slate-950">{formatQuizPercentage(quizSummary?.average_score_percentage)}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {canManageThisModule && editingQuiz ? (
              <ModuleQuizEditor
                moduleId={Number(module.id)}
                onSaved={async () => {
                  setEditingQuiz(false)
                  await load()
                }}
                onCancel={() => setEditingQuiz(false)}
              />
            ) : quiz && quiz.questions.length > 0 ? (
              <>
                <div className="mt-5 space-y-4">
                  {quiz.questions.map((question, questionIndex) => {
                    const isCodeSnippet = question.type === 'code_snippet'
                    const isTrueFalse = question.type === 'true_false'

                    return (
                      <fieldset key={question.id} className="rounded-md border border-slate-200 bg-slate-50 p-4">
                        <legend className="px-1 text-sm font-semibold text-slate-950">
                          {questionIndex + 1}. {question.prompt}
                          {isTrueFalse && (
                            <span className="ml-2 rounded bg-violet-100 px-1.5 py-0.5 text-xs font-semibold text-violet-700">V/F</span>
                          )}
                        </legend>
                        {isTrueFalse ? (
                          <div className="mt-3 flex gap-3">
                            {question.options.map((option, optionIndex) => {
                              const selected = quizAnswers[question.id] === optionIndex
                              return (
                                <button
                                  key={optionIndex}
                                  type="button"
                                  disabled={!canParticipateInThisModule || quizSubmitting || Boolean(quizResult)}
                                  onClick={() => setQuizAnswers(current => ({ ...current, [question.id]: optionIndex }))}
                                  className={`flex-1 rounded-lg border-2 py-3 text-sm font-semibold transition ${
                                    selected
                                      ? 'border-sky-500 bg-sky-50 text-sky-800'
                                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-400'
                                  } disabled:cursor-not-allowed disabled:opacity-50`}
                                >
                                  {option}
                                </button>
                              )
                            })}
                          </div>
                        ) : (
                          <div className="mt-3 grid gap-2">
                            {question.options.map((option, optionIndex) => (
                              <label key={optionIndex} className="flex items-start gap-3 rounded-md bg-white p-3 text-sm text-slate-700 shadow-sm">
                                <input
                                  type="radio"
                                  name={`quiz-${question.id}`}
                                  checked={quizAnswers[question.id] === optionIndex}
                                  disabled={!canParticipateInThisModule || quizSubmitting || Boolean(quizResult)}
                                  onChange={() => setQuizAnswers(current => ({ ...current, [question.id]: optionIndex }))}
                                  className="mt-1"
                                />
                                {isCodeSnippet ? (
                                  <code className="rounded bg-slate-900 px-2 py-0.5 font-mono text-emerald-300">{option}</code>
                                ) : (
                                  <span>{option}</span>
                                )}
                              </label>
                            ))}
                          </div>
                        )}
                      </fieldset>
                    )
                  })}
                </div>

                {eligibilityNote && (
                  <p className="mt-4 text-sm text-slate-600" role="status">{eligibilityNote}</p>
                )}

                {quizError && (
                  <p className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{quizError}</p>
                )}

                {quizResult && (
                  <div className="mt-5 rounded-md border border-emerald-200 bg-emerald-50 p-4">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-2xl font-bold text-emerald-700">{quizResult.percentage}%</span>
                      <span className="text-sm font-semibold text-emerald-900">
                        {quizResult.score}/{quizResult.max_score} respuestas correctas
                      </span>
                      <span className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                        quizResult.passed ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                      }`}>
                        {quizResult.passed ? 'Superado' : 'A reforzar'}
                      </span>
                    </div>
                    <div className="mt-4 grid gap-2">
                      {quizResult.feedback.map(item => (
                        <div key={item.question_id} className={`rounded-md border p-3 text-sm ${
                          item.is_correct
                            ? 'border-emerald-200 bg-white'
                            : 'border-amber-200 bg-amber-50'
                        }`}>
                          <div className="flex items-start gap-2">
                            <span className={`mt-0.5 shrink-0 rounded-full px-1.5 py-0.5 text-xs font-bold ${
                              item.is_correct ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                            }`}>
                              {item.is_correct ? '✓' : '✗'}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-950">{item.prompt}</div>
                              {!item.is_correct && (
                                <div className="mt-1 text-slate-600">
                                  Respuesta correcta: <span className="font-semibold text-slate-800">{item.correct_option}</span>
                                </div>
                              )}
                              <div className="mt-1.5 rounded-md bg-slate-100 px-2.5 py-1.5 text-xs text-slate-600">
                                💡 {item.explanation}
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="mt-5">
                  {canParticipateInThisModule && quizResult ? (
                    <button
                      onClick={startNewAttempt}
                      disabled={quizSubmitting || !canAttempt}
                      className="rounded-md bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      Nuevo intento
                    </button>
                  ) : canParticipateInThisModule ? (
                    <button
                      onClick={submitQuiz}
                      disabled={quizSubmitting || !quizComplete || !canAttempt}
                      className="rounded-md bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:bg-slate-400"
                    >
                      {quizSubmitting ? 'Guardando...' : quizComplete ? 'Enviar quiz' : 'Responde todas las preguntas'}
                    </button>
                  ) : user ? (
                    <p className="text-sm text-slate-500">
                      {canManageThisModule
                        ? 'Vista previa del cuestionario en modo mentor.'
                        : 'Vista previa del cuestionario. Debes estar matriculado como alumno en este roadmap para realizar intentos.'}
                    </p>
                  ) : (
                    <p className="text-sm text-slate-500">Inicia sesión para guardar intentos y notas de quiz.</p>
                  )}
                </div>
              </>
            ) : (
              <p className="mt-4 text-sm text-slate-600">
                Este módulo todavía no tiene preguntas de cuestionario. Pulsa «Editar quiz» para crear el banco de preguntas.
              </p>
            )}
          </section>
        )}
        </div>
      </main>
    </Layout>
  )
}

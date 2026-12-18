import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import type {
  TrainingCourseWithProgressContract,
  UserCourseProgressContract
} from '../lib/contracts/courses'
import {
  COURSE_PROGRESS_STATUS_BADGE_CLASSES,
  COURSE_PROGRESS_STATUS_LABELS,
  formatTimeSpent
} from '../lib/domains/courses/presentation'
import { isCourseProgressPerfectlyCompleted } from '../lib/domains/courses/types'
import {
  createScormRuntimeBridge,
  type Scorm12Api,
  type Scorm2004Api,
  type ScormProgressPayload,
  type ScormRuntimeSnapshot
} from '../lib/scorm/runtimeBridge'
import ProgressBar from './ProgressBar'

declare global {
  interface Window {
    API?: Scorm12Api
    API_1484_11?: Scorm2004Api
  }
}

type ScormPlayerProps = {
  course: TrainingCourseWithProgressContract
  learner: {
    id: number
    name?: string | null
    email: string
  }
  onProgressSaved?: (progress: UserCourseProgressContract) => void
  fillViewport?: boolean
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error'

function buildLaunchUrl(id: number, launchPath: string, launchParameters: string | null): string {
  const encodedPath = launchPath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  const params = launchParameters || ''
  return `/api/courses/${id}/content/${encodedPath}${params}`
}

function initialSnapshotFromProgress(
  progress: UserCourseProgressContract | null
): ScormRuntimeSnapshot {
  return {
    status: progress?.status ?? 'not_started',
    completion_percent: progress?.completion_percent ?? 0,
    score_raw: progress?.score_raw ?? null,
    score_min: progress?.score_min ?? null,
    score_max: progress?.score_max ?? null,
    score_scaled: progress?.score_scaled ?? null,
    lesson_location: progress?.lesson_location ?? null,
    suspend_data: progress?.suspend_data ?? null,
    total_time_seconds: progress?.total_time_seconds ?? 0,
    initialized: false,
    terminated: false,
    locked: isCourseProgressPerfectlyCompleted(progress)
  }
}

export default function ScormPlayer({ course, learner, onProgressSaved, fillViewport = false }: ScormPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const bridgeRef = useRef<ReturnType<typeof createScormRuntimeBridge> | null>(null)
  const prevCourseIdRef = useRef<number>(course.id)
  const latestCourseProgressRef = useRef<UserCourseProgressContract | null>(course.progress)
  latestCourseProgressRef.current = course.progress
  const initialProgressRef = useRef<UserCourseProgressContract | null>(course.progress)
  const onProgressSavedRef = useRef(onProgressSaved)
  onProgressSavedRef.current = onProgressSaved

  const [bridgeReady, setBridgeReady] = useState(false)
  const [iframeKey, setIframeKey] = useState(0)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [saveState, setSaveState] = useState<SaveState>('idle')
  const [saveError, setSaveError] = useState('')
  const [lockedOnEntry, setLockedOnEntry] = useState<boolean>(() =>
    isCourseProgressPerfectlyCompleted(course.progress)
  )
  const [showLockedSummary, setShowLockedSummary] = useState<boolean>(() =>
    isCourseProgressPerfectlyCompleted(course.progress)
  )
  const [snapshot, setSnapshot] = useState<ScormRuntimeSnapshot>(() =>
    initialSnapshotFromProgress(course.progress)
  )

  const launchUrl = useMemo(
    () => buildLaunchUrl(course.id, course.launch_path, course.launch_parameters),
    [course.id, course.launch_path, course.launch_parameters]
  )

  useEffect(() => {
    if (prevCourseIdRef.current === course.id) return
    prevCourseIdRef.current = course.id
    const nextInitial = latestCourseProgressRef.current
    initialProgressRef.current = nextInitial
    const entryLocked = isCourseProgressPerfectlyCompleted(nextInitial)
    setLockedOnEntry(entryLocked)
    setShowLockedSummary(entryLocked)
    setSnapshot(initialSnapshotFromProgress(nextInitial))
  }, [course.id])

  useEffect(() => {
    let active = true

    async function persistPayload(
      payload: ScormProgressPayload,
      opts: { keepalive?: boolean }
    ) {
      if (active) {
        setSaveState('saving')
        setSaveError('')
      }
      try {
        const res = await fetch(`/api/courses/${course.id}/progress`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: Boolean(opts.keepalive)
        })
        if (!res.ok) {
          const data = await res.json().catch(() => ({}))
          throw new Error(data.error || 'No se pudo guardar el progreso del curso.')
        }
        const data = (await res.json()) as { progress: UserCourseProgressContract }
        if (active) {
          setSaveState('saved')
          setSaveError('')
          if (data.progress) {
            onProgressSavedRef.current?.(data.progress)
          }
        }
      } catch (err) {
        if (active) {
          setSaveState('error')
          setSaveError(err instanceof Error ? err.message : 'Error al guardar el progreso.')
        }
      }
    }

    const bridge = createScormRuntimeBridge({
      scormVersion: course.scorm_version,
      masteryScore: course.mastery_score ?? null,
      learner: {
        id: learner.id,
        name: learner.name,
        email: learner.email
      },
      initialProgress: initialProgressRef.current,
      onCommit: persistPayload,
      onStateChange: (next) => {
        if (active) setSnapshot(next)
      }
    })

    bridgeRef.current = bridge
    window.API = bridge.api12
    window.API_1484_11 = bridge.api2004
    setBridgeReady(true)

    const periodicFlush = window.setInterval(() => {
      void bridge.flush()
    }, 30_000)

    const handlePageHide = () => {
      void bridge.flush({ keepalive: true })
    }
    window.addEventListener('pagehide', handlePageHide)

    return () => {
      active = false
      window.clearInterval(periodicFlush)
      window.removeEventListener('pagehide', handlePageHide)
      bridge.dispose()
      if (window.API === bridge.api12) {
        delete window.API
      }
      if (window.API_1484_11 === bridge.api2004) {
        delete window.API_1484_11
      }
      bridgeRef.current = null
      setBridgeReady(false)
    }
  }, [course.id, course.scorm_version, course.mastery_score, learner.id, learner.name, learner.email])

  useEffect(() => {
    function handleFullscreenChange() {
      setIsFullscreen(Boolean(document.fullscreenElement && document.fullscreenElement === containerRef.current))
    }
    document.addEventListener('fullscreenchange', handleFullscreenChange)
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange)
  }, [])

  async function toggleFullscreen() {
    const node = containerRef.current
    if (!node) return
    try {
      if (document.fullscreenElement === node) {
        await document.exitFullscreen()
      } else if (typeof node.requestFullscreen === 'function') {
        await node.requestFullscreen()
      }
    } catch {
      // Ignore fullscreen denial in restricted browsers/headless environments
    }
  }

  function handleManualSave() {
    void bridgeRef.current?.flush({ force: true })
  }

  const isIframeReplacedBySummary =
    snapshot.locked && (lockedOnEntry || showLockedSummary || snapshot.terminated)

  const scoreLabel = useMemo(() => {
    if (snapshot.score_raw !== null && snapshot.score_raw !== undefined) {
      return snapshot.score_max !== null && snapshot.score_max !== undefined
        ? `${snapshot.score_raw} / ${snapshot.score_max}`
        : `${snapshot.score_raw}`
    }
    if (snapshot.score_scaled !== null && snapshot.score_scaled !== undefined) {
      return `${Math.round(snapshot.score_scaled * 100)}%`
    }
    return null
  }, [snapshot.score_raw, snapshot.score_max, snapshot.score_scaled])

  return (
    <div
      ref={containerRef}
      className={`flex flex-col overflow-hidden bg-white ${
        isFullscreen
          ? 'h-screen w-screen rounded-none border-0'
          : fillViewport
            ? 'min-h-0 flex-1 rounded-lg border border-slate-200 shadow-sm'
            : 'rounded-lg border border-slate-200 shadow-sm'
      }`}
    >
      <div
        className={`flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-4 ${
          fillViewport ? 'py-2' : 'py-2.5'
        }`}
      >
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
              COURSE_PROGRESS_STATUS_BADGE_CLASSES[snapshot.status]
            }`}
          >
            {COURSE_PROGRESS_STATUS_LABELS[snapshot.status]}
          </span>
          <div className="w-36">
            <ProgressBar value={snapshot.completion_percent} />
          </div>
          <span className="text-xs font-semibold text-slate-700">{snapshot.completion_percent}%</span>
          {scoreLabel && (
            <span className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-slate-700">
              Nota: {scoreLabel}
            </span>
          )}
          <span className="text-xs text-slate-500">
            Tiempo: {formatTimeSpent(snapshot.total_time_seconds)}
          </span>
          {snapshot.locked && (
            <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">
              Completado 100/100 · Solo lectura
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {saveState === 'saving' && (
            <span className="text-xs font-medium text-sky-700">Guardando progreso…</span>
          )}
          {saveState === 'saved' && (
            <span className="text-xs font-medium text-emerald-700">Progreso guardado</span>
          )}
          {saveState === 'error' && (
            <span role="alert" className="text-xs font-medium text-rose-700">
              {saveError || 'Error al guardar'}
            </span>
          )}
          {!isIframeReplacedBySummary && (
            <>
              {snapshot.locked ? (
                <button
                  type="button"
                  onClick={() => setShowLockedSummary(true)}
                  className="rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
                >
                  Finalizar y ver resumen
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleManualSave}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  >
                    Guardar progreso
                  </button>
                  <button
                    type="button"
                    onClick={() => setIframeKey((k) => k + 1)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
                  >
                    Recargar visor
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                className="rounded-md bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-slate-700"
              >
                {isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
              </button>
            </>
          )}
        </div>
      </div>

      {isIframeReplacedBySummary ? (
        <div className="flex flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-12 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 text-lg font-bold text-emerald-700">
            ✓
          </div>
          <h2 className="mt-4 text-xl font-bold text-slate-950">
            Curso completado con puntuación máxima (100/100)
          </h2>
          <p className="mt-2 max-w-xl text-sm leading-6 text-slate-600">
            Tu evaluación ha quedado registrada y bloqueada. No es posible repetir el cuestionario,
            modificar respuestas ni reenviar la entrega.
          </p>

          <dl className="mt-6 grid w-full max-w-xl gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-left sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Estado</dt>
              <dd className="mt-0.5 text-sm font-semibold text-emerald-700">
                {COURSE_PROGRESS_STATUS_LABELS[snapshot.status]}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Puntuación</dt>
              <dd className="mt-0.5 text-sm font-semibold text-slate-900">{scoreLabel || '100 / 100'}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">Tiempo dedicado</dt>
              <dd className="mt-0.5 text-sm font-medium text-slate-800">
                {formatTimeSpent(snapshot.total_time_seconds)}
              </dd>
            </div>
            {course.progress?.completed_at && (
              <div>
                <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Fecha de finalización
                </dt>
                <dd className="mt-0.5 text-sm font-medium text-slate-800">
                  {new Date(course.progress.completed_at).toLocaleString('es-ES')}
                </dd>
              </div>
            )}
          </dl>

          <Link
            href="/courses"
            className="mt-6 inline-flex items-center rounded-md bg-slate-950 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-700"
          >
            Volver a Cursos de formación
          </Link>
        </div>
      ) : (
        <div className={`relative min-h-0 w-full bg-white ${isFullscreen || fillViewport ? 'flex-1' : 'h-[72vh] min-h-[540px]'}`}>
          {bridgeReady ? (
            <iframe
              key={`${course.id}-${iframeKey}`}
              src={launchUrl}
              title={course.title}
              className="block h-full w-full border-0 bg-white"
              allowFullScreen
            />
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-slate-500">
              Inicializando entorno SCORM {course.scorm_version}…
            </div>
          )}
        </div>
      )}
    </div>
  )
}

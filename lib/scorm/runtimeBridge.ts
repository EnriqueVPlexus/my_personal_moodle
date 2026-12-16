import type { UserCourseProgressContract } from '../contracts/courses'
import {
  isCourseProgressPerfectlyCompleted,
  type CourseProgressStatus,
  type ScormVersion
} from '../domains/courses/types'

export type ScormRuntimeSnapshot = {
  status: CourseProgressStatus
  completion_percent: number
  score_raw: number | null
  score_min: number | null
  score_max: number | null
  score_scaled: number | null
  lesson_location: string | null
  suspend_data: string | null
  total_time_seconds: number
  initialized: boolean
  terminated: boolean
  locked: boolean
}

export type ScormProgressPayload = {
  status: CourseProgressStatus
  completion_percent: number
  score_raw: number | null
  score_min: number | null
  score_max: number | null
  score_scaled: number | null
  lesson_location: string | null
  suspend_data: string | null
  cmi_data: Record<string, string>
  session_time_seconds: number
  total_time_seconds: number
}

export type Scorm12Api = {
  LMSInitialize: (param?: string) => 'true' | 'false'
  LMSFinish: (param?: string) => 'true' | 'false'
  LMSGetValue: (element: string) => string
  LMSSetValue: (element: string, value: unknown) => 'true' | 'false'
  LMSCommit: (param?: string) => 'true' | 'false'
  LMSGetLastError: () => string
  LMSGetErrorString: (code: string) => string
  LMSGetDiagnostic: (code?: string) => string
}

export type Scorm2004Api = {
  Initialize: (param?: string) => 'true' | 'false'
  Terminate: (param?: string) => 'true' | 'false'
  GetValue: (element: string) => string
  SetValue: (element: string, value: unknown) => 'true' | 'false'
  Commit: (param?: string) => 'true' | 'false'
  GetLastError: () => string
  GetErrorString: (code: string) => string
  GetDiagnostic: (code?: string) => string
}

export type ScormRuntimeBridgeOptions = {
  scormVersion: ScormVersion
  masteryScore?: number | null
  learner: {
    id: number
    name?: string | null
    email: string
  }
  initialProgress: UserCourseProgressContract | null
  onCommit: (payload: ScormProgressPayload, opts: { keepalive?: boolean }) => Promise<void> | void
  onStateChange?: (snapshot: ScormRuntimeSnapshot) => void
  now?: () => number
}

const SCORM_ERROR_MESSAGES: Record<string, string> = {
  '0': 'Sin errores',
  '101': 'Error general',
  '102': 'La sesión ya estaba inicializada',
  '103': 'Contenido ya finalizado',
  '111': 'Error general al finalizar',
  '112': 'La sesión aún no está inicializada',
  '201': 'Argumento no válido',
  '301': 'La sesión no está inicializada',
  '401': 'Elemento de datos no implementado',
  '403': 'El elemento es de solo lectura',
  '404': 'El elemento aún no tiene valor',
  '406': 'Tipo de dato no válido'
}

const READ_ONLY_PREFIXES = new Set([
  'cmi.core._children',
  'cmi.core.student_id',
  'cmi.core.student_name',
  'cmi.core.total_time',
  'cmi.core.credit',
  'cmi.core.lesson_mode',
  'cmi.core.entry',
  'cmi.student_data.mastery_score',
  'cmi.scaled_passing_score',
  'cmi._version',
  'cmi.learner_id',
  'cmi.learner_name',
  'cmi.total_time',
  'cmi.credit',
  'cmi.mode',
  'cmi.entry'
])

function isReadOnlyElement(element: string): boolean {
  return (
    READ_ONLY_PREFIXES.has(element) ||
    element.endsWith('._count') ||
    element.endsWith('._children')
  )
}

function countCollectionEntries(cmi: Map<string, string>, prefix: string): string {
  let maxIndex = -1
  for (const key of cmi.keys()) {
    if (!key.startsWith(prefix)) continue
    const rest = key.slice(prefix.length)
    const match = /^(\d+)\./.exec(rest)
    if (!match) continue
    const index = Number.parseInt(match[1], 10)
    if (Number.isInteger(index) && index > maxIndex) {
      maxIndex = index
    }
  }
  return String(maxIndex + 1)
}

function resolveDynamicCount(cmi: Map<string, string>, element: string): string | null {
  if (element === 'cmi.interactions._count') {
    return countCollectionEntries(cmi, 'cmi.interactions.')
  }
  if (element === 'cmi.objectives._count') {
    return countCollectionEntries(cmi, 'cmi.objectives.')
  }

  const interactionObjectivesMatch = /^cmi\.interactions\.(\d+)\.objectives\._count$/.exec(element)
  if (interactionObjectivesMatch) {
    return countCollectionEntries(cmi, `cmi.interactions.${interactionObjectivesMatch[1]}.objectives.`)
  }

  const interactionCorrectMatch = /^cmi\.interactions\.(\d+)\.correct_responses\._count$/.exec(element)
  if (interactionCorrectMatch) {
    return countCollectionEntries(
      cmi,
      `cmi.interactions.${interactionCorrectMatch[1]}.correct_responses.`
    )
  }

  return null
}

/** Parses SCORM 1.2 `HHHH:MM:SS.ss` / `HH:MM:SS` timespan into whole seconds. */
export function parseScorm12TimeToSeconds(raw: string): number {
  if (typeof raw !== 'string') return 0
  const trimmed = raw.trim()
  const match = /^(\d{1,4}):([0-5]\d):([0-5]\d(?:\.\d+)?)$/.exec(trimmed)
  if (!match) return 0
  const hours = Number(match[1])
  const minutes = Number(match[2])
  const seconds = Number(match[3])
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return 0
  }
  return Math.max(0, Math.round(hours * 3600 + minutes * 60 + seconds))
}

/** Parses SCORM 2004 ISO 8601 duration (`P[nD]T[nH][nM][nS]`) into whole seconds. */
export function parseScorm2004TimeToSeconds(raw: string): number {
  if (typeof raw !== 'string') return 0
  const trimmed = raw.trim()
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i.exec(trimmed)
  if (!match || trimmed === 'P' || trimmed === 'PT') return 0
  const days = Number(match[1] ?? 0)
  const hours = Number(match[2] ?? 0)
  const minutes = Number(match[3] ?? 0)
  const seconds = Number(match[4] ?? 0)
  if ([days, hours, minutes, seconds].some((n) => !Number.isFinite(n))) {
    return 0
  }
  return Math.max(0, Math.round(days * 86400 + hours * 3600 + minutes * 60 + seconds))
}

/** Formats seconds as SCORM 1.2 `0000:00:00.00`. */
export function formatScorm12TotalTime(seconds: number): string {
  const safe = Math.max(0, Math.trunc(seconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  return `${String(hours).padStart(4, '0')}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.00`
}

/** Formats seconds as SCORM 2004 ISO 8601 duration `PT#H#M#S`. */
export function formatScorm2004TotalTime(seconds: number): string {
  const safe = Math.max(0, Math.trunc(seconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  return `PT${hours}H${minutes}M${secs}S`
}

function toFiniteNumber(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null
  const num = Number(raw)
  return Number.isFinite(num) ? num : null
}

function statusTo12LessonStatus(status: CourseProgressStatus): string {
  switch (status) {
    case 'passed':
      return 'passed'
    case 'failed':
      return 'failed'
    case 'completed':
      return 'completed'
    case 'incomplete':
      return 'incomplete'
    default:
      return 'not attempted'
  }
}

function statusTo2004Pair(status: CourseProgressStatus): { completion: string; success: string } {
  switch (status) {
    case 'passed':
      return { completion: 'completed', success: 'passed' }
    case 'failed':
      return { completion: 'completed', success: 'failed' }
    case 'completed':
      return { completion: 'completed', success: 'unknown' }
    case 'incomplete':
      return { completion: 'incomplete', success: 'unknown' }
    default:
      return { completion: 'not attempted', success: 'unknown' }
  }
}

function resolveStatusFromCmi(
  cmi: Map<string, string>,
  fallback: CourseProgressStatus
): CourseProgressStatus {
  const success2004 = (cmi.get('cmi.success_status') ?? '').trim().toLowerCase()
  if (success2004 === 'passed') return 'passed'
  if (success2004 === 'failed') return 'failed'

  const completion2004 = (cmi.get('cmi.completion_status') ?? '').trim().toLowerCase()
  if (completion2004 === 'completed') return 'completed'
  if (completion2004 === 'incomplete') return 'incomplete'
  if (completion2004 === 'not attempted') return 'not_started'

  const status12 = (cmi.get('cmi.core.lesson_status') ?? '').trim().toLowerCase()
  if (status12 === 'passed') return 'passed'
  if (status12 === 'failed') return 'failed'
  if (status12 === 'completed') return 'completed'
  if (status12 === 'incomplete' || status12 === 'browsed') return 'incomplete'
  if (status12 === 'not attempted') return 'not_started'

  return fallback
}

/**
 * Creates a unified SCORM 1.2 (`window.API`) and SCORM 2004 (`window.API_1484_11`)
 * runtime bridge backed by one persistent CMI store.
 */
export function createScormRuntimeBridge(options: ScormRuntimeBridgeOptions) {
  const now = options.now ?? (() => Date.now())
  const initial = options.initialProgress
  const learnerName = (options.learner.name || options.learner.email).trim()
  const learnerId = String(options.learner.id)

  const cmi = new Map<string, string>(Object.entries(initial?.cmi_data ?? {}))
  const initialStatus: CourseProgressStatus = initial?.status ?? 'not_started'
  const pair2004 = statusTo2004Pair(initialStatus)
  const hasPriorResume = Boolean(initial && initial.status !== 'not_started')
  const baseTotalSeconds = Math.max(0, initial?.total_time_seconds ?? 0)
  const masteryScore =
    typeof options.masteryScore === 'number' &&
    Number.isFinite(options.masteryScore) &&
    options.masteryScore >= 0 &&
    options.masteryScore <= 100
      ? options.masteryScore
      : null
  let locked = isCourseProgressPerfectlyCompleted(initial)

  cmi.set('cmi._version', options.scormVersion === '2004' ? '1.0' : '3.4')
  cmi.set('cmi.core._children', 'student_id,student_name,lesson_location,credit,lesson_status,entry,score,total_time,lesson_mode,exit,session_time')
  cmi.set('cmi.core.score._children', 'raw,min,max')
  cmi.set('cmi.score._children', 'scaled,raw,min,max')
  cmi.set(
    'cmi.interactions._children',
    options.scormVersion === '2004'
      ? 'id,type,objectives,timestamp,correct_responses,weighting,learner_response,result,latency,description'
      : 'id,objectives,time,type,correct_responses,weighting,student_response,result,latency'
  )
  cmi.set(
    'cmi.objectives._children',
    options.scormVersion === '2004'
      ? 'id,score,success_status,completion_status,progress_measure,description'
      : 'id,score,status'
  )
  cmi.set('cmi.student_data._children', 'mastery_score,max_time_allowed,time_limit_action')
  if (masteryScore !== null) {
    cmi.set('cmi.student_data.mastery_score', String(masteryScore))
    cmi.set('cmi.scaled_passing_score', String(Number((masteryScore / 100).toFixed(4))))
  }
  cmi.set('cmi.core.student_id', learnerId)
  cmi.set('cmi.core.student_name', learnerName)
  cmi.set('cmi.learner_id', learnerId)
  cmi.set('cmi.learner_name', learnerName)
  cmi.set('cmi.core.credit', 'credit')
  cmi.set('cmi.credit', 'credit')
  cmi.set('cmi.core.lesson_mode', locked ? 'review' : 'normal')
  cmi.set('cmi.mode', locked ? 'review' : 'normal')
  cmi.set('cmi.core.entry', hasPriorResume ? 'resume' : 'ab-initio')
  cmi.set('cmi.entry', hasPriorResume ? 'resume' : 'ab-initio')
  cmi.set('cmi.core.total_time', formatScorm12TotalTime(baseTotalSeconds))
  cmi.set('cmi.total_time', formatScorm2004TotalTime(baseTotalSeconds))

  if (!cmi.has('cmi.core.lesson_status')) {
    cmi.set('cmi.core.lesson_status', statusTo12LessonStatus(initialStatus))
  }
  if (!cmi.has('cmi.completion_status')) {
    cmi.set('cmi.completion_status', pair2004.completion)
  }
  if (!cmi.has('cmi.success_status')) {
    cmi.set('cmi.success_status', pair2004.success)
  }
  if (initial?.lesson_location !== null && initial?.lesson_location !== undefined) {
    cmi.set('cmi.core.lesson_location', initial.lesson_location)
    cmi.set('cmi.location', initial.lesson_location)
  }
  if (initial?.suspend_data !== null && initial?.suspend_data !== undefined) {
    cmi.set('cmi.suspend_data', initial.suspend_data)
  }
  if (initial?.score_raw !== null && initial?.score_raw !== undefined) {
    cmi.set('cmi.core.score.raw', String(initial.score_raw))
    cmi.set('cmi.score.raw', String(initial.score_raw))
  }
  if (initial?.score_min !== null && initial?.score_min !== undefined) {
    cmi.set('cmi.core.score.min', String(initial.score_min))
    cmi.set('cmi.score.min', String(initial.score_min))
  }
  if (initial?.score_max !== null && initial?.score_max !== undefined) {
    cmi.set('cmi.core.score.max', String(initial.score_max))
    cmi.set('cmi.score.max', String(initial.score_max))
  }
  if (initial?.score_scaled !== null && initial?.score_scaled !== undefined) {
    cmi.set('cmi.score.scaled', String(initial.score_scaled))
  }

  let initialized = false
  let terminated = false
  let lastError = '0'
  let dirty = false
  let sessionStartedAt = now()
  let lastWallCommitAt = sessionStartedAt
  let reportedSessionSecondsTotal = 0
  let committedSessionSecondsTotal = 0
  let currentSessionDeltaSeconds = 0

  function consumePendingSessionDelta(): number {
    if (reportedSessionSecondsTotal > committedSessionSecondsTotal) {
      const delta = reportedSessionSecondsTotal - committedSessionSecondsTotal
      committedSessionSecondsTotal = reportedSessionSecondsTotal
      lastWallCommitAt = now()
      return delta
    }
    const currentMs = now()
    const wallDelta = Math.max(0, Math.floor((currentMs - lastWallCommitAt) / 1000))
    lastWallCommitAt = currentMs
    return wallDelta
  }

  function buildSnapshot(): ScormRuntimeSnapshot {
    const status = resolveStatusFromCmi(cmi, initialStatus)
    const scoreRaw = toFiniteNumber(cmi.get('cmi.score.raw') ?? cmi.get('cmi.core.score.raw'))
    const scoreMin = toFiniteNumber(cmi.get('cmi.score.min') ?? cmi.get('cmi.core.score.min'))
    const scoreMax = toFiniteNumber(cmi.get('cmi.score.max') ?? cmi.get('cmi.core.score.max'))
    let scoreScaled = toFiniteNumber(cmi.get('cmi.score.scaled'))
    if (scoreScaled === null && scoreRaw !== null && scoreMax !== null) {
      const min = scoreMin ?? 0
      const span = scoreMax - min
      if (span > 0) {
        scoreScaled = Math.max(-1, Math.min(1, Number(((scoreRaw - min) / span).toFixed(4))))
      }
    }

    const progressMeasure = toFiniteNumber(cmi.get('cmi.progress_measure'))
    let completionPercent = initial?.completion_percent ?? 0
    if (status === 'completed' || status === 'passed') {
      completionPercent = 100
    } else if (progressMeasure !== null) {
      completionPercent = Math.max(0, Math.min(100, Math.round(progressMeasure * 100)))
    } else if (status === 'incomplete' && completionPercent === 0) {
      completionPercent = 10
    }

    const liveElapsed = Math.max(
      committedSessionSecondsTotal,
      reportedSessionSecondsTotal,
      Math.max(0, Math.floor((now() - sessionStartedAt) / 1000))
    )

    return {
      status,
      completion_percent: completionPercent,
      score_raw: scoreRaw,
      score_min: scoreMin,
      score_max: scoreMax,
      score_scaled: scoreScaled,
      lesson_location: cmi.get('cmi.location') ?? cmi.get('cmi.core.lesson_location') ?? initial?.lesson_location ?? null,
      suspend_data: cmi.get('cmi.suspend_data') ?? initial?.suspend_data ?? null,
      total_time_seconds: baseTotalSeconds + liveElapsed,
      initialized,
      terminated,
      locked
    }
  }

  function notifyChange() {
    options.onStateChange?.(buildSnapshot())
  }

  function syncMirroredFields(element: string, value: string) {
    if (element === 'cmi.core.lesson_location') cmi.set('cmi.location', value)
    if (element === 'cmi.location') cmi.set('cmi.core.lesson_location', value)

    if (element === 'cmi.core.score.raw') cmi.set('cmi.score.raw', value)
    if (element === 'cmi.score.raw') cmi.set('cmi.core.score.raw', value)

    if (element === 'cmi.core.score.min') cmi.set('cmi.score.min', value)
    if (element === 'cmi.score.min') cmi.set('cmi.core.score.min', value)

    if (element === 'cmi.core.score.max') cmi.set('cmi.score.max', value)
    if (element === 'cmi.score.max') cmi.set('cmi.core.score.max', value)

    if (element === 'cmi.core.lesson_status') {
      const lower = value.trim().toLowerCase()
      if (lower === 'passed') {
        cmi.set('cmi.completion_status', 'completed')
        cmi.set('cmi.success_status', 'passed')
      } else if (lower === 'failed') {
        cmi.set('cmi.completion_status', 'completed')
        cmi.set('cmi.success_status', 'failed')
      } else if (lower === 'completed') {
        cmi.set('cmi.completion_status', 'completed')
      } else if (lower === 'incomplete' || lower === 'browsed') {
        cmi.set('cmi.completion_status', 'incomplete')
      } else if (lower === 'not attempted') {
        cmi.set('cmi.completion_status', 'not attempted')
      }
    }

    if (element === 'cmi.success_status') {
      const lower = value.trim().toLowerCase()
      if (lower === 'passed' || lower === 'failed') {
        cmi.set('cmi.core.lesson_status', lower)
      }
    } else if (element === 'cmi.completion_status') {
      const lower = value.trim().toLowerCase()
      const success = (cmi.get('cmi.success_status') ?? '').toLowerCase()
      if (success !== 'passed' && success !== 'failed') {
        cmi.set('cmi.core.lesson_status', lower === 'completed' ? 'completed' : lower === 'incomplete' ? 'incomplete' : 'not attempted')
      }
    }

    if (element === 'cmi.core.session_time') {
      const secs = parseScorm12TimeToSeconds(value)
      reportedSessionSecondsTotal = Math.max(reportedSessionSecondsTotal, secs)
    } else if (element === 'cmi.session_time') {
      const secs = parseScorm2004TimeToSeconds(value)
      reportedSessionSecondsTotal = Math.max(reportedSessionSecondsTotal, secs)
    }
  }

  function buildCommitPayload(): ScormProgressPayload {
    const snap = buildSnapshot()
    const delta = consumePendingSessionDelta()
    currentSessionDeltaSeconds += delta
    const persistedTotal = Math.max(snap.total_time_seconds, baseTotalSeconds + currentSessionDeltaSeconds)

    const cmiRecord: Record<string, string> = {}
    for (const [key, val] of cmi.entries()) {
      if (key === 'cmi.core.session_time' || key === 'cmi.session_time') continue
      cmiRecord[key] = val
    }

    return {
      status: snap.status,
      completion_percent: snap.completion_percent,
      score_raw: snap.score_raw,
      score_min: snap.score_min,
      score_max: snap.score_max,
      score_scaled: snap.score_scaled,
      lesson_location: snap.lesson_location,
      suspend_data: snap.suspend_data,
      cmi_data: cmiRecord,
      session_time_seconds: delta,
      total_time_seconds: persistedTotal
    }
  }

  function initialize(param?: string): 'true' | 'false' {
    if (param !== undefined && param !== '') {
      lastError = '201'
      return 'false'
    }
    if (initialized) {
      lastError = '102'
      return 'false'
    }
    initialized = true
    terminated = false
    lastError = '0'
    sessionStartedAt = now()
    lastWallCommitAt = sessionStartedAt

    if (resolveStatusFromCmi(cmi, initialStatus) === 'not_started') {
      cmi.set('cmi.core.lesson_status', 'incomplete')
      cmi.set('cmi.completion_status', 'incomplete')
      dirty = true
    }
    applyScorm12MasteryScoreRule()
    notifyChange()
    return 'true'
  }

  function getValue(element: string): string {
    if (!initialized || terminated) {
      lastError = terminated ? '112' : '301'
      return ''
    }
    if (!element || typeof element !== 'string') {
      lastError = '201'
      return ''
    }
    if (element === 'cmi.core.session_time' || element === 'cmi.session_time') {
      lastError = '403'
      return ''
    }
    const dynamicCount = resolveDynamicCount(cmi, element)
    if (dynamicCount !== null) {
      lastError = '0'
      return dynamicCount
    }
    lastError = '0'
    return cmi.get(element) ?? ''
  }

  function setValue(element: string, value: unknown): 'true' | 'false' {
    if (!initialized || terminated) {
      lastError = terminated ? '112' : '301'
      return 'false'
    }
    if (!element || typeof element !== 'string') {
      lastError = '201'
      return 'false'
    }
    if (locked || isReadOnlyElement(element)) {
      lastError = '403'
      return 'false'
    }

    const strValue = typeof value === 'string' ? value : String(value ?? '')
    cmi.set(element, strValue)
    syncMirroredFields(element, strValue)
    dirty = true
    applyScorm12MasteryScoreRule()
    lastError = '0'
    notifyChange()
    return 'true'
  }

  function applyScorm12MasteryScoreRule() {
    if (options.scormVersion !== '1.2' || masteryScore === null || locked) {
      return
    }
    const currentStatus = resolveStatusFromCmi(cmi, initialStatus)
    if (currentStatus === 'passed' || currentStatus === 'failed') {
      return
    }
    const scoreRaw = toFiniteNumber(cmi.get('cmi.core.score.raw') ?? cmi.get('cmi.score.raw'))
    if (scoreRaw === null) {
      return
    }

    if (currentStatus === 'completed') {
      const resolved = scoreRaw >= masteryScore ? 'passed' : 'failed'
      cmi.set('cmi.core.lesson_status', resolved)
      syncMirroredFields('cmi.core.lesson_status', resolved)
      dirty = true
    } else if (scoreRaw >= masteryScore) {
      cmi.set('cmi.core.lesson_status', 'passed')
      syncMirroredFields('cmi.core.lesson_status', 'passed')
      dirty = true
    }
  }

  function flush(opts: { keepalive?: boolean; force?: boolean } = {}) {
    if (locked) return undefined
    if (!initialized && !opts.force) return undefined
    applyScorm12MasteryScoreRule()
    const wallElapsed = Math.floor((now() - lastWallCommitAt) / 1000)
    if (!dirty && !opts.force && wallElapsed < 5) {
      return undefined
    }
    dirty = false
    const payload = buildCommitPayload()
    cmi.set('cmi.core.total_time', formatScorm12TotalTime(payload.total_time_seconds))
    cmi.set('cmi.total_time', formatScorm2004TotalTime(payload.total_time_seconds))
    if (isCourseProgressPerfectlyCompleted(payload)) {
      locked = true
      cmi.set('cmi.core.lesson_mode', 'review')
      cmi.set('cmi.mode', 'review')
    }
    notifyChange()
    return options.onCommit(payload, { keepalive: opts.keepalive })
  }

  function commit(param?: string): 'true' | 'false' {
    if (param !== undefined && param !== '') {
      lastError = '201'
      return 'false'
    }
    if (!initialized || terminated) {
      lastError = terminated ? '112' : '301'
      return 'false'
    }
    lastError = '0'
    void flush({ force: true })
    return 'true'
  }

  function finish(param?: string): 'true' | 'false' {
    if (param !== undefined && param !== '') {
      lastError = '201'
      return 'false'
    }
    if (!initialized) {
      lastError = '301'
      return 'false'
    }
    if (terminated) {
      lastError = '103'
      return 'false'
    }
    void flush({ force: true, keepalive: true })
    terminated = true
    initialized = false
    lastError = '0'
    notifyChange()
    return 'true'
  }

  const getLastError = () => lastError
  const getErrorString = (code: string) => SCORM_ERROR_MESSAGES[code] ?? 'Error desconocido'
  const getDiagnostic = (code?: string) => getErrorString(code || lastError)

  const api12: Scorm12Api = {
    LMSInitialize: initialize,
    LMSFinish: finish,
    LMSGetValue: getValue,
    LMSSetValue: setValue,
    LMSCommit: commit,
    LMSGetLastError: getLastError,
    LMSGetErrorString: getErrorString,
    LMSGetDiagnostic: getDiagnostic
  }

  const api2004: Scorm2004Api = {
    Initialize: initialize,
    Terminate: finish,
    GetValue: getValue,
    SetValue: setValue,
    Commit: commit,
    GetLastError: getLastError,
    GetErrorString: getErrorString,
    GetDiagnostic: getDiagnostic
  }

  return {
    api12,
    api2004,
    getSnapshot: buildSnapshot,
    flush,
    dispose() {
      if (initialized && !terminated) {
        void flush({ force: true, keepalive: true })
      }
    }
  }
}

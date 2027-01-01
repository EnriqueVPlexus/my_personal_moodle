export type AccessWindow = {
  starts_at: string | null
  expires_at: string | null
}

export type AccessWindowStatus = 'active' | 'scheduled' | 'expired'
export type EffectiveAccessStatus = 'none' | AccessWindowStatus

export type EffectiveAccessSummary = {
  status: EffectiveAccessStatus
  active_expires_at: string | null
  next_starts_at: string | null
  latest_expired_at: string | null
}

export type AccessWindowValidationResult =
  | { ok: true; value: AccessWindow }
  | { ok: false; error: string }

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const ISO_WITH_TIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

/** Converts a DB timestamp value (`Date`, ISO string, or nullish) to a canonical UTC ISO string. */
export function toIsoOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return null
    const parsed = Date.parse(trimmed)
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString()
  }
  return null
}

/**
 * Normalizes a start or end bound into a canonical UTC ISO timestamp string (or null).
 * Date-only values (`YYYY-MM-DD`) expand to the start or end of that UTC calendar day.
 */
export function normalizeWindowDate(
  raw: unknown,
  bound: 'start' | 'end'
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined) return { ok: true, value: null }

  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      return { ok: false, error: 'Formato de fecha no válido.' }
    }
    return { ok: true, value: raw.toISOString() }
  }

  if (typeof raw !== 'string') {
    return { ok: false, error: 'Formato de fecha no válido.' }
  }

  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }

  const dateOnlyMatch = DATE_ONLY_PATTERN.exec(trimmed)
  if (dateOnlyMatch) {
    const year = Number(dateOnlyMatch[1])
    const month = Number(dateOnlyMatch[2])
    const day = Number(dateOnlyMatch[3])
    if (!isValidCalendarDate(year, month, day)) {
      return { ok: false, error: 'Formato de fecha no válido.' }
    }
    return {
      ok: true,
      value: bound === 'start' ? `${trimmed}T00:00:00.000Z` : `${trimmed}T23:59:59.999Z`
    }
  }

  const isoMatch = ISO_WITH_TIME_PATTERN.exec(trimmed)
  if (!isoMatch) {
    return { ok: false, error: 'Formato de fecha no válido.' }
  }
  if (!isValidCalendarDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]))) {
    return { ok: false, error: 'Formato de fecha no válido.' }
  }

  const parsed = Date.parse(trimmed)
  if (Number.isNaN(parsed)) {
    return { ok: false, error: 'Formato de fecha no válido.' }
  }
  return { ok: true, value: new Date(parsed).toISOString() }
}

/** Validates and normalizes a `{ starts_at, expires_at }` access window pair. */
export function normalizeAccessWindow(input: {
  starts_at?: unknown
  expires_at?: unknown
}): AccessWindowValidationResult {
  const startResult = normalizeWindowDate(input.starts_at, 'start')
  if (!startResult.ok) return startResult

  const endResult = normalizeWindowDate(input.expires_at, 'end')
  if (!endResult.ok) return endResult

  const starts_at = startResult.value
  const expires_at = endResult.value

  if (starts_at !== null && expires_at !== null && starts_at > expires_at) {
    return {
      ok: false,
      error: 'La fecha de inicio no puede ser posterior a la fecha de caducidad.'
    }
  }

  return { ok: true, value: { starts_at, expires_at } }
}

/** Evaluates a single assignment window at the given UTC ISO instant. */
export function getAccessWindowStatus(window: AccessWindow, nowIso: string): AccessWindowStatus {
  if (window.starts_at && nowIso < window.starts_at) return 'scheduled'
  if (window.expires_at && nowIso > window.expires_at) return 'expired'
  return 'active'
}

/** Returns true when a single assignment window grants access at `nowIso`. */
export function isAccessWindowActive(window: AccessWindow, nowIso: string): boolean {
  return getAccessWindowStatus(window, nowIso) === 'active'
}

/**
 * Resolves the effective access state across multiple assignment windows using
 * a permissive union rule: active beats scheduled, scheduled beats expired.
 */
export function resolveEffectiveAccessStatus(
  windows: readonly AccessWindow[],
  nowIso: string
): EffectiveAccessSummary {
  if (windows.length === 0) {
    return {
      status: 'none',
      active_expires_at: null,
      next_starts_at: null,
      latest_expired_at: null
    }
  }

  const active: AccessWindow[] = []
  const scheduled: AccessWindow[] = []
  const expired: AccessWindow[] = []

  for (const window of windows) {
    const status = getAccessWindowStatus(window, nowIso)
    if (status === 'active') active.push(window)
    else if (status === 'scheduled') scheduled.push(window)
    else expired.push(window)
  }

  if (active.length > 0) {
    const hasUnbounded = active.some(window => window.expires_at === null)
    const active_expires_at = hasUnbounded
      ? null
      : active.reduce<string | null>((max, window) => {
          if (window.expires_at === null) return max
          return max === null || window.expires_at > max ? window.expires_at : max
        }, null)
    return {
      status: 'active',
      active_expires_at,
      next_starts_at: null,
      latest_expired_at: null
    }
  }

  if (scheduled.length > 0) {
    const next_starts_at = scheduled.reduce<string | null>((min, window) => {
      if (window.starts_at === null) return min
      return min === null || window.starts_at < min ? window.starts_at : min
    }, null)
    return {
      status: 'scheduled',
      active_expires_at: null,
      next_starts_at,
      latest_expired_at: null
    }
  }

  const latest_expired_at = expired.reduce<string | null>((max, window) => {
    if (window.expires_at === null) return max
    return max === null || window.expires_at > max ? window.expires_at : max
  }, null)
  return {
    status: 'expired',
    active_expires_at: null,
    next_starts_at: null,
    latest_expired_at
  }
}

/**
 * Computes the widest permissible bounding window (ceiling) from a mentor's
 * base assignment windows. Unbounded on either side if any base window is null
 * on that side. Returns `null` when there are no base windows.
 */
export function computeCeilingWindow(baseWindows: readonly AccessWindow[]): AccessWindow | null {
  if (baseWindows.length === 0) return null

  const hasOpenStart = baseWindows.some(window => window.starts_at === null)
  const starts_at = hasOpenStart
    ? null
    : baseWindows.reduce<string | null>((min, window) => {
        if (window.starts_at === null) return min
        return min === null || window.starts_at < min ? window.starts_at : min
      }, null)

  const hasOpenEnd = baseWindows.some(window => window.expires_at === null)
  const expires_at = hasOpenEnd
    ? null
    : baseWindows.reduce<string | null>((max, window) => {
        if (window.expires_at === null) return max
        return max === null || window.expires_at > max ? window.expires_at : max
      }, null)

  return { starts_at, expires_at }
}

/** Returns true when `candidate` does not extend outside `ceiling` on either bound. */
export function isWindowWithinCeiling(candidate: AccessWindow, ceiling: AccessWindow): boolean {
  if (ceiling.starts_at !== null) {
    if (candidate.starts_at === null || candidate.starts_at < ceiling.starts_at) {
      return false
    }
  }
  if (ceiling.expires_at !== null) {
    if (candidate.expires_at === null || candidate.expires_at > ceiling.expires_at) {
      return false
    }
  }
  return true
}

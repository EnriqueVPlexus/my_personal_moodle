import React from 'react'

export type AccessWindowDraft = {
  startsAt: string
  expiresAt: string
}

export type AccessWindowBadgeStatus = 'active' | 'scheduled' | 'expired'

export function isoToDateInput(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return ''
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(iso.trim())
  return match ? match[1] : ''
}

export function formatShortDateEs(iso: string | null | undefined): string | null {
  const ymd = isoToDateInput(iso)
  if (!ymd) return null
  const [year, month, day] = ymd.split('-')
  return `${day}/${month}/${year}`
}

export function todayUtcYmd(): string {
  return new Date().toISOString().slice(0, 10)
}

export function addDaysToYmd(baseYmd: string, days: number): string {
  const [y, m, d] = baseYmd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

export function addMonthsToYmd(baseYmd: string, months: number): string {
  const [y, m, d] = baseYmd.split('-').map(Number)
  const targetYear = y + Math.floor((m - 1 + months) / 12)
  const targetMonth = ((m - 1 + months) % 12 + 12) % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const dt = new Date(Date.UTC(targetYear, targetMonth, Math.min(d, lastDay)))
  return dt.toISOString().slice(0, 10)
}

function isExpiringWithinDays(expiresAt: string | null | undefined, days: number): boolean {
  if (!expiresAt) return false
  const targetMs = Date.parse(expiresAt)
  if (Number.isNaN(targetMs)) return false
  const diffMs = targetMs - Date.now()
  return diffMs >= 0 && diffMs <= days * 24 * 60 * 60 * 1000
}

function resolveBadgeStatus(
  startsAt: string | null | undefined,
  expiresAt: string | null | undefined,
  explicit?: AccessWindowBadgeStatus
): AccessWindowBadgeStatus {
  if (explicit) return explicit
  const nowIso = new Date().toISOString()
  if (startsAt && nowIso < startsAt) return 'scheduled'
  if (expiresAt && nowIso > expiresAt) return 'expired'
  return 'active'
}

export function AccessWindowBadge({
  startsAt,
  expiresAt,
  status,
  className = ''
}: {
  startsAt?: string | null
  expiresAt?: string | null
  status?: AccessWindowBadgeStatus
  className?: string
}) {
  if (!startsAt && !expiresAt) return null
  const effectiveStatus = resolveBadgeStatus(startsAt, expiresAt, status)
  const startLabel = formatShortDateEs(startsAt)
  const endLabel = formatShortDateEs(expiresAt)

  if (effectiveStatus === 'scheduled') {
    const label = startLabel && endLabel
      ? `Programado · ${startLabel} – ${endLabel}`
      : startLabel
        ? `Programado · desde ${startLabel}`
        : 'Programado'
    return (
      <span className={`inline-flex items-center rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[11px] font-medium text-indigo-800 ${className}`}>
        {label}
      </span>
    )
  }

  if (effectiveStatus === 'expired') {
    return (
      <span className={`inline-flex items-center rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-700 ${className}`}>
        {endLabel ? `Caducado · ${endLabel}` : 'Caducado'}
      </span>
    )
  }

  const expiringSoon = isExpiringWithinDays(expiresAt, 7)
  const tone = expiringSoon
    ? 'border-amber-200 bg-amber-50 text-amber-800'
    : 'border-emerald-200 bg-emerald-50 text-emerald-800'
  const label = endLabel
    ? `Hasta ${endLabel}`
    : startLabel
      ? `Desde ${startLabel}`
      : 'Vigente'

  return (
    <span className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${tone} ${className}`}>
      {label}
    </span>
  )
}

export function AccessWindowEditor({
  idPrefix,
  startsAt,
  expiresAt,
  disabled = false,
  saving = false,
  showSaveActions = false,
  onChange,
  onSave,
  onCancel
}: {
  idPrefix: string
  startsAt: string
  expiresAt: string
  disabled?: boolean
  saving?: boolean
  showSaveActions?: boolean
  onChange: (next: AccessWindowDraft) => void
  onSave?: () => void
  onCancel?: () => void
}) {
  const isInvalid = Boolean(startsAt && expiresAt && startsAt > expiresAt)
  const applyPreset = (kind: 'none' | '30d' | '3m' | '6m') => {
    if (kind === 'none') {
      onChange({ startsAt: '', expiresAt: '' })
      return
    }
    const today = todayUtcYmd()
    const base = startsAt && startsAt >= today ? startsAt : today
    if (kind === '30d') {
      onChange({ startsAt: base, expiresAt: addDaysToYmd(base, 30) })
    } else if (kind === '3m') {
      onChange({ startsAt: base, expiresAt: addMonthsToYmd(base, 3) })
    } else {
      onChange({ startsAt: base, expiresAt: addMonthsToYmd(base, 6) })
    }
  }

  return (
    <div className="mt-1.5 space-y-2 rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 font-medium text-slate-600">Atajos:</span>
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => applyPreset('none')}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          Sin límite
        </button>
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => applyPreset('30d')}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          +30 días
        </button>
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => applyPreset('3m')}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          +3 meses
        </button>
        <button
          type="button"
          disabled={disabled || saving}
          onClick={() => applyPreset('6m')}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          +6 meses
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label htmlFor={`${idPrefix}-starts-at`} className="mb-0.5 block font-medium text-slate-700">
            Desde
          </label>
          <input
            id={`${idPrefix}-starts-at`}
            type="date"
            value={startsAt}
            disabled={disabled || saving}
            onChange={(e) => onChange({ startsAt: e.target.value, expiresAt })}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-expires-at`} className="mb-0.5 block font-medium text-slate-700">
            Hasta
          </label>
          <input
            id={`${idPrefix}-expires-at`}
            type="date"
            value={expiresAt}
            disabled={disabled || saving}
            onChange={(e) => onChange({ startsAt, expiresAt: e.target.value })}
            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
          />
        </div>
      </div>

      {isInvalid && (
        <p role="alert" className="font-medium text-rose-700">
          La fecha de inicio no puede ser posterior a la de caducidad.
        </p>
      )}

      {showSaveActions && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={disabled || saving || isInvalid}
            onClick={() => onSave?.()}
            className="rounded bg-sky-700 px-2.5 py-1 font-semibold text-white hover:bg-sky-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? 'Guardando…' : 'Guardar vigencia'}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onCancel?.()}
            className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            Cancelar
          </button>
        </div>
      )}
    </div>
  )
}

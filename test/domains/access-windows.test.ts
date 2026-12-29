import { describe, expect, it } from 'vitest'
import {
  computeCeilingWindow,
  getAccessWindowStatus,
  isAccessWindowActive,
  isWindowWithinCeiling,
  normalizeAccessWindow,
  normalizeWindowDate,
  resolveEffectiveAccessStatus,
  toIsoOrNull
} from '../../lib/domains/access/windows'

describe('access windows domain helpers', () => {
  describe('toIsoOrNull', () => {
    it('normalizes dates and ISO strings and rejects invalid or empty values', () => {
      expect(toIsoOrNull(null)).toBeNull()
      expect(toIsoOrNull(undefined)).toBeNull()
      expect(toIsoOrNull('')).toBeNull()
      expect(toIsoOrNull('   ')).toBeNull()
      expect(toIsoOrNull('not-a-date')).toBeNull()
      expect(toIsoOrNull(new Date('2026-05-01T12:00:00Z'))).toBe('2026-05-01T12:00:00.000Z')
      expect(toIsoOrNull(new Date('invalid'))).toBeNull()
      expect(toIsoOrNull('2026-05-01T14:00:00+02:00')).toBe('2026-05-01T12:00:00.000Z')
    })
  })

  describe('normalizeWindowDate', () => {
    it('expands date-only values to UTC start or end of day', () => {
      expect(normalizeWindowDate('2026-05-10', 'start')).toEqual({
        ok: true,
        value: '2026-05-10T00:00:00.000Z'
      })
      expect(normalizeWindowDate('2026-05-10', 'end')).toEqual({
        ok: true,
        value: '2026-05-10T23:59:59.999Z'
      })
    })

    it('treats null, undefined, and blank strings as open bounds', () => {
      expect(normalizeWindowDate(null, 'start')).toEqual({ ok: true, value: null })
      expect(normalizeWindowDate(undefined, 'end')).toEqual({ ok: true, value: null })
      expect(normalizeWindowDate('  ', 'start')).toEqual({ ok: true, value: null })
    })

    it('accepts full ISO timestamps and valid Date objects', () => {
      expect(normalizeWindowDate('2026-06-15T10:30:00+02:00', 'start')).toEqual({
        ok: true,
        value: '2026-06-15T08:30:00.000Z'
      })
      expect(normalizeWindowDate(new Date('2026-06-15T08:30:00Z'), 'end')).toEqual({
        ok: true,
        value: '2026-06-15T08:30:00.000Z'
      })
    })

    it('rejects impossible calendar dates and malformed inputs', () => {
      expect(normalizeWindowDate('2026-02-31', 'start').ok).toBe(false)
      expect(normalizeWindowDate('2026-02-30T10:00:00Z', 'end').ok).toBe(false)
      expect(normalizeWindowDate('2026-06-15T10:30:00', 'start').ok).toBe(false)
      expect(normalizeWindowDate('2026-13-01', 'start').ok).toBe(false)
      expect(normalizeWindowDate('2026-00-10', 'end').ok).toBe(false)
      expect(normalizeWindowDate('2026/05/10', 'start').ok).toBe(false)
      expect(normalizeWindowDate(12345, 'start').ok).toBe(false)
      expect(normalizeWindowDate(new Date('invalid'), 'end').ok).toBe(false)
    })
  })

  describe('normalizeAccessWindow', () => {
    it('accepts valid same-day or ordered windows', () => {
      expect(normalizeAccessWindow({ starts_at: '2026-05-10', expires_at: '2026-05-10' })).toEqual({
        ok: true,
        value: {
          starts_at: '2026-05-10T00:00:00.000Z',
          expires_at: '2026-05-10T23:59:59.999Z'
        }
      })
      expect(normalizeAccessWindow({})).toEqual({
        ok: true,
        value: { starts_at: null, expires_at: null }
      })
    })

    it('rejects inverted ranges where starts_at > expires_at', () => {
      const result = normalizeAccessWindow({
        starts_at: '2026-06-01',
        expires_at: '2026-05-31'
      })
      expect(result).toEqual({
        ok: false,
        error: 'La fecha de inicio no puede ser posterior a la fecha de caducidad.'
      })
    })
  })

  describe('getAccessWindowStatus and isAccessWindowActive', () => {
    const now = '2026-06-15T12:00:00.000Z'

    it('evaluates active, scheduled, and expired windows inclusively at bounds', () => {
      expect(getAccessWindowStatus({ starts_at: null, expires_at: null }, now)).toBe('active')
      expect(getAccessWindowStatus({ starts_at: now, expires_at: now }, now)).toBe('active')
      expect(isAccessWindowActive({ starts_at: now, expires_at: null }, now)).toBe(true)

      expect(getAccessWindowStatus({ starts_at: '2026-06-15T12:00:00.001Z', expires_at: null }, now)).toBe('scheduled')
      expect(isAccessWindowActive({ starts_at: '2026-06-16T00:00:00.000Z', expires_at: null }, now)).toBe(false)

      expect(getAccessWindowStatus({ starts_at: null, expires_at: '2026-06-15T11:59:59.999Z' }, now)).toBe('expired')
      expect(isAccessWindowActive({ starts_at: null, expires_at: '2026-06-14T23:59:59.999Z' }, now)).toBe(false)
    })
  })

  describe('resolveEffectiveAccessStatus', () => {
    const now = '2026-06-15T12:00:00.000Z'

    it('returns none when there are no windows', () => {
      expect(resolveEffectiveAccessStatus([], now)).toEqual({
        status: 'none',
        active_expires_at: null,
        next_starts_at: null,
        latest_expired_at: null
      })
    })

    it('prefers unbounded active over expiring active, and chooses latest active expiry otherwise', () => {
      expect(resolveEffectiveAccessStatus([
        { starts_at: null, expires_at: '2026-07-01T23:59:59.999Z' },
        { starts_at: null, expires_at: null }
      ], now)).toEqual({
        status: 'active',
        active_expires_at: null,
        next_starts_at: null,
        latest_expired_at: null
      })

      expect(resolveEffectiveAccessStatus([
        { starts_at: '2026-06-01T00:00:00.000Z', expires_at: '2026-06-30T23:59:59.999Z' },
        { starts_at: '2026-06-10T00:00:00.000Z', expires_at: '2026-08-15T23:59:59.999Z' },
        { starts_at: '2026-01-01T00:00:00.000Z', expires_at: '2026-02-01T23:59:59.999Z' }
      ], now)).toEqual({
        status: 'active',
        active_expires_at: '2026-08-15T23:59:59.999Z',
        next_starts_at: null,
        latest_expired_at: null
      })
    })

    it('prefers scheduled over expired and picks the earliest next start', () => {
      expect(resolveEffectiveAccessStatus([
        { starts_at: '2026-01-01T00:00:00.000Z', expires_at: '2026-02-01T23:59:59.999Z' },
        { starts_at: '2026-07-20T00:00:00.000Z', expires_at: null },
        { starts_at: '2026-07-05T00:00:00.000Z', expires_at: '2026-09-01T23:59:59.999Z' }
      ], now)).toEqual({
        status: 'scheduled',
        active_expires_at: null,
        next_starts_at: '2026-07-05T00:00:00.000Z',
        latest_expired_at: null
      })
    })

    it('returns expired with the latest expiration timestamp when all windows have ended', () => {
      expect(resolveEffectiveAccessStatus([
        { starts_at: '2026-01-01T00:00:00.000Z', expires_at: '2026-02-01T23:59:59.999Z' },
        { starts_at: '2026-03-01T00:00:00.000Z', expires_at: '2026-05-15T23:59:59.999Z' }
      ], now)).toEqual({
        status: 'expired',
        active_expires_at: null,
        next_starts_at: null,
        latest_expired_at: '2026-05-15T23:59:59.999Z'
      })
    })
  })

  describe('computeCeilingWindow and isWindowWithinCeiling', () => {
    it('returns null when there are no base windows', () => {
      expect(computeCeilingWindow([])).toBeNull()
    })

    it('computes the widest span across base windows, preserving unbounded sides', () => {
      expect(computeCeilingWindow([
        { starts_at: '2026-05-01T00:00:00.000Z', expires_at: '2026-06-30T23:59:59.999Z' },
        { starts_at: '2026-04-01T00:00:00.000Z', expires_at: '2026-09-30T23:59:59.999Z' }
      ])).toEqual({
        starts_at: '2026-04-01T00:00:00.000Z',
        expires_at: '2026-09-30T23:59:59.999Z'
      })

      expect(computeCeilingWindow([
        { starts_at: '2026-05-01T00:00:00.000Z', expires_at: '2026-06-30T23:59:59.999Z' },
        { starts_at: null, expires_at: '2026-09-30T23:59:59.999Z' }
      ])).toEqual({
        starts_at: null,
        expires_at: '2026-09-30T23:59:59.999Z'
      })
    })

    it('rejects candidates extending before start, after expiry, or removing a bounded edge', () => {
      const ceiling = {
        starts_at: '2026-04-01T00:00:00.000Z',
        expires_at: '2026-09-30T23:59:59.999Z'
      }

      expect(isWindowWithinCeiling({
        starts_at: '2026-04-15T00:00:00.000Z',
        expires_at: '2026-08-31T23:59:59.999Z'
      }, ceiling)).toBe(true)

      expect(isWindowWithinCeiling(ceiling, ceiling)).toBe(true)

      expect(isWindowWithinCeiling({
        starts_at: '2026-03-31T23:59:59.999Z',
        expires_at: '2026-08-31T23:59:59.999Z'
      }, ceiling)).toBe(false)

      expect(isWindowWithinCeiling({
        starts_at: '2026-04-15T00:00:00.000Z',
        expires_at: '2026-10-01T00:00:00.000Z'
      }, ceiling)).toBe(false)

      expect(isWindowWithinCeiling({
        starts_at: null,
        expires_at: '2026-08-31T23:59:59.999Z'
      }, ceiling)).toBe(false)

      expect(isWindowWithinCeiling({
        starts_at: '2026-04-15T00:00:00.000Z',
        expires_at: null
      }, ceiling)).toBe(false)

      expect(isWindowWithinCeiling({
        starts_at: null,
        expires_at: null
      }, { starts_at: null, expires_at: null })).toBe(true)
    })
  })
})

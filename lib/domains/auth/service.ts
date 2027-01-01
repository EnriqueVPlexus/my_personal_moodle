import { randomBytes } from 'crypto'
import { resolveEffectiveAccessStatus, type AccessWindow } from '../access/windows'
import { hashPassword, normalizeEmail, verifyPassword } from './password'
import { groupMentorPairs } from './mentorPairScope'
import { hashToken, isValidRole } from './policy'
import type {
  AccountRepository,
  ConnectionSessionRepository,
  RateLimitRepository,
  RoadmapAccessWindowRow,
  SessionRepository
} from './ports'
import type {
  AuthResult,
  AuthRoadmapAccessWindow,
  AuthRole,
  AuthUser,
  FirstAdminResult,
  LoginResult,
  MentorScope,
  RateLimitPolicy,
  RoadmapReadScope
} from './types'

export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7
export const CONNECTION_INACTIVITY_GAP_SECONDS = 15 * 60

export type AuthServicePorts = {
  sessions: SessionRepository
  connectionSessions: ConnectionSessionRepository
  accounts: AccountRepository
  rateLimits: RateLimitRepository
}

function parseMs(value: string | Date | null | undefined): number | null {
  if (!value) return null
  const ms = value instanceof Date ? value.getTime() : Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function computeDurationSeconds(startedMs: number, endMs: number, existingDuration: number | null | undefined) {
  return Math.max(Number(existingDuration || 0), Math.max(0, Math.round((endMs - startedMs) / 1000)))
}

export type AuthServiceConfig = {
  /** Whether read endpoints require a session (REQUIRE_AUTH_FOR_READS). */
  readAuthRequired: () => boolean
  now?: () => Date
}

export type AuthService = ReturnType<typeof makeAuthService>

function buildEffectiveRoadmapWindows(
  rows: RoadmapAccessWindowRow[],
  nowIso: string,
  excludeIds?: Set<number>
): AuthRoadmapAccessWindow[] {
  const byRoadmap = new Map<number, AccessWindow[]>()
  for (const row of rows) {
    if (excludeIds?.has(row.roadmap_id)) continue
    const list = byRoadmap.get(row.roadmap_id) ?? []
    list.push({ starts_at: row.starts_at, expires_at: row.expires_at })
    byRoadmap.set(row.roadmap_id, list)
  }
  const result: AuthRoadmapAccessWindow[] = []
  for (const [roadmap_id, windows] of Array.from(byRoadmap.entries()).sort((a, b) => a[0] - b[0])) {
    const summary = resolveEffectiveAccessStatus(windows, nowIso)
    if (summary.status === 'none') continue
    result.push({
      roadmap_id,
      status: summary.status,
      active_expires_at: summary.active_expires_at,
      next_starts_at: summary.next_starts_at,
      latest_expired_at: summary.latest_expired_at
    })
  }
  return result
}

export function makeAuthService(ports: AuthServicePorts, config: AuthServiceConfig) {
  const { sessions, connectionSessions, accounts, rateLimits } = ports
  const now = config.now ?? (() => new Date())

  async function recordHeartbeat(userId: number): Promise<void> {
    const current = now()
    const nowIso = current.toISOString()
    const nowMs = current.getTime()
    const open = await connectionSessions.findLatestOpen(userId)

    if (open) {
      const startedMs = parseMs(open.started_at)
      const lastSeenMs = parseMs(open.last_seen_at)
      if (startedMs !== null && lastSeenMs !== null) {
        const gapSeconds = Math.max(0, Math.round((nowMs - lastSeenMs) / 1000))
        if (gapSeconds <= CONNECTION_INACTIVITY_GAP_SECONDS) {
          await connectionSessions.updateHeartbeat(open.id, {
            lastSeenAt: nowIso,
            durationSeconds: computeDurationSeconds(startedMs, nowMs, open.duration_seconds)
          })
          return
        }

        const lastSeenIso = new Date(lastSeenMs).toISOString()
        await connectionSessions.close(open.id, {
          lastSeenAt: lastSeenIso,
          endedAt: lastSeenIso,
          durationSeconds: computeDurationSeconds(startedMs, lastSeenMs, open.duration_seconds)
        })
      }
    }

    await connectionSessions.insert({
      userId,
      startedAt: nowIso,
      lastSeenAt: nowIso,
      durationSeconds: 0
    })
  }

  async function closeOpenConnection(userId: number): Promise<void> {
    const open = await connectionSessions.findLatestOpen(userId)
    if (!open) return

    const startedMs = parseMs(open.started_at)
    const lastSeenMs = parseMs(open.last_seen_at)
    if (startedMs === null || lastSeenMs === null) return

    const current = now()
    const nowIso = current.toISOString()
    const nowMs = current.getTime()
    const gapSeconds = Math.max(0, Math.round((nowMs - lastSeenMs) / 1000))

    if (gapSeconds <= CONNECTION_INACTIVITY_GAP_SECONDS) {
      await connectionSessions.close(open.id, {
        lastSeenAt: nowIso,
        endedAt: nowIso,
        durationSeconds: computeDurationSeconds(startedMs, nowMs, open.duration_seconds)
      })
      return
    }

    const lastSeenIso = new Date(lastSeenMs).toISOString()
    await connectionSessions.close(open.id, {
      lastSeenAt: lastSeenIso,
      endedAt: lastSeenIso,
      durationSeconds: computeDurationSeconds(startedMs, lastSeenMs, open.duration_seconds)
    })
  }

  async function authenticate(token: string | undefined): Promise<AuthUser | null> {
    if (!token) return null

    const nowIso = now().toISOString()
    const tokenHash = hashToken(token)
    const user = await sessions.findActiveUser(tokenHash, nowIso)

    if (!user || !isValidRole(user.role)) return null

    await sessions.touch(tokenHash, nowIso)
    if (user.role === 'mentor') {
      const [managedRoadmapIds, accessibleRoadmapIds, rawWindows] = await Promise.all([
        accounts.listManagedRoadmapIds(user.id),
        accounts.listAccessibleRoadmapIds(user.id, nowIso),
        accounts.listRoadmapAccessWindows?.(user.id) ?? Promise.resolve(null)
      ])
      const managedSet = new Set(managedRoadmapIds)
      return {
        ...(user as AuthUser),
        managed_roadmap_ids: managedRoadmapIds,
        enrolled_roadmap_ids: accessibleRoadmapIds.filter(id => !managedSet.has(id)),
        ...(rawWindows
          ? { roadmap_access_windows: buildEffectiveRoadmapWindows(rawWindows, nowIso, managedSet) }
          : {})
      }
    }
    if (user.role === 'user') {
      const [enrolledRoadmapIds, rawWindows] = await Promise.all([
        accounts.listAccessibleRoadmapIds(user.id, nowIso),
        accounts.listRoadmapAccessWindows?.(user.id) ?? Promise.resolve(null)
      ])
      return {
        ...(user as AuthUser),
        enrolled_roadmap_ids: enrolledRoadmapIds,
        ...(rawWindows
          ? { roadmap_access_windows: buildEffectiveRoadmapWindows(rawWindows, nowIso) }
          : {})
      }
    }
    return user as AuthUser
  }

  return {
    authenticate,
    recordHeartbeat,
    closeOpenConnection,

    async startSession(userId: number) {
      const token = randomBytes(32).toString('base64url')
      const current = now()
      const expiresAt = new Date(current.getTime() + SESSION_MAX_AGE_SECONDS * 1000).toISOString()

      await sessions.deleteExpired(current.toISOString())
      await sessions.insert({
        userId,
        tokenHash: hashToken(token),
        expiresAt,
        nowIso: current.toISOString()
      })
      await recordHeartbeat(userId)

      return { token, maxAgeSeconds: SESSION_MAX_AGE_SECONDS }
    },

    async endSession(token: string | undefined) {
      if (!token) return
      const tokenHash = hashToken(token)
      const userId = await sessions.findUserIdByTokenHash(tokenHash)
      await sessions.deleteByTokenHash(tokenHash)
      if (userId) {
        await closeOpenConnection(userId)
      }
    },

    /** Authenticates and checks the role; does not know about HTTP. */
    async authorize(token: string | undefined, role: AuthRole): Promise<AuthResult<AuthUser>> {
      const user = await authenticate(token)
      if (!user) return { ok: false, reason: 'unauthenticated' }
      if (role === 'admin' && user.role !== 'admin') return { ok: false, reason: 'forbidden' }
      if (role === 'mentor' && user.role !== 'admin' && user.role !== 'mentor') {
        return { ok: false, reason: 'forbidden' }
      }
      return { ok: true, value: user }
    },

    async authorizeRead(token: string | undefined): Promise<AuthResult<null>> {
      if (!config.readAuthRequired()) return { ok: true, value: null }
      const user = await authenticate(token)
      if (!user) return { ok: false, reason: 'unauthenticated' }
      return { ok: true, value: null }
    },

    async resolveReadScope(token: string | undefined): Promise<AuthResult<RoadmapReadScope>> {
      const user = await authenticate(token)

      if (!user) {
        if (!config.readAuthRequired()) {
          return { ok: true, value: { user: null, allRoadmaps: true, roadmapIds: [] } }
        }
        return { ok: false, reason: 'unauthenticated' }
      }

      if (user.role === 'admin' || user.role === 'mentor') {
        return { ok: true, value: { user, allRoadmaps: true, roadmapIds: [] } }
      }

      const settings = await accounts.findReadSettings(user.id)
      if (!settings) return { ok: false, reason: 'unauthenticated' }

      const ids = user.enrolled_roadmap_ids ?? await accounts.listAccessibleRoadmapIds(user.id, now().toISOString())
      return { ok: true, value: { user, allRoadmaps: false, roadmapIds: ids } }
    },

    async getMentorScope(mentorUserId: number): Promise<MentorScope> {
      const [roadmapIds, studentIds, pairs] = await Promise.all([
        accounts.listManagedRoadmapIds(mentorUserId),
        accounts.listManagedStudentIds(mentorUserId),
        accounts.listMentorStudentRoadmapPairs(mentorUserId)
      ])
      return { roadmapIds, studentIds, ...groupMentorPairs(pairs) }
    },

    async login(email: string, password: string): Promise<LoginResult> {
      const user = await accounts.findActiveLoginUser(normalizeEmail(email))
      if (!user || !(await verifyPassword(password, user.password_hash))) return { ok: false }
      return {
        ok: true,
        user: { id: user.id, email: user.email, name: user.name, role: user.role }
      }
    },

    async needsSetup() {
      return (await accounts.countUsers()) === 0
    },

    async createFirstAdmin(input: { email: string; name?: string | null; password: string }): Promise<FirstAdminResult> {
      const passwordHash = await hashPassword(input.password)
      return accounts.insertFirstAdmin({
        email: input.email,
        name: input.name || null,
        passwordHash,
        nowIso: now().toISOString()
      })
    },

    /** Records an attempt for `key` and reports whether it is still allowed. */
    async registerAttempt(key: string, policy: RateLimitPolicy): Promise<{ allowed: boolean }> {
      const current = now()
      const nowMs = current.getTime()
      const nowIso = current.toISOString()
      const nextResetAt = new Date(nowMs + policy.windowMs).toISOString()

      const nextCount = await rateLimits.increment(key, nowIso, nextResetAt)
      if (nextCount === 1) {
        await rateLimits.deleteExpired(nowIso)
      }

      return { allowed: nextCount <= policy.maxAttempts }
    },

    clearAttempts(key: string) {
      return rateLimits.remove(key)
    }
  }
}

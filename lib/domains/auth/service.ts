import { randomBytes } from 'crypto'
import { hashPassword, normalizeEmail, verifyPassword } from './password'
import { hashToken, isValidRole } from './policy'
import type {
  AccountRepository,
  ConnectionSessionRepository,
  RateLimitRepository,
  SessionRepository
} from './ports'
import type {
  AuthResult,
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
      const [managedRoadmapIds, accessibleRoadmapIds] = await Promise.all([
        accounts.listManagedRoadmapIds(user.id),
        accounts.listAccessibleRoadmapIds(user.id)
      ])
      const managedSet = new Set(managedRoadmapIds)
      return {
        ...(user as AuthUser),
        managed_roadmap_ids: managedRoadmapIds,
        enrolled_roadmap_ids: accessibleRoadmapIds.filter(id => !managedSet.has(id))
      }
    }
    if (user.role === 'user') {
      const enrolledRoadmapIds = await accounts.listAccessibleRoadmapIds(user.id)
      return {
        ...(user as AuthUser),
        enrolled_roadmap_ids: enrolledRoadmapIds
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

      const ids = user.enrolled_roadmap_ids ?? await accounts.listAccessibleRoadmapIds(user.id)
      return { ok: true, value: { user, allRoadmaps: false, roadmapIds: ids } }
    },

    async getMentorScope(mentorUserId: number): Promise<MentorScope> {
      const [roadmapIds, studentIds] = await Promise.all([
        accounts.listManagedRoadmapIds(mentorUserId),
        accounts.listManagedStudentIds(mentorUserId)
      ])
      return { roadmapIds, studentIds }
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
      if ((await accounts.countUsers()) > 0) return { status: 'already_configured' }

      const userId = await accounts.insertAdmin({
        email: input.email,
        name: input.name || null,
        passwordHash: await hashPassword(input.password),
        nowIso: now().toISOString()
      })
      if (!userId) return { status: 'failed' }

      return { status: 'created', userId }
    },

    /** Records an attempt for `key` and reports whether it is still allowed. */
    async registerAttempt(key: string, policy: RateLimitPolicy): Promise<{ allowed: boolean }> {
      const current = now()
      const nowMs = current.getTime()
      const nowIso = current.toISOString()
      const existing = await rateLimits.find(key)

      const isExpired = !existing || new Date(existing.reset_at).getTime() <= nowMs
      if (isExpired) {
        await rateLimits.deleteExpired(nowIso)
      }
      const nextCount = isExpired ? 1 : Number(existing.attempt_count) + 1
      const nextResetAt = isExpired ? new Date(nowMs + policy.windowMs).toISOString() : existing.reset_at

      if (existing && !isExpired) await rateLimits.update(key, nextCount, nextResetAt)
      else await rateLimits.insert(key, nextCount, nextResetAt)

      return { allowed: nextCount <= policy.maxAttempts }
    },

    clearAttempts(key: string) {
      return rateLimits.remove(key)
    }
  }
}

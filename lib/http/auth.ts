import type { NextApiRequest, NextApiResponse } from 'next'
import {
  canUserManageRoadmap,
  canUserParticipateInRoadmap,
  createAuthService,
  isReadAuthRequired,
  isSetupTokenValid,
  isStaffRole,
  isValidRole,
  scopeAllowsRoadmap,
  type AuthFailure,
  type AuthResult,
  type AuthRole,
  type AuthUser,
  type MentorScope,
  type RoadmapReadScope
} from '../domains/auth'
import type { DatabaseClient } from '../persistence'
import { openDb } from '../persistence'
import { getHeaderValue } from './headers'
import { assertNoPlaceholderSecrets } from '../domains/auth/secrets'

export type { AuthRole, AuthUser, MentorScope, RoadmapReadScope }
export {
  canUserManageRoadmap,
  canUserParticipateInRoadmap,
  isReadAuthRequired,
  isStaffRole,
  isValidRole,
  scopeAllowsRoadmap
}

/**
 * HTTP adapter for the auth domain: reads the session cookie and Origin
 * header from the request and maps domain failures to the 401/403 responses.
 */

const SESSION_COOKIE = 'moodle_session'

function cookieSecureFlag() {
  // COOKIE_SECURE=false lets a production build served over plain http (e.g.
  // the local Docker demo on http://localhost) keep its session cookie.
  if (process.env.COOKIE_SECURE?.trim().toLowerCase() === 'false') return ''
  return process.env.NODE_ENV === 'production' ? '; Secure' : ''
}

function sessionCookie(token: string, maxAge: number) {
  return `${SESSION_COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${maxAge}${cookieSecureFlag()}`
}

function safeDecodeCookieValue(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function parseCookies(req: NextApiRequest) {
  const cookieHeader = req.headers.cookie || ''
  return Object.fromEntries(
    cookieHeader
      .split(';')
      .map(cookie => cookie.trim())
      .filter(Boolean)
      .map(cookie => {
        const [name, ...valueParts] = cookie.split('=')
        return [name, safeDecodeCookieValue(valueParts.join('='))]
      })
  )
}

function sessionToken(req: NextApiRequest): string | undefined {
  return parseCookies(req)[SESSION_COOKIE]
}

const FAILURE_RESPONSES: Record<AuthFailure, { status: number; error: string }> = {
  unauthenticated: { status: 401, error: 'Debes iniciar sesión.' },
  forbidden: { status: 403, error: 'Necesitas permisos de administrador.' }
}

function respondFailure(res: NextApiResponse, reason: AuthFailure, forbiddenMessage?: string) {
  const { status, error } = FAILURE_RESPONSES[reason]
  res.status(status).json({ error: reason === 'forbidden' && forbiddenMessage ? forbiddenMessage : error })
}

/** Unwraps a domain result or writes the matching 401/403 and returns null. */
function unwrapOrRespond<T>(result: AuthResult<T>, res: NextApiResponse, forbiddenMessage?: string): T | null {
  if (result.ok) return result.value
  respondFailure(res, result.reason, forbiddenMessage)
  return null
}

export async function createSession(res: NextApiResponse, userId: number, db?: DatabaseClient) {
  const auth = createAuthService(db || await openDb())
  const { token, maxAgeSeconds } = await auth.startSession(userId)
  res.setHeader('Set-Cookie', sessionCookie(token, maxAgeSeconds))
}

export async function clearSession(req: NextApiRequest, res: NextApiResponse, db?: DatabaseClient) {
  const auth = createAuthService(db || await openDb())
  await auth.endSession(sessionToken(req))
  res.setHeader('Set-Cookie', sessionCookie('', 0))
}

export async function getUserFromRequest(req: NextApiRequest, db?: DatabaseClient): Promise<AuthUser | null> {
  const token = sessionToken(req)
  if (!token) return null

  return createAuthService(db || await openDb()).authenticate(token)
}

type AllowedOriginRule =
  | { kind: 'origin'; value: string }
  | { kind: 'host'; value: string }

function getAllowedOrigins(): AllowedOriginRule[] | null {
  const raw = process.env.ALLOWED_ORIGIN
  if (!raw) return null
  const rules: AllowedOriginRule[] = []
  for (const entry of raw.split(',').map(value => value.trim()).filter(Boolean)) {
    if (entry.includes('://')) {
      try {
        rules.push({ kind: 'origin', value: new URL(entry).origin.toLowerCase() })
      } catch {
        // Ignore invalid full-origin entries
      }
    } else {
      rules.push({ kind: 'host', value: entry.toLowerCase() })
    }
  }
  return rules.length ? rules : null
}

export function requireSameOrigin(req: NextApiRequest, res: NextApiResponse) {
  const method = req.method || 'GET'
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) return true

  const origin = getHeaderValue(req.headers.origin)
  const referer = getHeaderValue(req.headers.referer)
  const sourceHeader = origin || referer
  if (!sourceHeader) return true

  let sourceOrigin: string
  let sourceHost: string
  try {
    const parsed = new URL(sourceHeader)
    sourceOrigin = parsed.origin.toLowerCase()
    sourceHost = parsed.host.toLowerCase()
  } catch {
    res.status(403).json({ error: 'El origen de la petición no es válido.' })
    return false
  }

  // When ALLOWED_ORIGIN is configured, trust it over request headers: behind
  // a proxy/CDN, x-forwarded-host/host can be attacker-controlled if the
  // proxy doesn't overwrite them before reaching this process.
  const allowedOrigins = getAllowedOrigins()
  if (allowedOrigins) {
    const matched = allowedOrigins.some(rule =>
      rule.kind === 'origin' ? rule.value === sourceOrigin : rule.value === sourceHost
    )
    if (matched) return true
    res.status(403).json({ error: 'Origen de la petición no permitido.' })
    return false
  }

  const forwardedHost = getHeaderValue(req.headers['x-forwarded-host'])
  const host = forwardedHost || getHeaderValue(req.headers.host)
  if (!host) {
    res.status(403).json({ error: 'No se pudo comprobar el origen de la petición.' })
    return false
  }

  if (sourceHost === host.toLowerCase()) return true

  res.status(403).json({ error: 'Origen de la petición no permitido.' })
  return false
}

async function requireRole(
  req: NextApiRequest,
  res: NextApiResponse,
  role: AuthRole,
  db?: DatabaseClient,
  forbiddenMessage?: string
) {
  if (!requireSameOrigin(req, res)) return null

  const token = sessionToken(req)
  if (!token) {
    respondFailure(res, 'unauthenticated')
    return null
  }

  const auth = createAuthService(db || await openDb())
  return unwrapOrRespond(await auth.authorize(token, role), res, forbiddenMessage)
}

export function requireAdmin(req: NextApiRequest, res: NextApiResponse, db?: DatabaseClient) {
  return requireRole(req, res, 'admin', db)
}

export function requireMentorOrAdmin(req: NextApiRequest, res: NextApiResponse, db?: DatabaseClient) {
  return requireRole(req, res, 'mentor', db, 'Necesitas permisos de mentor o administrador.')
}

export function requireRoadmapManager(actor: AuthUser, roadmapId: number, res: NextApiResponse): boolean {
  if (canUserManageRoadmap(actor, roadmapId)) return true
  res.status(403).json({ error: 'No tienes permisos para gestionar este roadmap.' })
  return false
}

export function requireRoadmapParticipant(
  user: Pick<AuthUser, 'role' | 'managed_roadmap_ids' | 'enrolled_roadmap_ids'> | null | undefined,
  roadmapId: unknown,
  res: NextApiResponse
): boolean {
  if (canUserParticipateInRoadmap(user, roadmapId)) return true
  res.status(403).json({ error: 'No estás matriculado como alumno en este roadmap.' })
  return false
}

export function requireUser(req: NextApiRequest, res: NextApiResponse, db?: DatabaseClient) {
  return requireRole(req, res, 'user', db)
}

export async function requireReadAccess(req: NextApiRequest, res: NextApiResponse, db?: DatabaseClient) {
  if (!isReadAuthRequired()) return true

  const token = sessionToken(req)
  if (!token) {
    respondFailure(res, 'unauthenticated')
    return false
  }

  const auth = createAuthService(db || await openDb())
  const result = await auth.authorizeRead(token)
  if (!result.ok) {
    respondFailure(res, result.reason)
    return false
  }
  return true
}

export async function getRoadmapReadScope(
  req: NextApiRequest,
  res: NextApiResponse,
  db?: DatabaseClient
): Promise<RoadmapReadScope | null> {
  const auth = createAuthService(db || await openDb())
  return unwrapOrRespond(await auth.resolveReadScope(sessionToken(req)), res)
}

export async function getMentorScope(
  mentorUserId: number,
  db?: DatabaseClient
): Promise<MentorScope> {
  const auth = createAuthService(db || await openDb())
  return auth.getMentorScope(mentorUserId)
}

export function validateSetupToken(candidate: string | undefined) {
  assertNoPlaceholderSecrets()
  return isSetupTokenValid(candidate, process.env.AUTH_SETUP_TOKEN, process.env.NODE_ENV === 'production')
}

import type { DatabaseClient } from '../../persistence/database'
import { createAccountRepository } from './repositories/accountRepository'
import { createConnectionSessionRepository } from './repositories/connectionSessionRepository'
import { createRateLimitRepository } from './repositories/rateLimitRepository'
import { createSessionRepository } from './repositories/sessionRepository'
import { makeAuthService } from './service'

export type { AuthService } from './service'
export { CONNECTION_INACTIVITY_GAP_SECONDS, SESSION_MAX_AGE_SECONDS } from './service'
export type {
  AuthFailure,
  AuthResult,
  AuthRole,
  AuthUser,
  MentorScope,
  RoadmapReadScope
} from './types'
export { mentorScopeAllows } from './mentorPairScope'
export {
  canUserManageRoadmap,
  canUserParticipateInRoadmap,
  isAdminRole,
  isMentorRole,
  isSetupTokenValid,
  isStaffRole,
  isValidRole,
  scopeAllowsRoadmap
} from './policy'

function isReadAuthRequired() {
  const value = String(process.env.REQUIRE_AUTH_FOR_READS ?? '').trim().toLowerCase()
  if (['0', 'false', 'no'].includes(value)) return false
  return true
}

export { isReadAuthRequired }

export function createAuthService(db: DatabaseClient) {
  return makeAuthService(
    {
      sessions: createSessionRepository(db),
      connectionSessions: createConnectionSessionRepository(db),
      accounts: createAccountRepository(db),
      rateLimits: createRateLimitRepository(db)
    },
    { readAuthRequired: isReadAuthRequired }
  )
}

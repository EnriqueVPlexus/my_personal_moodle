export type AuthRole = 'admin' | 'mentor' | 'user'

export type AuthRoadmapAccessWindow = {
  roadmap_id: number
  status: 'active' | 'scheduled' | 'expired'
  active_expires_at: string | null
  next_starts_at: string | null
  latest_expired_at: string | null
}

export type AuthUser = {
  id: number
  email: string
  name?: string | null
  role: AuthRole
  managed_roadmap_ids?: number[]
  enrolled_roadmap_ids?: number[]
  roadmap_access_windows?: AuthRoadmapAccessWindow[]
}

export type MentorScope = {
  /** Roadmaps the mentor manages directly (`mentor_roadmaps`). */
  roadmapIds: number[]
  /** Every student the mentor supervises, directly or through an admin group. */
  studentIds: number[]
  /** Authorized roadmaps per student: the pair rule in `mentorPairScope.ts`. */
  roadmapIdsByStudent: Record<number, number[]>
  /** Union of all roadmaps across authorized pairs, for coarse SQL pre-filters. */
  pairRoadmapIds: number[]
}

/** Why an access check failed. The HTTP layer decides how to present it. */
export type AuthFailure = 'unauthenticated' | 'forbidden'

export type AuthResult<T> =
  | { ok: true; value: T }
  | { ok: false; reason: AuthFailure }

export type RoadmapReadScope = {
  user: AuthUser | null
  allRoadmaps: boolean
  roadmapIds: number[]
}

export type LoginResult =
  | { ok: true; user: { id: number; email: string; name: string | null; role: string } }
  | { ok: false }

export type FirstAdminResult =
  | { status: 'created'; userId: number }
  | { status: 'already_configured' }
  | { status: 'failed' }

export type RateLimitPolicy = {
  maxAttempts: number
  windowMs: number
}

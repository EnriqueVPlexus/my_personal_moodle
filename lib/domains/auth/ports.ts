export type SessionUserRow = {
  id: number
  email: string
  name: string | null
  role: string
}

export type LoginUserRow = SessionUserRow & { password_hash: string }

export type RateLimitRow = { attempt_count: number; reset_at: string }

/** Session storage the auth service depends on. */
export interface SessionRepository {
  deleteExpired(nowIso: string): Promise<void>
  insert(session: { userId: number; tokenHash: string; expiresAt: string; nowIso: string }): Promise<void>
  findUserIdByTokenHash(tokenHash: string): Promise<number | undefined | null>
  deleteByTokenHash(tokenHash: string): Promise<void>
  findActiveUser(tokenHash: string, nowIso: string): Promise<SessionUserRow | undefined | null>
  touch(tokenHash: string, nowIso: string): Promise<void>
}

export type ConnectionSessionRow = {
  id: number
  user_id: number
  started_at: string
  last_seen_at: string
  ended_at: string | null
  duration_seconds: number
}

/** Activity visit tracking independent from the 7-day auth cookie. */
export interface ConnectionSessionRepository {
  findLatestOpen(userId: number): Promise<ConnectionSessionRow | undefined | null>
  insert(input: { userId: number; startedAt: string; lastSeenAt: string; durationSeconds: number }): Promise<number>
  updateHeartbeat(id: number, input: { lastSeenAt: string; durationSeconds: number }): Promise<void>
  close(id: number, input: { lastSeenAt: string; endedAt: string; durationSeconds: number }): Promise<void>
}

export type RoadmapAccessWindowRow = {
  roadmap_id: number
  starts_at: string | null
  expires_at: string | null
  source: 'direct' | 'group'
  group_id: number | null
  group_name: string | null
}

/** Account lookups needed for login, read scopes and first-run setup. */
export interface AccountRepository {
  findActiveLoginUser(email: string): Promise<LoginUserRow | undefined | null>
  findReadSettings(userId: number): Promise<{ can_view_all_roadmaps: number } | undefined | null>
  listAccessibleRoadmapIds(userId: number, nowIso?: string): Promise<number[]>
  listRoadmapAccessWindows?(userId: number): Promise<RoadmapAccessWindowRow[]>
  listManagedRoadmapIds(mentorUserId: number): Promise<number[]>
  listManagedStudentIds(mentorUserId: number): Promise<number[]>
  listMentorStudentRoadmapPairs(mentorUserId: number): Promise<Array<{ student_user_id: number; roadmap_id: number }>>
  countUsers(): Promise<number>
  insertFirstAdmin(input: {
    email: string
    name: string | null
    passwordHash: string
    nowIso: string
  }): Promise<{ status: 'created'; userId: number } | { status: 'already_configured' } | { status: 'failed' }>
}

export interface RateLimitRepository {
  deleteExpired(nowIso: string): Promise<void>
  increment(key: string, nowIso: string, resetAt: string): Promise<number>
  remove(key: string): Promise<void>
}

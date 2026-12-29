import type { DatabaseClient } from '../../../persistence/database'
import {
  isAccessWindowActive,
  resolveEffectiveAccessStatus,
  toIsoOrNull,
  type AccessWindow
} from '../../access/windows'
import { mentorPairPredicate } from '../../auth/mentorPairScope'
import type { UserRole } from '../../auth/roles'
import { ROADMAP_PAUSED_AFTER_DAYS } from '../../progress/constants'
import { progressPercentage } from '../../progress/rules'
import type {
  UserActivityDetailOptions,
  UserActivityListOptions,
  UserActivityRepository
} from '../ports'
import type {
  UserActivityDetailResponse,
  UserActivityListResponse,
  UserActivitySummaryRow,
  UserConnectionSessionEntry,
  UserRecentAdvanceEntry,
  UserRoadmapActivityEntry
} from '../types'

export const ONLINE_WINDOW_SECONDS = 120
export const ACTIVITY_WINDOW_DAYS = 30
const RECENT_SESSIONS_LIMIT = 20
const RECENT_ADVANCES_LIMIT = 25

type RawUserRow = {
  id: number
  email: string
  name: string | null
  role: string | null
  is_active: number | null
}

type RawSessionRow = {
  id: number
  user_id: number
  started_at: Date | string
  last_seen_at: Date | string
  ended_at: Date | string | null
  duration_seconds: number | null
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function parseMs(value: string | null): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function placeholders(items: readonly unknown[]): string {
  return items.map(() => '?').join(', ')
}

function normalizeRole(role: string | null | undefined): UserRole {
  if (role === 'admin' || role === 'mentor') return role
  return 'user'
}

function maxIso(current: string | null, candidate: string | null): string | null {
  if (!candidate) return current
  if (!current) return candidate
  const currentMs = parseMs(current)
  const candidateMs = parseMs(candidate)
  if (currentMs === null) return candidate
  if (candidateMs === null) return current
  return candidateMs > currentMs ? candidate : current
}

function resolveRoadmapStatusAt(options: {
  now: Date
  completedAt: string | null
  completedLessonsCount: number
  totalLessonsCount: number
  currentModuleId: number | null
  lastActivityAt: string
}): string {
  if (options.completedAt || (options.totalLessonsCount > 0 && options.completedLessonsCount >= options.totalLessonsCount)) {
    return 'completed'
  }

  const hasMeaningfulProgress = options.completedLessonsCount > 0 || Boolean(options.currentModuleId)
  if (hasMeaningfulProgress) {
    const lastMs = parseMs(options.lastActivityAt)
    const pausedAfterMs = ROADMAP_PAUSED_AFTER_DAYS * 24 * 60 * 60 * 1000
    if (lastMs !== null && options.now.getTime() - lastMs >= pausedAfterMs) {
      return 'paused'
    }
    return 'in_progress'
  }

  return 'started'
}

function buildConnectionMetrics(
  sessions: RawSessionRow[],
  now: Date
): {
  is_online: boolean
  last_connected_at: string | null
  last_session_duration_seconds: number | null
  total_connected_seconds_30d: number
  sessions_count_30d: number
  entries: UserConnectionSessionEntry[]
} {
  const onlineThresholdMs = now.getTime() - ONLINE_WINDOW_SECONDS * 1000
  const cutoff30dMs = now.getTime() - ACTIVITY_WINDOW_DAYS * 24 * 60 * 60 * 1000

  const entries: UserConnectionSessionEntry[] = []
  let totalConnectedSeconds30d = 0
  let sessionsCount30d = 0

  for (const row of sessions) {
    const startedAt = toIso(row.started_at)
    const lastSeenAt = toIso(row.last_seen_at)
    if (!startedAt || !lastSeenAt) continue

    const endedAt = toIso(row.ended_at)
    const durationSeconds = Math.max(0, Number(row.duration_seconds || 0))
    const startedMs = parseMs(startedAt)
    const lastSeenMs = parseMs(lastSeenAt)

    const inWindow =
      (startedMs !== null && startedMs >= cutoff30dMs) ||
      (lastSeenMs !== null && lastSeenMs >= cutoff30dMs)

    if (inWindow) {
      sessionsCount30d += 1
      totalConnectedSeconds30d += durationSeconds
    }

    entries.push({
      id: Number(row.id),
      started_at: startedAt,
      last_seen_at: lastSeenAt,
      ended_at: endedAt,
      duration_seconds: durationSeconds,
      is_open: endedAt === null && lastSeenMs !== null && lastSeenMs >= onlineThresholdMs
    })
  }

  const latest = entries[0] ?? null
  return {
    is_online: latest ? latest.is_open : false,
    last_connected_at: latest ? latest.last_seen_at : null,
    last_session_duration_seconds: latest ? latest.duration_seconds : null,
    total_connected_seconds_30d: totalConnectedSeconds30d,
    sessions_count_30d: sessionsCount30d,
    entries
  }
}

/** ` AND <pair predicate>` for a mentor pair scope, or an empty clause. */
function pairFilter(
  mentorUserId: number | null | undefined,
  userCol: string,
  roadmapCol: string
): { sql: string; params: number[] } {
  if (!mentorUserId) return { sql: '', params: [] }
  const predicate = mentorPairPredicate(userCol, roadmapCol, mentorUserId)
  return { sql: ` AND ${predicate.sql}`, params: predicate.params }
}

async function buildSummaries(
  db: DatabaseClient,
  userRows: RawUserRow[],
  allowedRoadmapIds: number[] | null | undefined,
  now: Date,
  pairScopeMentorId?: number | null
): Promise<{
  summaries: UserActivitySummaryRow[]
  sessionsByUser: Map<number, UserConnectionSessionEntry[]>
  roadmapsByUser: Map<number, UserRoadmapActivityEntry[]>
}> {
  const userIds = userRows.map(row => Number(row.id))
  const emptyResult = {
    summaries: [] as UserActivitySummaryRow[],
    sessionsByUser: new Map<number, UserConnectionSessionEntry[]>(),
    roadmapsByUser: new Map<number, UserRoadmapActivityEntry[]>()
  }
  if (userIds.length === 0) return emptyResult

  const sessionRows = await db.all<RawSessionRow>(
    `SELECT id, user_id, started_at, last_seen_at, ended_at, duration_seconds
     FROM user_connection_sessions
     WHERE user_id IN (${placeholders(userIds)})
     ORDER BY last_seen_at DESC, id DESC`,
    userIds
  )

  const rawSessionsByUser = new Map<number, RawSessionRow[]>()
  for (const row of sessionRows) {
    const uid = Number(row.user_id)
    const bucket = rawSessionsByUser.get(uid) || []
    bucket.push(row)
    rawSessionsByUser.set(uid, bucket)
  }

  const hasEmptyRoadmapScope = Array.isArray(allowedRoadmapIds) && allowedRoadmapIds.length === 0
  const roadmapFilterIds = allowedRoadmapIds && allowedRoadmapIds.length > 0 ? allowedRoadmapIds : null
  const roadmapWhereSuffix = roadmapFilterIds ? ` AND r.id IN (${placeholders(roadmapFilterIds)})` : ''
  const roadmapParams = roadmapFilterIds || []

  const urpPair = pairFilter(pairScopeMentorId, 'urp.user_id', 'urp.roadmap_id')
  const urpRows = hasEmptyRoadmapScope
    ? []
    : await db.all<Record<string, unknown>>(
      `SELECT urp.user_id, urp.roadmap_id, r.title AS roadmap_title,
              urp.current_module_id, urp.started_at, urp.last_activity_at, urp.completed_at
       FROM user_roadmap_progress urp
       INNER JOIN roadmaps r ON r.id = urp.roadmap_id
       WHERE urp.user_id IN (${placeholders(userIds)})${roadmapWhereSuffix}${urpPair.sql}
       ORDER BY urp.last_activity_at DESC, urp.roadmap_id ASC`,
      [...userIds, ...roadmapParams, ...urpPair.params]
    )

  const lessonCountRows = hasEmptyRoadmapScope
    ? []
    : await db.all<Record<string, unknown>>(
      `SELECT r.id AS roadmap_id, COUNT(l.id) AS total_lessons
       FROM roadmaps r
       INNER JOIN modules m ON m.roadmap_id = r.id
       INNER JOIN lessons l ON l.module_id = m.id
       ${roadmapFilterIds ? `WHERE r.id IN (${placeholders(roadmapFilterIds)})` : ''}
       GROUP BY r.id`,
      roadmapParams
    )

  const lessonCountByRoadmap = new Map<number, number>()
  for (const row of lessonCountRows) {
    lessonCountByRoadmap.set(Number(row.roadmap_id), Number(row.total_lessons || 0))
  }

  const lessonPair = pairFilter(pairScopeMentorId, 'ulp.user_id', 'm.roadmap_id')
  const completedLessonRows = hasEmptyRoadmapScope
    ? []
    : await db.all<Record<string, unknown>>(
      `SELECT ulp.user_id, m.roadmap_id AS roadmap_id, ulp.completed_at, ulp.updated_at
       FROM user_lesson_progress ulp
       INNER JOIN lessons l ON l.id = ulp.lesson_id
       INNER JOIN modules m ON m.id = l.module_id
       INNER JOIN roadmaps r ON r.id = m.roadmap_id
       WHERE ulp.user_id IN (${placeholders(userIds)})
         AND ulp.completed_at IS NOT NULL${roadmapWhereSuffix}${lessonPair.sql}`,
      [...userIds, ...roadmapParams, ...lessonPair.params]
    )

  const completedByUser = new Map<number, number>()
  const completedByUserRoadmap = new Map<string, number>()
  const lastLearningByUser = new Map<number, string | null>()

  for (const row of completedLessonRows) {
    const uid = Number(row.user_id)
    const rid = Number(row.roadmap_id)
    completedByUser.set(uid, (completedByUser.get(uid) || 0) + 1)
    const key = `${uid}:${rid}`
    completedByUserRoadmap.set(key, (completedByUserRoadmap.get(key) || 0) + 1)
    const ts = toIso((row.completed_at || row.updated_at) as Date | string | null)
    lastLearningByUser.set(uid, maxIso(lastLearningByUser.get(uid) ?? null, ts))
  }

  const roadmapScopeJoinClause = roadmapFilterIds
    ? ` AND COALESCE(qa.roadmap_id, m.roadmap_id) IN (${placeholders(roadmapFilterIds)})`
    : ''

  const quizPair = pairFilter(pairScopeMentorId, 'qa.user_id', 'COALESCE(qa.roadmap_id, m.roadmap_id)')
  const quizRows = hasEmptyRoadmapScope
    ? []
    : await db.all<Record<string, unknown>>(
      `SELECT qa.user_id, qa.score, qa.max_score, qa.submitted_at
       FROM user_quiz_attempts qa
       LEFT JOIN modules m ON m.id = qa.module_id
       WHERE qa.user_id IN (${placeholders(userIds)})${roadmapScopeJoinClause}${quizPair.sql}`,
      [...userIds, ...roadmapParams, ...quizPair.params]
    )

  const quizStatsByUser = new Map<number, { count: number; pctSum: number; validPctCount: number }>()
  for (const row of quizRows) {
    const uid = Number(row.user_id)
    const stats = quizStatsByUser.get(uid) || { count: 0, pctSum: 0, validPctCount: 0 }
    stats.count += 1
    const maxScore = Number(row.max_score || 0)
    const score = Number(row.score || 0)
    if (maxScore > 0) {
      stats.pctSum += Math.round((score / maxScore) * 100)
      stats.validPctCount += 1
    }
    quizStatsByUser.set(uid, stats)
    lastLearningByUser.set(
      uid,
      maxIso(lastLearningByUser.get(uid) ?? null, toIso(row.submitted_at as Date | string | null))
    )
  }

  const evidencePair = pairFilter(pairScopeMentorId, 'e.user_id', 'm.roadmap_id')
  const evidenceRows = hasEmptyRoadmapScope
    ? []
    : await db.all<Record<string, unknown>>(
      `SELECT e.user_id, e.created_at, e.updated_at
       FROM user_module_evidences e
       INNER JOIN modules m ON m.id = e.module_id
       INNER JOIN roadmaps r ON r.id = m.roadmap_id
       WHERE e.user_id IN (${placeholders(userIds)})${roadmapWhereSuffix}${evidencePair.sql}`,
      [...userIds, ...roadmapParams, ...evidencePair.params]
    )

  const evidenceCountByUser = new Map<number, number>()
  for (const row of evidenceRows) {
    const uid = Number(row.user_id)
    evidenceCountByUser.set(uid, (evidenceCountByUser.get(uid) || 0) + 1)
    const ts = toIso((row.updated_at || row.created_at) as Date | string | null)
    lastLearningByUser.set(uid, maxIso(lastLearningByUser.get(uid) ?? null, ts))
  }

  const roleByUser = new Map<number, UserRole>()
  const mentorUserIds: number[] = []
  for (const user of userRows) {
    const role = normalizeRole(user.role)
    const uid = Number(user.id)
    roleByUser.set(uid, role)
    if (role === 'mentor') mentorUserIds.push(uid)
  }

  const managedRoadmapsByMentor = new Map<number, Set<number>>()
  if (mentorUserIds.length > 0) {
    const managedRows = await db.all<{ mentor_user_id: number | string; roadmap_id: number | string }>(
      `SELECT mentor_user_id, roadmap_id
       FROM mentor_roadmaps
       WHERE mentor_user_id IN (${placeholders(mentorUserIds)})`,
      mentorUserIds
    )
    for (const row of managedRows) {
      const mid = Number(row.mentor_user_id)
      const rid = Number(row.roadmap_id)
      const set = managedRoadmapsByMentor.get(mid) ?? new Set<number>()
      set.add(rid)
      managedRoadmapsByMentor.set(mid, set)
    }
  }

  const visibleMentorGroupIds = pairScopeMentorId === undefined
    ? null
    : new Set(
      (await db.all<{ group_id: number | string }>(
        'SELECT group_id FROM user_group_mentors WHERE mentor_user_id = ?',
        [pairScopeMentorId]
      )).map(row => Number(row.group_id))
    )

  const accessRows = hasEmptyRoadmapScope
    ? []
    : await db.all<{
      user_id: number | string
      roadmap_id: number | string
      group_id: number | string | null
      group_name: string | null
      starts_at: Date | string | null
      expires_at: Date | string | null
    }>(
      `SELECT user_id, roadmap_id, CAST(NULL AS INTEGER) AS group_id, CAST(NULL AS TEXT) AS group_name, starts_at, expires_at
       FROM user_roadmap_access
       WHERE user_id IN (${placeholders(userIds)})
       UNION ALL
       SELECT ugm.user_id, ugr.roadmap_id, ug.id AS group_id, ug.name AS group_name, ugr.starts_at, ugr.expires_at
       FROM user_group_members ugm
       INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugm.group_id
       INNER JOIN user_groups ug ON ug.id = ugm.group_id
       WHERE ugm.user_id IN (${placeholders(userIds)})`,
      [...userIds, ...userIds]
    )

  // Per (user, roadmap): whether a direct grant exists, which groups grant it, and all time windows.
  type OriginSource = {
    group_id: number | null
    group_name: string | null
    window: AccessWindow
  }
  const accessOriginByKey = new Map<string, { sources: OriginSource[]; windows: AccessWindow[] }>()
  for (const row of accessRows) {
    const key = `${Number(row.user_id)}:${Number(row.roadmap_id)}`
    const origin = accessOriginByKey.get(key) ?? { sources: [], windows: [] }
    const window: AccessWindow = {
      starts_at: toIsoOrNull(row.starts_at),
      expires_at: toIsoOrNull(row.expires_at)
    }
    origin.sources.push({
      group_id: row.group_id == null ? null : Number(row.group_id),
      group_name: row.group_id == null ? null : String(row.group_name ?? ''),
      window
    })
    origin.windows.push(window)
    accessOriginByKey.set(key, origin)
  }

  const nowIso = now.toISOString()
  const roadmapsByUser = new Map<number, UserRoadmapActivityEntry[]>()
  for (const row of urpRows) {
    const uid = Number(row.user_id)
    const rid = Number(row.roadmap_id)
    const completedLessonsCount = completedByUserRoadmap.get(`${uid}:${rid}`) || 0
    const totalLessonsCount = lessonCountByRoadmap.get(rid) || 0
    const startedAt = toIso(row.started_at as Date | string | null) || nowIso
    const lastActivityAt = toIso(row.last_activity_at as Date | string | null) || startedAt
    const completedAt = toIso(row.completed_at as Date | string | null)
    const currentModuleId = row.current_module_id == null ? null : Number(row.current_module_id)
    const role = roleByUser.get(uid) ?? 'user'
    const origin = accessOriginByKey.get(`${uid}:${rid}`)
    const isAdminOrManaged = role === 'admin' || (role === 'mentor' && Boolean(managedRoadmapsByMentor.get(uid)?.has(rid)))
    const effective = isAdminOrManaged
      ? { status: 'active' as const, active_expires_at: null, next_starts_at: null, latest_expired_at: null }
      : resolveEffectiveAccessStatus(origin?.windows ?? [], nowIso)
    const hasAccess = effective.status === 'active'
    const allSources = origin?.sources ?? []
    const relevantSources = effective.status === 'active'
      ? allSources.filter(source => isAccessWindowActive(source.window, nowIso))
      : allSources
    const sourcesToShow = relevantSources.length > 0 ? relevantSources : allSources
    let hasDirectOrigin = false
    const groupOriginMap = new Map<number, string>()
    for (const source of sourcesToShow) {
      if (source.group_id == null) {
        hasDirectOrigin = true
      } else if (visibleMentorGroupIds === null || visibleMentorGroupIds.has(source.group_id)) {
        groupOriginMap.set(source.group_id, source.group_name ?? '')
      }
    }
    const accessOrigin = {
      direct: hasDirectOrigin,
      groups: Array.from(groupOriginMap, ([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }) || a.id - b.id)
    }

    const status = resolveRoadmapStatusAt({
      now,
      completedAt,
      completedLessonsCount,
      totalLessonsCount,
      currentModuleId,
      lastActivityAt
    })

    const bucket = roadmapsByUser.get(uid) || []
    bucket.push({
      roadmap_id: rid,
      roadmap_title: String(row.roadmap_title || ''),
      status,
      has_access: hasAccess,
      access_status: effective.status,
      access_starts_at: effective.next_starts_at,
      access_expires_at: effective.status === 'active' ? effective.active_expires_at : effective.latest_expired_at,
      access_origin: accessOrigin,
      completed_lessons_count: completedLessonsCount,
      total_lessons_count: totalLessonsCount,
      progress_percentage: progressPercentage(completedLessonsCount, totalLessonsCount),
      started_at: startedAt,
      last_activity_at: lastActivityAt,
      completed_at: completedAt
    })
    roadmapsByUser.set(uid, bucket)
    lastLearningByUser.set(uid, maxIso(lastLearningByUser.get(uid) ?? null, lastActivityAt))
  }

  const sessionsByUser = new Map<number, UserConnectionSessionEntry[]>()
  const summaries: UserActivitySummaryRow[] = userRows.map(user => {
    const uid = Number(user.id)
    const conn = buildConnectionMetrics(rawSessionsByUser.get(uid) || [], now)
    sessionsByUser.set(uid, conn.entries)

    const userRoadmaps = roadmapsByUser.get(uid) || []
    let roadmapsCompletedCount = 0
    let roadmapsInProgressCount = 0
    let totalLessonsCount = 0

    for (const roadmap of userRoadmaps) {
      totalLessonsCount += roadmap.total_lessons_count
      if (roadmap.status === 'completed') {
        roadmapsCompletedCount += 1
      } else if (roadmap.access_status !== 'expired') {
        roadmapsInProgressCount += 1
      }
    }

    const quizStats = quizStatsByUser.get(uid)
    const quizAvgPercentage =
      quizStats && quizStats.validPctCount > 0
        ? Math.round(quizStats.pctSum / quizStats.validPctCount)
        : null

    return {
      user_id: uid,
      email: String(user.email),
      name: user.name == null ? null : String(user.name),
      role: normalizeRole(user.role),
      is_active: Number(user.is_active) === 1,
      is_online: conn.is_online,
      last_connected_at: conn.last_connected_at,
      last_session_duration_seconds: conn.last_session_duration_seconds,
      total_connected_seconds_30d: conn.total_connected_seconds_30d,
      sessions_count_30d: conn.sessions_count_30d,
      roadmaps_in_progress_count: roadmapsInProgressCount,
      roadmaps_completed_count: roadmapsCompletedCount,
      completed_lessons_count: completedByUser.get(uid) || 0,
      total_lessons_count: totalLessonsCount,
      quiz_attempts_count: quizStats?.count || 0,
      quiz_avg_percentage: quizAvgPercentage,
      evidences_submitted_count: evidenceCountByUser.get(uid) || 0,
      last_learning_activity_at: lastLearningByUser.get(uid) ?? null
    }
  })

  return { summaries, sessionsByUser, roadmapsByUser }
}

function compareSummaryRows(a: UserActivitySummaryRow, b: UserActivitySummaryRow): number {
  if (a.is_online !== b.is_online) return a.is_online ? -1 : 1
  const aMs = parseMs(a.last_connected_at) ?? -1
  const bMs = parseMs(b.last_connected_at) ?? -1
  if (aMs !== bMs) return bMs - aMs
  return a.email.localeCompare(b.email)
}

async function fetchRecentAdvances(
  db: DatabaseClient,
  userId: number,
  allowedRoadmapIds: number[] | null | undefined,
  pairScopeMentorId?: number | null
): Promise<UserRecentAdvanceEntry[]> {
  const lessonPair = pairFilter(pairScopeMentorId, 'ulp.user_id', 'r.id')
  const quizPair = pairFilter(pairScopeMentorId, 'qa.user_id', 'COALESCE(qa.roadmap_id, m.roadmap_id)')
  const evidencePair = pairFilter(pairScopeMentorId, 'e.user_id', 'r.id')
  if (Array.isArray(allowedRoadmapIds) && allowedRoadmapIds.length === 0) {
    return []
  }

  const roadmapFilterIds = allowedRoadmapIds && allowedRoadmapIds.length > 0 ? allowedRoadmapIds : null
  const roadmapWhereSuffix = roadmapFilterIds ? ` AND r.id IN (${placeholders(roadmapFilterIds)})` : ''
  const roadmapParams = roadmapFilterIds || []
  const quizScopeSuffix = roadmapFilterIds
    ? ` AND COALESCE(qa.roadmap_id, m.roadmap_id) IN (${placeholders(roadmapFilterIds)})`
    : ''

  const [lessonRows, quizRows, evidenceRows] = await Promise.all([
    db.all<Record<string, unknown>>(
      `SELECT ulp.completed_at AS occurred_at,
              r.id AS roadmap_id, r.title AS roadmap_title,
              m.id AS module_id, m.title AS module_title,
              l.id AS lesson_id, l.title AS lesson_title
       FROM user_lesson_progress ulp
       INNER JOIN lessons l ON l.id = ulp.lesson_id
       INNER JOIN modules m ON m.id = l.module_id
       INNER JOIN roadmaps r ON r.id = m.roadmap_id
       WHERE ulp.user_id = ?
         AND ulp.completed_at IS NOT NULL${roadmapWhereSuffix}${lessonPair.sql}
       ORDER BY ulp.completed_at DESC
       LIMIT ?`,
      [userId, ...roadmapParams, ...lessonPair.params, RECENT_ADVANCES_LIMIT]
    ),
    db.all<Record<string, unknown>>(
      `SELECT qa.submitted_at AS occurred_at,
              COALESCE(qa.roadmap_id, m.roadmap_id) AS roadmap_id,
              r.title AS roadmap_title,
              m.id AS module_id, m.title AS module_title,
              qa.score, qa.max_score
       FROM user_quiz_attempts qa
       LEFT JOIN modules m ON m.id = qa.module_id
       LEFT JOIN roadmaps r ON r.id = COALESCE(qa.roadmap_id, m.roadmap_id)
       WHERE qa.user_id = ?${quizScopeSuffix}${quizPair.sql}
       ORDER BY qa.submitted_at DESC, qa.id DESC
       LIMIT ?`,
      [userId, ...roadmapParams, ...quizPair.params, RECENT_ADVANCES_LIMIT]
    ),
    db.all<Record<string, unknown>>(
      `SELECT COALESCE(e.updated_at, e.created_at) AS occurred_at,
              r.id AS roadmap_id, r.title AS roadmap_title,
              m.id AS module_id, m.title AS module_title,
              COALESCE(e.review_status, 'pendiente') AS review_status
       FROM user_module_evidences e
       INNER JOIN modules m ON m.id = e.module_id
       INNER JOIN roadmaps r ON r.id = m.roadmap_id
       WHERE e.user_id = ?${roadmapWhereSuffix}${evidencePair.sql}
       ORDER BY COALESCE(e.updated_at, e.created_at) DESC, e.id DESC
       LIMIT ?`,
      [userId, ...roadmapParams, ...evidencePair.params, RECENT_ADVANCES_LIMIT]
    )
  ])

  const combined: UserRecentAdvanceEntry[] = []

  for (const row of lessonRows) {
    const occurredAt = toIso(row.occurred_at as Date | string | null)
    if (!occurredAt) continue
    combined.push({
      kind: 'lesson_completed',
      occurred_at: occurredAt,
      roadmap_id: row.roadmap_id == null ? null : Number(row.roadmap_id),
      roadmap_title: row.roadmap_title == null ? null : String(row.roadmap_title),
      module_id: row.module_id == null ? null : Number(row.module_id),
      module_title: row.module_title == null ? null : String(row.module_title),
      lesson_id: row.lesson_id == null ? null : Number(row.lesson_id),
      lesson_title: row.lesson_title == null ? null : String(row.lesson_title),
      score: null,
      max_score: null,
      percentage: null,
      review_status: null
    })
  }

  for (const row of quizRows) {
    const occurredAt = toIso(row.occurred_at as Date | string | null)
    if (!occurredAt) continue
    const score = Number(row.score || 0)
    const maxScore = Number(row.max_score || 0)
    combined.push({
      kind: 'quiz_attempt',
      occurred_at: occurredAt,
      roadmap_id: row.roadmap_id == null ? null : Number(row.roadmap_id),
      roadmap_title: row.roadmap_title == null ? null : String(row.roadmap_title),
      module_id: row.module_id == null ? null : Number(row.module_id),
      module_title: row.module_title == null ? null : String(row.module_title),
      lesson_id: null,
      lesson_title: null,
      score,
      max_score: maxScore,
      percentage: maxScore > 0 ? Math.round((score / maxScore) * 100) : 0,
      review_status: null
    })
  }

  for (const row of evidenceRows) {
    const occurredAt = toIso(row.occurred_at as Date | string | null)
    if (!occurredAt) continue
    combined.push({
      kind: 'evidence_submitted',
      occurred_at: occurredAt,
      roadmap_id: row.roadmap_id == null ? null : Number(row.roadmap_id),
      roadmap_title: row.roadmap_title == null ? null : String(row.roadmap_title),
      module_id: row.module_id == null ? null : Number(row.module_id),
      module_title: row.module_title == null ? null : String(row.module_title),
      lesson_id: null,
      lesson_title: null,
      score: null,
      max_score: null,
      percentage: null,
      review_status: row.review_status == null ? null : String(row.review_status)
    })
  }

  combined.sort((a, b) => (parseMs(b.occurred_at) ?? 0) - (parseMs(a.occurred_at) ?? 0))
  return combined.slice(0, RECENT_ADVANCES_LIMIT)
}

export function createUserActivityRepository(db: DatabaseClient): UserActivityRepository {
  return {
    async list(options: UserActivityListOptions = {}): Promise<UserActivityListResponse> {
      const now = options.now ?? new Date()
      const roles = options.allowedRoles && options.allowedRoles.length > 0
        ? options.allowedRoles
        : (['mentor', 'user'] as ('mentor' | 'user')[])

      if (Array.isArray(options.allowedUserIds) && options.allowedUserIds.length === 0) {
        return {
          generated_at: now.toISOString(),
          online_window_seconds: ONLINE_WINDOW_SECONDS,
          activity_window_days: ACTIVITY_WINDOW_DAYS,
          users: []
        }
      }

      const clauses = [`role IN (${placeholders(roles)})`]
      const params: unknown[] = [...roles]
      if (options.allowedUserIds && options.allowedUserIds.length > 0) {
        clauses.push(`id IN (${placeholders(options.allowedUserIds)})`)
        params.push(...options.allowedUserIds)
      }

      const userRows = await db.all<RawUserRow>(
        `SELECT id, email, name, role, is_active
         FROM users
         WHERE ${clauses.join(' AND ')}`,
        params
      )

      const { summaries } = await buildSummaries(db, userRows, options.allowedRoadmapIds, now, options.pairScopeMentorId)
      summaries.sort(compareSummaryRows)

      return {
        generated_at: now.toISOString(),
        online_window_seconds: ONLINE_WINDOW_SECONDS,
        activity_window_days: ACTIVITY_WINDOW_DAYS,
        users: summaries
      }
    },

    async getDetail(userId: number, options: UserActivityDetailOptions = {}): Promise<UserActivityDetailResponse | null> {
      const now = options.now ?? new Date()
      const userRow = await db.get<RawUserRow | undefined>(
        `SELECT id, email, name, role, is_active
         FROM users
         WHERE id = ?`,
        [userId]
      )
      if (!userRow) return null

      const [{ summaries, sessionsByUser, roadmapsByUser }, recentAdvances] = await Promise.all([
        buildSummaries(db, [userRow], options.allowedRoadmapIds, now, options.pairScopeMentorId),
        fetchRecentAdvances(db, userId, options.allowedRoadmapIds, options.pairScopeMentorId)
      ])

      return {
        generated_at: now.toISOString(),
        online_window_seconds: ONLINE_WINDOW_SECONDS,
        activity_window_days: ACTIVITY_WINDOW_DAYS,
        user: summaries[0],
        recent_sessions: (sessionsByUser.get(userId) || []).slice(0, RECENT_SESSIONS_LIMIT),
        roadmaps: roadmapsByUser.get(userId) || [],
        recent_advances: recentAdvances
      }
    }
  }
}

import { sql, type RawBuilder } from 'kysely'
import type { DatabaseClient } from '../../../persistence/database'
import type { PostgresDb } from '../../../persistence/postgresDb'
import { getQueryDatabase } from '../../../persistence/kyselyDatabase'
import { mentorPairPredicate, mentorPairPredicateSql } from '../../auth/mentorPairScope'
import { ROADMAP_PAUSED_AFTER_DAYS } from '../../progress/constants'
import type { DashboardOptions, DashboardRepository } from '../ports'
import type { AdminDashboardData } from '../types'

function pool(db: DatabaseClient) {
  return (db as PostgresDb).getPool()
}

const ACTIVE_WINDOW_DAYS = 30

function isoDaysAgo(now: Date, days: number) {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

function sqlPlaceholders(ids: number[]) {
  return ids.map(() => '?').join(', ')
}

function buildLearnerProgressCteSqlite(
  allowedUserIds?: number[] | null,
  allowedRoadmapIds?: number[] | null,
  pairScopeMentorId?: number | null
) {
  const clauses: string[] = []
  const params: number[] = []
  if (allowedUserIds && allowedUserIds.length > 0) {
    clauses.push(`urp.user_id IN (${sqlPlaceholders(allowedUserIds)})`)
    params.push(...allowedUserIds)
  }
  if (allowedRoadmapIds && allowedRoadmapIds.length > 0) {
    clauses.push(`urp.roadmap_id IN (${sqlPlaceholders(allowedRoadmapIds)})`)
    params.push(...allowedRoadmapIds)
  }
  if (pairScopeMentorId) {
    const pair = mentorPairPredicate('urp.user_id', 'urp.roadmap_id', pairScopeMentorId)
    clauses.push(pair.sql)
    params.push(...pair.params)
  }

  return {
    cteSql: `
      WITH learner_progress AS (
        SELECT
          urp.user_id,
          urp.roadmap_id,
          urp.current_module_id,
          urp.last_activity_at,
          COUNT(lessons.id) AS total_lessons,
          COALESCE(SUM(CASE WHEN ulp.completed_at IS NOT NULL THEN 1 ELSE 0 END), 0)
            AS completed_lessons_count
        FROM user_roadmap_progress urp
        INNER JOIN users AS learner_user
          ON learner_user.id = urp.user_id
         AND learner_user.role IN ('user', 'mentor')
        LEFT JOIN modules ON modules.roadmap_id = urp.roadmap_id
        LEFT JOIN lessons ON lessons.module_id = modules.id
        LEFT JOIN user_lesson_progress ulp
          ON ulp.lesson_id = lessons.id
         AND ulp.user_id = urp.user_id
        ${clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''}
        GROUP BY urp.user_id, urp.roadmap_id
      )
    `,
    cteParams: params
  }
}

export async function getAdminDashboard(
  db: DatabaseClient,
  options: DashboardOptions = {}
): Promise<AdminDashboardData> {
  const now = options.now || new Date()
  const generatedAt = now.toISOString()
  const activeSince = isoDaysAgo(now, ACTIVE_WINDOW_DAYS)
  const pausedBefore = isoDaysAgo(now, ROADMAP_PAUSED_AFTER_DAYS)
  const allowedUserIds = Array.isArray(options.allowedUserIds) ? options.allowedUserIds : null
  const allowedRoadmapIds = Array.isArray(options.allowedRoadmapIds) ? options.allowedRoadmapIds : null
  const pairScopeMentorId = options.pairScopeMentorId ?? null

  if (allowedUserIds && allowedUserIds.length === 0) {
    return {
      generated_at: generatedAt,
      active_window_days: ACTIVE_WINDOW_DAYS,
      paused_after_days: ROADMAP_PAUSED_AFTER_DAYS,
      overview: {
        total_users: 0,
        active_users: 0,
        started_roadmaps: 0,
        completed_roadmaps: 0,
        submitted_evidences: 0,
        stalled_users: 0
      },
      popular_roadmaps: [],
      completed_modules: [],
      stalled_learners: []
    }
  }

  if (allowedRoadmapIds && allowedRoadmapIds.length === 0) {
    const totalUsers = db.backend !== 'postgres'
      ? await countActiveStudentsSqlite(db, allowedUserIds)
      : await countActiveStudentsPostgres(db as PostgresDb, allowedUserIds)
    return {
      generated_at: generatedAt,
      active_window_days: ACTIVE_WINDOW_DAYS,
      paused_after_days: ROADMAP_PAUSED_AFTER_DAYS,
      overview: {
        total_users: totalUsers,
        active_users: 0,
        started_roadmaps: 0,
        completed_roadmaps: 0,
        submitted_evidences: 0,
        stalled_users: 0
      },
      popular_roadmaps: [],
      completed_modules: [],
      stalled_learners: []
    }
  }

  const [overviewRow, popularRoadmaps, completedModules, stalledLearners] = db.backend !== 'postgres'
    ? await getAdminDashboardRowsSqlite(db, { generatedAt, activeSince, pausedBefore, allowedUserIds, allowedRoadmapIds, pairScopeMentorId })
    : await getAdminDashboardRowsPostgres(db as PostgresDb, { generatedAt, activeSince, pausedBefore, allowedUserIds, allowedRoadmapIds, pairScopeMentorId })

  return {
    generated_at: generatedAt,
    active_window_days: ACTIVE_WINDOW_DAYS,
    paused_after_days: ROADMAP_PAUSED_AFTER_DAYS,
    overview: {
      total_users: Number(overviewRow?.total_users || 0),
      active_users: Number(overviewRow?.active_users || 0),
      started_roadmaps: Number(overviewRow?.started_roadmaps || 0),
      completed_roadmaps: Number(overviewRow?.completed_roadmaps || 0),
      submitted_evidences: Number(overviewRow?.submitted_evidences || 0),
      stalled_users: Number(overviewRow?.stalled_users || 0)
    },
    popular_roadmaps: popularRoadmaps.map(row => ({
      ...row,
      roadmap_id: Number(row.roadmap_id),
      learners_count: Number(row.learners_count),
      active_learners_count: Number(row.active_learners_count),
      completed_learners_count: Number(row.completed_learners_count)
    })),
    completed_modules: completedModules.map(row => ({
      ...row,
      module_id: Number(row.module_id),
      roadmap_id: Number(row.roadmap_id),
      total_lessons: Number(row.total_lessons),
      learners_count: Number(row.learners_count),
      completed_learners_count: Number(row.completed_learners_count)
    })),
    stalled_learners: stalledLearners.map(row => ({
      ...row,
      user_id: Number(row.user_id),
      roadmap_id: Number(row.roadmap_id),
      completed_lessons_count: Number(row.completed_lessons_count),
      total_lessons: Number(row.total_lessons),
      progress_percentage: Number(row.progress_percentage),
      inactivity_days: Number(row.inactivity_days)
    }))
  }
}

type DashboardQueryWindow = {
  generatedAt: string
  activeSince: string
  pausedBefore: string
  allowedUserIds: number[] | null
  allowedRoadmapIds: number[] | null
  pairScopeMentorId: number | null
}

function sqlIn(ids: number[]): RawBuilder<unknown> {
  return sql.join(ids.map(id => sql`${id}`), sql`, `)
}

async function countActiveStudentsSqlite(db: DatabaseClient, allowedUserIds: number[] | null): Promise<number> {
  const row = allowedUserIds && allowedUserIds.length > 0
    ? await db.get<{ count: number | string }>(
        `SELECT COUNT(*) AS count FROM users WHERE role IN ('user', 'mentor') AND is_active = 1 AND id IN (${sqlPlaceholders(allowedUserIds)})`,
        allowedUserIds
      )
    : await db.get<{ count: number | string }>("SELECT COUNT(*) AS count FROM users WHERE role = 'user' AND is_active = 1")
  return Number(row?.count || 0)
}

async function countActiveStudentsPostgres(db: PostgresDb, allowedUserIds: number[] | null): Promise<number> {
  const kdb = getQueryDatabase(pool(db))
  if (allowedUserIds && allowedUserIds.length > 0) {
    const result = await sql<{ count: number | string }>`
      SELECT COUNT(*) AS count FROM users WHERE role IN ('user', 'mentor') AND is_active = 1 AND id IN (${sqlIn(allowedUserIds)})
    `.execute(kdb)
    return Number(result.rows[0]?.count || 0)
  }
  const result = await sql<{ count: number | string }>`
    SELECT COUNT(*) AS count FROM users WHERE role = 'user' AND is_active = 1
  `.execute(kdb)
  return Number(result.rows[0]?.count || 0)
}

// Three CTEs total (one shared `learner_progress` reused by three queries,
// plus two more scoped to the completed-modules query), HAVING clauses that
// reference an aggregate SELECT alias, and one SQLite-only `julianday()` date
// diff. Kysely's query builder cannot cleanly express any of the three, so
// (same "minimize translation risk" reasoning as
// `listUserRoadmapProgress` in progressRepository.ts) the Postgres branch
// keeps the SQL shape intact and passes it through Kysely's `sql` template
// tag, still routed through getQueryDatabase(pool(db)) for connection/
// instance reuse. The only real translations are:
//   1. `julianday(?) - julianday(x)` -> the equivalent Postgres day-diff,
//      computed as `EXTRACT(EPOCH FROM (a::timestamptz - b)) / 86400`,
//      floored to match SQLite's `CAST(... AS INTEGER)` truncation-toward-
//      zero behavior for the positive day counts this query produces.
//   2. Nothing else needs translating: `is_active` is an INTEGER column in
//      both the SQLite and Postgres schemas (see lib/persistence/postgresDb.ts and the
//      established `is_active = 1` idiom already used verbatim against
//      Postgres in lib/domains/admin/repositories/userRepository.ts and lib/domains/auth/repositories/sessionRepository.ts), so `is_active = 1`
//      is reused as-is rather than rewritten to `= true`.
async function getAdminDashboardRowsPostgres(db: PostgresDb, window: DashboardQueryWindow) {
  const kdb = getQueryDatabase(pool(db))
  const { generatedAt, activeSince, pausedBefore, allowedUserIds, allowedRoadmapIds, pairScopeMentorId } = window
  const cteSql = buildLearnerProgressCteSql(allowedUserIds, allowedRoadmapIds, pairScopeMentorId)
  const totalUsersRoleFilter = allowedUserIds && allowedUserIds.length > 0
    ? sql`role IN ('user', 'mentor')`
    : sql`role = 'user'`
  const totalUsersFilter = allowedUserIds && allowedUserIds.length > 0
    ? sql`AND id IN (${sqlIn(allowedUserIds)})`
    : sql``
  const evidenceConditions: RawBuilder<unknown>[] = []
  if (allowedUserIds && allowedUserIds.length > 0) {
    evidenceConditions.push(sql`ev.user_id IN (${sqlIn(allowedUserIds)})`)
  }
  if (allowedRoadmapIds && allowedRoadmapIds.length > 0) {
    evidenceConditions.push(sql`ev_mod.roadmap_id IN (${sqlIn(allowedRoadmapIds)})`)
  }
  if (pairScopeMentorId) {
    evidenceConditions.push(mentorPairPredicateSql('ev.user_id', 'ev_mod.roadmap_id', pairScopeMentorId))
  }
  const submittedEvidencesExpr = evidenceConditions.length > 0
    ? sql`(SELECT COUNT(*) FROM user_module_evidences ev INNER JOIN modules ev_mod ON ev_mod.id = ev.module_id WHERE ${sql.join(evidenceConditions, sql` AND `)})`
    : sql`(SELECT COUNT(*) FROM user_module_evidences)`
  const moduleConditions: RawBuilder<unknown>[] = []
  if (allowedUserIds && allowedUserIds.length > 0) {
    moduleConditions.push(sql`ulp.user_id IN (${sqlIn(allowedUserIds)})`)
  }
  if (allowedRoadmapIds && allowedRoadmapIds.length > 0) {
    moduleConditions.push(sql`modules.roadmap_id IN (${sqlIn(allowedRoadmapIds)})`)
  }
  if (pairScopeMentorId) {
    moduleConditions.push(mentorPairPredicateSql('ulp.user_id', 'modules.roadmap_id', pairScopeMentorId))
  }
  const moduleProgressWhere = moduleConditions.length > 0
    ? sql`WHERE ${sql.join(moduleConditions, sql` AND `)}`
    : sql``

  const activeAccessPredicateSql = sql`(
    EXISTS (
      SELECT 1 FROM user_roadmap_access ura
      WHERE ura.user_id = learner_progress.user_id
        AND ura.roadmap_id = learner_progress.roadmap_id
        AND (ura.starts_at IS NULL OR ura.starts_at <= ${generatedAt})
        AND (ura.expires_at IS NULL OR ura.expires_at >= ${generatedAt})
    )
    OR EXISTS (
      SELECT 1 FROM user_group_members ugm
      INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugm.group_id
      WHERE ugm.user_id = learner_progress.user_id
        AND ugr.roadmap_id = learner_progress.roadmap_id
        AND (ugr.starts_at IS NULL OR ugr.starts_at <= ${generatedAt})
        AND (ugr.expires_at IS NULL OR ugr.expires_at >= ${generatedAt})
    )
  )`
  const overviewResult = await sql<any>`
    ${cteSql}
    SELECT
      (SELECT COUNT(*) FROM users WHERE ${totalUsersRoleFilter} AND is_active = 1 ${totalUsersFilter}) AS total_users,
      COUNT(DISTINCT CASE
        WHEN users.is_active = 1 AND learner_progress.last_activity_at >= ${activeSince}
        THEN learner_progress.user_id
      END) AS active_users,
      COUNT(*) AS started_roadmaps,
      COALESCE(SUM(CASE
        WHEN learner_progress.total_lessons > 0
         AND learner_progress.completed_lessons_count >= learner_progress.total_lessons
        THEN 1 ELSE 0
      END), 0) AS completed_roadmaps,
      ${submittedEvidencesExpr} AS submitted_evidences,
      COUNT(DISTINCT CASE
        WHEN users.is_active = 1
         AND learner_progress.last_activity_at <= ${pausedBefore}
         AND (
           learner_progress.total_lessons = 0
           OR learner_progress.completed_lessons_count < learner_progress.total_lessons
         )
         AND ${activeAccessPredicateSql}
        THEN learner_progress.user_id
      END) AS stalled_users
    FROM learner_progress
    INNER JOIN users ON users.id = learner_progress.user_id
  `.execute(kdb)
  const overviewRow = overviewResult.rows[0]

  const popularRoadmapsResult = await sql<any>`
    ${cteSql}
    SELECT
      roadmaps.id AS roadmap_id,
      roadmaps.title,
      COUNT(learner_progress.user_id) AS learners_count,
      COALESCE(SUM(CASE
        WHEN learner_progress.last_activity_at >= ${activeSince} THEN 1 ELSE 0
      END), 0) AS active_learners_count,
      COALESCE(SUM(CASE
        WHEN learner_progress.total_lessons > 0
         AND learner_progress.completed_lessons_count >= learner_progress.total_lessons
        THEN 1 ELSE 0
      END), 0) AS completed_learners_count
    FROM roadmaps
    LEFT JOIN learner_progress ON learner_progress.roadmap_id = roadmaps.id
    GROUP BY roadmaps.id
    HAVING COUNT(learner_progress.user_id) > 0
    ORDER BY learners_count DESC, active_learners_count DESC, roadmaps.title
    LIMIT 5
  `.execute(kdb)

  const completedModulesResult = await sql<any>`
    WITH module_progress AS (
      SELECT
        modules.id AS module_id,
        ulp.user_id,
        COUNT(lessons.id) AS total_lessons,
        SUM(CASE WHEN ulp.completed_at IS NOT NULL THEN 1 ELSE 0 END)
          AS completed_lessons_count
      FROM modules
      INNER JOIN lessons ON lessons.module_id = modules.id
      INNER JOIN user_lesson_progress ulp ON ulp.lesson_id = lessons.id
      INNER JOIN users AS learner_user
        ON learner_user.id = ulp.user_id
       AND learner_user.role IN ('user', 'mentor')
      ${moduleProgressWhere}
      GROUP BY modules.id, ulp.user_id
    ),
    module_totals AS (
      SELECT module_id, COUNT(*) AS total_lessons
      FROM lessons
      GROUP BY module_id
    )
    SELECT
      modules.id AS module_id,
      modules.title,
      roadmaps.id AS roadmap_id,
      roadmaps.title AS roadmap_title,
      module_totals.total_lessons,
      COUNT(module_progress.user_id) AS learners_count,
      COALESCE(SUM(CASE
        WHEN module_progress.completed_lessons_count >= module_totals.total_lessons
        THEN 1 ELSE 0
      END), 0) AS completed_learners_count
    FROM modules
    INNER JOIN roadmaps ON roadmaps.id = modules.roadmap_id
    INNER JOIN module_totals ON module_totals.module_id = modules.id
    LEFT JOIN module_progress ON module_progress.module_id = modules.id
    GROUP BY modules.id, modules.title, roadmaps.id, roadmaps.title, module_totals.total_lessons
    HAVING COALESCE(SUM(CASE
      WHEN module_progress.completed_lessons_count >= module_totals.total_lessons
      THEN 1 ELSE 0
    END), 0) > 0
    ORDER BY completed_learners_count DESC, learners_count DESC, modules.title
    LIMIT 5
  `.execute(kdb)

  const stalledLearnersResult = await sql<any>`
    ${cteSql}
    SELECT
      users.id AS user_id,
      users.email,
      users.name,
      roadmaps.id AS roadmap_id,
      roadmaps.title AS roadmap_title,
      current_module.title AS current_module_title,
      learner_progress.completed_lessons_count,
      learner_progress.total_lessons,
      CASE
        WHEN learner_progress.total_lessons > 0
        THEN ROUND(learner_progress.completed_lessons_count * 100.0 / learner_progress.total_lessons)
        ELSE 0
      END AS progress_percentage,
      learner_progress.last_activity_at,
      FLOOR(
        EXTRACT(EPOCH FROM (${generatedAt}::timestamptz - learner_progress.last_activity_at)) / 86400
      )::INTEGER AS inactivity_days
    FROM learner_progress
    INNER JOIN users ON users.id = learner_progress.user_id
    INNER JOIN roadmaps ON roadmaps.id = learner_progress.roadmap_id
    LEFT JOIN modules AS current_module ON current_module.id = learner_progress.current_module_id
    WHERE users.is_active = 1
      AND learner_progress.last_activity_at <= ${pausedBefore}
      AND (
        learner_progress.total_lessons = 0
        OR learner_progress.completed_lessons_count < learner_progress.total_lessons
      )
      AND ${activeAccessPredicateSql}
    ORDER BY inactivity_days DESC, users.email, roadmaps.title
    LIMIT 10
  `.execute(kdb)

  return [overviewRow, popularRoadmapsResult.rows, completedModulesResult.rows, stalledLearnersResult.rows] as const
}

function buildLearnerProgressCteSql(
  allowedUserIds?: number[] | null,
  allowedRoadmapIds?: number[] | null,
  pairScopeMentorId?: number | null
) {
  const conditions: RawBuilder<unknown>[] = []
  if (allowedUserIds && allowedUserIds.length > 0) {
    conditions.push(sql`urp.user_id IN (${sqlIn(allowedUserIds)})`)
  }
  if (allowedRoadmapIds && allowedRoadmapIds.length > 0) {
    conditions.push(sql`urp.roadmap_id IN (${sqlIn(allowedRoadmapIds)})`)
  }
  if (pairScopeMentorId) {
    conditions.push(mentorPairPredicateSql('urp.user_id', 'urp.roadmap_id', pairScopeMentorId))
  }
  const whereClause = conditions.length > 0
    ? sql`WHERE ${sql.join(conditions, sql` AND `)}`
    : sql``

  return sql`
    WITH learner_progress AS (
      SELECT
        urp.user_id,
        urp.roadmap_id,
        urp.current_module_id,
        urp.last_activity_at,
        COUNT(lessons.id) AS total_lessons,
        COALESCE(SUM(CASE WHEN ulp.completed_at IS NOT NULL THEN 1 ELSE 0 END), 0)
          AS completed_lessons_count
      FROM user_roadmap_progress urp
      INNER JOIN users AS learner_user
        ON learner_user.id = urp.user_id
       AND learner_user.role IN ('user', 'mentor')
      LEFT JOIN modules ON modules.roadmap_id = urp.roadmap_id
      LEFT JOIN lessons ON lessons.module_id = modules.id
      LEFT JOIN user_lesson_progress ulp
        ON ulp.lesson_id = lessons.id
       AND ulp.user_id = urp.user_id
      ${whereClause}
      GROUP BY urp.user_id, urp.roadmap_id, urp.current_module_id, urp.last_activity_at
    )
  `
}

async function getAdminDashboardRowsSqlite(db: DatabaseClient, window: DashboardQueryWindow) {
  const { generatedAt, activeSince, pausedBefore, allowedUserIds, allowedRoadmapIds, pairScopeMentorId } = window
  const { cteSql, cteParams } = buildLearnerProgressCteSqlite(allowedUserIds, allowedRoadmapIds, pairScopeMentorId)

  const totalUsersClause = allowedUserIds && allowedUserIds.length > 0
    ? `AND id IN (${sqlPlaceholders(allowedUserIds)})`
    : ''
  const totalUsersParams = allowedUserIds && allowedUserIds.length > 0 ? allowedUserIds : []

  const evClauses: string[] = []
  const evParams: number[] = []
  if (allowedUserIds && allowedUserIds.length > 0) {
    evClauses.push(`ev.user_id IN (${sqlPlaceholders(allowedUserIds)})`)
    evParams.push(...allowedUserIds)
  }
  if (allowedRoadmapIds && allowedRoadmapIds.length > 0) {
    evClauses.push(`ev_mod.roadmap_id IN (${sqlPlaceholders(allowedRoadmapIds)})`)
    evParams.push(...allowedRoadmapIds)
  }
  if (pairScopeMentorId) {
    const pair = mentorPairPredicate('ev.user_id', 'ev_mod.roadmap_id', pairScopeMentorId)
    evClauses.push(pair.sql)
    evParams.push(...pair.params)
  }
  const submittedEvidencesSql = evClauses.length > 0
    ? `(SELECT COUNT(*) FROM user_module_evidences ev INNER JOIN modules ev_mod ON ev_mod.id = ev.module_id WHERE ${evClauses.join(' AND ')})`
    : '(SELECT COUNT(*) FROM user_module_evidences)'

  const modClauses: string[] = []
  const modParams: number[] = []
  if (allowedUserIds && allowedUserIds.length > 0) {
    modClauses.push(`ulp.user_id IN (${sqlPlaceholders(allowedUserIds)})`)
    modParams.push(...allowedUserIds)
  }
  if (allowedRoadmapIds && allowedRoadmapIds.length > 0) {
    modClauses.push(`modules.roadmap_id IN (${sqlPlaceholders(allowedRoadmapIds)})`)
    modParams.push(...allowedRoadmapIds)
  }
  if (pairScopeMentorId) {
    const pair = mentorPairPredicate('ulp.user_id', 'modules.roadmap_id', pairScopeMentorId)
    modClauses.push(pair.sql)
    modParams.push(...pair.params)
  }

  const activeAccessPredicateSqlite = `(
    EXISTS (
      SELECT 1 FROM user_roadmap_access ura
      WHERE ura.user_id = learner_progress.user_id
        AND ura.roadmap_id = learner_progress.roadmap_id
        AND (ura.starts_at IS NULL OR ura.starts_at <= ?)
        AND (ura.expires_at IS NULL OR ura.expires_at >= ?)
    )
    OR EXISTS (
      SELECT 1 FROM user_group_members ugm
      INNER JOIN user_group_roadmaps ugr ON ugr.group_id = ugm.group_id
      WHERE ugm.user_id = learner_progress.user_id
        AND ugr.roadmap_id = learner_progress.roadmap_id
        AND (ugr.starts_at IS NULL OR ugr.starts_at <= ?)
        AND (ugr.expires_at IS NULL OR ugr.expires_at >= ?)
    )
  )`
  const [overviewRow, popularRoadmaps, completedModules, stalledLearners] = await Promise.all([
    db.get(
      `${cteSql}
       SELECT
         (SELECT COUNT(*) FROM users WHERE role ${allowedUserIds && allowedUserIds.length > 0 ? "IN ('user', 'mentor')" : "= 'user'"} AND is_active = 1 ${totalUsersClause}) AS total_users,
         COUNT(DISTINCT CASE
           WHEN users.is_active = 1 AND learner_progress.last_activity_at >= ?
           THEN learner_progress.user_id
         END) AS active_users,
         COUNT(*) AS started_roadmaps,
         COALESCE(SUM(CASE
           WHEN learner_progress.total_lessons > 0
            AND learner_progress.completed_lessons_count >= learner_progress.total_lessons
           THEN 1 ELSE 0
         END), 0) AS completed_roadmaps,
         ${submittedEvidencesSql} AS submitted_evidences,
         COUNT(DISTINCT CASE
           WHEN users.is_active = 1
            AND learner_progress.last_activity_at <= ?
            AND (
              learner_progress.total_lessons = 0
              OR learner_progress.completed_lessons_count < learner_progress.total_lessons
            )
            AND ${activeAccessPredicateSqlite}
           THEN learner_progress.user_id
         END) AS stalled_users
       FROM learner_progress
       INNER JOIN users ON users.id = learner_progress.user_id`,
      [...cteParams, ...totalUsersParams, activeSince, ...evParams, pausedBefore, generatedAt, generatedAt, generatedAt, generatedAt]
    ),
    db.all(
      `${cteSql}
       SELECT
         roadmaps.id AS roadmap_id,
         roadmaps.title,
         COUNT(learner_progress.user_id) AS learners_count,
         COALESCE(SUM(CASE
           WHEN learner_progress.last_activity_at >= ? THEN 1 ELSE 0
         END), 0) AS active_learners_count,
         COALESCE(SUM(CASE
           WHEN learner_progress.total_lessons > 0
            AND learner_progress.completed_lessons_count >= learner_progress.total_lessons
           THEN 1 ELSE 0
         END), 0) AS completed_learners_count
       FROM roadmaps
       LEFT JOIN learner_progress ON learner_progress.roadmap_id = roadmaps.id
       GROUP BY roadmaps.id
       HAVING learners_count > 0
       ORDER BY learners_count DESC, active_learners_count DESC, roadmaps.title
       LIMIT 5`,
      [...cteParams, activeSince]
    ),
    db.all(
      `WITH module_progress AS (
         SELECT
           modules.id AS module_id,
           ulp.user_id,
           COUNT(lessons.id) AS total_lessons,
           SUM(CASE WHEN ulp.completed_at IS NOT NULL THEN 1 ELSE 0 END)
             AS completed_lessons_count
         FROM modules
         INNER JOIN lessons ON lessons.module_id = modules.id
         INNER JOIN user_lesson_progress ulp ON ulp.lesson_id = lessons.id
         INNER JOIN users AS learner_user
           ON learner_user.id = ulp.user_id
          AND learner_user.role IN ('user', 'mentor')
         ${modClauses.length > 0 ? `WHERE ${modClauses.join(' AND ')}` : ''}
         GROUP BY modules.id, ulp.user_id
       ),
       module_totals AS (
         SELECT module_id, COUNT(*) AS total_lessons
         FROM lessons
         GROUP BY module_id
       )
       SELECT
         modules.id AS module_id,
         modules.title,
         roadmaps.id AS roadmap_id,
         roadmaps.title AS roadmap_title,
         module_totals.total_lessons,
         COUNT(module_progress.user_id) AS learners_count,
         COALESCE(SUM(CASE
           WHEN module_progress.completed_lessons_count >= module_totals.total_lessons
           THEN 1 ELSE 0
         END), 0) AS completed_learners_count
       FROM modules
       INNER JOIN roadmaps ON roadmaps.id = modules.roadmap_id
       INNER JOIN module_totals ON module_totals.module_id = modules.id
       LEFT JOIN module_progress ON module_progress.module_id = modules.id
       GROUP BY modules.id
       HAVING completed_learners_count > 0
       ORDER BY completed_learners_count DESC, learners_count DESC, modules.title
       LIMIT 5`,
      modParams
    ),
    db.all(
      `${cteSql}
       SELECT
         users.id AS user_id,
         users.email,
         users.name,
         roadmaps.id AS roadmap_id,
         roadmaps.title AS roadmap_title,
         current_module.title AS current_module_title,
         learner_progress.completed_lessons_count,
         learner_progress.total_lessons,
         CASE
           WHEN learner_progress.total_lessons > 0
           THEN ROUND(learner_progress.completed_lessons_count * 100.0 / learner_progress.total_lessons)
           ELSE 0
         END AS progress_percentage,
         learner_progress.last_activity_at,
         CAST(julianday(?) - julianday(learner_progress.last_activity_at) AS INTEGER)
           AS inactivity_days
       FROM learner_progress
       INNER JOIN users ON users.id = learner_progress.user_id
       INNER JOIN roadmaps ON roadmaps.id = learner_progress.roadmap_id
       LEFT JOIN modules AS current_module ON current_module.id = learner_progress.current_module_id
       WHERE users.is_active = 1
         AND learner_progress.last_activity_at <= ?
         AND (
           learner_progress.total_lessons = 0
           OR learner_progress.completed_lessons_count < learner_progress.total_lessons
         )
         AND ${activeAccessPredicateSqlite}
       ORDER BY inactivity_days DESC, users.email, roadmaps.title
       LIMIT 10`,
      [...cteParams, generatedAt, pausedBefore, generatedAt, generatedAt, generatedAt, generatedAt]
    )
  ])

  return [overviewRow, popularRoadmaps, completedModules, stalledLearners] as const
}

export function createDashboardRepository(db: DatabaseClient): DashboardRepository {
  return {
    get: options => getAdminDashboard(db, options)
  }
}

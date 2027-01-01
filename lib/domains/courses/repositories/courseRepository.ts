import type { DatabaseClient } from '../../../persistence/database'
import {
  getAccessWindowStatus,
  resolveEffectiveAccessStatus,
  toIsoOrNull,
  type AccessWindow
} from '../../access/windows'
import type { CourseRepository } from '../ports'
import {
  COURSE_OTHER_CATEGORY_VALUE,
  COURSE_PROGRESS_STATUSES,
  COURSE_VISIBILITIES,
  MAX_COURSE_CATEGORY_LENGTH,
  SCORM_VERSIONS,
  type CourseAssignedGroupSummary,
  type CourseCategory,
  type CourseProgressStatus,
  type CourseUserAccessEntry,
  type CourseUserAccessInput,
  type CourseVisibility,
  type ScormVersion,
  type TrainingCourse,
  type TrainingCourseAdminSummary,
  type TrainingCourseWithProgress,
  type UserCourseProgress
} from '../types'

const SELECT_COURSE_SQL = `
  SELECT tc.id,
         tc.title,
         tc.description,
         tc.category,
         tc.scorm_version,
         tc.manifest_identifier,
         tc.launch_path,
         tc.launch_parameters,
         tc.storage_key,
         tc.package_size_bytes,
         tc.estimated_minutes,
         tc.is_mandatory,
         tc.is_published,
         tc.visibility,
         tc.starts_at,
         tc.expires_at,
         tc.created_by_user_id,
         creator.name AS created_by_name,
         creator.email AS created_by_email,
         tc.created_at,
         tc.updated_at
  FROM training_courses tc
  LEFT JOIN users creator ON creator.id = tc.created_by_user_id
`

function toIsoString(value: unknown): string {
  if (value instanceof Date) return value.toISOString()
  return String(value ?? '')
}

function toNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return value.toISOString()
  return String(value)
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function normalizeScormVersion(value: unknown): ScormVersion {
  return SCORM_VERSIONS.includes(value as ScormVersion) ? (value as ScormVersion) : '1.2'
}

function normalizeCategory(value: unknown): CourseCategory {
  if (typeof value !== 'string') return 'general'
  const trimmed = value.trim()
  if (!trimmed || trimmed === COURSE_OTHER_CATEGORY_VALUE) return 'general'
  return trimmed.slice(0, MAX_COURSE_CATEGORY_LENGTH)
}

function normalizeVisibility(value: unknown): CourseVisibility {
  return COURSE_VISIBILITIES.includes(value as CourseVisibility) ? (value as CourseVisibility) : 'all'
}

function normalizeProgressStatus(value: unknown): CourseProgressStatus {
  return COURSE_PROGRESS_STATUSES.includes(value as CourseProgressStatus)
    ? (value as CourseProgressStatus)
    : 'not_started'
}

function parseCmiData(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, string> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') {
        out[key] = value
      } else if (value !== null && value !== undefined) {
        out[key] = String(value)
      }
    }
    return out
  } catch {
    return {}
  }
}

function mapCourseRow(row: Record<string, unknown>): TrainingCourse {
  return {
    id: Number(row.id),
    title: String(row.title ?? ''),
    description: typeof row.description === 'string' ? row.description : null,
    category: normalizeCategory(row.category),
    scorm_version: normalizeScormVersion(row.scorm_version),
    manifest_identifier: typeof row.manifest_identifier === 'string' ? row.manifest_identifier : null,
    launch_path: String(row.launch_path ?? ''),
    launch_parameters: typeof row.launch_parameters === 'string' ? row.launch_parameters : null,
    storage_key: String(row.storage_key ?? ''),
    package_size_bytes: Number(row.package_size_bytes ?? 0),
    estimated_minutes: toNullableNumber(row.estimated_minutes),
    is_mandatory: Boolean(Number(row.is_mandatory ?? 0)),
    is_published: Boolean(Number(row.is_published ?? 0)),
    visibility: normalizeVisibility(row.visibility),
    starts_at: toIsoOrNull(row.starts_at),
    expires_at: toIsoOrNull(row.expires_at),
    created_by_user_id: toNullableNumber(row.created_by_user_id),
    created_by_name: typeof row.created_by_name === 'string' ? row.created_by_name : null,
    created_by_email: typeof row.created_by_email === 'string' ? row.created_by_email : null,
    created_at: toIsoString(row.created_at),
    updated_at: toIsoString(row.updated_at)
  }
}

function mapProgressRow(row: Record<string, unknown>, prefix = ''): UserCourseProgress {
  return {
    id: Number(row[`${prefix}id`]),
    user_id: Number(row[`${prefix}user_id`]),
    course_id: Number(row[`${prefix}course_id`]),
    status: normalizeProgressStatus(row[`${prefix}status`]),
    completion_percent: Math.max(0, Math.min(100, Math.round(Number(row[`${prefix}completion_percent`] ?? 0)))),
    score_raw: toNullableNumber(row[`${prefix}score_raw`]),
    score_min: toNullableNumber(row[`${prefix}score_min`]),
    score_max: toNullableNumber(row[`${prefix}score_max`]),
    score_scaled: toNullableNumber(row[`${prefix}score_scaled`]),
    lesson_location: typeof row[`${prefix}lesson_location`] === 'string' ? (row[`${prefix}lesson_location`] as string) : null,
    suspend_data: typeof row[`${prefix}suspend_data`] === 'string' ? (row[`${prefix}suspend_data`] as string) : null,
    cmi_data: parseCmiData(row[`${prefix}cmi_data`]),
    total_time_seconds: Math.max(0, Math.trunc(Number(row[`${prefix}total_time_seconds`] ?? 0))),
    started_at: toNullableIsoString(row[`${prefix}started_at`]),
    completed_at: toNullableIsoString(row[`${prefix}completed_at`]),
    last_accessed_at: toIsoString(row[`${prefix}last_accessed_at`]),
    updated_at: toIsoString(row[`${prefix}updated_at`])
  }
}

function mapCourseWithProgressRow(row: Record<string, unknown>): TrainingCourseWithProgress {
  const course = mapCourseRow(row)
  const hasProgress = row.progress_id !== null && row.progress_id !== undefined
  return {
    ...course,
    progress: hasProgress ? mapProgressRow(row, 'progress_') : null
  }
}

const SELECT_VISIBLE_COURSE_COLUMNS = `
  SELECT tc.id,
         tc.title,
         tc.description,
         tc.category,
         tc.scorm_version,
         tc.manifest_identifier,
         tc.launch_path,
         tc.launch_parameters,
         tc.storage_key,
         tc.package_size_bytes,
         tc.estimated_minutes,
         tc.is_mandatory,
         tc.is_published,
         tc.visibility,
         tc.starts_at,
         tc.expires_at,
         tc.created_by_user_id,
         creator.name AS created_by_name,
         creator.email AS created_by_email,
         tc.created_at,
         tc.updated_at,
         utp.id AS progress_id,
         utp.user_id AS progress_user_id,
         utp.course_id AS progress_course_id,
         utp.status AS progress_status,
         utp.completion_percent AS progress_completion_percent,
         utp.score_raw AS progress_score_raw,
         utp.score_min AS progress_score_min,
         utp.score_max AS progress_score_max,
         utp.score_scaled AS progress_score_scaled,
         utp.lesson_location AS progress_lesson_location,
         utp.suspend_data AS progress_suspend_data,
         utp.cmi_data AS progress_cmi_data,
         utp.total_time_seconds AS progress_total_time_seconds,
         utp.started_at AS progress_started_at,
         utp.completed_at AS progress_completed_at,
         utp.last_accessed_at AS progress_last_accessed_at,
         utp.updated_at AS progress_updated_at
  FROM training_courses tc
  LEFT JOIN users creator ON creator.id = tc.created_by_user_id
  LEFT JOIN user_training_course_progress utp
         ON utp.course_id = tc.id
        AND utp.user_id = ?
`

function buildVisibilityPredicate(includeUnpublished: boolean): string {
  const publishedClause = includeUnpublished ? '1 = 1' : 'tc.is_published = 1'
  const accessClause = includeUnpublished
    ? '1 = 1'
    : `(tc.visibility = 'all' OR EXISTS (
         SELECT 1
         FROM training_course_access tca
         WHERE tca.course_id = tc.id
           AND tca.user_id = ?
       ) OR EXISTS (
         SELECT 1
         FROM user_group_courses ugc
         INNER JOIN user_group_members ugm ON ugm.group_id = ugc.group_id
         WHERE ugc.course_id = tc.id
           AND ugm.user_id = ?
       ))`
  return `${publishedClause} AND ${accessClause}`
}

/**
 * Persistence repository for SCORM training courses, user assignments, and
 * SCORM learner progress across SQLite and PostgreSQL.
 */
function placeholders(values: unknown[]): string {
  return values.map(() => '?').join(', ')
}

export function createCourseRepository(db: DatabaseClient): CourseRepository {
  async function attachAccessWindowsForUser(
    items: TrainingCourseWithProgress[],
    userId: number,
    options: { includeUnpublished?: boolean; nowIso?: string } = {}
  ): Promise<TrainingCourseWithProgress[]> {
    if (items.length === 0) return []
    if (options.includeUnpublished) {
      return items.map((course) => ({
        ...course,
        access_status: 'active' as const,
        access_starts_at: course.starts_at ?? null,
        access_expires_at: course.expires_at ?? null
      }))
    }

    const nowIso = options.nowIso ?? new Date().toISOString()
    const courseIds = items.map((c) => c.id)
    const inClause = placeholders(courseIds)
    const [directRows, groupRows] = await Promise.all([
      db.all<Record<string, unknown>>(
        `SELECT course_id, starts_at, expires_at
         FROM training_course_access
         WHERE user_id = ?
           AND course_id IN (${inClause})`,
        [userId, ...courseIds]
      ),
      db.all<Record<string, unknown>>(
        `SELECT ugc.course_id, ugc.starts_at, ugc.expires_at
         FROM user_group_courses ugc
         INNER JOIN user_group_members ugm ON ugm.group_id = ugc.group_id
         WHERE ugm.user_id = ?
           AND ugc.course_id IN (${inClause})`,
        [userId, ...courseIds]
      )
    ])

    const directByCourse = new Map<number, AccessWindow[]>()
    for (const row of directRows) {
      const courseId = Number(row.course_id)
      const list = directByCourse.get(courseId) ?? []
      list.push({ starts_at: toIsoOrNull(row.starts_at), expires_at: toIsoOrNull(row.expires_at) })
      directByCourse.set(courseId, list)
    }

    const groupByCourse = new Map<number, AccessWindow[]>()
    for (const row of groupRows) {
      const courseId = Number(row.course_id)
      const list = groupByCourse.get(courseId) ?? []
      list.push({ starts_at: toIsoOrNull(row.starts_at), expires_at: toIsoOrNull(row.expires_at) })
      groupByCourse.set(courseId, list)
    }

    return items.map((course) => {
      const globalWindow: AccessWindow = {
        starts_at: course.starts_at ?? null,
        expires_at: course.expires_at ?? null
      }
      const windows: AccessWindow[] = []
      if (course.visibility === 'all') {
        windows.push(globalWindow)
      }
      const grantWindows = [
        ...(directByCourse.get(course.id) ?? []),
        ...(groupByCourse.get(course.id) ?? [])
      ]
      for (const grant of grantWindows) {
        if (grant.starts_at === null && grant.expires_at === null) {
          windows.push(globalWindow)
        } else {
          windows.push(grant)
        }
      }

      const effective = resolveEffectiveAccessStatus(windows, nowIso)
      return {
        ...course,
        access_status: effective.status === 'none' ? 'active' : effective.status,
        access_starts_at: effective.next_starts_at,
        access_expires_at: effective.status === 'active' ? effective.active_expires_at : effective.latest_expired_at
      }
    })
  }

  async function attachAdminStats(courses: TrainingCourse[]): Promise<TrainingCourseAdminSummary[]> {
    if (courses.length === 0) return []
    const nowIso = new Date().toISOString()

    const accessRows = await db.all<Record<string, unknown>>(
      `SELECT course_id, user_id, starts_at, expires_at
       FROM training_course_access
       ORDER BY course_id ASC, user_id ASC`
    )
    const assignedMap = new Map<number, number[]>()
    const assignedAccessMap = new Map<number, CourseUserAccessEntry[]>()
    for (const row of accessRows) {
      const courseId = Number(row.course_id)
      const userId = Number(row.user_id)
      const starts_at = toIsoOrNull(row.starts_at)
      const expires_at = toIsoOrNull(row.expires_at)
      const list = assignedMap.get(courseId) ?? []
      list.push(userId)
      assignedMap.set(courseId, list)
      const accessList = assignedAccessMap.get(courseId) ?? []
      accessList.push({
        user_id: userId,
        starts_at,
        expires_at,
        status: getAccessWindowStatus({ starts_at, expires_at }, nowIso)
      })
      assignedAccessMap.set(courseId, accessList)
    }

    const groupRows = await db.all<Record<string, unknown>>(
      `SELECT ugc.course_id,
              ug.id,
              ug.name,
              ugc.starts_at,
              ugc.expires_at,
              COUNT(ugm.user_id) AS member_count
       FROM user_group_courses ugc
       INNER JOIN user_groups ug ON ug.id = ugc.group_id
       LEFT JOIN user_group_members ugm ON ugm.group_id = ug.id
       GROUP BY ugc.course_id, ug.id, ug.name, ugc.starts_at, ugc.expires_at
       ORDER BY ugc.course_id ASC, LOWER(ug.name) ASC, ug.id ASC`
    )
    const assignedGroupsMap = new Map<number, CourseAssignedGroupSummary[]>()
    for (const row of groupRows) {
      const courseId = Number(row.course_id)
      const list = assignedGroupsMap.get(courseId) ?? []
      list.push({
        id: Number(row.id),
        name: String(row.name ?? ''),
        member_count: Number(row.member_count ?? 0),
        starts_at: toIsoOrNull(row.starts_at),
        expires_at: toIsoOrNull(row.expires_at)
      })
      assignedGroupsMap.set(courseId, list)
    }

    const statRows = await db.all<{ course_id: number; learners_started: number; learners_completed: number }>(
      `SELECT course_id,
              COALESCE(SUM(CASE WHEN status <> 'not_started' THEN 1 ELSE 0 END), 0) AS learners_started,
              COALESCE(SUM(CASE WHEN status IN ('completed', 'passed') THEN 1 ELSE 0 END), 0) AS learners_completed
       FROM user_training_course_progress
       GROUP BY course_id`
    )
    const statsMap = new Map<number, { started: number; completed: number }>()
    for (const row of statRows) {
      statsMap.set(Number(row.course_id), {
        started: Number(row.learners_started ?? 0),
        completed: Number(row.learners_completed ?? 0)
      })
    }

    return courses.map((course) => {
      const stats = statsMap.get(course.id)
      return {
        ...course,
        assigned_user_ids: assignedMap.get(course.id) ?? [],
        assigned_user_access: assignedAccessMap.get(course.id) ?? [],
        assigned_groups: assignedGroupsMap.get(course.id) ?? [],
        learners_started: stats?.started ?? 0,
        learners_completed: stats?.completed ?? 0
      }
    })
  }

  return {
    async create(input) {
      const res = await db.run(
        `INSERT INTO training_courses (
           title, description, category, scorm_version, manifest_identifier,
           launch_path, launch_parameters, storage_key, package_size_bytes,
           estimated_minutes, is_mandatory, is_published, visibility,
           starts_at, expires_at, created_by_user_id, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          input.title,
          input.description,
          input.category,
          input.scormVersion,
          input.manifestIdentifier,
          input.launchPath,
          input.launchParameters,
          input.storageKey,
          input.packageSizeBytes,
          input.estimatedMinutes,
          input.isMandatory ? 1 : 0,
          input.isPublished ? 1 : 0,
          input.visibility,
          input.startsAt,
          input.expiresAt,
          input.createdByUserId,
          input.nowIso,
          input.nowIso
        ]
      )
      return Number(res.lastID)
    },

    async findById(id) {
      const row = await db.get<Record<string, unknown> | undefined>(
        `${SELECT_COURSE_SQL} WHERE tc.id = ?`,
        [id]
      )
      return row ? mapCourseRow(row) : null
    },

    async listAllForAdmin() {
      const rows = await db.all<Record<string, unknown>>(
        `${SELECT_COURSE_SQL}
         ORDER BY tc.created_at DESC, tc.id DESC`
      )
      return attachAdminStats(rows.map(mapCourseRow))
    },

    async findAdminById(id) {
      const course = await this.findById(id)
      if (!course) return null
      const nowIso = new Date().toISOString()
      const [assignedAccess, groupRows, statRow] = await Promise.all([
        this.getAssignedUserAccess?.(id) ?? Promise.resolve([]),
        db.all<Record<string, unknown>>(
          `SELECT ug.id,
                  ug.name,
                  ugc.starts_at,
                  ugc.expires_at,
                  COUNT(ugm.user_id) AS member_count
           FROM user_group_courses ugc
           INNER JOIN user_groups ug ON ug.id = ugc.group_id
           LEFT JOIN user_group_members ugm ON ugm.group_id = ug.id
           WHERE ugc.course_id = ?
           GROUP BY ug.id, ug.name, ugc.starts_at, ugc.expires_at
           ORDER BY LOWER(ug.name) ASC, ug.id ASC`,
          [id]
        ),
        db.get<{ learners_started: number; learners_completed: number } | undefined>(
          `SELECT COALESCE(SUM(CASE WHEN status <> 'not_started' THEN 1 ELSE 0 END), 0) AS learners_started,
                  COALESCE(SUM(CASE WHEN status IN ('completed', 'passed') THEN 1 ELSE 0 END), 0) AS learners_completed
           FROM user_training_course_progress
           WHERE course_id = ?`,
          [id]
        )
      ])
      return {
        ...course,
        assigned_user_ids: assignedAccess.map((entry) => entry.user_id),
        assigned_user_access: assignedAccess.map((entry) => ({
          ...entry,
          status: getAccessWindowStatus(entry, nowIso)
        })),
        assigned_groups: groupRows.map((row) => ({
          id: Number(row.id),
          name: String(row.name ?? ''),
          member_count: Number(row.member_count ?? 0),
          starts_at: toIsoOrNull(row.starts_at),
          expires_at: toIsoOrNull(row.expires_at)
        })),
        learners_started: Number(statRow?.learners_started ?? 0),
        learners_completed: Number(statRow?.learners_completed ?? 0)
      }
    },

    async listVisibleForUser(userId, options = {}) {
      const includeUnpublished = Boolean(options.includeUnpublished)
      const params: unknown[] = includeUnpublished ? [userId] : [userId, userId, userId]
      const rows = await db.all<Record<string, unknown>>(
        `${SELECT_VISIBLE_COURSE_COLUMNS}
         WHERE ${buildVisibilityPredicate(includeUnpublished)}
         ORDER BY tc.is_mandatory DESC, tc.created_at DESC, tc.id DESC`,
        params
      )
      return attachAccessWindowsForUser(rows.map(mapCourseWithProgressRow), userId, options)
    },

    async findVisibleForUser(courseId, userId, options = {}) {
      const includeUnpublished = Boolean(options.includeUnpublished)
      const params: unknown[] = includeUnpublished ? [userId, courseId] : [userId, courseId, userId, userId]
      const row = await db.get<Record<string, unknown> | undefined>(
        `${SELECT_VISIBLE_COURSE_COLUMNS}
         WHERE tc.id = ? AND ${buildVisibilityPredicate(includeUnpublished)}`,
        params
      )
      if (!row) return null
      const [hydrated] = await attachAccessWindowsForUser([mapCourseWithProgressRow(row)], userId, options)
      return hydrated ?? null
    },

    async hasUserAccess(courseId, userId, options = {}) {
      const includeUnpublished = Boolean(options.includeUnpublished)
      if (includeUnpublished) {
        const row = await db.get<{ id: number } | undefined>(
          `SELECT tc.id
           FROM training_courses tc
           WHERE tc.id = ? AND ${buildVisibilityPredicate(true)}`,
          [courseId]
        )
        return Boolean(row)
      }
      const course = await this.findVisibleForUser(courseId, userId, options)
      return Boolean(course && (course.access_status ?? 'active') === 'active')
    },

    async update(id, input) {
      const sets: string[] = []
      const params: unknown[] = []

      if (input.title !== undefined) {
        sets.push('title = ?')
        params.push(input.title)
      }
      if (input.description !== undefined) {
        sets.push('description = ?')
        params.push(input.description)
      }
      if (input.category !== undefined) {
        sets.push('category = ?')
        params.push(input.category)
      }
      if (input.estimatedMinutes !== undefined) {
        sets.push('estimated_minutes = ?')
        params.push(input.estimatedMinutes)
      }
      if (input.isMandatory !== undefined) {
        sets.push('is_mandatory = ?')
        params.push(input.isMandatory ? 1 : 0)
      }
      if (input.isPublished !== undefined) {
        sets.push('is_published = ?')
        params.push(input.isPublished ? 1 : 0)
      }
      if (input.visibility !== undefined) {
        sets.push('visibility = ?')
        params.push(input.visibility)
      }
      if (input.startsAt !== undefined) {
        sets.push('starts_at = ?')
        params.push(input.startsAt)
      }
      if (input.expiresAt !== undefined) {
        sets.push('expires_at = ?')
        params.push(input.expiresAt)
      }

      sets.push('updated_at = ?')
      params.push(input.updatedAt)
      params.push(id)

      const res = await db.run(
        `UPDATE training_courses SET ${sets.join(', ')} WHERE id = ?`,
        params
      )
      return Number(res.changes ?? 0) > 0
    },

    async replaceAssignedUsers(courseId, userIds, assignedAtIso, assignments) {
      await db.run('DELETE FROM training_course_access WHERE course_id = ?', [courseId])
      const uniqueIds = Array.from(new Set(userIds.filter((uid) => Number.isInteger(uid) && uid > 0)))
      const windowByUser = new Map<number, { starts_at: string | null; expires_at: string | null }>()
      if (assignments) {
        for (const item of assignments) {
          windowByUser.set(item.user_id, {
            starts_at: item.starts_at ?? null,
            expires_at: item.expires_at ?? null
          })
        }
      }
      for (const userId of uniqueIds) {
        const win = windowByUser.get(userId) ?? { starts_at: null, expires_at: null }
        await db.run(
          `INSERT INTO training_course_access (course_id, user_id, starts_at, expires_at, assigned_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (course_id, user_id) DO NOTHING`,
          [courseId, userId, win.starts_at, win.expires_at, assignedAtIso]
        )
      }
    },

    async getAssignedUserIds(courseId) {
      const rows = await db.all<{ user_id: number }>(
        `SELECT user_id
         FROM training_course_access
         WHERE course_id = ?
         ORDER BY user_id ASC`,
        [courseId]
      )
      return rows.map((row) => Number(row.user_id))
    },

    async getAssignedUserAccess(courseId): Promise<CourseUserAccessInput[]> {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT user_id, starts_at, expires_at
         FROM training_course_access
         WHERE course_id = ?
         ORDER BY user_id ASC`,
        [courseId]
      )
      return rows.map((row) => ({
        user_id: Number(row.user_id),
        starts_at: toIsoOrNull(row.starts_at),
        expires_at: toIsoOrNull(row.expires_at)
      }))
    },

    async deleteById(id) {
      const res = await db.run('DELETE FROM training_courses WHERE id = ?', [id])
      return Number(res.changes ?? 0) > 0
    },

    async getProgress(userId, courseId) {
      const row = await db.get<Record<string, unknown> | undefined>(
        `SELECT id, user_id, course_id, status, completion_percent,
                score_raw, score_min, score_max, score_scaled,
                lesson_location, suspend_data, cmi_data,
                total_time_seconds, started_at, completed_at,
                last_accessed_at, updated_at
         FROM user_training_course_progress
         WHERE user_id = ? AND course_id = ?`,
        [userId, courseId]
      )
      return row ? mapProgressRow(row) : null
    },

    async upsertProgress(input) {
      await db.run(
        `INSERT INTO user_training_course_progress (
           user_id, course_id, status, completion_percent,
           score_raw, score_min, score_max, score_scaled,
           lesson_location, suspend_data, cmi_data,
           total_time_seconds, started_at, completed_at,
           last_accessed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, course_id) DO UPDATE SET
           status = excluded.status,
           completion_percent = excluded.completion_percent,
           score_raw = excluded.score_raw,
           score_min = excluded.score_min,
           score_max = excluded.score_max,
           score_scaled = excluded.score_scaled,
           lesson_location = excluded.lesson_location,
           suspend_data = excluded.suspend_data,
           cmi_data = excluded.cmi_data,
           total_time_seconds = excluded.total_time_seconds,
           started_at = COALESCE(user_training_course_progress.started_at, excluded.started_at),
           completed_at = COALESCE(user_training_course_progress.completed_at, excluded.completed_at),
           last_accessed_at = excluded.last_accessed_at,
           updated_at = excluded.updated_at`,
        [
          input.userId,
          input.courseId,
          input.status,
          input.completionPercent,
          input.scoreRaw,
          input.scoreMin,
          input.scoreMax,
          input.scoreScaled,
          input.lessonLocation,
          input.suspendData,
          input.cmiDataJson,
          input.totalTimeSeconds,
          input.startedAt,
          input.completedAt,
          input.nowIso,
          input.nowIso
        ]
      )
      const saved = await this.getProgress(input.userId, input.courseId)
      if (!saved) {
        throw new Error(`No se pudo recuperar el progreso del curso (${input.courseId}).`)
      }
      return saved
    }
  }
}

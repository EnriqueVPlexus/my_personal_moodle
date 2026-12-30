import type { DatabaseClient } from '../../../persistence/database'
import { MENTOR_PAIRS_SQL, groupMentorPairs } from '../../auth/mentorPairScope'
import { PASSING_PERCENTAGE as DEFAULT_QUIZ_PASS_PERCENTAGE } from '../../content/quizzes'
import { progressPercentage } from '../../progress/rules'
import {
  REPORT_COLUMN_GROUP_LABELS,
  REPORT_PROGRESS_STATUS_LABELS,
  REPORT_REVIEW_STATUS_LABELS,
  REPORT_ROLE_LABELS,
  REPORT_TYPE_DESCRIPTORS,
  getReportColumns,
  getReportDescriptor
} from '../columns'
import {
  DEFAULT_REPORT_INACTIVITY_DAYS,
  REPORT_COLUMN_GROUPS,
  type ReportActorContext,
  type ReportColumnDefinition,
  type ReportFilterOptions,
  type ReportProgressStatus,
  type ReportQueryFilters,
  type ReportResult,
  type ReportRow,
  type ReportSummaryMetric
} from '../types'

const DAY_MS = 24 * 60 * 60 * 1000
const CONNECTION_WINDOW_DAYS = 30

type RawUserRow = {
  id: number
  email: string
  name: string | null
  role: string | null
  can_view_all_roadmaps: number | null
  is_active: number | null
  created_at: string | Date | null
}

type RawRoadmapRow = { id: number; title: string }
type RawModuleRow = {
  id: number
  roadmap_id: number
  position: number | null
  title: string
  quiz_pass_percentage: number | null
}
type RawLessonRow = { id: number; module_id: number; title: string }
type RawGroupRow = {
  id: number
  name: string
  scope: string | null
  created_by_user_id: number | null
  created_at: string | Date | null
}
type RawCourseRow = {
  id: number
  title: string
  category: string | null
  scorm_version: string
  is_mandatory: number | null
  is_published: number | null
  visibility: string | null
}
type RawRoadmapProgressRow = {
  user_id: number
  roadmap_id: number
  current_module_id: number | null
  current_lesson_id: number | null
  started_at: string | Date | null
  last_activity_at: string | Date | null
  completed_at: string | Date | null
  completed_lessons_count: number | null
  time_spent_seconds: number | null
}
type RawLessonProgressRow = {
  user_id: number
  lesson_id: number
  started_at: string | Date | null
  last_activity_at: string | Date | null
  completed_at: string | Date | null
  time_spent_seconds: number | null
}
type RawQuizAttemptRow = {
  id: number
  user_id: number
  roadmap_id: number | null
  module_id: number | null
  score: number | null
  max_score: number | null
  submitted_at: string | Date | null
}
type RawEvidenceRow = {
  id: number
  user_id: number
  module_id: number
  evidence_type: string
  url: string | null
  review_status: string | null
  admin_comment: string | null
  reviewed_by_user_id: number | null
  reviewed_at: string | Date | null
  created_at: string | Date | null
  updated_at: string | Date | null
}
type RawCourseProgressRow = {
  user_id: number
  course_id: number
  status: string | null
  completion_percent: number | null
  score_raw: number | null
  score_max: number | null
  total_time_seconds: number | null
  started_at: string | Date | null
  completed_at: string | Date | null
  last_accessed_at: string | Date | null
}
type RawConnectionSessionRow = {
  user_id: number
  started_at: string | Date | null
  last_seen_at: string | Date | null
  duration_seconds: number | null
}

type ActorScopeResolved = {
  isAdmin: boolean
  allowedGroupIds: Set<number>
  allowedStudentIds: Set<number>
  allowedPairs: Record<number, Set<number>>
  allowedRoadmapIds: Set<number>
  allowedCourseIds: Set<number>
}

type Snapshot = {
  users: RawUserRow[]
  usersById: Map<number, RawUserRow>
  roadmaps: RawRoadmapRow[]
  roadmapsById: Map<number, RawRoadmapRow>
  modules: RawModuleRow[]
  modulesById: Map<number, RawModuleRow>
  modulesByRoadmap: Map<number, RawModuleRow[]>
  lessons: RawLessonRow[]
  lessonsById: Map<number, RawLessonRow>
  lessonsByModule: Map<number, RawLessonRow[]>
  lessonCountByRoadmap: Map<number, number>
  groups: RawGroupRow[]
  groupsById: Map<number, RawGroupRow>
  groupMembersByGroup: Map<number, Set<number>>
  groupIdsByUser: Map<number, Set<number>>
  groupMentorsByGroup: Map<number, Set<number>>
  groupRoadmapsByGroup: Map<number, Set<number>>
  groupCoursesByGroup: Map<number, Set<number>>
  directRoadmapAccessByUser: Map<number, Set<number>>
  directCourseAccessByUser: Map<number, Set<number>>
  mentorIdsByStudent: Map<number, Set<number>>
  courses: RawCourseRow[]
  coursesById: Map<number, RawCourseRow>
  roadmapProgressByPair: Map<string, RawRoadmapProgressRow>
  roadmapProgressByUser: Map<number, RawRoadmapProgressRow[]>
  lessonProgressByUserModule: Map<string, RawLessonProgressRow[]>
  lessonProgressByUser: Map<number, RawLessonProgressRow[]>
  quizAttempts: RawQuizAttemptRow[]
  evidenceRows: RawEvidenceRow[]
  courseProgressByPair: Map<string, RawCourseProgressRow>
  courseProgressByUser: Map<number, RawCourseProgressRow[]>
  connectionByUser: Map<number, { seconds30d: number; lastConnectedAt: string | null }>
}

type TaggedRow = {
  data: ReportRow
  userId?: number
  roadmapIds: number[]
  courseIds: number[]
  groupIds: number[]
  mentorIds: number[]
  status?: ReportProgressStatus
  role?: string
  isActive?: boolean
  progressPercent?: number | null
  dateRef?: string | null
  searchText: string
}

function toIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  return String(value)
}

function parseMs(value: string | null | undefined): number | null {
  if (!value) return null
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : null
}

function toLocalDateKey(value: string | null | undefined): string | null {
  if (!value) return null
  const ms = parseMs(value)
  if (ms === null) return null
  const date = new Date(ms)
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function daysBetween(fromIso: string | null | undefined, now: Date): number | null {
  const fromMs = parseMs(fromIso)
  if (fromMs === null) return null
  const diff = now.getTime() - fromMs
  return Math.max(0, Math.floor(diff / DAY_MS))
}

function maxIso(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  const aMs = parseMs(a)
  const bMs = parseMs(b)
  if (aMs === null) return b
  if (bMs === null) return a
  return bMs > aMs ? b : a
}

function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function userLabel(user: RawUserRow | undefined): string {
  if (!user) return 'Desconocido'
  return user.name?.trim() || user.email
}

function roundOne(value: number): number {
  return Math.round(value * 10) / 10
}

function avg(values: number[]): number {
  if (values.length === 0) return 0
  return Math.round(values.reduce((acc, v) => acc + v, 0) / values.length)
}

function pairKey(userId: number, targetId: number): string {
  return `${userId}:${targetId}`
}

function addToSetMap<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
  let set = map.get(key)
  if (!set) {
    set = new Set<V>()
    map.set(key, set)
  }
  set.add(value)
}

function addToArrayMap<K, V>(map: Map<K, V[]>, key: K, value: V) {
  let list = map.get(key)
  if (!list) {
    list = []
    map.set(key, list)
  }
  list.push(value)
}

function hasAnyOverlap(set: Set<number> | number[], wanted: Set<number>): boolean {
  for (const id of set) {
    if (wanted.has(id)) return true
  }
  return false
}

function sanitizeAppliedFilters(filters: ReportQueryFilters): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (filters.roadmapIds?.length) out.roadmapIds = filters.roadmapIds
  if (filters.courseIds?.length) out.courseIds = filters.courseIds
  if (filters.groupIds?.length) out.groupIds = filters.groupIds
  if (filters.userIds?.length) out.userIds = filters.userIds
  if (filters.mentorIds?.length) out.mentorIds = filters.mentorIds
  if (filters.statuses?.length) out.statuses = filters.statuses
  if (filters.roles?.length) out.roles = filters.roles
  if (filters.accountStatus && filters.accountStatus !== 'all') out.accountStatus = filters.accountStatus
  if (filters.mandatoryOnly) out.mandatoryOnly = true
  if (filters.evaluationKind && filters.evaluationKind !== 'all') out.evaluationKind = filters.evaluationKind
  if (filters.inactivityDays && filters.inactivityDays !== DEFAULT_REPORT_INACTIVITY_DAYS) {
    out.inactivityDays = filters.inactivityDays
  }
  if (typeof filters.minProgress === 'number') out.minProgress = filters.minProgress
  if (typeof filters.maxProgress === 'number') out.maxProgress = filters.maxProgress
  if (filters.dateFrom) out.dateFrom = filters.dateFrom
  if (filters.dateTo) out.dateTo = filters.dateTo
  if (filters.search?.trim()) out.search = filters.search.trim()
  return out
}

function mapCourseStatus(raw: string | null | undefined): ReportProgressStatus {
  if (raw === 'passed') return 'passed'
  if (raw === 'failed') return 'failed'
  if (raw === 'completed') return 'completed'
  if (raw === 'incomplete') return 'in_progress'
  return 'not_started'
}

function resolveRoadmapOrigin(
  user: RawUserRow,
  roadmapId: number,
  snapshot: Snapshot
): { hasAccess: boolean; label: string } {
  const directSet = snapshot.directRoadmapAccessByUser.get(Number(user.id))
  const direct = Boolean(directSet?.has(roadmapId))
  const groupNames: string[] = []
  const userGroups = snapshot.groupIdsByUser.get(Number(user.id))
  if (userGroups) {
    for (const groupId of userGroups) {
      if (snapshot.groupRoadmapsByGroup.get(groupId)?.has(roadmapId)) {
        const group = snapshot.groupsById.get(groupId)
        if (group) groupNames.push(group.name)
      }
    }
  }
  const hasAllAccess = (user.role || 'user') === 'user' && Number(user.can_view_all_roadmaps ?? 0) === 1

  const origins: string[] = []
  if (direct) origins.push('Directo')
  if (groupNames.length > 0) origins.push(`Grupo: ${groupNames.join(', ')}`)
  if (origins.length === 0 && hasAllAccess) origins.push('Acceso total')
  if (origins.length === 0) return { hasAccess: false, label: 'Sin acceso actual' }
  return { hasAccess: true, label: origins.join(' · ') }
}

function resolveCourseOrigin(
  userId: number,
  course: RawCourseRow,
  snapshot: Snapshot
): { hasAccess: boolean; label: string } {
  const courseId = Number(course.id)
  const direct = Boolean(snapshot.directCourseAccessByUser.get(userId)?.has(courseId))
  const groupNames: string[] = []
  const userGroups = snapshot.groupIdsByUser.get(userId)
  if (userGroups) {
    for (const groupId of userGroups) {
      if (snapshot.groupCoursesByGroup.get(groupId)?.has(courseId)) {
        const group = snapshot.groupsById.get(groupId)
        if (group) groupNames.push(group.name)
      }
    }
  }
  const isAll = (course.visibility ?? 'all') === 'all'
  const origins: string[] = []
  if (direct) origins.push('Directo')
  if (groupNames.length > 0) origins.push(`Grupo: ${groupNames.join(', ')}`)
  if (origins.length === 0 && isAll) origins.push('Todos los usuarios')
  if (origins.length === 0) return { hasAccess: false, label: 'Sin acceso actual' }
  return { hasAccess: true, label: origins.join(' · ') }
}

function formatMentorsForUser(userId: number, snapshot: Snapshot): { ids: number[]; text: string } {
  const set = snapshot.mentorIdsByStudent.get(userId)
  if (!set || set.size === 0) return { ids: [], text: '' }
  const ids = Array.from(set).sort((a, b) => a - b)
  const text = ids.map(id => userLabel(snapshot.usersById.get(id))).join(', ')
  return { ids, text }
}

function formatGroupsForUser(userId: number, snapshot: Snapshot): { ids: number[]; text: string } {
  const set = snapshot.groupIdsByUser.get(userId)
  if (!set || set.size === 0) return { ids: [], text: '' }
  const ids = Array.from(set).sort((a, b) => a - b)
  const text = ids
    .map(id => snapshot.groupsById.get(id)?.name)
    .filter((name): name is string => Boolean(name))
    .join(', ')
  return { ids, text }
}

function pairAllowed(scope: ActorScopeResolved, studentId: number, roadmapId: number): boolean {
  if (scope.isAdmin) return true
  return Boolean(scope.allowedPairs[studentId]?.has(roadmapId))
}

function projectRows(rows: ReportRow[], columns: ReportColumnDefinition[]): ReportRow[] {
  const keys = columns.map(col => col.key)
  return rows.map(row => {
    const projected: ReportRow = {}
    for (const key of keys) {
      projected[key] = row[key] ?? null
    }
    return projected
  })
}

export function createReportRepository(db: DatabaseClient) {
  async function loadSnapshot(now: Date): Promise<Snapshot> {
    const [
      usersRaw,
      roadmapsRaw,
      modulesRaw,
      lessonsRaw,
      groupsRaw,
      groupMembersRaw,
      groupMentorsRaw,
      groupRoadmapsRaw,
      groupCoursesRaw,
      directRoadmapAccessRaw,
      directCourseAccessRaw,
      mentorStudentsRaw,
      coursesRaw,
      roadmapProgressRaw,
      lessonProgressRaw,
      quizAttemptsRaw,
      evidenceRaw,
      courseProgressRaw,
      connectionSessionsRaw
    ] = await Promise.all([
      db.all<RawUserRow>(
        'SELECT id, email, name, role, can_view_all_roadmaps, is_active, created_at FROM users ORDER BY id ASC'
      ),
      db.all<RawRoadmapRow>('SELECT id, title FROM roadmaps ORDER BY id ASC'),
      db.all<RawModuleRow>(
        'SELECT id, roadmap_id, position, title, quiz_pass_percentage FROM modules ORDER BY roadmap_id ASC, position ASC, id ASC'
      ),
      db.all<RawLessonRow>('SELECT id, module_id, title FROM lessons ORDER BY module_id ASC, id ASC'),
      db.all<RawGroupRow>(
        'SELECT id, name, scope, created_by_user_id, created_at FROM user_groups ORDER BY name ASC, id ASC'
      ),
      db.all<{ group_id: number; user_id: number }>('SELECT group_id, user_id FROM user_group_members'),
      db.all<{ group_id: number; mentor_user_id: number }>('SELECT group_id, mentor_user_id FROM user_group_mentors'),
      db.all<{ group_id: number; roadmap_id: number }>('SELECT group_id, roadmap_id FROM user_group_roadmaps'),
      db.all<{ group_id: number; course_id: number }>('SELECT group_id, course_id FROM user_group_courses'),
      db.all<{ user_id: number; roadmap_id: number }>('SELECT user_id, roadmap_id FROM user_roadmap_access'),
      db.all<{ course_id: number; user_id: number }>('SELECT course_id, user_id FROM training_course_access'),
      db.all<{ mentor_user_id: number; student_user_id: number }>('SELECT mentor_user_id, student_user_id FROM mentor_students'),
      db.all<RawCourseRow>(
        'SELECT id, title, category, scorm_version, is_mandatory, is_published, visibility FROM training_courses ORDER BY id ASC'
      ),
      db.all<RawRoadmapProgressRow>(
        `SELECT user_id, roadmap_id, current_module_id, current_lesson_id, started_at, last_activity_at, completed_at, completed_lessons_count, time_spent_seconds
         FROM user_roadmap_progress`
      ),
      db.all<RawLessonProgressRow>(
        `SELECT user_id, lesson_id, started_at, last_activity_at, completed_at, time_spent_seconds
         FROM user_lesson_progress`
      ),
      db.all<RawQuizAttemptRow>(
        `SELECT id, user_id, roadmap_id, module_id, score, max_score, submitted_at
         FROM user_quiz_attempts
         ORDER BY submitted_at DESC, id DESC`
      ),
      db.all<RawEvidenceRow>(
        `SELECT id, user_id, module_id, evidence_type, url, review_status, admin_comment, reviewed_by_user_id, reviewed_at, created_at, updated_at
         FROM user_module_evidences
         ORDER BY updated_at DESC, id DESC`
      ),
      db.all<RawCourseProgressRow>(
        `SELECT user_id, course_id, status, completion_percent, score_raw, score_max, total_time_seconds, started_at, completed_at, last_accessed_at
         FROM user_training_course_progress`
      ),
      db.all<RawConnectionSessionRow>(
        'SELECT user_id, started_at, last_seen_at, duration_seconds FROM user_connection_sessions'
      )
    ])

    const users = usersRaw.map(row => ({ ...row, id: Number(row.id) }))
    const usersById = new Map(users.map(u => [u.id, u]))
    const roadmaps = roadmapsRaw.map(row => ({ ...row, id: Number(row.id) }))
    const roadmapsById = new Map(roadmaps.map(r => [r.id, r]))
    const modules = modulesRaw.map(row => ({
      ...row,
      id: Number(row.id),
      roadmap_id: Number(row.roadmap_id),
      position: row.position === null ? null : Number(row.position),
      quiz_pass_percentage: row.quiz_pass_percentage === null ? null : Number(row.quiz_pass_percentage)
    }))
    const modulesById = new Map(modules.map(m => [m.id, m]))
    const modulesByRoadmap = new Map<number, RawModuleRow[]>()
    for (const mod of modules) addToArrayMap(modulesByRoadmap, mod.roadmap_id, mod)

    const lessons = lessonsRaw.map(row => ({ ...row, id: Number(row.id), module_id: Number(row.module_id) }))
    const lessonsById = new Map(lessons.map(l => [l.id, l]))
    const lessonsByModule = new Map<number, RawLessonRow[]>()
    const lessonCountByRoadmap = new Map<number, number>()
    for (const lesson of lessons) {
      addToArrayMap(lessonsByModule, lesson.module_id, lesson)
      const mod = modulesById.get(lesson.module_id)
      if (mod) {
        lessonCountByRoadmap.set(mod.roadmap_id, (lessonCountByRoadmap.get(mod.roadmap_id) ?? 0) + 1)
      }
    }

    const groups = groupsRaw.map(row => ({
      ...row,
      id: Number(row.id),
      created_by_user_id: row.created_by_user_id === null ? null : Number(row.created_by_user_id)
    }))
    const groupsById = new Map(groups.map(g => [g.id, g]))

    const groupMembersByGroup = new Map<number, Set<number>>()
    const groupIdsByUser = new Map<number, Set<number>>()
    for (const row of groupMembersRaw) {
      const gId = Number(row.group_id)
      const uId = Number(row.user_id)
      addToSetMap(groupMembersByGroup, gId, uId)
      addToSetMap(groupIdsByUser, uId, gId)
    }

    const groupMentorsByGroup = new Map<number, Set<number>>()
    for (const row of groupMentorsRaw) {
      addToSetMap(groupMentorsByGroup, Number(row.group_id), Number(row.mentor_user_id))
    }

    const groupRoadmapsByGroup = new Map<number, Set<number>>()
    for (const row of groupRoadmapsRaw) {
      addToSetMap(groupRoadmapsByGroup, Number(row.group_id), Number(row.roadmap_id))
    }

    const groupCoursesByGroup = new Map<number, Set<number>>()
    for (const row of groupCoursesRaw) {
      addToSetMap(groupCoursesByGroup, Number(row.group_id), Number(row.course_id))
    }

    const directRoadmapAccessByUser = new Map<number, Set<number>>()
    for (const row of directRoadmapAccessRaw) {
      addToSetMap(directRoadmapAccessByUser, Number(row.user_id), Number(row.roadmap_id))
    }

    const directCourseAccessByUser = new Map<number, Set<number>>()
    for (const row of directCourseAccessRaw) {
      addToSetMap(directCourseAccessByUser, Number(row.user_id), Number(row.course_id))
    }

    const mentorIdsByStudent = new Map<number, Set<number>>()
    for (const row of mentorStudentsRaw) {
      addToSetMap(mentorIdsByStudent, Number(row.student_user_id), Number(row.mentor_user_id))
    }
    for (const [groupId, memberIds] of groupMembersByGroup.entries()) {
      const mentorIds = groupMentorsByGroup.get(groupId)
      if (!mentorIds) continue
      for (const studentId of memberIds) {
        for (const mentorId of mentorIds) {
          if (mentorId !== studentId) addToSetMap(mentorIdsByStudent, studentId, mentorId)
        }
      }
    }

    const courses = coursesRaw.map(row => ({
      ...row,
      id: Number(row.id),
      is_mandatory: Number(row.is_mandatory ?? 0),
      is_published: Number(row.is_published ?? 0)
    }))
    const coursesById = new Map(courses.map(c => [c.id, c]))

    const roadmapProgressByPair = new Map<string, RawRoadmapProgressRow>()
    const roadmapProgressByUser = new Map<number, RawRoadmapProgressRow[]>()
    for (const row of roadmapProgressRaw) {
      const normalized: RawRoadmapProgressRow = {
        ...row,
        user_id: Number(row.user_id),
        roadmap_id: Number(row.roadmap_id),
        current_module_id: row.current_module_id === null ? null : Number(row.current_module_id),
        current_lesson_id: row.current_lesson_id === null ? null : Number(row.current_lesson_id),
        completed_lessons_count: Number(row.completed_lessons_count ?? 0),
        time_spent_seconds: Number(row.time_spent_seconds ?? 0)
      }
      roadmapProgressByPair.set(pairKey(normalized.user_id, normalized.roadmap_id), normalized)
      addToArrayMap(roadmapProgressByUser, normalized.user_id, normalized)
    }

    const lessonProgressByUserModule = new Map<string, RawLessonProgressRow[]>()
    const lessonProgressByUser = new Map<number, RawLessonProgressRow[]>()
    for (const row of lessonProgressRaw) {
      const normalized: RawLessonProgressRow = {
        ...row,
        user_id: Number(row.user_id),
        lesson_id: Number(row.lesson_id),
        time_spent_seconds: Number(row.time_spent_seconds ?? 0)
      }
      addToArrayMap(lessonProgressByUser, normalized.user_id, normalized)
      const lesson = lessonsById.get(normalized.lesson_id)
      if (lesson) {
        addToArrayMap(lessonProgressByUserModule, pairKey(normalized.user_id, lesson.module_id), normalized)
      }
    }

    const quizAttempts = quizAttemptsRaw.map(row => ({
      ...row,
      id: Number(row.id),
      user_id: Number(row.user_id),
      roadmap_id: row.roadmap_id === null ? null : Number(row.roadmap_id),
      module_id: row.module_id === null ? null : Number(row.module_id),
      score: row.score === null ? null : Number(row.score),
      max_score: row.max_score === null ? null : Number(row.max_score)
    }))

    const evidenceRows = evidenceRaw.map(row => ({
      ...row,
      id: Number(row.id),
      user_id: Number(row.user_id),
      module_id: Number(row.module_id),
      reviewed_by_user_id: row.reviewed_by_user_id === null ? null : Number(row.reviewed_by_user_id)
    }))

    const courseProgressByPair = new Map<string, RawCourseProgressRow>()
    const courseProgressByUser = new Map<number, RawCourseProgressRow[]>()
    for (const row of courseProgressRaw) {
      const normalized: RawCourseProgressRow = {
        ...row,
        user_id: Number(row.user_id),
        course_id: Number(row.course_id),
        completion_percent: Number(row.completion_percent ?? 0),
        score_raw: row.score_raw === null ? null : Number(row.score_raw),
        score_max: row.score_max === null ? null : Number(row.score_max),
        total_time_seconds: Number(row.total_time_seconds ?? 0)
      }
      courseProgressByPair.set(pairKey(normalized.user_id, normalized.course_id), normalized)
      addToArrayMap(courseProgressByUser, normalized.user_id, normalized)
    }

    const cutoff30dMs = now.getTime() - CONNECTION_WINDOW_DAYS * DAY_MS
    const connectionByUser = new Map<number, { seconds30d: number; lastConnectedAt: string | null }>()
    for (const row of connectionSessionsRaw) {
      const userId = Number(row.user_id)
      const startedAt = toIso(row.started_at)
      const lastSeenAt = toIso(row.last_seen_at)
      const duration = Math.max(0, Number(row.duration_seconds ?? 0))
      const startedMs = parseMs(startedAt)
      const lastSeenMs = parseMs(lastSeenAt)

      const existing = connectionByUser.get(userId) ?? { seconds30d: 0, lastConnectedAt: null }
      const inWindow =
        (startedMs !== null && startedMs >= cutoff30dMs) ||
        (lastSeenMs !== null && lastSeenMs >= cutoff30dMs)
      if (inWindow) existing.seconds30d += duration
      existing.lastConnectedAt = maxIso(existing.lastConnectedAt, lastSeenAt ?? startedAt)
      connectionByUser.set(userId, existing)
    }

    return {
      users,
      usersById,
      roadmaps,
      roadmapsById,
      modules,
      modulesById,
      modulesByRoadmap,
      lessons,
      lessonsById,
      lessonsByModule,
      lessonCountByRoadmap,
      groups,
      groupsById,
      groupMembersByGroup,
      groupIdsByUser,
      groupMentorsByGroup,
      groupRoadmapsByGroup,
      groupCoursesByGroup,
      directRoadmapAccessByUser,
      directCourseAccessByUser,
      mentorIdsByStudent,
      courses,
      coursesById,
      roadmapProgressByPair,
      roadmapProgressByUser,
      lessonProgressByUserModule,
      lessonProgressByUser,
      quizAttempts,
      evidenceRows,
      courseProgressByPair,
      courseProgressByUser,
      connectionByUser
    }
  }

  async function resolveActorScope(actor: ReportActorContext, snapshot: Snapshot): Promise<ActorScopeResolved> {
    if (actor.role === 'admin') {
      return {
        isAdmin: true,
        allowedGroupIds: new Set(snapshot.groups.map(g => g.id)),
        allowedStudentIds: new Set(snapshot.users.map(u => u.id)),
        allowedPairs: {},
        allowedRoadmapIds: new Set(snapshot.roadmaps.map(r => r.id)),
        allowedCourseIds: new Set(snapshot.courses.map(c => c.id))
      }
    }

    let roadmapIdsByStudent: Record<number, number[]>
    let pairRoadmapIds: number[]
    let baseStudentIds: number[]

    if (actor.mentorScope) {
      roadmapIdsByStudent = actor.mentorScope.roadmapIdsByStudent
      pairRoadmapIds = actor.mentorScope.pairRoadmapIds
      baseStudentIds = actor.mentorScope.studentIds
    } else {
      const pairs = await db.all<{ student_user_id: number; roadmap_id: number }>(
        MENTOR_PAIRS_SQL,
        [actor.userId, actor.userId, actor.userId]
      )
      const grouped = groupMentorPairs(
        pairs.map(p => ({ student_user_id: Number(p.student_user_id), roadmap_id: Number(p.roadmap_id) }))
      )
      roadmapIdsByStudent = grouped.roadmapIdsByStudent
      pairRoadmapIds = grouped.pairRoadmapIds
      const directStudents = await db.all<{ student_user_id: number }>(
        'SELECT student_user_id FROM mentor_students WHERE mentor_user_id = ?',
        [actor.userId]
      )
      baseStudentIds = Array.from(new Set([
        ...directStudents.map(r => Number(r.student_user_id)),
        ...Object.keys(roadmapIdsByStudent).map(Number)
      ]))
    }

    const allowedGroupIds = new Set<number>()
    for (const group of snapshot.groups) {
      if (
        snapshot.groupMentorsByGroup.get(group.id)?.has(actor.userId) ||
        group.created_by_user_id === actor.userId
      ) {
        allowedGroupIds.add(group.id)
      }
    }

    const allowedStudentIds = new Set<number>()
    for (const studentId of baseStudentIds) {
      if (studentId !== actor.userId) allowedStudentIds.add(studentId)
    }
    for (const groupId of allowedGroupIds) {
      for (const memberId of snapshot.groupMembersByGroup.get(groupId) ?? []) {
        if (memberId !== actor.userId) allowedStudentIds.add(memberId)
      }
    }

    const allowedPairs: Record<number, Set<number>> = {}
    for (const [studentKey, rIds] of Object.entries(roadmapIdsByStudent)) {
      const sId = Number(studentKey)
      if (sId === actor.userId) continue
      allowedPairs[sId] = new Set(rIds.map(Number))
    }

    const allowedRoadmapIds = new Set<number>(pairRoadmapIds.map(Number))
    const allowedCourseIds = new Set<number>()
    for (const course of snapshot.courses) {
      if (Number(course.is_published ?? 0) !== 1) continue
      if ((course.visibility ?? 'all') === 'all') {
        allowedCourseIds.add(course.id)
        continue
      }
      for (const groupId of allowedGroupIds) {
        if (snapshot.groupCoursesByGroup.get(groupId)?.has(course.id)) {
          allowedCourseIds.add(course.id)
          break
        }
      }
    }

    return {
      isAdmin: false,
      allowedGroupIds,
      allowedStudentIds,
      allowedPairs,
      allowedRoadmapIds,
      allowedCourseIds
    }
  }

  function applyCommonFilters(rows: TaggedRow[], filters: ReportQueryFilters): TaggedRow[] {
    const roadmapSet = filters.roadmapIds?.length ? new Set(filters.roadmapIds) : null
    const courseSet = filters.courseIds?.length ? new Set(filters.courseIds) : null
    const groupSet = filters.groupIds?.length ? new Set(filters.groupIds) : null
    const userSet = filters.userIds?.length ? new Set(filters.userIds) : null
    const mentorSet = filters.mentorIds?.length ? new Set(filters.mentorIds) : null
    const statusSet = filters.statuses?.length ? new Set(filters.statuses) : null
    const roleSet = filters.roles?.length ? new Set(filters.roles) : null
    const accountStatus = filters.accountStatus ?? 'all'
    const normalizedQuery = filters.search ? normalizeSearch(filters.search) : ''

    return rows.filter(row => {
      if (roadmapSet && !hasAnyOverlap(row.roadmapIds, roadmapSet)) return false
      if (courseSet && !hasAnyOverlap(row.courseIds, courseSet)) return false
      if (groupSet && !hasAnyOverlap(row.groupIds, groupSet)) return false
      if (userSet && (row.userId === undefined || !userSet.has(row.userId))) return false
      if (mentorSet && !hasAnyOverlap(row.mentorIds, mentorSet)) return false
      if (statusSet && (!row.status || !statusSet.has(row.status))) return false
      if (roleSet && (!row.role || !roleSet.has(row.role as 'admin' | 'mentor' | 'user'))) return false
      if (accountStatus === 'active' && row.isActive === false) return false
      if (accountStatus === 'inactive' && row.isActive === true) return false
      if (typeof filters.minProgress === 'number') {
        if (row.progressPercent === null || row.progressPercent === undefined || row.progressPercent < filters.minProgress) {
          return false
        }
      }
      if (typeof filters.maxProgress === 'number') {
        if (row.progressPercent === null || row.progressPercent === undefined || row.progressPercent > filters.maxProgress) {
          return false
        }
      }
      if (filters.dateFrom || filters.dateTo) {
        const key = toLocalDateKey(row.dateRef)
        if (!key) return false
        if (filters.dateFrom && key < filters.dateFrom) return false
        if (filters.dateTo && key > filters.dateTo) return false
      }
      if (normalizedQuery && !row.searchText.includes(normalizedQuery)) return false
      return true
    })
  }

  function buildRoadmapProgressRows(
    snapshot: Snapshot,
    scope: ActorScopeResolved,
    filters: ReportQueryFilters,
    inactivityThreshold: number,
    now: Date
  ): TaggedRow[] {
    const quizzesByPair = new Map<string, number[]>()
    for (const q of snapshot.quizAttempts) {
      const roadmapId = q.roadmap_id ?? (q.module_id ? snapshot.modulesById.get(q.module_id)?.roadmap_id : null)
      if (!roadmapId) continue
      const max = q.max_score ?? 0
      const pct = max > 0 && q.score !== null ? Math.round((q.score / max) * 100) : 0
      addToArrayMap(quizzesByPair, pairKey(q.user_id, roadmapId), pct)
    }

    const evidencesByPair = new Map<string, { approved: number; pending: number; changes: number; total: number }>()
    for (const ev of snapshot.evidenceRows) {
      const mod = snapshot.modulesById.get(ev.module_id)
      if (!mod) continue
      const key = pairKey(ev.user_id, mod.roadmap_id)
      const stats = evidencesByPair.get(key) ?? { approved: 0, pending: 0, changes: 0, total: 0 }
      stats.total += 1
      if (ev.review_status === 'aprobado') stats.approved += 1
      else if (ev.review_status === 'requiere_cambios') stats.changes += 1
      else stats.pending += 1
      evidencesByPair.set(key, stats)
    }

    const rows: TaggedRow[] = []

    for (const user of snapshot.users) {
      if (!scope.isAdmin && !scope.allowedStudentIds.has(user.id)) continue
      const role = user.role || 'user'
      if (scope.isAdmin && !filters.roles?.length && role === 'admin') continue
      const isActive = Number(user.is_active ?? 1) === 1
      const groups = formatGroupsForUser(user.id, snapshot)
      const mentors = formatMentorsForUser(user.id, snapshot)

      for (const roadmap of snapshot.roadmaps) {
        if (!pairAllowed(scope, user.id, roadmap.id)) continue
        const origin = resolveRoadmapOrigin(user, roadmap.id, snapshot)
        const progress = snapshot.roadmapProgressByPair.get(pairKey(user.id, roadmap.id))
        if (!origin.hasAccess && !progress) continue

        const totalLessons = snapshot.lessonCountByRoadmap.get(roadmap.id) ?? 0
        const completedLessons = Number(progress?.completed_lessons_count ?? 0)
        const startedAt = toIso(progress?.started_at)
        const lastActivityAt = toIso(progress?.last_activity_at)
        const completedAt = toIso(progress?.completed_at)
        const timeSpentSeconds = Number(progress?.time_spent_seconds ?? 0)
        const inactivityDays = daysBetween(lastActivityAt ?? startedAt, now)

        const rawPercent = totalLessons > 0
          ? progressPercentage(completedLessons, totalLessons)
          : (completedAt ? 100 : 0)

        let status: ReportProgressStatus
        if (completedAt || (totalLessons > 0 && completedLessons >= totalLessons)) {
          status = 'completed'
        } else if (completedLessons > 0 || progress?.current_module_id || (progress && timeSpentSeconds > 0)) {
          status = inactivityDays !== null && inactivityDays >= inactivityThreshold ? 'inactive' : 'in_progress'
        } else {
          status = 'not_started'
        }

        const percent = status === 'completed' ? 100 : rawPercent
        const currentModule = progress?.current_module_id ? snapshot.modulesById.get(progress.current_module_id)?.title ?? null : null
        const currentLesson = progress?.current_lesson_id ? snapshot.lessonsById.get(progress.current_lesson_id)?.title ?? null : null

        const qList = quizzesByPair.get(pairKey(user.id, roadmap.id)) ?? []
        const evStats = evidencesByPair.get(pairKey(user.id, roadmap.id)) ?? { approved: 0, pending: 0, changes: 0, total: 0 }

        const data: ReportRow = {
          user_name: userLabel(user),
          user_email: user.email,
          user_role: REPORT_ROLE_LABELS[role] ?? role,
          account_status: isActive ? 'Activa' : 'Desactivada',
          roadmap_title: roadmap.title,
          groups: groups.text || 'Sin grupo',
          mentors: mentors.text || 'Sin mentor',
          access_origin: origin.label,
          status_label: REPORT_PROGRESS_STATUS_LABELS[status],
          progress_percent: percent,
          completed_lessons: completedLessons,
          total_lessons: totalLessons,
          current_module: currentModule,
          current_lesson: currentLesson,
          time_spent_minutes: roundOne(timeSpentSeconds / 60),
          started_at: startedAt,
          last_activity_at: lastActivityAt,
          completed_at: completedAt,
          inactivity_days: inactivityDays,
          quiz_attempts_count: qList.length,
          quiz_avg_percent: qList.length > 0 ? avg(qList) : null,
          evidences_approved: evStats.approved,
          evidences_pending: evStats.pending,
          evidences_changes_requested: evStats.changes,
          evidences_total: evStats.total
        }

        rows.push({
          data,
          userId: user.id,
          roadmapIds: [roadmap.id],
          courseIds: [],
          groupIds: groups.ids,
          mentorIds: mentors.ids,
          status,
          role,
          isActive,
          progressPercent: percent,
          dateRef: completedAt ?? lastActivityAt ?? startedAt,
          searchText: normalizeSearch([
            userLabel(user),
            user.email,
            roadmap.title,
            groups.text,
            mentors.text,
            REPORT_PROGRESS_STATUS_LABELS[status],
            origin.label
          ].join(' '))
        })
      }
    }

    return rows.sort((a, b) => {
      const rCmp = String(a.data.roadmap_title ?? '').localeCompare(String(b.data.roadmap_title ?? ''), 'es')
      if (rCmp !== 0) return rCmp
      return String(a.data.user_name ?? '').localeCompare(String(b.data.user_name ?? ''), 'es')
    })
  }

  function buildUserSummaryRows(
    snapshot: Snapshot,
    scope: ActorScopeResolved,
    filters: ReportQueryFilters,
    inactivityThreshold: number,
    now: Date
  ): TaggedRow[] {
    const roadmapRows = buildRoadmapProgressRows(snapshot, scope, filters, inactivityThreshold, now)
    const courseRows = buildCourseComplianceRows(snapshot, scope)

    const rmByUser = new Map<number, TaggedRow[]>()
    for (const row of roadmapRows) {
      if (row.userId !== undefined) addToArrayMap(rmByUser, row.userId, row)
    }
    const cByUser = new Map<number, TaggedRow[]>()
    for (const row of courseRows) {
      if (row.userId !== undefined) addToArrayMap(cByUser, row.userId, row)
    }

    const quizPctByUser = new Map<number, number[]>()
    for (const q of snapshot.quizAttempts) {
      const roadmapId = q.roadmap_id ?? (q.module_id ? snapshot.modulesById.get(q.module_id)?.roadmap_id : null)
      if (roadmapId && !pairAllowed(scope, q.user_id, roadmapId)) continue
      const max = q.max_score ?? 0
      const pct = max > 0 && q.score !== null ? Math.round((q.score / max) * 100) : 0
      addToArrayMap(quizPctByUser, q.user_id, pct)
    }

    const evStatsByUser = new Map<number, { submitted: number; approved: number; pending: number }>()
    for (const ev of snapshot.evidenceRows) {
      const mod = snapshot.modulesById.get(ev.module_id)
      if (mod && !pairAllowed(scope, ev.user_id, mod.roadmap_id)) continue
      const stats = evStatsByUser.get(ev.user_id) ?? { submitted: 0, approved: 0, pending: 0 }
      stats.submitted += 1
      if (ev.review_status === 'aprobado') stats.approved += 1
      if (ev.review_status === 'pendiente') stats.pending += 1
      evStatsByUser.set(ev.user_id, stats)
    }

    const rows: TaggedRow[] = []

    for (const user of snapshot.users) {
      const role = user.role || 'user'
      if (!scope.isAdmin && !scope.allowedStudentIds.has(user.id)) continue
      if (scope.isAdmin && !filters.roles?.length && role === 'admin') continue

      const isActive = Number(user.is_active ?? 1) === 1
      const groups = formatGroupsForUser(user.id, snapshot)
      const mentors = formatMentorsForUser(user.id, snapshot)

      const userRm = rmByUser.get(user.id) ?? []
      const rmNotStarted = userRm.filter(r => r.status === 'not_started').length
      const rmInProgress = userRm.filter(r => r.status === 'in_progress').length
      const rmInactive = userRm.filter(r => r.status === 'inactive').length
      const rmCompleted = userRm.filter(r => r.status === 'completed').length
      const rmPercents = userRm
        .map(r => r.progressPercent)
        .filter((p): p is number => typeof p === 'number')
      const avgRoadmapPct = rmPercents.length > 0 ? avg(rmPercents) : 0

      const userCourses = cByUser.get(user.id) ?? []
      const coursesCompleted = userCourses.filter(c => c.status === 'completed' || c.status === 'passed').length
      const coursesMandatoryPending = userCourses.filter(
        c => c.data.is_mandatory === true && c.status !== 'completed' && c.status !== 'passed'
      ).length

      const conn = snapshot.connectionByUser.get(user.id) ?? { seconds30d: 0, lastConnectedAt: null }
      const studySeconds = (snapshot.roadmapProgressByUser.get(user.id) ?? [])
        .filter(p => pairAllowed(scope, user.id, p.roadmap_id))
        .reduce((acc, p) => acc + Number(p.time_spent_seconds ?? 0), 0)

      let lastActivityAt: string | null = null
      for (const r of userRm) {
        lastActivityAt = maxIso(lastActivityAt, r.data.last_activity_at as string | null)
      }
      for (const c of userCourses) {
        lastActivityAt = maxIso(lastActivityAt, c.data.last_accessed_at as string | null)
      }

      const inactivityDays = daysBetween(maxIso(lastActivityAt, conn.lastConnectedAt), now)
      const qList = quizPctByUser.get(user.id) ?? []
      const evStats = evStatsByUser.get(user.id) ?? { submitted: 0, approved: 0, pending: 0 }

      let overallStatus: ReportProgressStatus
      if (userRm.length > 0 && rmCompleted === userRm.length) overallStatus = 'completed'
      else if (rmInProgress > 0) overallStatus = 'in_progress'
      else if (rmInactive > 0) overallStatus = 'inactive'
      else overallStatus = 'not_started'

      const data: ReportRow = {
        user_name: userLabel(user),
        user_email: user.email,
        user_role: REPORT_ROLE_LABELS[role] ?? role,
        account_status: isActive ? 'Activa' : 'Desactivada',
        created_at: toIso(user.created_at),
        groups: groups.text || 'Sin grupo',
        mentors: mentors.text || 'Sin mentor',
        roadmaps_assigned: userRm.length,
        roadmaps_not_started: rmNotStarted,
        roadmaps_in_progress: rmInProgress,
        roadmaps_inactive: rmInactive,
        roadmaps_completed: rmCompleted,
        avg_roadmap_progress_percent: avgRoadmapPct,
        courses_assigned: userCourses.length,
        courses_mandatory_pending: coursesMandatoryPending,
        courses_completed: coursesCompleted,
        connected_minutes_30d: roundOne(conn.seconds30d / 60),
        study_minutes_total: roundOne(studySeconds / 60),
        last_connected_at: conn.lastConnectedAt,
        last_activity_at: lastActivityAt,
        inactivity_days: inactivityDays,
        quiz_attempts_count: qList.length,
        quiz_avg_percent: qList.length > 0 ? avg(qList) : null,
        evidences_submitted: evStats.submitted,
        evidences_approved: evStats.approved,
        evidences_pending: evStats.pending
      }

      rows.push({
        data,
        userId: user.id,
        roadmapIds: userRm.flatMap(r => r.roadmapIds),
        courseIds: userCourses.flatMap(c => c.courseIds),
        groupIds: groups.ids,
        mentorIds: mentors.ids,
        status: overallStatus,
        role,
        isActive,
        progressPercent: avgRoadmapPct,
        dateRef: lastActivityAt ?? conn.lastConnectedAt ?? toIso(user.created_at),
        searchText: normalizeSearch([userLabel(user), user.email, groups.text, mentors.text].join(' '))
      })
    }

    return rows.sort((a, b) =>
      String(a.data.user_name ?? '').localeCompare(String(b.data.user_name ?? ''), 'es')
    )
  }

  function buildModuleDetailRows(snapshot: Snapshot, scope: ActorScopeResolved, filters: ReportQueryFilters): TaggedRow[] {
    const bestQuizByUserModule = new Map<string, { attempts: number; bestPct: number }>()
    for (const q of snapshot.quizAttempts) {
      if (!q.module_id) continue
      const key = pairKey(q.user_id, q.module_id)
      const max = q.max_score ?? 0
      const pct = max > 0 && q.score !== null ? Math.round((q.score / max) * 100) : 0
      const existing = bestQuizByUserModule.get(key)
      if (!existing) {
        bestQuizByUserModule.set(key, { attempts: 1, bestPct: pct })
      } else {
        existing.attempts += 1
        if (pct > existing.bestPct) existing.bestPct = pct
      }
    }

    const evidenceByUserModule = new Map<string, RawEvidenceRow>()
    for (const ev of snapshot.evidenceRows) {
      const key = pairKey(ev.user_id, ev.module_id)
      if (!evidenceByUserModule.has(key)) {
        evidenceByUserModule.set(key, ev)
      }
    }

    const rows: TaggedRow[] = []

    for (const user of snapshot.users) {
      if (!scope.isAdmin && !scope.allowedStudentIds.has(user.id)) continue
      const role = user.role || 'user'
      if (scope.isAdmin && !filters.roles?.length && role === 'admin') continue
      const isActive = Number(user.is_active ?? 1) === 1
      const groups = formatGroupsForUser(user.id, snapshot)
      const mentors = formatMentorsForUser(user.id, snapshot)

      for (const roadmap of snapshot.roadmaps) {
        if (!pairAllowed(scope, user.id, roadmap.id)) continue
        const origin = resolveRoadmapOrigin(user, roadmap.id, snapshot)
        const rmProgress = snapshot.roadmapProgressByPair.get(pairKey(user.id, roadmap.id))
        if (!origin.hasAccess && !rmProgress) continue

        const mods = snapshot.modulesByRoadmap.get(roadmap.id) ?? []
        for (const mod of mods) {
          const totalLessons = snapshot.lessonsByModule.get(mod.id)?.length ?? 0
          const lessonProgressList = snapshot.lessonProgressByUserModule.get(pairKey(user.id, mod.id)) ?? []
          const completedLessons = lessonProgressList.filter(lp => Boolean(lp.completed_at)).length
          const timeSpentSeconds = lessonProgressList.reduce((acc, lp) => acc + Number(lp.time_spent_seconds ?? 0), 0)
          let lastActivityAt: string | null = null
          for (const lp of lessonProgressList) {
            lastActivityAt = maxIso(lastActivityAt, toIso(lp.last_activity_at) ?? toIso(lp.completed_at) ?? toIso(lp.started_at))
          }

          const percent = totalLessons > 0 ? progressPercentage(completedLessons, totalLessons) : 0
          let status: ReportProgressStatus
          if (totalLessons > 0 && completedLessons >= totalLessons) status = 'completed'
          else if (completedLessons > 0 || lessonProgressList.length > 0) status = 'in_progress'
          else status = 'not_started'

          const quizStats = bestQuizByUserModule.get(pairKey(user.id, mod.id))
          const passThreshold = mod.quiz_pass_percentage ?? DEFAULT_QUIZ_PASS_PERCENTAGE
          const quizPassed = quizStats ? quizStats.bestPct >= passThreshold : null

          const evidence = evidenceByUserModule.get(pairKey(user.id, mod.id))
          const evidenceStatusLabel = evidence
            ? (REPORT_REVIEW_STATUS_LABELS[evidence.review_status ?? 'pendiente'] ?? evidence.review_status ?? 'Pendiente')
            : 'Sin entregar'

          const data: ReportRow = {
            roadmap_title: roadmap.title,
            module_position: mod.position ?? null,
            module_title: mod.title,
            user_name: userLabel(user),
            user_email: user.email,
            groups: groups.text || 'Sin grupo',
            access_origin: origin.label,
            status_label: REPORT_PROGRESS_STATUS_LABELS[status],
            progress_percent: percent,
            completed_lessons: completedLessons,
            total_lessons: totalLessons,
            time_spent_minutes: roundOne(timeSpentSeconds / 60),
            last_activity_at: lastActivityAt,
            quiz_attempts_count: quizStats?.attempts ?? 0,
            quiz_best_percent: quizStats ? quizStats.bestPct : null,
            quiz_pass_percentage: passThreshold,
            quiz_passed: quizPassed,
            evidence_status: evidenceStatusLabel,
            evidence_type: evidence?.evidence_type ?? null,
            evidence_reviewed_at: toIso(evidence?.reviewed_at)
          }

          rows.push({
            data,
            userId: user.id,
            roadmapIds: [roadmap.id],
            courseIds: [],
            groupIds: groups.ids,
            mentorIds: mentors.ids,
            status,
            role,
            isActive,
            progressPercent: percent,
            dateRef: lastActivityAt ?? toIso(evidence?.updated_at),
            searchText: normalizeSearch([
              roadmap.title,
              mod.title,
              userLabel(user),
              user.email,
              groups.text,
              evidenceStatusLabel
            ].join(' '))
          })
        }
      }
    }

    return rows
  }

  function buildCourseComplianceRows(
    snapshot: Snapshot,
    scope: ActorScopeResolved,
    mandatoryOnly = false
  ): TaggedRow[] {
    const rows: TaggedRow[] = []

    for (const course of snapshot.courses) {
      if (Number(course.is_published ?? 0) !== 1) continue
      if (!scope.isAdmin && !scope.allowedCourseIds.has(course.id)) continue
      const isMandatory = Number(course.is_mandatory ?? 0) === 1
      if (mandatoryOnly && !isMandatory) continue

      for (const user of snapshot.users) {
        if (!scope.isAdmin && !scope.allowedStudentIds.has(user.id)) continue
        const role = user.role || 'user'
        if (scope.isAdmin && role === 'admin') {
          const prog = snapshot.courseProgressByPair.get(pairKey(user.id, course.id))
          if (!prog) continue
        }

        const origin = resolveCourseOrigin(user.id, course, snapshot)
        const progress = snapshot.courseProgressByPair.get(pairKey(user.id, course.id))
        if (!origin.hasAccess && !progress) continue

        const isActive = Number(user.is_active ?? 1) === 1
        const groups = formatGroupsForUser(user.id, snapshot)
        const mentors = formatMentorsForUser(user.id, snapshot)
        const status = mapCourseStatus(progress?.status)
        const completionPct = progress ? Math.min(100, Math.max(0, Number(progress.completion_percent ?? 0))) : 0

        const startedAt = toIso(progress?.started_at)
        const lastAccessedAt = toIso(progress?.last_accessed_at)
        const completedAt = toIso(progress?.completed_at)

        const data: ReportRow = {
          course_title: course.title,
          course_category: course.category || 'general',
          is_mandatory: isMandatory,
          scorm_version: course.scorm_version,
          user_name: userLabel(user),
          user_email: user.email,
          account_status: isActive ? 'Activa' : 'Desactivada',
          groups: groups.text || 'Sin grupo',
          access_origin: origin.label,
          status_label: REPORT_PROGRESS_STATUS_LABELS[status],
          completion_percent: completionPct,
          score_raw: progress?.score_raw ?? null,
          score_max: progress?.score_max ?? null,
          time_spent_minutes: roundOne(Number(progress?.total_time_seconds ?? 0) / 60),
          started_at: startedAt,
          last_accessed_at: lastAccessedAt,
          completed_at: completedAt
        }

        rows.push({
          data,
          userId: user.id,
          roadmapIds: [],
          courseIds: [course.id],
          groupIds: groups.ids,
          mentorIds: mentors.ids,
          status,
          role,
          isActive,
          progressPercent: completionPct,
          dateRef: completedAt ?? lastAccessedAt ?? startedAt,
          searchText: normalizeSearch([
            course.title,
            course.category ?? '',
            userLabel(user),
            user.email,
            groups.text,
            REPORT_PROGRESS_STATUS_LABELS[status]
          ].join(' '))
        })
      }
    }

    return rows.sort((a, b) => {
      const cCmp = String(a.data.course_title ?? '').localeCompare(String(b.data.course_title ?? ''), 'es')
      if (cCmp !== 0) return cCmp
      return String(a.data.user_name ?? '').localeCompare(String(b.data.user_name ?? ''), 'es')
    })
  }

  function buildGroupSummaryRows(
    snapshot: Snapshot,
    scope: ActorScopeResolved,
    inactivityThreshold: number,
    now: Date
  ): TaggedRow[] {
    const rows: TaggedRow[] = []

    for (const group of snapshot.groups) {
      if (!scope.isAdmin && !scope.allowedGroupIds.has(group.id)) continue

      const memberIds = Array.from(snapshot.groupMembersByGroup.get(group.id) ?? [])
      const mentorIds = Array.from(snapshot.groupMentorsByGroup.get(group.id) ?? [])
      const roadmapIds = Array.from(snapshot.groupRoadmapsByGroup.get(group.id) ?? [])
      const courseIds = Array.from(snapshot.groupCoursesByGroup.get(group.id) ?? [])

      const membersActive = memberIds.filter(id => Number(snapshot.usersById.get(id)?.is_active ?? 1) === 1).length
      const mentorNames = mentorIds.map(id => userLabel(snapshot.usersById.get(id))).join(', ')
      const creatorName = group.created_by_user_id ? userLabel(snapshot.usersById.get(group.created_by_user_id)) : 'Sistema'

      const roadmapPercents: number[] = []
      let completedCount = 0
      let inProgressCount = 0
      let notStartedCount = 0
      let totalStudySeconds = 0
      let inactiveMembersCount = 0

      for (const memberId of memberIds) {
        let memberLastActivity: string | null = snapshot.connectionByUser.get(memberId)?.lastConnectedAt ?? null

        for (const roadmapId of roadmapIds) {
          const totalLessons = snapshot.lessonCountByRoadmap.get(roadmapId) ?? 0
          const progress = snapshot.roadmapProgressByPair.get(pairKey(memberId, roadmapId))
          const completedLessons = Number(progress?.completed_lessons_count ?? 0)
          const completedAt = toIso(progress?.completed_at)
          const lastAt = toIso(progress?.last_activity_at)
          const startedAt = toIso(progress?.started_at)
          const timeSec = Number(progress?.time_spent_seconds ?? 0)
          totalStudySeconds += timeSec
          memberLastActivity = maxIso(memberLastActivity, lastAt ?? startedAt)

          const pct = completedAt || (totalLessons > 0 && completedLessons >= totalLessons)
            ? 100
            : (totalLessons > 0 ? progressPercentage(completedLessons, totalLessons) : 0)
          roadmapPercents.push(pct)

          if (pct >= 100) completedCount += 1
          else if (completedLessons > 0 || progress?.current_module_id || timeSec > 0) inProgressCount += 1
          else notStartedCount += 1
        }

        const inactiveDays = daysBetween(memberLastActivity, now)
        if (inactiveDays === null || inactiveDays >= inactivityThreshold) {
          inactiveMembersCount += 1
        }
      }

      let courseTotalPairs = 0
      let courseCompletedPairs = 0
      for (const memberId of memberIds) {
        for (const courseId of courseIds) {
          courseTotalPairs += 1
          const prog = snapshot.courseProgressByPair.get(pairKey(memberId, courseId))
          if (prog && (prog.status === 'completed' || prog.status === 'passed')) {
            courseCompletedPairs += 1
          }
        }
      }

      const avgRoadmapPct = roadmapPercents.length > 0 ? avg(roadmapPercents) : 0
      const courseRatePct = courseTotalPairs > 0 ? Math.round((courseCompletedPairs / courseTotalPairs) * 100) : 0

      const data: ReportRow = {
        group_name: group.name,
        group_scope: group.scope === 'mentor' ? 'Subgrupo de mentor' : 'Grupo admin',
        created_by: creatorName,
        created_at: toIso(group.created_at),
        mentors: mentorNames || 'Sin mentor',
        members_total: memberIds.length,
        members_active: membersActive,
        roadmaps_count: roadmapIds.length,
        courses_count: courseIds.length,
        avg_roadmap_progress_percent: avgRoadmapPct,
        roadmaps_completed_count: completedCount,
        roadmaps_in_progress_count: inProgressCount,
        roadmaps_not_started_count: notStartedCount,
        courses_completed_rate_percent: courseRatePct,
        inactive_members_count: inactiveMembersCount,
        total_study_minutes: roundOne(totalStudySeconds / 60)
      }

      rows.push({
        data,
        roadmapIds,
        courseIds,
        groupIds: [group.id],
        mentorIds,
        progressPercent: avgRoadmapPct,
        dateRef: toIso(group.created_at),
        searchText: normalizeSearch([group.name, mentorNames, creatorName].join(' '))
      })
    }

    return rows
  }

  function buildEvaluationRows(
    snapshot: Snapshot,
    scope: ActorScopeResolved,
    evaluationKind: 'all' | 'evidences' | 'quizzes',
    now: Date
  ): TaggedRow[] {
    const rows: TaggedRow[] = []

    if (evaluationKind === 'all' || evaluationKind === 'evidences') {
      for (const ev of snapshot.evidenceRows) {
        const mod = snapshot.modulesById.get(ev.module_id)
        if (!mod) continue
        if (!pairAllowed(scope, ev.user_id, mod.roadmap_id)) continue
        const user = snapshot.usersById.get(ev.user_id)
        if (!user) continue
        const roadmap = snapshot.roadmapsById.get(mod.roadmap_id)
        const groups = formatGroupsForUser(user.id, snapshot)
        const mentors = formatMentorsForUser(user.id, snapshot)
        const role = user.role || 'user'
        const isActive = Number(user.is_active ?? 1) === 1
        const reviewer = ev.reviewed_by_user_id ? snapshot.usersById.get(ev.reviewed_by_user_id) : undefined
        const reviewStatus = ev.review_status || 'pendiente'
        const submittedAt = toIso(ev.updated_at) ?? toIso(ev.created_at)
        const reviewedAt = toIso(ev.reviewed_at)
        const waitDays = reviewedAt
          ? (() => {
              const s = parseMs(submittedAt)
              const r = parseMs(reviewedAt)
              if (s === null || r === null) return null
              return Math.max(0, Math.floor((r - s) / DAY_MS))
            })()
          : daysBetween(submittedAt, now)

        const mappedStatus: ReportProgressStatus =
          reviewStatus === 'aprobado'
            ? 'passed'
            : reviewStatus === 'requiere_cambios'
              ? 'failed'
              : 'in_progress'

        const reviewLabel = REPORT_REVIEW_STATUS_LABELS[reviewStatus] ?? reviewStatus

        const data: ReportRow = {
          evaluation_kind: 'Evidencia',
          roadmap_title: roadmap?.title ?? null,
          module_title: mod.title,
          user_name: userLabel(user),
          user_email: user.email,
          groups: groups.text || 'Sin grupo',
          score: null,
          max_score: null,
          score_percent: null,
          pass_percentage: null,
          passed: null,
          evidence_type: ev.evidence_type,
          review_status: reviewLabel,
          reviewer_name: reviewer ? userLabel(reviewer) : null,
          admin_comment: ev.admin_comment ?? null,
          url: ev.url ?? null,
          submitted_at: submittedAt,
          reviewed_at: reviewedAt,
          review_wait_days: waitDays
        }

        rows.push({
          data,
          userId: user.id,
          roadmapIds: [mod.roadmap_id],
          courseIds: [],
          groupIds: groups.ids,
          mentorIds: mentors.ids,
          status: mappedStatus,
          role,
          isActive,
          progressPercent: null,
          dateRef: submittedAt,
          searchText: normalizeSearch([
            'evidencia',
            roadmap?.title ?? '',
            mod.title,
            userLabel(user),
            user.email,
            groups.text,
            reviewLabel,
            ev.evidence_type
          ].join(' '))
        })
      }
    }

    if (evaluationKind === 'all' || evaluationKind === 'quizzes') {
      for (const q of snapshot.quizAttempts) {
        const mod = q.module_id ? snapshot.modulesById.get(q.module_id) : undefined
        const roadmapId = q.roadmap_id ?? mod?.roadmap_id ?? null
        if (roadmapId && !pairAllowed(scope, q.user_id, roadmapId)) continue
        if (!roadmapId && !scope.isAdmin && !scope.allowedStudentIds.has(q.user_id)) continue
        const user = snapshot.usersById.get(q.user_id)
        if (!user) continue
        const roadmap = roadmapId ? snapshot.roadmapsById.get(roadmapId) : undefined
        const groups = formatGroupsForUser(user.id, snapshot)
        const mentors = formatMentorsForUser(user.id, snapshot)
        const role = user.role || 'user'
        const isActive = Number(user.is_active ?? 1) === 1
        const maxScore = q.max_score ?? 0
        const pct = maxScore > 0 && q.score !== null ? Math.round((q.score / maxScore) * 100) : 0
        const passThreshold = mod?.quiz_pass_percentage ?? DEFAULT_QUIZ_PASS_PERCENTAGE
        const passed = pct >= passThreshold
        const submittedAt = toIso(q.submitted_at)

        const data: ReportRow = {
          evaluation_kind: 'Quiz',
          roadmap_title: roadmap?.title ?? null,
          module_title: mod?.title ?? null,
          user_name: userLabel(user),
          user_email: user.email,
          groups: groups.text || 'Sin grupo',
          score: q.score ?? null,
          max_score: q.max_score ?? null,
          score_percent: pct,
          pass_percentage: passThreshold,
          passed,
          evidence_type: null,
          review_status: passed ? 'Superado' : 'Suspenso',
          reviewer_name: null,
          admin_comment: null,
          url: null,
          submitted_at: submittedAt,
          reviewed_at: null,
          review_wait_days: null
        }

        rows.push({
          data,
          userId: user.id,
          roadmapIds: roadmapId ? [roadmapId] : [],
          courseIds: [],
          groupIds: groups.ids,
          mentorIds: mentors.ids,
          status: passed ? 'passed' : 'failed',
          role,
          isActive,
          progressPercent: pct,
          dateRef: submittedAt,
          searchText: normalizeSearch([
            'quiz',
            roadmap?.title ?? '',
            mod?.title ?? '',
            userLabel(user),
            user.email,
            groups.text,
            passed ? 'superado' : 'suspenso'
          ].join(' '))
        })
      }
    }

    return rows.sort((a, b) => (parseMs(b.dateRef) ?? 0) - (parseMs(a.dateRef) ?? 0))
  }

  function buildSummary(type: ReportQueryFilters['type'], rows: TaggedRow[]): ReportSummaryMetric[] {
    const total = rows.length
    const pctOf = (count: number) => (total > 0 ? `${Math.round((count / total) * 100)}%` : '0%')

    if (type === 'roadmap_progress') {
      const completed = rows.filter(r => r.status === 'completed').length
      const inProgress = rows.filter(r => r.status === 'in_progress').length
      const inactive = rows.filter(r => r.status === 'inactive').length
      const notStarted = rows.filter(r => r.status === 'not_started').length
      return [
        { key: 'total', label: 'Total participaciones', value: total },
        { key: 'completed', label: 'Completados', value: completed, detail: pctOf(completed) },
        { key: 'in_progress', label: 'En curso', value: inProgress, detail: pctOf(inProgress) },
        { key: 'inactive', label: 'Inactivos', value: inactive, detail: pctOf(inactive) },
        { key: 'not_started', label: 'Sin empezar', value: notStarted, detail: pctOf(notStarted) }
      ]
    }

    if (type === 'user_summary') {
      const activeAccounts = rows.filter(r => r.isActive).length
      const avgPct = avg(rows.map(r => r.progressPercent ?? 0))
      const withMandatoryPending = rows.filter(r => Number(r.data.courses_mandatory_pending ?? 0) > 0).length
      return [
        { key: 'total', label: 'Total usuarios', value: total },
        { key: 'active', label: 'Cuentas activas', value: activeAccounts, detail: pctOf(activeAccounts) },
        { key: 'avg_progress', label: 'Progreso medio', value: `${avgPct}%` },
        { key: 'mandatory_pending', label: 'Con SCORM obligatorio pendiente', value: withMandatoryPending }
      ]
    }

    if (type === 'module_detail') {
      const completed = rows.filter(r => r.status === 'completed').length
      const inProgress = rows.filter(r => r.status === 'in_progress').length
      const notStarted = rows.filter(r => r.status === 'not_started').length
      return [
        { key: 'total', label: 'Total registros', value: total },
        { key: 'completed', label: 'Módulos completados', value: completed, detail: pctOf(completed) },
        { key: 'in_progress', label: 'En curso', value: inProgress, detail: pctOf(inProgress) },
        { key: 'not_started', label: 'Sin empezar', value: notStarted, detail: pctOf(notStarted) }
      ]
    }

    if (type === 'course_compliance') {
      const done = rows.filter(r => r.status === 'completed' || r.status === 'passed').length
      const inProgress = rows.filter(r => r.status === 'in_progress').length
      const failed = rows.filter(r => r.status === 'failed').length
      const notStarted = rows.filter(r => r.status === 'not_started').length
      return [
        { key: 'total', label: 'Total asignaciones', value: total },
        { key: 'completed', label: 'Completados / Superados', value: done, detail: pctOf(done) },
        { key: 'in_progress', label: 'En curso', value: inProgress, detail: pctOf(inProgress) },
        { key: 'failed', label: 'Suspensos', value: failed, detail: pctOf(failed) },
        { key: 'not_started', label: 'Sin empezar', value: notStarted, detail: pctOf(notStarted) }
      ]
    }

    if (type === 'group_summary') {
      const totalMembers = rows.reduce((acc, r) => acc + Number(r.data.members_total ?? 0), 0)
      const avgPct = avg(rows.map(r => Number(r.data.avg_roadmap_progress_percent ?? 0)))
      const inactive = rows.reduce((acc, r) => acc + Number(r.data.inactive_members_count ?? 0), 0)
      return [
        { key: 'total', label: 'Total grupos', value: total },
        { key: 'members', label: 'Suma de membresías', value: totalMembers },
        { key: 'avg_progress', label: 'Avance medio roadmaps', value: `${avgPct}%` },
        { key: 'inactive', label: 'Membresías inactivas', value: inactive }
      ]
    }

    const passed = rows.filter(r => r.status === 'passed').length
    const failed = rows.filter(r => r.status === 'failed').length
    const pending = rows.filter(r => r.status === 'in_progress').length
    return [
      { key: 'total', label: 'Total registros', value: total },
      { key: 'passed', label: 'Aprobados / Superados', value: passed, detail: pctOf(passed) },
      { key: 'pending', label: 'Evidencias pendientes', value: pending, detail: pctOf(pending) },
      { key: 'failed', label: 'Suspensos / Requiere cambios', value: failed, detail: pctOf(failed) }
    ]
  }

  return {
    async getFilterOptions(actor: ReportActorContext): Promise<ReportFilterOptions> {
      const snapshot = await loadSnapshot(new Date())
      const scope = await resolveActorScope(actor, snapshot)

      const roadmaps = snapshot.roadmaps
        .filter(r => scope.isAdmin || scope.allowedRoadmapIds.has(r.id))
        .map(r => ({ id: r.id, title: r.title }))

      const courses = snapshot.courses
        .filter(c => Number(c.is_published ?? 0) === 1 && (scope.isAdmin || scope.allowedCourseIds.has(c.id)))
        .map(c => ({
          id: c.id,
          title: c.title,
          category: c.category || 'general',
          is_mandatory: Number(c.is_mandatory ?? 0) === 1,
          is_published: Number(c.is_published ?? 0) === 1
        }))

      const groups = snapshot.groups
        .filter(g => scope.isAdmin || scope.allowedGroupIds.has(g.id))
        .map(g => ({
          id: g.id,
          name: g.name,
          scope: g.scope || 'admin',
          member_count: snapshot.groupMembersByGroup.get(g.id)?.size ?? 0
        }))

      const users = snapshot.users
        .filter(u => (scope.isAdmin ? true : scope.allowedStudentIds.has(u.id)))
        .map(u => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role || 'user',
          is_active: Number(u.is_active ?? 1) === 1
        }))

      const mentors = snapshot.users
        .filter(u => {
          if (u.role !== 'mentor') return false
          if (scope.isAdmin) return true
          return u.id === actor.userId
        })
        .map(u => ({
          id: u.id,
          name: u.name,
          email: u.email
        }))

      return {
        scope: actor.role,
        report_types: REPORT_TYPE_DESCRIPTORS,
        column_groups: REPORT_COLUMN_GROUPS.map(key => ({
          key,
          label: REPORT_COLUMN_GROUP_LABELS[key]
        })),
        roadmaps,
        courses,
        groups,
        users,
        mentors
      }
    },

    async buildReportDataset(
      actor: ReportActorContext,
      filters: ReportQueryFilters,
      now: Date = new Date()
    ): Promise<ReportResult> {
      const snapshot = await loadSnapshot(now)
      const scope = await resolveActorScope(actor, snapshot)
      const inactivityThreshold = filters.inactivityDays ?? DEFAULT_REPORT_INACTIVITY_DAYS

      let baseRows: TaggedRow[]
      switch (filters.type) {
        case 'roadmap_progress':
          baseRows = buildRoadmapProgressRows(snapshot, scope, filters, inactivityThreshold, now)
          break
        case 'user_summary':
          baseRows = buildUserSummaryRows(snapshot, scope, filters, inactivityThreshold, now)
          break
        case 'module_detail':
          baseRows = buildModuleDetailRows(snapshot, scope, filters)
          break
        case 'course_compliance':
          baseRows = buildCourseComplianceRows(snapshot, scope, Boolean(filters.mandatoryOnly))
          break
        case 'group_summary':
          baseRows = buildGroupSummaryRows(snapshot, scope, inactivityThreshold, now)
          break
        case 'evaluations':
          baseRows = buildEvaluationRows(snapshot, scope, filters.evaluationKind ?? 'all', now)
          break
      }

      const filtered = applyCommonFilters(baseRows, filters)
      const { activeGroups, columns } = getReportColumns(filters.type, filters.columnGroups)
      const descriptor = getReportDescriptor(filters.type)

      return {
        type: filters.type,
        title: descriptor.label,
        generated_at: now.toISOString(),
        scope: actor.role,
        filters: sanitizeAppliedFilters(filters),
        active_column_groups: activeGroups,
        columns,
        summary: buildSummary(filters.type, filtered),
        total_rows: filtered.length,
        rows: projectRows(filtered.map(item => item.data), columns)
      }
    }
  }
}

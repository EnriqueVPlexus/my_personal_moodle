import { canUserParticipateInRoadmap, scopeAllowsRoadmap } from '../auth/policy'
import type { AuthUser } from '../auth/types'
import type { UnitOfWork } from '../shared/unitOfWork'
import { toPublicModule } from '../content/publicModule'
import {
  buildAttemptQuiz,
  buildModuleQuiz,
  gradeQuizQuestions,
  quizFromQuestions,
  toPublicModuleQuiz,
  type ModuleQuizQuestion,
  type RandomSource
} from '../content/quizzes'
import type { ContentReadScope } from '../content/types'
import type { EvidenceReviewStatus, EvidenceType, ModuleEvidence } from './evidences'
import { buildModuleProgress } from './moduleProgress'
import { exportPortfolioAsMarkdown } from './portfolio'
import { buildQuizResultsExport, quizResultsFilename, quizResultsToCsv } from './quizExport'
import type {
  ContentReader,
  EvidenceListFilter,
  EvidenceRepository,
  LearnerViewRepository,
  PortfolioRepository,
  ProgressRepository,
  QuizAttemptRepository,
  QuizAttemptSession,
  QuizSessionRepository
} from './ports'

export type ProgressPorts = {
  progress: ProgressRepository
  learnerViews: LearnerViewRepository
  quizAttempts: QuizAttemptRepository
  quizSessions: QuizSessionRepository
  evidences: EvidenceRepository
  portfolios: PortfolioRepository
  content: ContentReader
  /** Atomic learner writes that touch several tables. */
  unitOfWork: UnitOfWork<{
    progress: ProgressRepository
    quizAttempts: QuizAttemptRepository
    quizSessions: QuizSessionRepository
    evidences: EvidenceRepository
  }>
  /** Test seams; production uses the defaults. */
  clock?: () => Date
  newId?: () => string
  random?: RandomSource
}

/** How long a served quiz can still be submitted. */
export const QUIZ_SESSION_TTL_MS = 24 * 60 * 60 * 1000

/** Loads the caller's read scope on demand (it may be unavailable). */
export type ScopeLoader = () => Promise<ContentReadScope | null>

export type EvidenceInput = { evidenceType: EvidenceType; url: string | null; note: string | null }

export type ParticipantActor = Pick<AuthUser, 'role' | 'managed_roadmap_ids' | 'enrolled_roadmap_ids'>

function resolveScopeParticipant(scope: ContentReadScope, actor?: ParticipantActor): ParticipantActor | null {
  if (actor) return actor
  if (!scope.user?.role) return null
  return {
    role: scope.user.role,
    managed_roadmap_ids: scope.user.managed_roadmap_ids,
    enrolled_roadmap_ids: scope.user.enrolled_roadmap_ids
  }
}

function canScopeUserParticipate(user: ContentReadScope['user'], roadmapId: number): boolean {
  if (!user) return false
  if (!user.role) return true
  return canUserParticipateInRoadmap(
    {
      role: user.role,
      managed_roadmap_ids: user.managed_roadmap_ids,
      enrolled_roadmap_ids: user.enrolled_roadmap_ids
    },
    roadmapId
  )
}

export type QuizAttemptOutcome =
  | { status: 'not_found' }
  | { status: 'forbidden' }
  | { status: 'not_eligible'; eligibility: Awaited<ReturnType<QuizAttemptRepository['checkEligibility']>> }
  | { status: 'no_questions' }
  | { status: 'invalid_answers' }
  /** The `attempt_id` is unknown, foreign, for another module, already submitted or expired. */
  | { status: 'session_unavailable' }
  | {
      status: 'ok'
      attempt: Awaited<ReturnType<QuizAttemptRepository['save']>>
    /** Session the attempt was graded against; null on the legacy path. */
    attemptId: string | null
      summary: Awaited<ReturnType<QuizAttemptRepository['getSummary']>>
      eligibility: Awaited<ReturnType<QuizAttemptRepository['checkEligibility']>>
    }

export type ProgressService = ReturnType<typeof makeProgressService>

export function makeProgressService(ports: ProgressPorts) {
  const { progress, learnerViews, quizAttempts, quizSessions, evidences, portfolios, content, unitOfWork } = ports
  const clock = ports.clock ?? (() => new Date())
  const newId = ports.newId ?? (() => globalThis.crypto.randomUUID())
  const random = ports.random ?? Math.random

  return {
    // --- Learner progress -------------------------------------------------

    listRoadmapProgress(userId: number) {
      return progress.listUserRoadmapProgress(userId)
    },

    /** Returns null when the lesson does not exist. */
    setLessonProgress(input: { userId: number; lessonId: number; completed: boolean; timeSpentSeconds: number }) {
      return unitOfWork.run(({ progress: tx }) => tx.setLessonProgress(input))
    },

    /** Returns null when the roadmap is hidden from the scope or missing. */
    async getRoadmapDetail(scope: ContentReadScope, roadmapId: number) {
      if (!scopeAllowsRoadmap(scope, roadmapId)) return null
      const roadmap = await content.findRoadmap(roadmapId)
      if (!roadmap) return null
      const user = scope.user
      const canParticipate = canScopeUserParticipate(user, roadmap.id)
      const participantUserId = canParticipate && user ? user.id : null

      if (participantUserId !== null) {
        await progress.touchRoadmapProgress({ userId: participantUserId, roadmapId: roadmap.id })
      }

      const roadmapProgress = participantUserId !== null
        ? await progress.getRoadmapDetailProgress(participantUserId, roadmap.id)
        : null
      const modules = await learnerViews.listRoadmapModules(roadmapId, participantUserId)
      const modulesWithProgress = roadmapProgress
        ? modules.map(module => ({
          ...module,
          progress: roadmapProgress.modules.find(item => item.module_id === module.id) || null
        }))
        : modules

      const topics = await content.getRoadmapTopics(roadmap.id)

      const { category_key: categoryKey, category_label: categoryLabel, ...publicRoadmap } = roadmap
      return {
        ...publicRoadmap,
        category: categoryKey && categoryLabel ? { key: categoryKey, label: categoryLabel } : null,
        topics,
        modules: modulesWithProgress,
        progress: roadmapProgress
      }
    },

    /** Returns null when the module is hidden from the scope or missing. */
    async getModuleDetail(scope: ContentReadScope, moduleId: number) {
      const moduleRow = await content.findModuleWithQuizBank(moduleId)
      if (!moduleRow) return null
      if (!scopeAllowsRoadmap(scope, moduleRow.roadmap_id)) return null
      const user = scope.user
      const canParticipate = canScopeUserParticipate(user, moduleRow.roadmap_id)
      const participantUserId = canParticipate && user ? user.id : null

      if (participantUserId !== null) {
        await progress.touchRoadmapProgress({
          userId: participantUserId,
          roadmapId: moduleRow.roadmap_id,
          moduleId: moduleRow.id
        })
      }

      const lessons = await learnerViews.listModuleLessons(moduleId, participantUserId)
      const quiz = buildModuleQuiz(moduleRow)
      const quizSummary = participantUserId !== null ? await quizAttempts.getSummary(participantUserId, moduleRow.id) : null

      return {
        ...toPublicModule(moduleRow),
        lessons,
        progress: participantUserId !== null ? buildModuleProgress(lessons, true) : null,
        quiz: toPublicModuleQuiz(quiz),
        quiz_summary: quizSummary
      }
    },

    // --- Quizzes ----------------------------------------------------------

    /**
     * `userId` is null for anonymous readers, who only see the deterministic
     * preview (`attempt_id: null`). A learner gets the quiz of their active
     * session (reloading does not re-roll the questions) or a new session with a
     * random selection. A session is created even when the learner is not
     * eligible: the submit still answers 429 first.
     */
    async getModuleQuiz(
      userId: number | null,
      moduleId: number,
      actor?: ParticipantActor | null,
      scope?: ContentReadScope | null
    ) {
      const moduleRow = await content.findModuleWithQuizBank(moduleId)
      if (!moduleRow) return null
      if (scope && !scopeAllowsRoadmap(scope, moduleRow.roadmap_id)) return null

      const effectiveUserId = userId !== null && (!actor || canUserParticipateInRoadmap(actor, moduleRow.roadmap_id))
        ? userId
        : null

      if (effectiveUserId === null) {
        return { attempt_id: null, quiz: toPublicModuleQuiz(buildModuleQuiz(moduleRow)), summary: null, eligibility: null }
      }

      const now = clock()
      const nowIso = now.toISOString()
      let session = await quizSessions.findActive(effectiveUserId, moduleId, nowIso)
      if (!session) {
        const fresh = buildAttemptQuiz(moduleRow, random)
        // Nothing to serve (no bank and nothing to generate): no session either.
        if (fresh.questions.length > 0) {
          await quizSessions.deleteExpired(nowIso)
          session = await quizSessions.create({
            id: newId(),
            userId: effectiveUserId,
            moduleId,
            questions: fresh.questions,
            createdAt: nowIso,
            expiresAt: new Date(now.getTime() + QUIZ_SESSION_TTL_MS).toISOString()
          })
        }
      }

      const quiz = session ? quizFromQuestions(moduleRow, session.questions) : buildModuleQuiz(moduleRow)
      const summary = await quizAttempts.getSummary(effectiveUserId, moduleId)
      const eligibility = await quizAttempts.checkEligibility(effectiveUserId, moduleRow)

      return { attempt_id: session ? session.id : null, quiz: toPublicModuleQuiz(quiz), summary, eligibility }
    },

    /**
     * Grades against the session snapshot, never against the live bank.
     * With `attemptId` the session must belong to the user and module and be
     * open. Without it (legacy clients) the deterministic quiz is graded exactly
     * as before 3.4.0: no session is looked up, closed or recorded.
     */
    async submitQuizAttempt(
      userId: number,
      moduleId: number,
      answers: Record<string, unknown>,
      attemptId?: string,
      actor?: ParticipantActor
    ): Promise<QuizAttemptOutcome> {
      const moduleRow = await content.findModuleWithQuizBank(moduleId)
      if (!moduleRow) return { status: 'not_found' }
      if (actor && !canUserParticipateInRoadmap(actor, moduleRow.roadmap_id)) {
        return { status: 'forbidden' }
      }

      const eligibility = await quizAttempts.checkEligibility(userId, moduleRow)
      if (!eligibility.allowed) return { status: 'not_eligible', eligibility }

      const now = clock()
      let session: QuizAttemptSession | null = null
      if (attemptId !== undefined) {
        session = await quizSessions.findById(attemptId)
        const usable = session !== null
          && session.user_id === userId
          && session.module_id === moduleId
          && session.submitted_at === null
          && new Date(session.expires_at) > now
        if (!usable) return { status: 'session_unavailable' }
      }

      const questions: ModuleQuizQuestion[] = session ? session.questions : buildModuleQuiz(moduleRow).questions
      if (questions.length === 0) return { status: 'no_questions' }

      const normalizedAnswers: Record<string, number> = {}
      const hasInvalidAnswer = questions.some(question => {
        const rawAnswer = answers[question.id]
        if (typeof rawAnswer !== 'number') return true
        if (!Number.isInteger(rawAnswer) || rawAnswer < 0 || rawAnswer >= question.options.length) return true
        normalizedAnswers[question.id] = rawAnswer
        return false
      })
      if (hasInvalidAnswer) return { status: 'invalid_answers' }

      const grade = gradeQuizQuestions(questions, normalizedAnswers, moduleRow.quiz_pass_percentage)
      const sessionId = session ? session.id : null
      // The session is closed, the attempt saved and the roadmap progress touched together.
      // The conditional close makes a concurrent double submit save only one attempt.
      const attempt = await unitOfWork.run(async ({ quizAttempts: txAttempts, quizSessions: txSessions, progress: txProgress }) => {
        if (sessionId && !(await txSessions.markSubmitted(sessionId, now.toISOString()))) return null
        const saved = await txAttempts.save(userId, moduleRow, normalizedAnswers, grade, sessionId)
        await txProgress.touchRoadmapProgress({
          userId,
          roadmapId: moduleRow.roadmap_id,
          moduleId: moduleRow.id
        })
        return saved
      })
      if (!attempt) return { status: 'session_unavailable' }

      const summary = await quizAttempts.getSummary(userId, moduleId)
      const updatedEligibility = await quizAttempts.checkEligibility(userId, moduleRow)

      return { status: 'ok', attempt, attemptId: sessionId, summary, eligibility: updatedEligibility }
    },

    resetOpenQuizSessions(moduleId: number): Promise<number> {
      return quizSessions.deleteOpenByModule(moduleId)
    },

    // --- Evidences --------------------------------------------------------

    listEvidences(filters: EvidenceListFilter) {
      if (
        (Array.isArray(filters.allowedUserIds) && filters.allowedUserIds.length === 0) ||
        (Array.isArray(filters.allowedRoadmapIds) && filters.allowedRoadmapIds.length === 0)
      ) {
        return Promise.resolve([])
      }
      return evidences.list(filters)
    },

    /** Returns null when the module is missing or hidden from the scope. */
    async getModuleEvidence(scope: ContentReadScope, userId: number, moduleId: number) {
      const moduleRow = await content.findModule(moduleId)
      if (!moduleRow || !scopeAllowsRoadmap(scope, moduleRow.roadmap_id)) return null

      return { evidence: await evidences.get(userId, moduleId) }
    },

    /**
     * Saves the learner's evidence. The scope is loaded lazily, after the
     * module lookup, to keep the exact order of reads the endpoint always had.
     */
    async saveModuleEvidence(
      userId: number,
      moduleId: number,
      input: EvidenceInput,
      loadScope: ScopeLoader,
      actor?: ParticipantActor
    ) {
      const moduleRow = await content.findModule(moduleId)
      if (!moduleRow) return null

      const scope = await loadScope()
      if (!scope || !scopeAllowsRoadmap(scope, moduleRow.roadmap_id)) return null

      const participant = resolveScopeParticipant(scope, actor)
      if (participant && !canUserParticipateInRoadmap(participant, moduleRow.roadmap_id)) {
        return { forbidden: 'not_enrolled' as const }
      }

      return unitOfWork.run(async ({ evidences: txEvidences, progress: txProgress }) => {
        const existing = await txEvidences.get(userId, moduleId)
        if (existing?.review_status === 'aprobado') {
          return { locked: 'approved' as const }
        }

        const evidence = await txEvidences.save(userId, moduleId, input)
        await txProgress.touchRoadmapProgress({
          userId,
          roadmapId: moduleRow.roadmap_id,
          moduleId
        })
        return { evidence }
      })
    },

    /** Returns false when missing/out of scope, `'forbidden'` when not enrolled, or `'approved'` when already approved. */
    async deleteModuleEvidence(
      userId: number,
      moduleId: number,
      loadScope: ScopeLoader,
      actor?: ParticipantActor
    ) {
      const moduleRow = await content.findModule(moduleId)
      if (!moduleRow) return false

      const scope = await loadScope()
      if (!scope || !scopeAllowsRoadmap(scope, moduleRow.roadmap_id)) return false

      const participant = resolveScopeParticipant(scope, actor)
      if (participant && !canUserParticipateInRoadmap(participant, moduleRow.roadmap_id)) {
        return 'forbidden' as const
      }

      const existing = await evidences.get(userId, moduleId)
      if (existing?.review_status === 'aprobado') {
        return 'approved' as const
      }

      const changes = await evidences.delete(userId, moduleId)
      return Boolean(changes)
    },

    /** Resolves the evidence with its owning module's roadmap_id, or null if not found. */
    async findEvidenceOwnership(evidenceId: number): Promise<{ evidence: ModuleEvidence; roadmapId: number } | null> {
      const evidence = await evidences.getById(evidenceId)
      if (!evidence) return null
      const moduleRow = await content.findModule(evidence.module_id)
      if (!moduleRow) return null
      return { evidence, roadmapId: moduleRow.roadmap_id }
    },

    /** Returns null when the evidence does not exist. */
    async reviewEvidence(
      evidenceId: number,
      adminUserId: number,
      input: { reviewStatus: EvidenceReviewStatus; adminComment?: string | null }
    ) {
      const previous = await evidences.getById(evidenceId)
      const updated = await evidences.review(evidenceId, adminUserId, input)
      if (!updated) return null

      return { previous, updated }
    },

    // --- Portfolio --------------------------------------------------------

    /** Returns null when the user no longer exists. */
    getPortfolio(userId: number) {
      return portfolios.getForUser(userId)
    },

    exportPortfolioMarkdown: exportPortfolioAsMarkdown,

    // --- Student self-export ----------------------------------------------

    /** The caller's own quiz attempts. Takes the authenticated user, never an id from the request. */
    async exportQuizResults(user: { id: number; email: string; name?: string | null }) {
      const attempts = await quizAttempts.listForUser(user.id)
      return buildQuizResultsExport(user, attempts, clock())
    },

    quizResultsToCsv,
    quizResultsFilename
  }
}

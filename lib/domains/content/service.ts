import { scopeAllowsRoadmap } from '../auth/policy'
import type { UnitOfWork } from '../shared/unitOfWork'
import { RoadmapImportConflictError } from './import'
import { MODULE_LEVELS } from './metadata'
import { asTextList } from './presentation'
import { ROADMAP_DURATION_FILTERS, ROADMAP_PROGRESS_STATUS_FILTERS, type RoadmapCatalogFilters } from './filters'
import { parseQuizBankEntries, type QuizBankEntry } from './quizzes'
import { computeFilteredCatalogMetadata, filterAndRankRoadmaps, type RoadmapSearchQuery } from './search'
import type {
  CatalogRepository,
  ImportRepository,
  LearnerProgressReader,
  LessonRepository,
  MetadataRepository,
  ModuleRepository,
  RoadmapRepository
} from './ports'
import type {
  CatalogAggregates,
  ContentReadScope,
  DurationWeeks,
  EditableQuizQuestion,
  ImportResult,
  LessonRecord,
  ModuleQuizBankState,
  ModuleRecord,
  NormalizedRoadmapImport,
  RoadmapImportStrategy,
  RoadmapRecord
} from './types'

function normalizeEditableQuizQuestion(entry: QuizBankEntry): EditableQuizQuestion {
  const type = entry.type === 'true_false' || entry.type === 'code_snippet' ? entry.type : 'multiple_choice'
  const question = String(entry.question || '').trim()
  const rawAnswer = String(entry.answer || '').trim()
  const explanation = String(entry.explanation ?? entry.feedback ?? '').trim()

  if (type === 'true_false') {
    const normalizedAnswer = rawAnswer.toLowerCase() === 'falso'
      ? 'Falso'
      : rawAnswer.toLowerCase() === 'verdadero'
        ? 'Verdadero'
        : rawAnswer
    return {
      type,
      question,
      options: ['Verdadero', 'Falso'],
      answer: normalizedAnswer,
      explanation
    }
  }

  const seen = new Set<string>()
  const options = (Array.isArray(entry.options) ? entry.options : [])
    .map(item => String(item || '').trim())
    .filter(item => {
      if (!item) return false
      const key = item.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })

  return {
    type,
    question,
    options,
    answer: rawAnswer,
    explanation
  }
}

export type ContentPorts = {
  roadmaps: RoadmapRepository
  metadata: MetadataRepository
  catalog: CatalogRepository
  modules: ModuleRepository
  lessons: LessonRepository
  imports: ImportRepository
  learnerProgress: LearnerProgressReader
  /** Atomic roadmap core + metadata writes. */
  unitOfWork: UnitOfWork<{ roadmaps: RoadmapRepository; metadata: MetadataRepository }>
}

export type RoadmapDraft = {
  title: string
  description?: string | null
  duration?: string | null
  category?: string | null
  version: string
  publishedAt: string
  durationWeeks: DurationWeeks
  topics?: string[]
}

export type RoadmapChanges = {
  title: string
  description?: string | null
  duration?: string | null
  category?: string | null
  durationWeeks?: DurationWeeks
  version?: string
  publishedAt?: string
  topics?: string[]
}

export type ModuleDraft = {
  roadmap_id: number
  title: string
  level: string | null
  duration?: string | null
  durationWeeks: DurationWeeks
}

export type ModuleLinkInput = {
  label: string
  url?: string
}

export type ModuleChanges = {
  title: string
  level?: string | null
  duration?: string | null
  durationWeeks?: DurationWeeks | null
  objective?: string | null
  importance?: string | null
  evaluation?: string | null
  contents?: string[] | null
  practical_activity?: string[] | null
  deliverable_evidence?: string[] | null
  official_resources?: ModuleLinkInput[] | null
  support_videos?: ModuleLinkInput[] | null
}

/** Progress bucket counts shown next to the status filters. */
export type ProgressStatusCounts = {
  completed: number
  inProgress: number
  notStarted: number
}

export function buildCatalogMetadata(aggregates: CatalogAggregates, progress: ProgressStatusCounts) {
  const { categories, topics, duration, levelCounts, unclassifiedCount } = aggregates
  const counts = new Map(levelCounts.map(row => [row.key, row.roadmap_count]))

  return {
    categories,
    topics,
    levels: MODULE_LEVELS.map(key => ({ key, roadmap_count: counts.get(key) ?? 0 })),
    duration: {
      min_weeks: duration?.min_weeks ?? null,
      max_weeks: duration?.max_weeks ?? null
    },
    duration_ranges: ROADMAP_DURATION_FILTERS.map((range, index) => ({
      key: range.key,
      label: range.label,
      roadmap_count: [
        duration?.up_to_4_count,
        duration?.from_5_to_12_count,
        duration?.over_12_count
      ][index] ?? 0
    })),
    progress_statuses: ROADMAP_PROGRESS_STATUS_FILTERS.map(item => ({
      key: item.key,
      label: item.label,
      roadmap_count: item.key === 'completed'
        ? progress.completed
        : item.key === 'in_progress'
          ? progress.inProgress
          : progress.notStarted
    })),
    unclassified_roadmaps: unclassifiedCount
  }
}

export function emptyCatalogMetadata() {
  return {
    categories: [],
    topics: [],
    levels: MODULE_LEVELS.map(key => ({ key, roadmap_count: 0 })),
    duration: { min_weeks: null, max_weeks: null },
    duration_ranges: ROADMAP_DURATION_FILTERS.map(range => ({
      key: range.key,
      label: range.label,
      roadmap_count: 0
    })),
    progress_statuses: ROADMAP_PROGRESS_STATUS_FILTERS.map(item => ({
      key: item.key,
      label: item.label,
      roadmap_count: 0
    })),
    unclassified_roadmaps: 0
  }
}

function hasActiveCatalogCriteria(search?: RoadmapSearchQuery, filters?: RoadmapCatalogFilters) {
  return Boolean(
    search?.normalizedQuery ||
    filters?.categories.length ||
    filters?.topics.length ||
    filters?.levels.length ||
    filters?.durations.length ||
    filters?.progressStatuses.length
  )
}

export type ContentService = ReturnType<typeof makeContentService>

export function makeContentService(ports: ContentPorts) {
  const { roadmaps, catalog, modules, lessons, imports, learnerProgress, unitOfWork } = ports

  async function attachUserProgress(visibleRows: Array<Record<string, unknown>>, scope: ContentReadScope) {
    if (!scope.user) return
    const userProgress = await learnerProgress.listUserRoadmapProgress(scope.user.id)
    const progressMap = new Map<number, string>()
    userProgress.forEach(item => {
      progressMap.set(item.roadmap_id, item.status === 'completed' ? 'completed' : 'in_progress')
    })
    visibleRows.forEach(row => {
      row.user_progress_status = progressMap.get(Number(row.id)) || 'not_started'
    })
  }

  async function syncModuleContents(moduleId: number, transform: (current: string[]) => string[] | null) {
    const moduleRow = await modules.findById(moduleId)
    if (!moduleRow) return

    const next = transform(asTextList(moduleRow.contents))
    if (next === null) return

    await modules.updateCore(moduleRow.id, {
      title: moduleRow.title,
      contents: JSON.stringify(next)
    })
  }

  return {
    // --- Catalog: search and filter metadata -------------------------------

    async searchCatalog(scope: ContentReadScope, search: RoadmapSearchQuery, filters?: RoadmapCatalogFilters) {
      if (!scope.allRoadmaps && scope.roadmapIds.length === 0) return []

      const rows = await catalog.listCatalogRows()
      const visibleRows = scope.allRoadmaps
        ? rows
        : rows.filter(row => scope.roadmapIds.includes(Number(row.id)))

      await attachUserProgress(visibleRows, scope)

      return filterAndRankRoadmaps(visibleRows, search, filters)
    },

    async getCatalogMetadata(scope: ContentReadScope, search?: RoadmapSearchQuery, filters?: RoadmapCatalogFilters) {
      const roadmapIds = scope.allRoadmaps ? null : scope.roadmapIds
      if (roadmapIds && roadmapIds.length === 0) return emptyCatalogMetadata()

      if (hasActiveCatalogCriteria(search, filters)) {
        const rows = await catalog.listCatalogRows()
        const visibleRows = scope.allRoadmaps
          ? rows
          : rows.filter(row => scope.roadmapIds.includes(Number(row.id)))

        await attachUserProgress(visibleRows, scope)
        return computeFilteredCatalogMetadata(visibleRows, search, filters)
      }

      const [categories, topics, duration] = await Promise.all([
        catalog.listCategoryCounts(roadmapIds),
        catalog.listTopicCounts(roadmapIds),
        catalog.getDurationStats(roadmapIds)
      ])

      const totalRoadmaps = duration?.total_count ?? 0
      const progress: ProgressStatusCounts = { completed: 0, inProgress: 0, notStarted: totalRoadmaps }

      if (scope.user) {
        const userProgress = await learnerProgress.listUserRoadmapProgress(scope.user.id)
        const visibleUserProgress = scope.allRoadmaps
          ? userProgress
          : userProgress.filter(item => scope.roadmapIds.includes(item.roadmap_id))

        progress.completed = visibleUserProgress.filter(item => item.status === 'completed').length
        progress.inProgress = visibleUserProgress.filter(item => item.status !== 'completed').length
        progress.notStarted = Math.max(0, totalRoadmaps - progress.completed - progress.inProgress)
      }

      const levelCounts = await catalog.listLevelCounts(roadmapIds)
      const unclassifiedCount = await catalog.countUnclassified(roadmapIds)

      return buildCatalogMetadata(
        { categories, topics, duration, levelCounts, unclassifiedCount },
        progress
      )
    },

    // --- Roadmaps ---------------------------------------------------------

    async createRoadmap(draft: RoadmapDraft): Promise<{ id: number; roadmap: RoadmapRecord | undefined; topics: string[] } | null> {
      const topics = draft.topics ?? []
      const id = await unitOfWork.run(async ({ roadmaps: txRoadmaps, metadata: txMetadata }) => {
        const insertedId = await txRoadmaps.insert({
          title: draft.title,
          description: draft.description || null,
          duration: draft.duration || null,
          durationWeeks: draft.durationWeeks,
          version: draft.version,
          publishedAt: draft.publishedAt
        })
        if (!insertedId) return null

        await txMetadata.save(insertedId, draft.category, topics)
        return insertedId
      })
      if (!id) return null

      return { id, roadmap: await roadmaps.findRecordById(id), topics }
    },

    /** Returns null when the roadmap does not exist. */
    async updateRoadmap(id: number, changes: RoadmapChanges): Promise<{ roadmap: RoadmapRecord | undefined; topics: string[] } | null> {
      const topics = changes.topics ?? []
      const hasCategory = changes.category !== undefined
      const hasTopics = changes.topics !== undefined

      const updated = await unitOfWork.run(async ({ roadmaps: txRoadmaps, metadata: txMetadata }) => {
        const updatedRows = await txRoadmaps.updateCore(id, {
          title: changes.title,
          description: changes.description || null,
          ...(changes.duration !== undefined ? { duration: changes.duration || null } : {}),
          ...(changes.durationWeeks
            ? { durationWeeks: { min: changes.durationWeeks.min, max: changes.durationWeeks.max } }
            : {}),
          ...(changes.version !== undefined ? { version: changes.version } : {}),
          ...(changes.publishedAt !== undefined ? { publishedAt: changes.publishedAt } : {})
        })
        if (!updatedRows) return false

        if (hasCategory || hasTopics) {
          const currentCategory = hasCategory
            ? changes.category
            : await txRoadmaps.findCategoryLabelById(id)
          const currentTopics = hasTopics ? topics : await txMetadata.getTopics(String(id))
          await txMetadata.save(
            String(id),
            currentCategory,
            Array.isArray(currentTopics) ? currentTopics.map((topic: any) => topic.label ?? topic) : []
          )
        }
        return true
      })
      if (!updated) return null

      return { roadmap: await roadmaps.findRecordById(id), topics }
    },

    /**
     * Deleting is idempotent: a missing roadmap still succeeds, but `deleted`
     * reports whether a row was actually removed (affected-row count, so no
     * racy pre-check decides the outcome). `title` is only used for auditing.
     */
    async deleteRoadmap(id: number): Promise<{ deleted: boolean; title: string | null }> {
      const title = await roadmaps.findTitleById(id)
      const removed = await roadmaps.delete(id)
      return { deleted: removed > 0, title }
    },

    async findModuleRoadmapId(moduleId: number): Promise<number | null> {
      const moduleRow = await modules.findById(moduleId)
      return moduleRow ? Number(moduleRow.roadmap_id) : null
    },

    async findLessonRoadmapId(lessonId: number): Promise<number | null> {
      const lesson = await lessons.findWithRoadmapId(lessonId)
      return lesson ? Number(lesson.roadmap_id) : null
    },

    // --- Modules ----------------------------------------------------------

    async listModules(scope: ContentReadScope, roadmapId?: number): Promise<ModuleRecord[]> {
      if (roadmapId) {
        if (!scopeAllowsRoadmap(scope, roadmapId)) return []
        return modules.findByRoadmapId(roadmapId)
      }

      if (!scope.allRoadmaps && scope.roadmapIds.length === 0) return []
      if (!scope.allRoadmaps) return modules.findByRoadmapIds(scope.roadmapIds)

      return modules.findAll()
    },

    async createModule(draft: ModuleDraft) {
      const id = await modules.insert({
        roadmap_id: draft.roadmap_id,
        title: draft.title,
        level: draft.level,
        duration: draft.duration || null,
        duration_weeks_min: draft.durationWeeks.min,
        duration_weeks_max: draft.durationWeeks.max
      })
      return { id, module: await modules.findById(id) }
    },

    /** Returns null when the module does not exist. */
    async updateModule(id: number, changes: ModuleChanges): Promise<{ module: ModuleRecord | undefined } | null> {
      const updatedRows = await modules.updateCore(id, {
        title: changes.title,
        ...(changes.level !== undefined ? { level: changes.level } : {}),
        ...(changes.duration !== undefined ? { duration: changes.duration || null } : {}),
        ...(changes.durationWeeks
          ? { durationWeeks: { min: changes.durationWeeks.min, max: changes.durationWeeks.max } }
          : {}),
        ...(changes.objective !== undefined ? { objective: changes.objective || null } : {}),
        ...(changes.importance !== undefined ? { importance: changes.importance || null } : {}),
        ...(changes.evaluation !== undefined ? { evaluation: changes.evaluation || null } : {}),
        ...(changes.contents !== undefined
          ? { contents: changes.contents === null ? null : JSON.stringify(changes.contents) }
          : {}),
        ...(changes.practical_activity !== undefined
          ? { practical_activity: changes.practical_activity === null ? null : JSON.stringify(changes.practical_activity) }
          : {}),
        ...(changes.deliverable_evidence !== undefined
          ? { deliverable_evidence: changes.deliverable_evidence === null ? null : JSON.stringify(changes.deliverable_evidence) }
          : {}),
        ...(changes.official_resources !== undefined
          ? { official_resources: changes.official_resources === null ? null : JSON.stringify(changes.official_resources) }
          : {}),
        ...(changes.support_videos !== undefined
          ? { support_videos: changes.support_videos === null ? null : JSON.stringify(changes.support_videos) }
          : {})
      })
      if (!updatedRows) return null

      if (Array.isArray(changes.contents) && changes.contents.length > 0) {
        const existingLessons = await lessons.findByModuleId(id)
        const existingTitles = new Set(existingLessons.map(lesson => lesson.title.trim().toLowerCase()))

        for (const rawTitle of changes.contents) {
          const title = rawTitle.trim()
          const normalizedTitle = title.toLowerCase()
          if (!title || existingTitles.has(normalizedTitle)) continue

          await lessons.insert({ module_id: id, title })
          existingTitles.add(normalizedTitle)
        }
      }

      return { module: await modules.findById(id) }
    },

    /** Returns the deleted module, or null when it does not exist. */
    async deleteModule(id: number): Promise<ModuleRecord | null> {
      const moduleRow = await modules.findById(id)
      if (!moduleRow) return null

      await modules.delete(id)
      return moduleRow
    },

    async getModuleQuizBank(moduleId: number): Promise<ModuleQuizBankState | null> {
      const moduleRow = await modules.findQuizSourceById(moduleId)
      if (!moduleRow) return null

      return {
        module_id: moduleRow.id,
        roadmap_id: moduleRow.roadmap_id,
        title: moduleRow.title,
        pass_percentage: moduleRow.quiz_pass_percentage ?? null,
        max_attempts: moduleRow.quiz_max_attempts ?? null,
        cooldown_minutes: moduleRow.quiz_cooldown_minutes ?? null,
        questions: parseQuizBankEntries(moduleRow.quiz_bank).map(normalizeEditableQuizQuestion)
      }
    },

    async updateModuleQuizBank(
      moduleId: number,
      input: {
        questions: EditableQuizQuestion[]
        pass_percentage: number | null
        max_attempts: number | null
        cooldown_minutes: number | null
      }
    ): Promise<ModuleQuizBankState | null> {
      // An emptied bank is stored as '[]', not NULL: the seed sync fills NULL
      // banks of bundled modules and would bring the removed quiz back.
      const serializedBank = JSON.stringify(input.questions.map(question => ({
        type: question.type,
        question: question.question,
        options: question.options,
        answer: question.answer,
        ...(question.explanation ? { explanation: question.explanation } : {})
      })))

      const updatedRows = await modules.updateQuiz(moduleId, {
        quiz_bank: serializedBank,
        quiz_pass_percentage: input.pass_percentage,
        quiz_max_attempts: input.max_attempts,
        quiz_cooldown_minutes: input.cooldown_minutes
      })
      if (!updatedRows) return null

      return this.getModuleQuizBank(moduleId)
    },

    // --- Lessons ----------------------------------------------------------

    async listLessons(scope: ContentReadScope, moduleId: number): Promise<LessonRecord[]> {
      const moduleRow = await modules.findById(moduleId)
      if (!moduleRow || !scopeAllowsRoadmap(scope, moduleRow.roadmap_id)) return []
      return lessons.findByModuleId(moduleId)
    },

    /** Returns the lesson without its roadmap id, or null when hidden or missing. */
    async getLesson(scope: ContentReadScope, id: number): Promise<LessonRecord | null> {
      const lesson = await lessons.findWithRoadmapId(id)
      if (!lesson) return null
      if (!scopeAllowsRoadmap(scope, lesson.roadmap_id)) return null

      const { roadmap_id: _roadmapId, ...lessonBody } = lesson
      return lessonBody
    },

    async createLesson(draft: { module_id: number; title: string; description?: string | null; content?: string | null }) {
      const id = await lessons.insert({
        module_id: draft.module_id,
        title: draft.title,
        ...(draft.description !== undefined ? { description: draft.description || null } : {}),
        ...(draft.content !== undefined ? { content: draft.content || null } : {})
      })
      const lesson = await lessons.findById(id)
      const cleanTitle = draft.title.trim()

      if (cleanTitle) {
        await syncModuleContents(draft.module_id, current => {
          const normalized = cleanTitle.toLowerCase()
          if (current.some(item => item.trim().toLowerCase() === normalized)) return null
          return [...current, cleanTitle]
        })
      }

      return { id, lesson }
    },

    async updateLesson(
      id: number,
      changes: { title: string; description?: string | null; content?: string | null; completed: boolean }
    ): Promise<{ lesson: LessonRecord | undefined; previous: LessonRecord } | null> {
      const previous = await lessons.findById(id)
      if (!previous) return null

      const hasDescription = changes.description !== undefined
      const normalizedDescription = hasDescription ? (changes.description || null) : undefined
      const hasContent = changes.content !== undefined
      const normalizedContent = hasContent ? (changes.content || null) : undefined

      const updatedRows = await lessons.update(id, {
        title: changes.title,
        completed: changes.completed,
        ...(hasDescription ? { description: normalizedDescription } : {}),
        ...(hasContent ? { content: normalizedContent } : {})
      })
      if (!updatedRows) return null

      const prevNormalized = previous.title.trim().toLowerCase()
      const nextTitle = changes.title.trim()

      if (previous.module_id && nextTitle && previous.title.trim() !== nextTitle) {
        await syncModuleContents(previous.module_id, current => {
          let replaced = false
          const seen = new Set<string>()
          const updated: string[] = []

          for (const item of current) {
            const matchesOld = item.trim().toLowerCase() === prevNormalized
            if (matchesOld) replaced = true
            const candidate = matchesOld ? nextTitle : item.trim()
            const key = candidate.toLowerCase()
            if (!candidate || seen.has(key)) continue
            seen.add(key)
            updated.push(candidate)
          }

          return replaced ? updated : null
        })
      }

      return {
        previous,
        lesson: {
          ...previous,
          title: changes.title,
          description: hasDescription ? (normalizedDescription ?? null) : (previous.description ?? null),
          content: hasContent ? (normalizedContent ?? null) : (previous.content ?? null),
          completed: changes.completed ? 1 : 0
        }
      }
    },

    /** Returns the deleted lesson, or null when it does not exist. */
    async deleteLesson(id: number): Promise<LessonRecord | null> {
      const lesson = await lessons.findById(id)
      if (!lesson) return null

      await lessons.delete(id)

      const targetNormalized = lesson.title.trim().toLowerCase()
      if (lesson.module_id && targetNormalized) {
        await syncModuleContents(lesson.module_id, current => {
          const filtered = current.filter(item => item.trim().toLowerCase() !== targetNormalized)
          return filtered.length !== current.length ? filtered : null
        })
      }

      return lesson
    },

    // --- Import / export --------------------------------------------------

    /** Existing roadmap with the same title, which an import would touch. */
    async findImportTarget(title: string) {
      return (await imports.findByTitle(title)) ?? null
    },

    async importRoadmap(
      roadmap: NormalizedRoadmapImport,
      strategy: RoadmapImportStrategy
    ): Promise<{ status: 'ok'; result: ImportResult } | { status: 'conflict'; code: 'already_exists' | 'not_found' }> {
      try {
        return { status: 'ok', result: await imports.persist(roadmap, strategy) }
      } catch (error) {
        if (error instanceof RoadmapImportConflictError) return { status: 'conflict', code: error.code }
        throw error
      }
    },

    exportRoadmap(roadmapId: number | string) {
      return imports.exportRoadmap(roadmapId)
    }
  }
}

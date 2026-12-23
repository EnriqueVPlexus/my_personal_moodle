import { LESSON_CONTENT_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'

/**
 * SQLite twin of migrations/0016_ai_capstone_lessons.ts (SQLite does not run
 * the Kysely migrations). Restructures the last module of the AI roadmap from
 * its 26 old auto-generated fragments into the 5 lessons the seed now defines.
 * Keep both files in sync: the migration is self-contained (production images
 * ship `migrations/` without `lib/`), so the title lists live in both.
 *
 * Acts only when the module's lessons are exactly the old fragments AND none
 * has learner progress (completed flag, user_lesson_progress row, or
 * current_lesson_id); otherwise it warns and leaves everything alone.
 * Idempotent, and a no-op when the roadmap or module does not exist.
 */
export const AI_CAPSTONE_ROADMAP_TITLE = 'Roadmap IA para SRE/DevOps - Versión 2.0'
export const AI_CAPSTONE_MODULE_TITLE = 'Proyecto final y posicionamiento profesional'

export const AI_CAPSTONE_NEW_LESSON_TITLES = [
  'Cómo afrontar el proyecto final',
  'Proyecto: AI Incident Copilot',
  'Proyecto: Runbook RAG Assistant',
  'Proyecto: LLMOps Starter Kit',
  'Posicionamiento profesional: CV, LinkedIn y demo'
]

export const AI_CAPSTONE_OLD_LESSON_TITLES = [
  'AI Incident Copilot',
  'Copiloto SRE que analiza alertas, logs y eventos de Kubernetes/OpenShift, consulta runbooks por RAG y propone diagnóstico, mitigación y comunicación.',
  'Debe incluir: FastAPI',
  'Debe incluir: RAG',
  'Debe incluir: tool calling simulado',
  'Debe incluir: Docker',
  'Debe incluir: Kubernetes/OpenShift manifests',
  'Debe incluir: Prometheus/Grafana',
  'Debe incluir: Langfuse o MLflow',
  'Debe incluir: controles OWASP LLM',
  'Runbook RAG Assistant',
  'Asistente RAG sobre documentación técnica con referencias, feedback, evaluación y trazabilidad.',
  'Debe incluir: ingesta de documentos',
  'Debe incluir: vector store',
  'Debe incluir: respuestas con fuentes',
  'Debe incluir: evaluación',
  'Debe incluir: dashboard',
  'LLMOps Starter Kit',
  'Plantilla reutilizable para desplegar apps LLM con CI/CD, observabilidad, prompt management, seguridad y documentación.',
  'Debe incluir: estructura limpia',
  'Debe incluir: CI/CD',
  'Debe incluir: Dockerfile',
  'Debe incluir: Helm/Kustomize',
  'Debe incluir: tests',
  'Debe incluir: README profesional',
  'Debe incluir: ADR'
]

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()
const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((item, i) => item === b[i])

function parseList(input: unknown): string[] {
  try {
    const parsed = typeof input === 'string' ? JSON.parse(input) : input
    return Array.isArray(parsed) ? parsed.map(item => String(item ?? '').trim()) : []
  } catch {
    return []
  }
}

/** Returns how many modules were restructured. */
export async function restructureAiCapstoneLessons(db: DatabaseClient): Promise<number> {
  // Cheap pre-check outside the lock so normal startups never take it.
  const probe = await db.get<{ count: number | string }>(
    'SELECT COUNT(*) AS count FROM lessons WHERE title = ?',
    [AI_CAPSTONE_OLD_LESSON_TITLES[0]]
  )
  if (Number(probe?.count ?? 0) === 0) return 0

  return withBootstrapLock(db, LESSON_CONTENT_LOCK, async (tx) => {
    const roadmaps = await tx.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps')
    const roadmapIds = roadmaps.filter(row => norm(row.title) === norm(AI_CAPSTONE_ROADMAP_TITLE)).map(row => row.id)
    let restructured = 0

    for (const roadmapId of roadmapIds) {
      const modules = await tx.all<{ id: number; title: string; contents: string | null }>(
        'SELECT id, title, contents FROM modules WHERE roadmap_id = ?',
        [roadmapId]
      )

      for (const mod of modules.filter(row => norm(row.title) === norm(AI_CAPSTONE_MODULE_TITLE))) {
        const lessons = await tx.all<{ id: number; title: string; completed: number | null }>(
          'SELECT id, title, completed FROM lessons WHERE module_id = ? ORDER BY id',
          [mod.id]
        )
        const titles = lessons.map(lesson => String(lesson.title ?? '').trim())
        if (sameList(titles, AI_CAPSTONE_NEW_LESSON_TITLES)) continue
        if (!sameList(titles, AI_CAPSTONE_OLD_LESSON_TITLES)) {
          console.warn(`AI capstone lessons: module ${mod.id} differs from the old auto-generated set, left untouched`)
          continue
        }

        const lessonIds = lessons.map(lesson => lesson.id)
        const marks = lessonIds.map(() => '?').join(', ')
        const progress = await tx.get(`SELECT id FROM user_lesson_progress WHERE lesson_id IN (${marks}) LIMIT 1`, lessonIds)
        const current = await tx.get(`SELECT id FROM user_roadmap_progress WHERE current_lesson_id IN (${marks}) LIMIT 1`, lessonIds)
        if (progress || current || lessons.some(lesson => Number(lesson.completed ?? 0) !== 0)) {
          console.warn(`AI capstone lessons: module ${mod.id} has learner progress, left untouched`)
          continue
        }

        await tx.run('DELETE FROM lessons WHERE module_id = ?', [mod.id])
        for (const title of AI_CAPSTONE_NEW_LESSON_TITLES) {
          await tx.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [mod.id, title])
        }
        if (sameList(parseList(mod.contents), AI_CAPSTONE_OLD_LESSON_TITLES)) {
          await tx.run('UPDATE modules SET contents = ? WHERE id = ?', [JSON.stringify(AI_CAPSTONE_NEW_LESSON_TITLES), mod.id])
        }
        console.info(`AI capstone lessons: module ${mod.id} restructured into ${AI_CAPSTONE_NEW_LESSON_TITLES.length} lessons`)
        restructured += 1
      }
    }
    return restructured
  })
}

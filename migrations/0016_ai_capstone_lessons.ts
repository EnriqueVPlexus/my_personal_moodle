import { Kysely } from 'kysely'

/**
 * Restructures the last module of the AI roadmap ("Proyecto final y
 * posicionamiento profesional") from 26 one-line fragments into 5 lessons.
 *
 * Before this change the seed had no `topics` for that module, so the seed
 * turned the practical activity into lessons ("AI Incident Copilot", the
 * project description, "Debe incluir: FastAPI", ...). New installs now get the
 * 5 lessons straight from the seed; this migration brings EXISTING Postgres
 * databases in line (SQLite databases get the same fix at startup from
 * lib/persistence/bootstrap/aiCapstoneLessons.ts, since SQLite does not run
 * these migrations).
 *
 * Safe by construction:
 *  - The module is matched by roadmap title + module title (trim and
 *    case-insensitive). Missing roadmap/module: nothing happens.
 *  - Only acts when the module's lessons are EXACTLY the 26 old auto-generated
 *    fragments (OLD_LESSON_TITLES, a frozen snapshot of what the seed derived;
 *    this file is self-contained because production images ship `migrations/`
 *    without `lib/`). Anything else (admin edits, other titles) is left alone.
 *  - Skips with console.warn when any of those lessons has learner progress:
 *    a `user_lesson_progress` row, `lessons.completed` set, or a
 *    `user_roadmap_progress.current_lesson_id` pointing at it.
 *  - Deleting lessons would cascade into `user_lesson_progress` and null
 *    `current_lesson_id`, which is why the progress guard comes first.
 *  - Idempotent: when the module already has exactly the 5 new titles, nothing
 *    happens. The module's `contents` is rewritten too, but only while it still
 *    holds the old 26 fragments.
 *
 * Kysely wraps migrations in a transaction on PostgreSQL, so delete + insert is
 * atomic. `down` is a no-op: the fragments are not worth recreating.
 */
const ROADMAP_TITLE = 'Roadmap IA para SRE/DevOps - Versión 2.0'
const MODULE_TITLE = 'Proyecto final y posicionamiento profesional'

const NEW_LESSON_TITLES = [
  'Cómo afrontar el proyecto final',
  'Proyecto: AI Incident Copilot',
  'Proyecto: Runbook RAG Assistant',
  'Proyecto: LLMOps Starter Kit',
  'Posicionamiento profesional: CV, LinkedIn y demo'
]

const OLD_LESSON_TITLES = [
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

export async function up(db: Kysely<any>): Promise<void> {
  const roadmaps = await db.selectFrom('roadmaps').select(['id', 'title']).execute()
  const roadmapIds = roadmaps.filter(row => norm(row.title) === norm(ROADMAP_TITLE)).map(row => row.id)
  if (roadmapIds.length === 0) return

  const modules = await db
    .selectFrom('modules')
    .select(['id', 'title', 'contents'])
    .where('roadmap_id', 'in', roadmapIds)
    .execute()

  for (const mod of modules.filter(row => norm(row.title) === norm(MODULE_TITLE))) {
    const lessons = await db
      .selectFrom('lessons')
      .select(['id', 'title', 'completed'])
      .where('module_id', '=', mod.id)
      .orderBy('id', 'asc')
      .execute()
    const titles = lessons.map(lesson => String(lesson.title ?? '').trim())

    if (sameList(titles, NEW_LESSON_TITLES)) continue
    if (!sameList(titles, OLD_LESSON_TITLES)) {
      console.warn(`0016: module ${mod.id} lessons differ from the old auto-generated set, left untouched`)
      continue
    }

    const lessonIds = lessons.map(lesson => lesson.id)
    const progress = await db
      .selectFrom('user_lesson_progress')
      .select('id')
      .where('lesson_id', 'in', lessonIds)
      .limit(1)
      .executeTakeFirst()
    const current = await db
      .selectFrom('user_roadmap_progress')
      .select('id')
      .where('current_lesson_id', 'in', lessonIds)
      .limit(1)
      .executeTakeFirst()
    if (progress || current || lessons.some(lesson => Number(lesson.completed ?? 0) !== 0)) {
      console.warn(`0016: module ${mod.id} has learner progress on its lessons, left untouched`)
      continue
    }

    await db.deleteFrom('lessons').where('module_id', '=', mod.id).execute()
    await db
      .insertInto('lessons')
      .values(NEW_LESSON_TITLES.map(title => ({ module_id: mod.id, title, completed: 0 })))
      .execute()

    if (sameList(parseList(mod.contents), OLD_LESSON_TITLES)) {
      await db
        .updateTable('modules')
        .set({ contents: JSON.stringify(NEW_LESSON_TITLES) })
        .where('id', '=', mod.id)
        .execute()
    }
    console.info(`0016: module ${mod.id} restructured from ${lessons.length} fragments into ${NEW_LESSON_TITLES.length} lessons`)
  }
}

export async function down(_db: Kysely<any>): Promise<void> {
  // No-op: the 26 auto-generated fragments are not recreated.
}

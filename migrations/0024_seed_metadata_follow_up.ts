import { createHash } from 'node:crypto'
import { CompiledQuery, Kysely } from 'kysely'

/**
 * Four module columns whose seed text changed after 0023, which stays as
 * published: the DevOps monitoring activity (Docker Compose), the OWASP 2026
 * resource of the AI security module and the AI capstone activity and
 * deliverables (one mandatory project, two optional).
 *
 * Same rule as 0023: modules are matched by roadmap and module title (trim and
 * case-insensitive) and a column is written only while it is NULL/blank or still
 * holds a value published earlier (`from`, sha256). Anything else is an admin
 * edit: it is kept and reported. Idempotent.
 *
 * Self-contained because production images ship `migrations/` without `lib/`.
 * SQLite runs this logic at startup (lib/persistence/bootstrap/seedMetadataSync.ts).
 *
 * `down` is a no-op: restoring outdated content is not worth it.
 */
export type FollowUpFix = {
  roadmap: string
  module: string
  column: 'practical_activity' | 'official_resources' | 'deliverable_evidence'
  from: string[]
  to: string
}

export const FOLLOW_UP_FIXES: FollowUpFix[] = [
  {"roadmap":"Roadmap desde 0 a DevOps Junior","module":"Fase 3 - Monitoring y logging","column":"practical_activity","from":["c38c748774474c20ec23a5b00aea8a6587220bc5b52ca61da24765429a129b5c"],"to":"[\"Levantar Prometheus y Grafana con Docker Compose.\",\"Crear o importar un dashboard básico.\",\"Instalar Loki o configurar Fluentd para centralizar logs.\",\"Consultar logs de una app desplegada.\",\"Definir una alerta simple o explicar cómo se haría.\"]"},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","module":"Seguridad, privacidad y gobierno de IA","column":"official_resources","from":["2516a52a19cd601364cad2b11c8711e660c3d75b15e25302c0fa0a86019411b1","cfda0202d2fe8d6d0988cb28116f5f8dd9c4b27eec1d191ac6701ba831badaf3","40fd9e59301f32c7400809a0918625cfa34d7eaec5f430af0976db7d358be4a8"],"to":"[{\"label\":\"OWASP Gen AI Security Project - OWASP Top 10 for LLM Applications 2026\",\"url\":\"https://genai.owasp.org/top-10-for-llm-applications-2026/\"},{\"label\":\"NIST - AI Risk Management Framework\",\"url\":\"https://www.nist.gov/itl/ai-risk-management-framework\"}]"},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","module":"Proyecto final y posicionamiento profesional","column":"practical_activity","from":["a73d67b3978e8c166b391e071d27d129a3ba87fcb83fa35f37f6988d6eed6327","8b1899e6d6bcca17c422593944871de2caa9ad7db2b2aa852799bfee9c2a72d5"],"to":"[\"AI Incident Copilot\",\"Proyecto obligatorio. Copiloto SRE que analiza alertas, logs y eventos de Kubernetes/OpenShift, consulta runbooks por RAG y propone diagnóstico, mitigación y comunicación.\",\"Debe incluir: FastAPI\",\"Debe incluir: RAG\",\"Debe incluir: tool calling simulado\",\"Debe incluir: Docker\",\"Debe incluir: Kubernetes/OpenShift manifests\",\"Debe incluir: Prometheus/Grafana\",\"Debe incluir: Langfuse o MLflow\",\"Debe incluir: controles OWASP LLM\",\"Runbook RAG Assistant\",\"Proyecto opcional. Asistente RAG sobre documentación técnica con referencias, feedback, evaluación y trazabilidad.\",\"Debe incluir: ingesta de documentos\",\"Debe incluir: vector store\",\"Debe incluir: respuestas con fuentes\",\"Debe incluir: evaluación\",\"Debe incluir: dashboard\",\"LLMOps Starter Kit\",\"Proyecto opcional. Plantilla reutilizable para desplegar apps LLM con CI/CD, observabilidad, prompt management, seguridad y documentación.\",\"Debe incluir: estructura limpia\",\"Debe incluir: CI/CD\",\"Debe incluir: Dockerfile\",\"Debe incluir: Helm/Kustomize\",\"Debe incluir: tests\",\"Debe incluir: README profesional\",\"Debe incluir: ADR\",\"Headline LinkedIn: SRE / DevOps especializado en AI Platform, MLOps y LLMOps\",\"About LinkedIn: SRE/DevOps con experiencia en Kubernetes/OpenShift, observabilidad, CI/CD y operación de plataformas críticas, especializado en llevar soluciones de IA generativa a producción mediante RAG, LLMOps, seguridad, trazabilidad y automatización de incidentes.\",\"Skill CV/LinkedIn: Generative AI\",\"Skill CV/LinkedIn: LLMOps\",\"Skill CV/LinkedIn: MLOps\",\"Skill CV/LinkedIn: RAG\",\"Skill CV/LinkedIn: Prompt Engineering\",\"Skill CV/LinkedIn: AI Observability\",\"Skill CV/LinkedIn: AI Governance\",\"Skill CV/LinkedIn: KServe\",\"Skill CV/LinkedIn: LangChain\",\"Skill CV/LinkedIn: Langfuse\",\"Skill CV/LinkedIn: MLflow\",\"Skill CV/LinkedIn: Azure OpenAI\",\"Skill CV/LinkedIn: AWS Bedrock\",\"Skill CV/LinkedIn: Google Gemini Enterprise Agent Platform (antes Vertex AI)\"]"},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","module":"Proyecto final y posicionamiento profesional","column":"deliverable_evidence","from":["aadadcfbee28c879e71ad5e8b86c3c2b31ed64f8231075db998b4ac7d6eac53f"],"to":"[\"1 repositorio público o interno documentado del proyecto obligatorio (AI Incident Copilot); los otros dos proyectos son opcionales y suman un repositorio cada uno.\",\"1 artículo LinkedIn por proyecto completado.\",\"CV actualizado con bloque AI Platform / LLMOps.\",\"Diagrama C4 o arquitectura por proyecto completado.\",\"Demo grabada de 3-5 minutos.\"]"}
]

/** What the sync needs from a database; SQL uses `?` placeholders. */
type Store = {
  all(query: string, params?: unknown[]): Promise<any[]>
  run(query: string, params?: unknown[]): Promise<{ changes?: number }>
}

const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()

/** Reads only: the columns to write and what is left alone. */
export async function planFollowUpSync(store: Pick<Store, 'all'>) {
  const writes: Array<{ id: number; fix: FollowUpFix; stored: string | null }> = []
  const skipped: string[] = []
  const rows = await store.all(
    `SELECT m.id, r.title AS roadmap_title, m.title, m.practical_activity, m.official_resources, m.deliverable_evidence
     FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id ORDER BY m.id`
  )
  for (const fix of FOLLOW_UP_FIXES) {
    for (const row of rows) {
      if (norm(row.roadmap_title) !== norm(fix.roadmap) || norm(row.title) !== norm(fix.module)) continue
      const stored: string | null = row[fix.column] ?? null
      if (stored === fix.to) continue
      const known = norm(stored) === '' || fix.from.includes(createHash('sha256').update(String(stored), 'utf8').digest('hex'))
      if (known) writes.push({ id: row.id, fix, stored })
      else skipped.push(`modules ${row.id} ("${row.title}") ${fix.column} was edited: kept`)
    }
  }
  return { writes, skipped }
}

/** Plans and applies; returns how many rows changed. Run it inside a transaction. */
export async function syncFollowUp(store: Store): Promise<number> {
  const { writes, skipped } = await planFollowUpSync(store)
  for (const note of skipped) console.warn(`Seed sync: ${note}`)
  let changed = 0
  for (const { id, fix, stored } of writes) {
    // Compare-and-set on the value read, so a concurrent edit wins. `column` is a constant.
    const guard = stored === null ? 'IS NULL' : '= ?'
    const result = await store.run(
      `UPDATE modules SET ${fix.column} = ? WHERE id = ? AND ${fix.column} ${guard}`,
      stored === null ? [fix.to, id] : [fix.to, id, stored]
    )
    if (!result.changes) continue
    console.info(`Seed sync: modules ${id} ${fix.column} updated`)
    changed += result.changes
  }
  return changed
}

export async function up(db: Kysely<any>): Promise<void> {
  const execute = (query: string, params: unknown[] = []) => {
    let index = 0
    return db.executeQuery<any>(CompiledQuery.raw(query.replace(/\?/g, () => `$${++index}`), params))
  }
  await syncFollowUp({
    all: async (query, params) => (await execute(query, params)).rows,
    run: async (query, params) => ({ changes: Number((await execute(query, params)).numAffectedRows ?? 0) })
  })
}

export async function down(_db: Kysely<any>): Promise<void> {
  // No-op: outdated content is not restored.
}

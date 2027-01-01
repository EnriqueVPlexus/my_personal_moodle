import { createHash } from 'node:crypto'
import { CompiledQuery, Kysely } from 'kysely'

/**
 * Seed columns that changed after 0024: module levels (one level criterion),
 * declared durations (AWS, DevOps, AI; with the AI monthly plan and stack in
 * `methodology`), resource and video links, the AI capstone activity and the AWS
 * account module (both sign-up flows).
 *
 * Same rule as 0023/0024, which stay as published: rows are matched by roadmap
 * and module title (trim and case-insensitive) and a column is written only
 * while it is NULL/blank or still holds a value published earlier (`from`,
 * sha256; numbers for the week columns). Anything else is an admin edit: it is
 * kept and reported. Duration text and both week bounds change together or not
 * at all. Idempotent; a no-op on an empty database. `from` was derived by
 * running the seeding code of every commit in the history of the seeds.
 *
 * Self-contained because production images ship `migrations/` without `lib/`.
 * SQLite runs this logic at startup (lib/persistence/bootstrap/seedMetadataSync.ts).
 * A later migration of the same kind only needs `columnSync(ITS_FIXES)`.
 *
 * `down` is a no-op: restoring outdated content is not worth it.
 */
export type SeedFix = {
  roadmap: string
  /** Absent for a column of `roadmaps`. */
  module?: string
  column: string
  from: Array<string | number>
  /** `null`: the seed has no value. Never written. */
  to: string | number | null
}

/** What a sync needs from a database; SQL uses `?` placeholders. */
export type SyncStore = {
  all(query: string, params?: unknown[]): Promise<any[]>
  run(query: string, params?: unknown[]): Promise<{ changes?: number }>
}

export const SEED_FIXES: SeedFix[] = [
  {"roadmap":"DevSecOps y seguridad de la cadena de suministro","module":"Seguridad de IaC y políticas cloud","column":"support_videos","from":["333f8405411cecbb6696d442148fc35dfa5acad3d07b12c7ebc70b37b4daa093"],"to":"[{\"label\":\"Open Policy Agent community\",\"url\":\"https://www.youtube.com/@openpolicyagent8458\"}]"},
  {"roadmap":"DevSecOps y seguridad de la cadena de suministro","module":"Seguridad de imágenes y registros de contenedores","column":"support_videos","from":["f14cf677cb111de8cb3df5e835e0215df0a85bf19311636d12e3163a1596e592"],"to":"[{\"label\":\"Docker\",\"url\":\"https://www.youtube.com/@DockerInc\"}]"},
  {"roadmap":"GitOps y CI/CD avanzado con GitHub Actions y Argo CD","module":"Fundamentos de GitHub Actions","column":"level","from":["d0c2ebfa3490d41a60d9f79491d3be1d8631b32b51755737ebe7041ef241f374"],"to":"intermediate"},
  {"roadmap":"GitOps y CI/CD avanzado con GitHub Actions y Argo CD","module":"Principios de CI/CD y GitOps","column":"level","from":["d0c2ebfa3490d41a60d9f79491d3be1d8631b32b51755737ebe7041ef241f374"],"to":"intermediate"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"Arquitectura y ciclo de vida de un clúster","column":"official_resources","from":["9a6454d4762c189de8501b1a52de834879e7fb9f50480836dc4a6ea3ef7ae40d"],"to":"[{\"label\":\"Kubernetes: Cluster Architecture\",\"url\":\"https://kubernetes.io/docs/concepts/architecture/\"},{\"label\":\"Kubernetes: Cluster Administration\",\"url\":\"https://kubernetes.io/docs/concepts/cluster-administration/\"},{\"label\":\"Red Hat OpenShift 4.22: Control plane\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/discover-about_control_planes\"},{\"label\":\"Red Hat OpenShift 4.22: Understanding development\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/develop-developing_containerized_applications\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"Identidad, RBAC y seguridad de Pods","column":"official_resources","from":["8163911bef5db08ecd8faf5513221e8d40677991896e5048162ac6116029316f"],"to":"[{\"label\":\"Kubernetes: RBAC good practices\",\"url\":\"https://kubernetes.io/docs/concepts/security/rbac-good-practices/\"},{\"label\":\"Kubernetes: Pod Security Standards\",\"url\":\"https://kubernetes.io/docs/concepts/security/pod-security-standards/\"},{\"label\":\"Kubernetes: Good practices for Secrets\",\"url\":\"https://kubernetes.io/docs/concepts/security/secrets-good-practices/\"},{\"label\":\"OpenShift 4.22: managing Security Context Constraints\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/secure-security_context_constraints_about\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"Multi-tenancy, Projects y guardrails de plataforma","column":"official_resources","from":["346ffcdaab9352948fc171f971646e1b47a5bff765304bd5225b0a23020228c8"],"to":"[{\"label\":\"Kubernetes: Multi-tenancy\",\"url\":\"https://kubernetes.io/docs/concepts/security/multi-tenancy/\"},{\"label\":\"Kubernetes: Resource Quotas\",\"url\":\"https://kubernetes.io/docs/concepts/policy/resource-quotas/\"},{\"label\":\"OpenShift 4.22: compute resource quotas\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/optimize-admin_quota_overview\"},{\"label\":\"OpenShift 4.22: authorization and projects\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/secure-manage_cluster_authorization_and_rbac_permissions_con\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"OpenShift: Projects, Routes y publicación de aplicaciones","column":"official_resources","from":["a124e8a31193cb89366c11b4c17be903e8f5138e34af18e2b41ce3de253b11d5"],"to":"[{\"label\":\"Red Hat OpenShift 4.22: ingress and load balancing\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/networking-nw_understanding_networking_managing_traffic_entering_leaving\"},{\"label\":\"Red Hat OpenShift 4.22: Routes and ingress controllers\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/networking-nw_ne_openshift_ingress\"},{\"label\":\"Red Hat OpenShift 4.22: projects and namespaces\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/secure-manage_cluster_authorization_and_rbac_permissions_con\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"OpenShift: arquitectura, Operators y extensibilidad","column":"official_resources","from":["c854e4ce741054a7178448a7a05d9073f7bcc7ff551a071584b592d41688fd4b"],"to":"[{\"label\":\"Red Hat OpenShift 4.22: architecture and control plane\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/discover-about_control_planes\"},{\"label\":\"Red Hat OpenShift 4.22: understanding Operators\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/discover-operators_overview__default\"},{\"label\":\"Red Hat OpenShift 4.22: Operator Lifecycle Manager\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/discover-olm_overview__default\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"Operación diaria, upgrades y troubleshooting de OpenShift","column":"official_resources","from":["4a1ab1d3b6ef924135219f86fae66de1e5a5bb75cd4d73ffa32daaa251465cb2"],"to":"[{\"label\":\"Red Hat OpenShift 4.22: updating clusters\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/upgrade-intro_to_updates_intro\"},{\"label\":\"Red Hat OpenShift 4.22: validating an installation and cluster state\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/validate-validate_cluster_health_after_installation_intro\"},{\"label\":\"Kubernetes: Safely Drain a Node\",\"url\":\"https://kubernetes.io/docs/tasks/administer-cluster/safely-drain-node/\"},{\"label\":\"Kubernetes: Upgrade a Cluster\",\"url\":\"https://kubernetes.io/docs/tasks/administer-cluster/cluster-upgrade/\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"Platform Engineering: autoservicio y caminos de oro","column":"official_resources","from":["752bed9dca9515ecb1502a3b98fd1bc68a4bdbacba5a0a9cf7e4af00684209e3"],"to":"[{\"label\":\"CNCF Platforms White Paper\",\"url\":\"https://tag-app-delivery.cncf.io/whitepapers/platforms/\"},{\"label\":\"DORA: Platform Engineering capability\",\"url\":\"https://dora.dev/capabilities/platform-engineering/\"},{\"label\":\"OpenShift 4.22: understanding development\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/develop-developing_containerized_applications\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"Proyecto final: plataforma multi-equipo en Kubernetes y OpenShift","column":"official_resources","from":["1e95bfff4693612ba689ed0303c90ad046d3538cdaef23b004984f4f461f01ee"],"to":"[{\"label\":\"Kubernetes: Multi-tenancy\",\"url\":\"https://kubernetes.io/docs/concepts/security/multi-tenancy/\"},{\"label\":\"Kubernetes: Cluster Administration\",\"url\":\"https://kubernetes.io/docs/concepts/cluster-administration/\"},{\"label\":\"Red Hat OpenShift: architecture and platform operations\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/discover-understand_platform_architecture_con\"},{\"label\":\"CNCF Platforms White Paper\",\"url\":\"https://tag-app-delivery.cncf.io/whitepapers/platforms/\"}]"},
  {"roadmap":"Kubernetes y OpenShift para Platform Engineers","module":"Storage, StatefulSets y protección de datos","column":"official_resources","from":["726f13e83f2c990b9bb1f9c9c517bdcff19d368fe3fe7d764ec2d8de38ee8302"],"to":"[{\"label\":\"Kubernetes: Storage\",\"url\":\"https://kubernetes.io/docs/concepts/storage/\"},{\"label\":\"Kubernetes: Persistent Volumes\",\"url\":\"https://kubernetes.io/docs/concepts/storage/persistent-volumes/\"},{\"label\":\"Kubernetes: StatefulSets\",\"url\":\"https://kubernetes.io/docs/concepts/workloads/controllers/statefulset/\"},{\"label\":\"OpenShift 4.22: persistent storage overview\",\"url\":\"https://docs.redhat.com/en/documentation/openshift_container_platform/4.22/storage-storage_persistent_storage_overview_2\"}]"},
  {"roadmap":"Roadmap AWS para cantera junior DevOps","column":"duration","from":[],"to":"12 o 13 semanas"},
  {"roadmap":"Roadmap AWS para cantera junior DevOps","column":"duration_weeks_max","from":[12],"to":13},
  {"roadmap":"Roadmap AWS para cantera junior DevOps","column":"duration_weeks_min","from":[11],"to":12},
  {"roadmap":"Roadmap AWS para cantera junior DevOps","module":"Cuenta AWS, Free Tier, seguridad inicial y control de costes","column":"deliverable_evidence","from":["11c2e2a3e6d0d905ed27416ce1a53a5672822a51063d2a8bbff45b702d0da051"],"to":"[\"Captura de la alerta de presupuesto creada (sin datos personales)\",\"Captura de MFA activo en tu identidad de inicio de sesión (root, AWS Builder ID o proveedor), ocultando datos sensibles\",\"Lista de comprobación de limpieza de recursos\"]"},
  {"roadmap":"Roadmap AWS para cantera junior DevOps","module":"Cuenta AWS, Free Tier, seguridad inicial y control de costes","column":"importance","from":["7a20f6f7f098e9a3b3acd99d4bf68ef8eaee59bea83b7320a686cd62ea945b94"],"to":"Abrir una cuenta sin proteger la identidad que la controla ni vigilar el consumo es la causa más habitual de sustos de facturación y de incidentes de seguridad. Este módulo fija los hábitos que se aplican en todos los laboratorios posteriores."},
  {"roadmap":"Roadmap AWS para cantera junior DevOps","module":"Cuenta AWS, Free Tier, seguridad inicial y control de costes","column":"practical_activity","from":["e0e6cdd4da83338c8a71cd73e85487611f78827719efe830a901431915afef06"],"to":"[\"Crear la cuenta AWS (o usar la cuenta de laboratorio asignada) y revisar el plan activo (Billing and Cost Management en el registro clásico; AWS Settings en el nuevo)\",\"Activar MFA en tu identidad de inicio de sesión (root en el registro clásico; AWS Builder ID o proveedor en el nuevo)\",\"Crear una alerta de presupuesto con aviso por correo\",\"Redactar una lista de comprobación de limpieza de recursos para usar al final de cada práctica\"]"},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","column":"duration","from":["20ac854ebe355bde70290af8272a0dd324f18111ae0770daccf99f2b0ce582ca"],"to":"43 semanas"},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","column":"duration_weeks_max","from":[24],"to":43},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","column":"duration_weeks_min","from":[24],"to":43},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","column":"methodology","from":["299015dfa1cdbe5bd49f1b8be2d00d470f2bdc0911ad090932d3b6a6069d68c3","53a581b1b64f96ad3212e439eb0b91c79a596b8f0f37de9d71bf4bdf8147d03c"],"to":"[\"Duración estimada: 10 meses, 5-8 h/semana, compatible con trabajo a jornada completa.\",\"No buscar ser data scientist puro al inicio; priorizar AI Engineering, RAG, LLMOps, MLOps, seguridad y operación.\",\"Cada módulo debe producir un entregable reutilizable en GitHub o portfolio.\",\"Priorizar recursos oficiales y prácticos (hands-on); usar Udemy Business y LinkedIn Learning como refuerzo.\",\"Orientar todos los proyectos a casos reales de SRE: logs, alertas, runbooks, incidentes, Kubernetes/OpenShift, costes, observabilidad y automatización.\",\"Mes 1: Fundamentos de IA y Python para AI Engineering. Entregables: mapa conceptual IA/ML/GenAI/RAG/LLMOps, primer badge Google Skills.\",\"Mes 2: Python, prompt engineering e inicio de RAG. Entregables: AI Log Analyzer API, Prompt Pack SRE.\",\"Mes 3: RAG para runbooks y troubleshooting. Entregables: Runbook AI Assistant v1, documentación de arquitectura RAG.\",\"Mes 4: Agentes, tool calling y ChatOps. Entregables: SRE ChatOps Agent, threat model de agentes.\",\"Mes 5: Plataformas cloud de IA. Entregables: comparativa Azure/AWS/GCP.\",\"Mes 6: MLOps y LLMOps. Entregables: dashboard de métricas, documento de operación SRE.\",\"Mes 7: Kubernetes/OpenShift para IA. Entregables: despliegue en Kubernetes.\",\"Mes 8: Observabilidad, evaluación y calidad. Entregables: dashboard de observabilidad, documento de SLOs.\",\"Mes 9: Seguridad, privacidad y gobierno. Entregables: controles OWASP, política de uso seguro de IA.\",\"Mes 10: Proyecto final y posicionamiento profesional. Entregables: AI Incident Copilot (obligatorio), portfolio, LinkedIn/CV actualizado, opcionales: Runbook RAG Assistant y LLMOps Starter Kit.\",\"languages: Python, Bash, YAML\",\"backend: FastAPI, Pydantic, Uvicorn\",\"ai_frameworks: Hugging Face, OpenAI SDK, Azure AI Projects SDK, Google Gemini API\",\"rag: ChromaDB, pgvector\",\"mlops_llmops: MLflow, Langfuse\",\"platform: Docker, Kubernetes, OpenShift, Helm, Kustomize, KServe, Kubeflow\",\"observability: Prometheus, Grafana, OpenTelemetry\",\"security: OWASP Top 10 for LLM Apps, secret scanning, RBAC, policy-as-code\"]"},
  {"roadmap":"Roadmap IA para SRE/DevOps - Versión 2.0","module":"Proyecto final y posicionamiento profesional","column":"practical_activity","from":["8b1899e6d6bcca17c422593944871de2caa9ad7db2b2aa852799bfee9c2a72d5","a73d67b3978e8c166b391e071d27d129a3ba87fcb83fa35f37f6988d6eed6327","197365834aad62ba44bc2e64510eb9a90963bd1957f2c4bc5b44bd3395162491"],"to":"[\"AI Incident Copilot\",\"Proyecto obligatorio. Copiloto SRE que analiza alertas, logs y eventos de Kubernetes/OpenShift, consulta runbooks por RAG y propone diagnóstico, mitigación y comunicación.\",\"Debe incluir: FastAPI\",\"Debe incluir: RAG\",\"Debe incluir: tool calling simulado\",\"Debe incluir: Docker\",\"Debe incluir: Kubernetes/OpenShift manifests\",\"Debe incluir: Prometheus/Grafana\",\"Debe incluir: Langfuse o MLflow\",\"Debe incluir: controles OWASP LLM\",\"Runbook RAG Assistant\",\"Proyecto opcional. Asistente RAG sobre documentación técnica con referencias, feedback, evaluación y trazabilidad.\",\"Debe incluir: ingesta de documentos\",\"Debe incluir: vector store\",\"Debe incluir: respuestas con fuentes\",\"Debe incluir: evaluación\",\"Debe incluir: dashboard\",\"LLMOps Starter Kit\",\"Proyecto opcional. Plantilla reutilizable para desplegar apps LLM con CI/CD, observabilidad, prompt management, seguridad y documentación.\",\"Debe incluir: estructura limpia\",\"Debe incluir: CI/CD\",\"Debe incluir: Dockerfile\",\"Debe incluir: Helm/Kustomize\",\"Debe incluir: tests\",\"Debe incluir: README profesional\",\"Debe incluir: ADR\",\"Headline LinkedIn: SRE / DevOps especializado en AI Platform, MLOps y LLMOps\",\"About LinkedIn: SRE/DevOps con experiencia en Kubernetes/OpenShift, observabilidad, CI/CD y operación de plataformas críticas, especializado en llevar soluciones de IA generativa a producción mediante RAG, LLMOps, seguridad, trazabilidad y automatización de incidentes.\",\"Skill CV/LinkedIn: Generative AI\",\"Skill CV/LinkedIn: LLMOps\",\"Skill CV/LinkedIn: MLOps\",\"Skill CV/LinkedIn: RAG\",\"Skill CV/LinkedIn: Prompt Engineering\",\"Skill CV/LinkedIn: AI Observability\",\"Skill CV/LinkedIn: AI Governance\",\"Skill CV/LinkedIn: KServe\",\"Skill CV/LinkedIn: Langfuse\",\"Skill CV/LinkedIn: MLflow\",\"Skill CV/LinkedIn: Azure OpenAI\",\"Skill CV/LinkedIn: AWS Bedrock\",\"Skill CV/LinkedIn: Google Gemini Enterprise Agent Platform (antes Vertex AI)\"]"},
  {"roadmap":"Roadmap desde 0 a DevOps Junior","column":"duration","from":[],"to":"12 semanas"},
  {"roadmap":"Roadmap desde 0 a DevOps Junior","column":"duration_weeks_max","from":[],"to":12},
  {"roadmap":"Roadmap desde 0 a DevOps Junior","column":"duration_weeks_min","from":[],"to":12},
  {"roadmap":"Roadmap desde 0 a DevOps Junior","module":"Fase 4 - Pipeline de CI/CD","column":"level","from":["d21f85ea38166303ce58e06134b5cc4a5c900c409ab2a500ff7c9225109a09bb"],"to":"intermediate"},
  {"roadmap":"SRE y observabilidad para entornos cloud","module":"Diseño de fiabilidad y dependencias cloud","column":"official_resources","from":["ebd9e7a4f6475f90cbd43b58a9d05019394a1f084a422e40d12b7263f029dc8d"],"to":"[{\"label\":\"Google SRE Book: Addressing Cascading Failures\",\"url\":\"https://sre.google/sre-book/addressing-cascading-failures/\"},{\"label\":\"AWS Well-Architected: Reliability Pillar\",\"url\":\"https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html\"},{\"label\":\"Azure Well-Architected: Reliability\",\"url\":\"https://learn.microsoft.com/azure/well-architected/reliability/\"},{\"label\":\"Google Cloud Well-Architected Framework: Reliability\",\"url\":\"https://docs.cloud.google.com/architecture/framework/reliability\"}]"},
  {"roadmap":"SRE y observabilidad para entornos cloud","module":"Proyecto final: plataforma de fiabilidad cloud","column":"official_resources","from":["18f01a3dc28a3d20f9eedd990ac0f1e6b9963020646df7fdaf4f516d05044863"],"to":"[{\"label\":\"Google SRE Book\",\"url\":\"https://sre.google/sre-book/table-of-contents/\"},{\"label\":\"OpenTelemetry documentation\",\"url\":\"https://opentelemetry.io/docs/\"},{\"label\":\"Prometheus documentation\",\"url\":\"https://prometheus.io/docs/\"},{\"label\":\"AWS Well-Architected Framework\",\"url\":\"https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html\"},{\"label\":\"Azure Well-Architected Framework\",\"url\":\"https://learn.microsoft.com/azure/well-architected/\"},{\"label\":\"Google Cloud Well-Architected Framework\",\"url\":\"https://docs.cloud.google.com/architecture/framework\"}]"},
  {"roadmap":"SRE y observabilidad para entornos cloud","module":"Resiliencia, capacidad y recuperación","column":"official_resources","from":["87078580309e970cff623cdf624352e5a0ff6607b1134744673937e6794327e3"],"to":"[{\"label\":\"Google SRE Book: Handling Overload\",\"url\":\"https://sre.google/sre-book/handling-overload/\"},{\"label\":\"AWS Well-Architected: Reliability Pillar\",\"url\":\"https://docs.aws.amazon.com/wellarchitected/latest/reliability-pillar/welcome.html\"},{\"label\":\"Azure Well-Architected: Reliability testing\",\"url\":\"https://learn.microsoft.com/azure/well-architected/reliability/\"},{\"label\":\"Google Cloud: Reliability architecture\",\"url\":\"https://docs.cloud.google.com/architecture/framework/reliability\"}]"},
  {"roadmap":"Terraform y OpenTofu para Cloud Engineers","module":"Proyecto final: landing zone modular y gobernada","column":"official_resources","from":["e873529d330b1c99df1365b059b9ee05457e5624c0e728f5a27fd86b1ec219ff"],"to":"[{\"label\":\"Terraform documentation\",\"url\":\"https://developer.hashicorp.com/terraform/docs\"},{\"label\":\"OpenTofu documentation\",\"url\":\"https://opentofu.org/docs/\"},{\"label\":\"AWS Well-Architected Framework\",\"url\":\"https://docs.aws.amazon.com/wellarchitected/latest/framework/welcome.html\"},{\"label\":\"Azure Well-Architected Framework\",\"url\":\"https://learn.microsoft.com/azure/well-architected/\"},{\"label\":\"Google Cloud Well-Architected Framework\",\"url\":\"https://docs.cloud.google.com/architecture/framework\"}]"}
]

const DURATION_COLUMNS = ['duration', 'duration_weeks_min', 'duration_weeks_max']
const norm = (value: unknown) => String(value ?? '').trim().toLowerCase()

/** `null` when the column needs no write; `'edited'` when an admin owns it. */
function check(fix: SeedFix, stored: unknown): 'write' | 'edited' | null {
  if (norm(stored) === '') return fix.to === null ? null : 'write'
  const weeks = fix.column.startsWith('duration_weeks')
  const value = weeks ? Number(stored) : String(stored)
  if (value === fix.to) return null
  const known = weeks ? value : createHash('sha256').update(String(value), 'utf8').digest('hex')
  if (!fix.from.includes(known)) return 'edited'
  return fix.to === null ? null : 'write'
}

type Write = { table: 'roadmaps' | 'modules'; id: number; column: string; stored: unknown; value: unknown }

/** Reads only: the columns to write and what is left alone. */
export async function planColumnSync(store: Pick<SyncStore, 'all'>, fixes: SeedFix[]) {
  const writes: Write[] = []
  const skipped: string[] = []
  const roadmaps = await store.all('SELECT * FROM roadmaps ORDER BY id')
  const modules = await store.all(
    'SELECT m.*, r.title AS roadmap_title FROM modules m JOIN roadmaps r ON r.id = m.roadmap_id ORDER BY m.id'
  )

  const planRow = (table: Write['table'], row: any, rowFixes: SeedFix[]) => {
    const label = `${table} ${row.id} ("${row.title}")`
    const results = rowFixes.map(fix => ({ fix, result: check(fix, row[fix.column]) }))
    const durationEdited = results.some(r => DURATION_COLUMNS.includes(r.fix.column) && r.result === 'edited')
    for (const { fix, result } of results) {
      if (result === 'edited') skipped.push(`${label} ${fix.column} was edited: kept`)
      if (result !== 'write') continue
      if (durationEdited && DURATION_COLUMNS.includes(fix.column)) {
        skipped.push(`${label} ${fix.column} kept: the duration was edited`)
        continue
      }
      writes.push({ table, id: row.id, column: fix.column, stored: row[fix.column] ?? null, value: fix.to })
    }
  }

  for (const row of roadmaps) {
    planRow('roadmaps', row, fixes.filter(fix => !fix.module && norm(fix.roadmap) === norm(row.title)))
  }
  for (const row of modules) {
    planRow('modules', row, fixes.filter(fix =>
      fix.module !== undefined && norm(fix.roadmap) === norm(row.roadmap_title) && norm(fix.module) === norm(row.title)))
  }
  return { writes, skipped }
}

/** Plans and applies; returns how many rows changed. Run it inside a transaction. */
export async function syncColumns(store: SyncStore, fixes: SeedFix[]): Promise<number> {
  const { writes, skipped } = await planColumnSync(store, fixes)
  for (const note of skipped) console.warn(`Seed sync: ${note}`)
  let changed = 0
  for (const { table, id, column, stored, value } of writes) {
    // Compare-and-set on the value read, so a concurrent edit wins.
    // `table` and `column` come from the constants in this file, never from input.
    const guard = stored === null ? 'IS NULL' : '= ?'
    const result = await store.run(
      `UPDATE ${table} SET ${column} = ? WHERE id = ? AND ${column} ${guard}`,
      stored === null ? [value, id] : [value, id, stored]
    )
    if (!result.changes) continue
    console.info(`Seed sync: ${table} ${id} ${column} updated`)
    changed += result.changes
  }
  return changed
}

export function kyselyStore(db: Kysely<any>): SyncStore {
  const execute = (query: string, params: unknown[] = []) => {
    let index = 0
    return db.executeQuery<any>(CompiledQuery.raw(query.replace(/\?/g, () => `$${++index}`), params))
  }
  return {
    all: async (query, params) => (await execute(query, params)).rows,
    run: async (query, params) => ({ changes: Number((await execute(query, params)).numAffectedRows ?? 0) })
  }
}

export async function up(db: Kysely<any>): Promise<void> {
  await syncColumns(kyselyStore(db), SEED_FIXES)
}

export async function down(_db: Kysely<any>): Promise<void> {
  // No-op: outdated content is not restored.
}

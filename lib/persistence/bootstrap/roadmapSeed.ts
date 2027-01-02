import aiRoadmapSeed from './seeds/aiRoadmapSeed.json'
import azureRoadmapSeed from './seeds/azureRoadmapSeed.json'
import awsRoadmapSeed from './seeds/awsRoadmapSeed.json'
import devopsRoadmapSeed from './seeds/devopsRoadmapSeed.json'
import kubernetesPlatformRoadmapSeed from './seeds/kubernetesPlatformRoadmapSeed.json'
import devsecopsSupplyChainRoadmapSeed from './seeds/devsecopsSupplyChainRoadmapSeed.json'
import sreObservabilityCloudRoadmapSeed from './seeds/sreObservabilityCloudRoadmapSeed.json'
import terraformOpenTofuCloudEngineersRoadmapSeed from './seeds/terraformOpenTofuCloudEngineersRoadmapSeed.json'
import gitopsCicdAdvancedRoadmapSeed from './seeds/gitopsCicdAdvancedRoadmapSeed.json'
import finopsAwsCloudRoadmapSeed from './seeds/finopsAwsCloudRoadmapSeed.json'
import cloudComputingIntroRoadmapSeed from './seeds/cloudComputingIntroRoadmapSeed.json'
import linuxNetworkingFundamentalsRoadmapSeed from './seeds/linuxNetworkingFundamentalsRoadmapSeed.json'
import { DEFAULT_ROADMAP_VERSION, normalizePublishedAt, normalizeRoadmapVersion } from '../../domains/content/version'
import { normalizeModuleLevel, parseDurationWeeks } from '../../domains/content/metadata'
import { CATALOG_SEED_LOCK, withBootstrapLock } from './bootstrapLock'
import type { DatabaseClient } from '../database'
import { itemsWithoutRoadmap, recordExpansionLedger } from '../../../migrations/0027_roadmap_expansion_modules'
import { seedItemLedger } from './seedItemLedger'
import type { SyncStore } from '../../../migrations/0025_seed_levels_durations_links'
import { saveRoadmapMetadata } from '../../domains/content/repositories/metadataRepository'

type LearningResource = {
  label?: string
  title?: string
  provider?: string
  type?: string
  url?: string
}

type ProjectSeed =
  | {
      name?: string
      description?: string
      features?: string[]
      must_include?: string[]
    }
  | Array<{
      name?: string
      description?: string
      must_include?: string[]
    }>

export type RoadmapSeed = {
  title: string
  category?: string
  topics?: string[]
  duration?: string
  duration_weeks_min?: number
  duration_weeks_max?: number
  description?: string
  positioning_goal?: string
  target_profile?: string[]
  learning_principles?: string[]
  estimated_duration?: {
    total_months?: number
    weekly_commitment_hours?: string
    mode?: string
  }
  recommended_stack?: Record<string, string[]>
  suggested_monthly_plan?: Array<{
    month: number
    focus: string
    outputs?: string[]
  }>
  objectives?: string[]
  methodology?: string[]
  evaluation_weights?: Record<string, string>
  version?: string
  published_at?: string
  modules: Array<{
    position?: number
    title: string
    level?: string
    duration?: string
    duration_weeks?: number
    objective?: string
    goal?: string
    contents?: string[]
    topics?: string[]
    importance?: string
    importance_for_sre_devops?: string
    resources?: LearningResource[]
    official_resources?: Array<{ label: string; url?: string }>
    support_videos?: Array<{ label: string; url?: string }>
    practical_activity?: string | string[]
    project?: ProjectSeed
    portfolio_projects?: ProjectSeed
    linkedin_cv_positioning?: {
      headline?: string
      about_text?: string
      skills_to_add?: string[]
      headline_options?: string[]
      summary_keywords?: string[]
    }
    deliverable?: string | string[]
    deliverable_evidence?: string | string[]
    deliverables?: string[]
    evaluation?: string
    quiz?: Array<{
      question: string
      answer: string
      options?: string[]
      explanation?: string
      feedback?: string
      type?: 'multiple_choice' | 'true_false' | 'code_snippet'
    }>
  }>
}

type RoadmapModuleSeed = RoadmapSeed['modules'][number]
type RoadmapQuizQuestion = NonNullable<RoadmapModuleSeed['quiz']>[number]
type RoadmapQuizType = NonNullable<RoadmapQuizQuestion['type']>

/** A seed as imported from JSON, where the quiz `type` is any string. */
type RawRoadmapSeed = Omit<RoadmapSeed, 'modules'> & {
  modules: Array<Omit<RoadmapModuleSeed, 'quiz'> & {
    quiz?: Array<Omit<RoadmapQuizQuestion, 'type'> & { type?: string }>
  }>
}

function assertRoadmapQuizType(value: string | undefined): asserts value is RoadmapQuizType {
  if (value !== 'multiple_choice' && value !== 'true_false' && value !== 'code_snippet') {
    throw new Error(`Unsupported roadmap quiz type: ${value}`)
  }
}

function typedSeed(seed: RawRoadmapSeed): RoadmapSeed {
  return {
    ...seed,
    modules: seed.modules.map(module => ({
      ...module,
      quiz: module.quiz?.map(question => {
        assertRoadmapQuizType(question.type)
        return { ...question, type: question.type }
      })
    }))
  }
}

/**
 * Bundled roadmaps with a STABLE key. The key (never the title, which admins
 * may rename and migrations have changed) identifies a bundled roadmap in
 * `bundled_roadmap_seeds`. Never change an existing key; only append new ones.
 */
export type BundledRoadmap = { key: string; seed: RoadmapSeed }

export const bundledRoadmaps: BundledRoadmap[] = [
  { key: 'aws', seed: typedSeed(awsRoadmapSeed) },
  { key: 'ai', seed: typedSeed(aiRoadmapSeed) },
  { key: 'devops', seed: typedSeed(devopsRoadmapSeed) },
  { key: 'azure', seed: typedSeed(azureRoadmapSeed) },
  { key: 'kubernetesPlatform', seed: typedSeed(kubernetesPlatformRoadmapSeed) },
  { key: 'devsecopsSupplyChain', seed: typedSeed(devsecopsSupplyChainRoadmapSeed) },
  { key: 'sreObservabilityCloud', seed: typedSeed(sreObservabilityCloudRoadmapSeed) },
  { key: 'terraformOpenTofuCloudEngineers', seed: typedSeed(terraformOpenTofuCloudEngineersRoadmapSeed) },
  { key: 'gitopsCicdAdvanced', seed: typedSeed(gitopsCicdAdvancedRoadmapSeed) },
  { key: 'finopsAwsCloud', seed: typedSeed(finopsAwsCloudRoadmapSeed) },
  { key: 'cloudComputingIntro', seed: typedSeed(cloudComputingIntroRoadmapSeed) },
  { key: 'linuxNetworkingFundamentals', seed: typedSeed(linuxNetworkingFundamentalsRoadmapSeed) }
]

const roadmapSeeds: RoadmapSeed[] = bundledRoadmaps.map(entry => entry.seed)

const seedMetadata: Record<string, { category: string; topics: string[] }> = {
  'Roadmap AWS para cantera junior DevOps': {
    category: 'Cloud y DevOps',
    topics: ['AWS', 'Cloud', 'DevOps', 'Terraform', 'Docker', 'CI/CD']
  },
  'Roadmap IA para SRE/DevOps - Versión 2.0': {
    category: 'Inteligencia artificial',
    topics: ['IA generativa', 'SRE', 'DevOps', 'MLOps', 'LLMOps', 'Cloud']
  },
  'Roadmap desde 0 a DevOps Junior': {
    category: 'Cloud y DevOps',
    topics: ['Linux', 'Git', 'Cloud', 'Docker', 'Terraform', 'Ansible', 'Kubernetes', 'CI/CD']
  },
  'Microsoft Azure: fundamentos y servicios principales': {
    category: 'Cloud y DevOps',
    topics: ['Microsoft Azure', 'Cloud', 'Identidad', 'Redes', 'Seguridad', 'Gobernanza', 'Observabilidad', 'Bicep']
  },
  'Kubernetes y OpenShift para Platform Engineers': {
    category: 'Cloud y DevOps',
    topics: ['Kubernetes', 'OpenShift', 'Platform Engineering', 'Containers', 'Networking', 'Security', 'Storage', 'Multi-tenancy']
  },
  'DevSecOps y seguridad de la cadena de suministro': {
    category: 'Cloud y DevOps',
    topics: ['DevSecOps', 'Seguridad de la cadena de suministro', 'SBOM', 'SLSA', 'Sigstore', 'Seguridad cloud', 'CI/CD', 'Infrastructure as Code']
  },
  'SRE y observabilidad para entornos cloud': {
    category: 'Cloud y DevOps',
    topics: ['SRE', 'Cloud', 'Observabilidad', 'SLO', 'OpenTelemetry', 'Prometheus', 'Gestión de incidentes', 'Fiabilidad']
  },
  'Terraform y OpenTofu para Cloud Engineers': {
    category: 'Cloud y DevOps',
    topics: ['Terraform', 'OpenTofu', 'Infrastructure as Code', 'AWS', 'Microsoft Azure', 'Google Cloud', 'State Management', 'Cloud Governance']
  },
  'GitOps y CI/CD avanzado con GitHub Actions y Argo CD': {
    category: 'Cloud y DevOps',
    topics: ['GitOps', 'CI/CD', 'GitHub Actions', 'Argo CD', 'Kubernetes', 'Supply Chain Security', 'Progressive Delivery', 'Platform Engineering']
  },
  'FinOps para entornos AWS y cloud': {
    category: 'Cloud y DevOps',
    topics: ['FinOps', 'AWS', 'Cloud', 'Gestión de costes', 'FOCUS', 'Optimización de costes', 'Kubernetes', 'Gobernanza']
  },
  'Introducción a Cloud Computing': {
    category: 'Cloud y DevOps',
    topics: ['Cloud Computing', 'Cloud', 'AWS', 'Microsoft Azure', 'Google Cloud', 'Arquitectura cloud', 'Seguridad', 'Gestión de costes']
  },
  'Fundamentos de Linux y redes': {
    category: 'Cloud y DevOps',
    topics: ['Linux', 'Terminal', 'Bash', 'Redes', 'TCP/IP', 'DNS', 'HTTP y TLS', 'SSH', 'Cortafuegos', 'Diagnóstico']
  }
}

const iaModuleLevels = [
  'beginner', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
  'intermediate', 'advanced', 'advanced', 'advanced', 'advanced', 'advanced', 'capstone'
]

/**
 * Level = the prior knowledge a module needs, measured from zero (not from the
 * start of its roadmap), so levels compare across the whole catalog:
 *  - beginner: no technical background beyond everyday computer use;
 *  - intermediate: needs working knowledge of a base area the module does not
 *    teach (Git, shell, containers, cloud, programming...);
 *  - advanced: needs prior hands-on experience with the module's own subject,
 *    or several of those areas combined;
 *  - capstone: final project that integrates the roadmap.
 */
export const seedModuleLevels: Record<string, string[]> = {
  'Roadmap AWS para cantera junior DevOps': [
    'beginner', 'beginner', 'beginner', 'beginner', 'beginner', 'beginner',
    'beginner', 'beginner', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'intermediate', 'intermediate', 'capstone'
  ],
  'Roadmap IA para SRE/DevOps - Versión 2.0': iaModuleLevels,
  'Roadmap desde 0 a DevOps Junior': [
    'beginner', 'beginner', 'beginner', 'beginner', 'intermediate', 'intermediate',
    'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'advanced'
  ],
  'Microsoft Azure: fundamentos y servicios principales': [
    'beginner', 'beginner', 'beginner', 'beginner', 'beginner', 'beginner',
    'beginner', 'beginner', 'intermediate', 'beginner', 'beginner', 'beginner',
    'capstone'
  ],
  'Kubernetes y OpenShift para Platform Engineers': [
    'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'intermediate', 'intermediate', 'intermediate', 'intermediate', 'advanced', 'advanced',
    'capstone'
  ],
  'DevSecOps y seguridad de la cadena de suministro': [
    'beginner', 'beginner', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'advanced', 'advanced', 'advanced', 'advanced', 'advanced', 'advanced',
    'capstone'
  ],
  'SRE y observabilidad para entornos cloud': [
    'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'intermediate', 'advanced', 'advanced', 'advanced', 'advanced', 'advanced',
    'capstone'
  ],
  'Terraform y OpenTofu para Cloud Engineers': [
    'beginner', 'beginner', 'beginner', 'beginner', 'intermediate', 'intermediate',
    'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate', 'advanced',
    'advanced', 'advanced', 'capstone'
  ],
  'GitOps y CI/CD avanzado con GitHub Actions y Argo CD': [
    'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'intermediate', 'advanced', 'advanced', 'advanced', 'advanced', 'capstone'
  ],
  'FinOps para entornos AWS y cloud': [
    'beginner', 'beginner', 'beginner', 'intermediate', 'intermediate', 'intermediate',
    'intermediate', 'intermediate', 'advanced', 'advanced', 'advanced', 'advanced',
    'capstone'
  ],
  'Introducción a Cloud Computing': [
    'beginner', 'beginner', 'beginner', 'beginner', 'beginner', 'beginner',
    'beginner', 'beginner', 'intermediate', 'intermediate', 'intermediate', 'capstone'
  ],
  'Fundamentos de Linux y redes': [
    'beginner', 'beginner', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate', 'intermediate',
    'capstone'
  ]
}

const normalizeTitle = (value: unknown) => String(value ?? '').trim().toLowerCase()

export type EnsureBundledRoadmapsResult = { added: string[]; adopted: string[]; skipped: string[] }

/**
 * Makes sure every bundled roadmap exists in the catalog, without ever
 * touching what an admin did with it afterwards.
 *
 * `bundled_roadmap_seeds` records which bundled roadmaps (by stable key) were
 * ever seeded or adopted in this database. For each key NOT yet recorded:
 *  - a roadmap with the same (trimmed, case-insensitive) title exists: it is
 *    adopted (recorded, not modified);
 *  - an audit entry shows an admin already deleted a roadmap with that title
 *    (`roadmap.delete`): it is recorded as a tombstone and NOT recreated;
 *  - otherwise the full roadmap is created exactly like a fresh seed.
 * A recorded key is never processed again, so a roadmap an admin deleted
 * (the row survives with `roadmap_id` NULL) is not resurrected and one they
 * renamed is not duplicated.
 *
 * Everything runs in ONE transaction under the catalog-wide lock and the
 * tracking table is read AFTER the lock is held, so concurrent starts
 * (several processes, SQLite or Postgres) never insert a roadmap twice.
 * Newly created roadmaps get NO student access: grants stay explicit.
 */
export async function ensureBundledRoadmaps(
  db: DatabaseClient,
  bundled: BundledRoadmap[] = bundledRoadmaps
): Promise<EnsureBundledRoadmapsResult> {
  return withBootstrapLock(db, CATALOG_SEED_LOCK, async (tx) => {
    const result: EnsureBundledRoadmapsResult = { added: [], adopted: [], skipped: [] }
    const tracked = new Set(
      (await tx.all<{ seed_key: string }>('SELECT seed_key FROM bundled_roadmap_seeds')).map(row => row.seed_key)
    )
    const pending = bundled.filter(entry => !tracked.has(entry.key))
    if (pending.length === 0) return result

    const existingRoadmaps = await tx.all<{ id: number; title: string }>('SELECT id, title FROM roadmaps ORDER BY id')
    // A brand-new database (nothing tracked, no roadmaps) is plain first-time
    // seeding: no audit noise. Audit only additions to an existing install.
    const freshDatabase = tracked.size === 0 && existingRoadmaps.length === 0
    const deletedTitles = await loadDeletedRoadmapTitles(tx)

    for (const { key, seed } of pending) {
      const title = normalizeTitle(seed.title)
      const match = existingRoadmaps.find(row => normalizeTitle(row.title) === title)

      if (match) {
        await recordBundledSeed(tx, key, match.id)
        result.adopted.push(key)
        continue
      }
      if (deletedTitles.has(title)) {
        await recordBundledSeed(tx, key, null)
        result.skipped.push(key)
        continue
      }

      const roadmapId = await seedRoadmap(tx, seed)
      await recordBundledSeed(tx, key, roadmapId)
      result.added.push(key)
      if (!freshDatabase) await logSeedAdded(tx, key, seed.title, roadmapId)
    }

    // A seed just created its modules: note them, so that one an admin deletes
    // before the next start is not inserted again by the SQLite sync. The same
    // for a roadmap just recorded as deleted.
    if (result.added.length + result.skipped.length > 0 && tx.backend !== 'postgres') {
      const ledger = seedItemLedger(tx)
      await recordExpansionLedger(tx, ledger)
      for (const item of await retiredExpansionItems(tx, ledger)) await ledger.add(item)
    }

    return result
  })
}

/**
 * SQLite only. New items of a bundled roadmap that was already seeded here and
 * is not there any more (deleted or renamed). Once noted in the ledger, a roadmap
 * created later with that title gets none of them, as in Postgres.
 */
export async function retiredExpansionItems(
  store: Pick<SyncStore, 'all'>,
  ledger: Parameters<typeof itemsWithoutRoadmap>[1]
): Promise<string[]> {
  const tracked = new Set((await store.all('SELECT seed_key FROM bundled_roadmap_seeds')).map(row => row.seed_key))
  const seeded = new Set(
    bundledRoadmaps.filter(entry => tracked.has(entry.key)).map(entry => normalizeTitle(entry.seed.title))
  )
  return (await itemsWithoutRoadmap(store, ledger))
    .filter(item => seeded.has(normalizeTitle(item.roadmap)))
    .map(item => item.key)
}

async function recordBundledSeed(tx: DatabaseClient, key: string, roadmapId: number | null) {
  await tx.run('INSERT INTO bundled_roadmap_seeds (seed_key, roadmap_id) VALUES (?, ?)', [key, roadmapId])
}

/** Normalized titles of roadmaps an admin deleted before the tombstone table existed. */
async function loadDeletedRoadmapTitles(tx: DatabaseClient): Promise<Set<string>> {
  const titles = new Set<string>()
  const rows = await tx.all<{ details: string | null }>(
    "SELECT details FROM audit_logs WHERE action = 'roadmap.delete'"
  )
  for (const row of rows) {
    try {
      const title = JSON.parse(row.details ?? '')?.title
      if (typeof title === 'string' && title.trim()) titles.add(normalizeTitle(title))
    } catch {
      // Unparseable details: no usable signal, ignore the row.
    }
  }
  return titles
}

/** System audit entry (no actor) for a roadmap added by a later release. */
async function logSeedAdded(tx: DatabaseClient, key: string, title: string, roadmapId: number) {
  console.info(`Bundled roadmap added to the catalog: ${title} (${key})`)
  await tx.run(
    `INSERT INTO audit_logs (actor_user_id, actor_email, action, entity_type, entity_id, details, ip_address, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      null,
      null, // no actor: the audit UI shows "Sistema"
      'roadmap.seed_added',
      'roadmap',
      String(roadmapId),
      JSON.stringify({ title, seed_key: key }),
      null,
      null,
      new Date().toISOString()
    ]
  )
}

async function seedRoadmap(db: any, seed: RoadmapSeed): Promise<number> {
  const roadmapColumns = buildRoadmapColumns(seed)
  const normalizedModules = seed.modules.map((moduleSeed, index) => normalizeModuleSeed(
    moduleSeed,
    index,
    seedModuleLevels[seed.title]?.[index]
  ))
  const existing = await db.get('SELECT id, version, published_at FROM roadmaps WHERE title = ?', [seed.title])
  let roadmapId = existing?.id
  const version = normalizeRoadmapVersion(seed.version) || existing?.version || DEFAULT_ROADMAP_VERSION
  const publishedAt = normalizePublishedAt(seed.published_at) || existing?.published_at || new Date().toISOString()

  if (roadmapId) {
    await db.run(
      `UPDATE roadmaps
       SET description = ?, duration = ?, objectives = ?, methodology = ?, evaluation_weights = ?,
           duration_weeks_min = ?, duration_weeks_max = ?, version = ?, published_at = ?
       WHERE id = ?`,
      [
        roadmapColumns.description,
        roadmapColumns.duration,
        roadmapColumns.objectives,
        roadmapColumns.methodology,
        roadmapColumns.evaluation_weights,
        roadmapColumns.duration_weeks_min,
        roadmapColumns.duration_weeks_max,
        version,
        publishedAt,
        roadmapId
      ]
    )
  } else {
    const result = await db.run(
      `INSERT INTO roadmaps (
         title, description, duration, objectives, methodology, evaluation_weights,
         duration_weeks_min, duration_weeks_max, version, published_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        seed.title,
        roadmapColumns.description,
        roadmapColumns.duration,
        roadmapColumns.objectives,
        roadmapColumns.methodology,
        roadmapColumns.evaluation_weights,
        roadmapColumns.duration_weeks_min,
        roadmapColumns.duration_weeks_max,
        version,
        publishedAt
      ]
    )
    roadmapId = result.lastID
  }

  const metadata = seedMetadata[seed.title]
  await saveRoadmapMetadata(
    db,
    roadmapId,
    seed.category ?? metadata?.category,
    seed.topics ?? metadata?.topics ?? []
  )

  for (const [index, moduleSeed] of seed.modules.entries()) {
    const normalizedModule = normalizedModules[index]
    const columns = buildModuleColumns(moduleSeed, normalizedModule)
    const moduleRow = await db.get(
      'SELECT id FROM modules WHERE roadmap_id = ? AND (position = ? OR title = ?)',
      [roadmapId, normalizedModule.position, normalizedModule.title]
    )

    const values = [
      roadmapId,
      columns.position,
      columns.title,
      columns.duration,
      columns.duration_weeks_min,
      columns.duration_weeks_max,
      columns.level,
      columns.objective,
      columns.contents,
      columns.importance,
      columns.official_resources,
      columns.support_videos,
      columns.practical_activity,
      columns.deliverable_evidence,
      columns.evaluation,
      columns.quiz_bank
    ]

    let moduleId: number | undefined = moduleRow?.id

    if (moduleRow?.id) {
      await db.run(
        `UPDATE modules
         SET roadmap_id = ?, position = ?, title = ?, duration = ?,
             duration_weeks_min = ?, duration_weeks_max = ?, level = ?, objective = ?, contents = ?,
             importance = ?, official_resources = ?, support_videos = ?, practical_activity = ?,
             deliverable_evidence = ?, evaluation = ?, quiz_bank = ?
         WHERE id = ?`,
        [...values, moduleRow.id]
      )
    } else {
      const insertResult = await db.run(
        `INSERT INTO modules (
          roadmap_id, position, title, duration, duration_weeks_min, duration_weeks_max, level,
          objective, contents, importance,
          official_resources, support_videos, practical_activity, deliverable_evidence, evaluation, quiz_bank
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        values
      )
      moduleId = insertResult.lastID
    }

    if (moduleId) {
      await ensureSeededModuleLessons(db, moduleId, normalizedModule)
    }
  }

  return roadmapId
}

function parseModuleStringList(input: unknown): string[] {
  if (Array.isArray(input)) {
    return input.map(item => String(item ?? '').trim()).filter(Boolean)
  }
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) return []
    try {
      const parsed = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parsed.map(item => String(item ?? '').trim()).filter(Boolean)
      }
      if (typeof parsed === 'string' && parsed.trim()) {
        return [parsed.trim()]
      }
    } catch {
      return [trimmed]
    }
  }
  return []
}

/**
 * Derives ordered lesson titles for a seeded or imported module from its
 * `contents` list, falling back to `practical_activity` or the module title.
 */
export function deriveModuleLessonTitles(
  contentsInput: unknown,
  practicalActivityInput?: unknown,
  moduleTitle?: string
): string[] {
  const contents = parseModuleStringList(contentsInput)
  if (contents.length > 0) return contents

  const practicalActivities = parseModuleStringList(practicalActivityInput)
  if (practicalActivities.length > 0) return practicalActivities

  const cleanTitle = typeof moduleTitle === 'string' ? moduleTitle.trim() : ''
  return cleanTitle ? [`Estudio y práctica: ${cleanTitle}`] : []
}

async function ensureSeededModuleLessons(
  db: any,
  moduleId: number,
  normalizedModule: ReturnType<typeof normalizeModuleSeed>
) {
  const existing = await db.get('SELECT COUNT(*) AS count FROM lessons WHERE module_id = ?', [moduleId])
  if (Number(existing?.count ?? 0) > 0) return

  const lessonTitles = deriveModuleLessonTitles(
    normalizedModule.contents,
    normalizedModule.practical_activity,
    normalizedModule.title
  )

  for (const title of lessonTitles) {
    await db.run('INSERT INTO lessons (module_id, title, completed) VALUES (?, ?, 0)', [moduleId, title])
  }
}

/**
 * Roadmap columns exactly as the seed stores them. Exported (with
 * `buildModuleColumns`) so data migrations can reuse the seed's normalization
 * and stay byte-identical to a fresh seed.
 */
export function buildRoadmapColumns(seed: RoadmapSeed) {
  const normalizedModules = seed.modules.map((moduleSeed, index) => normalizeModuleSeed(
    moduleSeed,
    index,
    seedModuleLevels[seed.title]?.[index]
  ))
  const evaluationWeights = seed.evaluation_weights ?? {
    'Entregables prácticos': '40%',
    'Proyecto final': '30%',
    'Portfolio y documentación': '20%',
    'Credenciales y posicionamiento': '10%'
  }
  const displayedDuration = seed.duration ?? (
    seed.estimated_duration?.total_months ? `${seed.estimated_duration.total_months} meses` : null
  )
  const parsedRoadmapDuration = parseDurationWeeks(displayedDuration)
  const moduleDuration = normalizedModules.reduce((total, module) => ({
    min: total.min + (module.duration_weeks_min ?? 0),
    max: total.max + (module.duration_weeks_max ?? 0)
  }), { min: 0, max: 0 })

  return {
    description: seed.description ?? seed.positioning_goal ?? null,
    duration: displayedDuration,
    objectives: JSON.stringify(normalizeRoadmapObjectives(seed)),
    methodology: JSON.stringify(normalizeRoadmapMethodology(seed)),
    evaluation_weights: JSON.stringify(evaluationWeights),
    duration_weeks_min: seed.duration_weeks_min ?? parsedRoadmapDuration.min ?? (moduleDuration.min || null),
    duration_weeks_max: seed.duration_weeks_max ?? parsedRoadmapDuration.max ?? (moduleDuration.max || null)
  }
}

/** Module columns exactly as the seed stores them (JSON columns already stringified). */
export function buildModuleColumns(
  moduleSeed: RoadmapSeed['modules'][number],
  normalizedModule: ReturnType<typeof normalizeModuleSeed>
) {
  const deliverableEvidence = moduleSeed.deliverable_evidence ?? moduleSeed.deliverable ?? null
  const quiz = moduleSeed.quiz ?? []

  return {
    position: normalizedModule.position,
    title: normalizedModule.title,
    duration: normalizedModule.duration,
    duration_weeks_min: normalizedModule.duration_weeks_min,
    duration_weeks_max: normalizedModule.duration_weeks_max,
    level: normalizedModule.level,
    objective: normalizedModule.objective,
    contents: JSON.stringify(normalizedModule.contents),
    importance: normalizedModule.importance,
    official_resources: JSON.stringify(normalizedModule.official_resources),
    support_videos: JSON.stringify(normalizedModule.support_videos),
    practical_activity: JSON.stringify(normalizedModule.practical_activity),
    deliverable_evidence: JSON.stringify(normalizedModule.deliverable_evidence ?? deliverableEvidence),
    evaluation: normalizedModule.evaluation,
    quiz_bank: quiz.length > 0 ? JSON.stringify(quiz) : null
  }
}

/** A seed normalized to stored columns: the roadmap and each module, in seed order. */
export function buildSeedColumns(seed: RoadmapSeed) {
  return {
    roadmap: buildRoadmapColumns(seed),
    modules: seed.modules.map((moduleSeed, index) => buildModuleColumns(
      moduleSeed,
      normalizeModuleSeed(moduleSeed, index, seedModuleLevels[seed.title]?.[index])
    ))
  }
}

/** The built-in catalog seeds, in seeding order. */
export const catalogSeeds: RoadmapSeed[] = roadmapSeeds

function normalizeRoadmapObjectives(seed: RoadmapSeed) {
  if (seed.objectives?.length) return seed.objectives

  return [
    seed.positioning_goal,
    seed.target_profile?.length ? `Perfil objetivo: ${seed.target_profile.join(', ')}` : null,
    ...(seed.learning_principles ?? [])
  ].filter((item): item is string => Boolean(item))
}

function normalizeRoadmapMethodology(seed: RoadmapSeed) {
  if (seed.methodology?.length) return seed.methodology

  const duration = seed.estimated_duration
    ? `Duración estimada: ${seed.estimated_duration.total_months ?? '?'} meses, ${seed.estimated_duration.weekly_commitment_hours ?? '?'} h/semana, ${seed.estimated_duration.mode ?? 'modalidad flexible'}.`
    : null
  const monthlyPlan = seed.suggested_monthly_plan?.map(month => {
    const outputs = month.outputs?.length ? ` Entregables: ${month.outputs.join(', ')}.` : ''
    return `Mes ${month.month}: ${month.focus}.${outputs}`
  }) ?? []
  const stack = seed.recommended_stack
    ? Object.entries(seed.recommended_stack).map(([area, items]) => `${area}: ${items.join(', ')}`)
    : []

  return [
    duration,
    ...(seed.learning_principles ?? []),
    ...monthlyPlan,
    ...stack
  ].filter((item): item is string => Boolean(item))
}

export function normalizeModuleSeed(
  moduleSeed: RoadmapSeed['modules'][number],
  index: number,
  defaultLevel?: string
) {
  const project = moduleSeed.project ?? moduleSeed.portfolio_projects
  const resources = moduleSeed.resources ?? []
  const isSupportCourse = (resource: LearningResource) =>
    resource.type === 'linkedin_learning' ||
    resource.type === 'udemy_business_search' ||
    resource.type === 'udemy_business'
  const officialResources = moduleSeed.official_resources ?? resources
    .filter(resource => !isSupportCourse(resource))
    .map(toLearningLink)
  const supportResources = moduleSeed.support_videos ?? resources
    .filter(isSupportCourse)
    .map(toLearningLink)

  const duration = moduleSeed.duration ?? (
    moduleSeed.duration_weeks ? `${moduleSeed.duration_weeks} ${moduleSeed.duration_weeks === 1 ? 'semana' : 'semanas'}` : null
  )
  const durationWeeks = moduleSeed.duration_weeks
    ? { min: moduleSeed.duration_weeks, max: moduleSeed.duration_weeks }
    : parseDurationWeeks(duration)

  return {
    position: moduleSeed.position ?? index,
    title: moduleSeed.title,
    duration,
    duration_weeks_min: durationWeeks.min,
    duration_weeks_max: durationWeeks.max,
    level: normalizeModuleLevel(moduleSeed.level) ?? normalizeModuleLevel(defaultLevel),
    objective: moduleSeed.objective ?? moduleSeed.goal ?? null,
    contents: moduleSeed.contents ?? moduleSeed.topics ?? normalizeProjectTopics(project),
    importance: moduleSeed.importance ?? moduleSeed.importance_for_sre_devops ?? normalizeProjectDescription(project),
    official_resources: officialResources,
    support_videos: supportResources,
    practical_activity: moduleSeed.practical_activity ?? normalizeProjectActivity(project, moduleSeed.linkedin_cv_positioning),
    deliverable_evidence: moduleSeed.deliverable_evidence ?? moduleSeed.deliverable ?? moduleSeed.deliverables ?? null,
    evaluation: moduleSeed.evaluation ?? defaultEvaluation(moduleSeed.quiz)
  }
}

function toLearningLink(resource: LearningResource) {
  return {
    label: [resource.provider, resource.title ?? resource.label].filter(Boolean).join(' - '),
    url: resource.url
  }
}

function normalizeProjectTopics(project?: ProjectSeed) {
  if (Array.isArray(project)) {
    return project.flatMap(item => [
      item.name,
      item.description,
      ...(item.must_include ?? []).map(feature => `Debe incluir: ${feature}`)
    ]).filter((item): item is string => Boolean(item))
  }

  return [
    project?.name,
    project?.description,
    ...(project?.features ?? project?.must_include ?? [])
  ].filter((item): item is string => Boolean(item))
}

function normalizeProjectDescription(project?: ProjectSeed) {
  if (Array.isArray(project)) return 'El módulo se orienta a elegir y cerrar una pieza de portfolio profesional.'
  return project?.description ?? null
}

function normalizeProjectActivity(
  project?: ProjectSeed,
  positioning?: RoadmapSeed['modules'][number]['linkedin_cv_positioning']
) {
  const projectItems = normalizeProjectTopics(project)
  const positioningItems = [
    positioning?.headline ? `Headline LinkedIn: ${positioning.headline}` : null,
    positioning?.about_text ? `About LinkedIn: ${positioning.about_text}` : null,
    ...(positioning?.skills_to_add ?? []).map(item => `Skill CV/LinkedIn: ${item}`),
    ...(positioning?.headline_options ?? []).map(item => `Headline LinkedIn: ${item}`),
    ...(positioning?.summary_keywords ?? []).map(item => `Keyword CV/LinkedIn: ${item}`)
  ].filter((item): item is string => Boolean(item))

  return [...projectItems, ...positioningItems]
}

// `evaluation` is public: never derive it from the quiz questions or answers.
function defaultEvaluation(quiz?: unknown[]) {
  if (!quiz?.length) return 'Evaluación mediante revisión de entregables y defensa técnica.'
  return 'Evaluación mediante quiz del módulo, revisión de entregables y defensa técnica.'
}

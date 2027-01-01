import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import sqlite3 from 'sqlite3'
import { open } from 'sqlite'

const originalCwd = process.cwd()

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
  delete process.env.ADMIN_EMAIL
  delete process.env.ADMIN_PASSWORD
})

describe('SQLite database bootstrap', () => {
  it('upgrades a legacy catalog without losing existing roadmaps', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-db-legacy-'))
    const dataDir = path.join(tmp, 'data')
    fs.mkdirSync(dataDir)
    const legacyDb = await open({ filename: path.join(dataDir, 'dev.db'), driver: sqlite3.Database })
    await legacyDb.exec(`
      CREATE TABLE roadmaps (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT, duration TEXT);
      CREATE TABLE modules (id INTEGER PRIMARY KEY AUTOINCREMENT, roadmap_id INTEGER NOT NULL, title TEXT NOT NULL, duration TEXT);
      INSERT INTO roadmaps (id, title, description, duration) VALUES (50, 'Ruta interna', 'Contenido propio', '3 semanas');
      INSERT INTO modules (id, roadmap_id, title, duration) VALUES (60, 50, 'Módulo propio', '2 semanas');
    `)
    await legacyDb.close()
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const db = await openDb()
    const roadmap = await db.get(
      'SELECT title, category_id, duration_weeks_min, duration_weeks_max, version, published_at FROM roadmaps WHERE id = 50'
    )
    const moduleRow = await db.get(
      'SELECT title, level, duration_weeks_min, duration_weeks_max FROM modules WHERE id = 60'
    )

    expect(roadmap).toMatchObject({
      title: 'Ruta interna',
      version: 'v1.0.0',
      category_id: null,
      duration_weeks_min: 3,
      duration_weeks_max: 3
    })
    expect(moduleRow).toMatchObject({
      title: 'Módulo propio',
      level: null,
      duration_weeks_min: 2,
      duration_weeks_max: 2
    })
    await db.close()
  })

  it('migrates schema, seeds the roadmap catalog and creates an env admin', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-db-'))
    process.chdir(tmp)
    process.env.ADMIN_EMAIL = 'ADMIN@EXAMPLE.COM'
    process.env.ADMIN_PASSWORD = 'ValidAdminPass123!'

    const { openDb } = await import('../lib/persistence')
    const db = await openDb()

    const awsRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Roadmap AWS para cantera junior DevOps'])
    const aiRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Roadmap IA para SRE/DevOps - Versión 2.0'])
    const azureRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Microsoft Azure: fundamentos y servicios principales'])
    const kubernetesPlatformRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Kubernetes y OpenShift para Platform Engineers'])
    const devsecopsSupplyChainRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['DevSecOps y seguridad de la cadena de suministro'])
    const sreObservabilityCloudRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['SRE y observabilidad para entornos cloud'])
    const terraformOpenTofuCloudEngineersRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Terraform y OpenTofu para Cloud Engineers'])
    const gitopsCicdAdvancedRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['GitOps y CI/CD avanzado con GitHub Actions y Argo CD'])
    const finopsAwsCloudRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['FinOps para entornos AWS y cloud'])
    const cloudComputingIntroRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Introducción a Cloud Computing'])
    const linuxNetworkingFundamentalsRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Fundamentos de Linux y redes'])
    const roadmapTotal = await db.get('SELECT COUNT(*) AS count FROM roadmaps')
    const devopsRoadmap = await db.get('SELECT title FROM roadmaps WHERE title = ?', ['Roadmap desde 0 a DevOps Junior'])
    const moduleCounts = await db.all(`
      SELECT roadmaps.title, COUNT(modules.id) AS count
      FROM roadmaps
      LEFT JOIN modules ON modules.roadmap_id = roadmaps.id
      GROUP BY roadmaps.id
    `)
    const admin = await db.get('SELECT email, role, is_active, password_hash FROM users WHERE email = ?', ['admin@example.com'])
    const auditColumns = await db.all('PRAGMA table_info(audit_logs)')
    const modulesByRoadmap = Object.fromEntries(moduleCounts.map((row: any) => [row.title, row.count]))
    const lessonProgressColumns = await db.all('PRAGMA table_info(user_lesson_progress)')
    const roadmapProgressColumns = await db.all('PRAGMA table_info(user_roadmap_progress)')
    const quizAttemptColumns = await db.all('PRAGMA table_info(user_quiz_attempts)')
    const evidenceColumns = await db.all('PRAGMA table_info(user_module_evidences)')
    const userColumns = await db.all('PRAGMA table_info(users)')
    const roadmapAccessTable = await db.get(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_roadmap_access'"
    )
    const roadmapColumns = await db.all('PRAGMA table_info(roadmaps)')
    const moduleColumns = await db.all('PRAGMA table_info(modules)')
    const awsMetadata = await db.get(
      `SELECT roadmap_categories.key AS category_key,
              roadmaps.duration_weeks_min, roadmaps.duration_weeks_max,
              COUNT(DISTINCT roadmap_topics.topic_id) AS topic_count
       FROM roadmaps
       LEFT JOIN roadmap_categories ON roadmap_categories.id = roadmaps.category_id
       LEFT JOIN roadmap_topics ON roadmap_topics.roadmap_id = roadmaps.id
       WHERE roadmaps.title = ? GROUP BY roadmaps.id`,
      ['Roadmap AWS para cantera junior DevOps']
    )
    const classifiedAwsModules = await db.get(
      `SELECT COUNT(*) AS count FROM modules
       INNER JOIN roadmaps ON roadmaps.id = modules.roadmap_id
       WHERE roadmaps.title = ? AND modules.level IS NOT NULL
         AND modules.duration_weeks_min IS NOT NULL AND modules.duration_weeks_max IS NOT NULL`,
      ['Roadmap AWS para cantera junior DevOps']
    )
    const lessonTotal = await db.get('SELECT COUNT(*) AS count FROM lessons')
    const modulesWithoutLessons = await db.get(`
      SELECT COUNT(*) AS count
      FROM modules
      LEFT JOIN lessons ON lessons.module_id = modules.id
      GROUP BY modules.id
      HAVING COUNT(lessons.id) = 0
    `)

    expect(awsRoadmap.title).toBe('Roadmap AWS para cantera junior DevOps')
    expect(aiRoadmap.title).toBe('Roadmap IA para SRE/DevOps - Versión 2.0')
    expect(azureRoadmap.title).toBe('Microsoft Azure: fundamentos y servicios principales')
    expect(kubernetesPlatformRoadmap.title).toBe('Kubernetes y OpenShift para Platform Engineers')
    expect(devsecopsSupplyChainRoadmap.title).toBe('DevSecOps y seguridad de la cadena de suministro')
    expect(sreObservabilityCloudRoadmap.title).toBe('SRE y observabilidad para entornos cloud')
    expect(terraformOpenTofuCloudEngineersRoadmap.title).toBe('Terraform y OpenTofu para Cloud Engineers')
    expect(gitopsCicdAdvancedRoadmap.title).toBe('GitOps y CI/CD avanzado con GitHub Actions y Argo CD')
    expect(finopsAwsCloudRoadmap.title).toBe('FinOps para entornos AWS y cloud')
    expect(cloudComputingIntroRoadmap.title).toBe('Introducción a Cloud Computing')
    expect(linuxNetworkingFundamentalsRoadmap.title).toBe('Fundamentos de Linux y redes')
    expect(roadmapTotal.count).toBe(12)
    expect(await db.get('SELECT id FROM roadmaps WHERE title = ?', ['IA para DevOps'])).toBeUndefined()
    expect(devopsRoadmap.title).toBe('Roadmap desde 0 a DevOps Junior')
    expect(modulesByRoadmap['Roadmap AWS para cantera junior DevOps']).toBe(15)
    expect(modulesByRoadmap['Roadmap IA para SRE/DevOps - Versión 2.0']).toBe(12)
    expect(modulesByRoadmap['Roadmap desde 0 a DevOps Junior']).toBe(13)
    expect(modulesByRoadmap['Microsoft Azure: fundamentos y servicios principales']).toBe(13)
    expect(modulesByRoadmap['Kubernetes y OpenShift para Platform Engineers']).toBe(13)
    expect(modulesByRoadmap['DevSecOps y seguridad de la cadena de suministro']).toBe(13)
    expect(modulesByRoadmap['SRE y observabilidad para entornos cloud']).toBe(13)
    expect(modulesByRoadmap['Terraform y OpenTofu para Cloud Engineers']).toBe(15)
    expect(modulesByRoadmap['GitOps y CI/CD avanzado con GitHub Actions y Argo CD']).toBe(12)
    expect(modulesByRoadmap['FinOps para entornos AWS y cloud']).toBe(13)
    expect(modulesByRoadmap['Introducción a Cloud Computing']).toBe(12)
    expect(modulesByRoadmap['Fundamentos de Linux y redes']).toBe(13)
    expect(admin.role).toBe('admin')
    expect(admin.is_active).toBe(1)
    expect(admin.password_hash).toMatch(/^scrypt:/)
    expect(auditColumns.map((column: any) => column.name)).toContain('action')
    expect(lessonProgressColumns.map((column: any) => column.name)).toEqual(expect.arrayContaining([
      'user_id',
      'lesson_id',
      'started_at',
      'last_activity_at',
      'completed_at',
      'time_spent_seconds'
    ]))
    expect(roadmapProgressColumns.map((column: any) => column.name)).toEqual(expect.arrayContaining([
      'user_id',
      'roadmap_id',
      'current_module_id',
      'current_lesson_id',
      'completed_lessons_count',
      'time_spent_seconds'
    ]))
    expect(quizAttemptColumns.map((column: any) => column.name)).toEqual(expect.arrayContaining([
      'user_id',
      'roadmap_id',
      'module_id',
      'quiz_scope',
      'score',
      'max_score',
      'answers',
      'submitted_at'
    ]))
    expect(evidenceColumns.map((column: any) => column.name)).toEqual(expect.arrayContaining([
      'user_id',
      'module_id',
      'evidence_type',
      'url',
      'note',
      'created_at',
      'updated_at'
    ]))
    expect(userColumns.map((column: any) => column.name)).toContain('can_view_all_roadmaps')
    expect(roadmapAccessTable.name).toBe('user_roadmap_access')
    expect(roadmapColumns.map((column: any) => column.name)).toEqual(expect.arrayContaining([
      'category_id', 'duration_weeks_min', 'duration_weeks_max', 'version', 'published_at'
    ]))
    expect(moduleColumns.map((column: any) => column.name)).toEqual(expect.arrayContaining([
      'level', 'duration_weeks_min', 'duration_weeks_max'
    ]))
    expect(awsMetadata).toMatchObject({
      category_key: 'cloud-y-devops',
      duration_weeks_min: 15,
      duration_weeks_max: 16,
      topic_count: 6
    })
    expect(classifiedAwsModules.count).toBe(15)
    expect(lessonTotal.count).toBeGreaterThan(0)
    expect(modulesWithoutLessons).toBeUndefined()

    await db.close()
  })

  it('seeds the catalog exactly once when many first requests call openDb() concurrently', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-db-race-'))
    process.chdir(tmp)
    process.env.ADMIN_EMAIL = 'admin@example.com'
    process.env.ADMIN_PASSWORD = 'ValidAdminPass123!'

    const { openDb } = await import('../lib/persistence')
    const dbs = await Promise.all(Array.from({ length: 12 }, () => openDb()))

    const db = dbs[0]
    const roadmaps = await db.get('SELECT COUNT(*) AS count FROM roadmaps')
    const duplicateRoadmaps = await db.all('SELECT title FROM roadmaps GROUP BY title HAVING COUNT(*) > 1')
    const duplicateModules = await db.all(
      'SELECT roadmap_id, position FROM modules GROUP BY roadmap_id, position HAVING COUNT(*) > 1'
    )
    const admins = await db.get('SELECT COUNT(*) AS count FROM users WHERE email = ?', ['admin@example.com'])
    const modules = await db.get('SELECT COUNT(*) AS count FROM modules')

    expect(roadmaps.count).toBe(12)
    expect(duplicateRoadmaps).toEqual([])
    expect(duplicateModules).toEqual([])
    expect(modules.count).toBe(157)
    expect(admins.count).toBe(1)

    await Promise.all(dbs.map(client => client.close()))
  })

  it('updates existing seed rows idempotently and ignores weak env admin passwords', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-db-'))
    process.chdir(tmp)
    process.env.ADMIN_EMAIL = 'admin@example.com'
    process.env.ADMIN_PASSWORD = 'ValidAdminPass123!'

    const firstImport = await import('../lib/persistence')
    const firstDb = await firstImport.openDb()
    await firstDb.close()

    vi.resetModules()
    process.env.ADMIN_PASSWORD = 'short'
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => { })
    const secondImport = await import('../lib/persistence')
    const secondDb = await secondImport.openDb()

    const roadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Roadmap AWS para cantera junior DevOps']
    )
    const aiRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Roadmap IA para SRE/DevOps - Versión 2.0']
    )
    const devopsRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Roadmap desde 0 a DevOps Junior']
    )
    const azureRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Microsoft Azure: fundamentos y servicios principales']
    )
    const kubernetesPlatformRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Kubernetes y OpenShift para Platform Engineers']
    )
    const devsecopsSupplyChainRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['DevSecOps y seguridad de la cadena de suministro']
    )
    const sreObservabilityCloudRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['SRE y observabilidad para entornos cloud']
    )
    const terraformOpenTofuCloudEngineersRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Terraform y OpenTofu para Cloud Engineers']
    )
    const gitopsCicdAdvancedRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['GitOps y CI/CD avanzado con GitHub Actions y Argo CD']
    )
    const finopsAwsCloudRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['FinOps para entornos AWS y cloud']
    )
    const cloudComputingIntroRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Introducción a Cloud Computing']
    )
    const linuxNetworkingFundamentalsRoadmapCount = await secondDb.get(
      'SELECT COUNT(*) AS count FROM roadmaps WHERE title = ?',
      ['Fundamentos de Linux y redes']
    )
    const moduleCount = await secondDb.get('SELECT COUNT(*) AS count FROM modules')
    const adminCount = await secondDb.get('SELECT COUNT(*) AS count FROM users WHERE email = ?', ['admin@example.com'])
    const roadmapProgressTable = await secondDb.get(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_roadmap_progress'"
    )
    const lessonProgressIndexes = await secondDb.all("PRAGMA index_list('user_lesson_progress')")
    const roadmapProgressIndexes = await secondDb.all("PRAGMA index_list('user_roadmap_progress')")
    const quizAttemptIndexes = await secondDb.all("PRAGMA index_list('user_quiz_attempts')")
    const evidenceIndexes = await secondDb.all("PRAGMA index_list('user_module_evidences')")
    const moduleIndexes = await secondDb.all("PRAGMA index_list('modules')")
    const roadmapTopicCount = await secondDb.get('SELECT COUNT(*) AS count FROM roadmap_topics')
    const duplicateTopics = await secondDb.all(
      'SELECT key, COUNT(*) AS count FROM topics GROUP BY key HAVING COUNT(*) > 1'
    )

    expect(roadmapCount.count).toBe(1)
    expect(aiRoadmapCount.count).toBe(1)
    expect(devopsRoadmapCount.count).toBe(1)
    expect(azureRoadmapCount.count).toBe(1)
    expect(kubernetesPlatformRoadmapCount.count).toBe(1)
    expect(devsecopsSupplyChainRoadmapCount.count).toBe(1)
    expect(sreObservabilityCloudRoadmapCount.count).toBe(1)
    expect(terraformOpenTofuCloudEngineersRoadmapCount.count).toBe(1)
    expect(gitopsCicdAdvancedRoadmapCount.count).toBe(1)
    expect(finopsAwsCloudRoadmapCount.count).toBe(1)
    expect(cloudComputingIntroRoadmapCount.count).toBe(1)
    expect(linuxNetworkingFundamentalsRoadmapCount.count).toBe(1)
    expect(moduleCount.count).toBe(157)
    expect(adminCount.count).toBe(1)
    expect(roadmapProgressTable.name).toBe('user_roadmap_progress')
    expect(lessonProgressIndexes.map((index: any) => index.name)).toEqual(expect.arrayContaining([
      'idx_user_lesson_progress_user_id',
      'idx_user_lesson_progress_lesson_id',
      'idx_user_lesson_progress_last_activity'
    ]))
    expect(roadmapProgressIndexes.map((index: any) => index.name)).toEqual(expect.arrayContaining([
      'idx_user_roadmap_progress_user_id',
      'idx_user_roadmap_progress_roadmap_id',
      'idx_user_roadmap_progress_last_activity'
    ]))
    expect(quizAttemptIndexes.map((index: any) => index.name)).toEqual(expect.arrayContaining([
      'idx_user_quiz_attempts_user_id',
      'idx_user_quiz_attempts_roadmap_id',
      'idx_user_quiz_attempts_module_id',
      'idx_user_quiz_attempts_submitted_at'
    ]))
    expect(evidenceIndexes.map((index: any) => index.name)).toEqual(expect.arrayContaining([
      'idx_user_module_evidences_user_id',
      'idx_user_module_evidences_module_id',
      'idx_user_module_evidences_updated_at'
    ]))
    expect(moduleIndexes.map((index: any) => index.name)).toContain('idx_modules_roadmap_id')
    expect(roadmapTopicCount.count).toBe(94)
    expect(duplicateTopics).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('ADMIN_PASSWORD ignored'))

    await secondDb.close()
  })

  it('does not revert an admin edit to a seeded roadmap on the next process start', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-db-reseed-'))
    process.chdir(tmp)

    const firstImport = await import('../lib/persistence')
    const firstDb = await firstImport.openDb()

    const seeded = await firstDb.get(
      'SELECT id, description FROM roadmaps WHERE title = ?',
      ['Roadmap AWS para cantera junior DevOps']
    )
    const editedDescription = 'Descripción editada manualmente por un admin'
    await firstDb.run('UPDATE roadmaps SET description = ? WHERE id = ?', [editedDescription, seeded.id])
    await firstDb.close()

    // Simulate a process restart (new cold start / new server instance)
    vi.resetModules()
    const secondImport = await import('../lib/persistence')
    const secondDb = await secondImport.openDb()

    const afterRestart = await secondDb.get('SELECT description FROM roadmaps WHERE id = ?', [seeded.id])
    expect(afterRestart.description).toBe(editedDescription)

    await secondDb.close()
  })

  it('allows only one initial admin when concurrent createFirstAdmin calls race', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-setup-race-'))
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const { createAuthService } = await import('../lib/domains/auth')
    const db = await openDb()

    const outcomes = await Promise.all([
      createAuthService(db).createFirstAdmin({ email: 'admin1@example.com', name: 'Admin 1', password: 'Valid-Password-123' }),
      createAuthService(db).createFirstAdmin({ email: 'admin2@example.com', name: 'Admin 2', password: 'Valid-Password-123' })
    ])

    expect(outcomes.filter(outcome => outcome.status === 'created')).toHaveLength(1)
    expect(outcomes.filter(outcome => outcome.status === 'already_configured')).toHaveLength(1)
    const users = await db.all('SELECT email, role FROM users')
    expect(users).toHaveLength(1)

    await db.close()
  })
})

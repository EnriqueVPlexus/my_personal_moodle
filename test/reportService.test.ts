import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openSqliteDb, type DatabaseClient } from '../lib/persistence'
import { createReportService } from '../lib/domains/reports'
import type { ReportActorContext } from '../lib/domains/reports/types'

const NOW = new Date('2026-12-23T10:00:00.000Z')

function unzipEntryText(zip: Buffer, targetPath: string): string | null {
  let offset = 0
  while (offset + 30 <= zip.length) {
    if (zip.readUInt32LE(offset) !== 0x04034b50) break
    const method = zip.readUInt16LE(offset + 8)
    const compressedSize = zip.readUInt32LE(offset + 18)
    const nameLen = zip.readUInt16LE(offset + 26)
    const extraLen = zip.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const fileName = zip.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const compressed = zip.subarray(dataStart, dataStart + compressedSize)
    if (fileName === targetPath) {
      return (method === 8 ? inflateRawSync(compressed) : compressed).toString('utf8')
    }
    offset = dataStart + compressedSize
  }
  return null
}

describe('reportService (SQLite integration & RBAC)', () => {
  let tmpDir: string
  let dbPath: string
  let db: DatabaseClient
  let adminActor: ReportActorContext
  let mentor1Actor: ReportActorContext
  let ids: {
    roadmapAws: number
    roadmapDevOps: number
    moduleAws1: number
    moduleAws2: number
    moduleDevOps1: number
    groupAws: number
    groupDevOps: number
    courseIgualdad: number
    courseOptional: number
    ana: number
    carlos: number
    elena: number
    inactivo: number
    mentor1: number
    mentor2: number
  }

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cantera-reports-'))
    dbPath = path.join(tmpDir, 'test.db')
    process.env.DB_PATH = dbPath
    delete process.env.DATABASE_URL
    db = await openSqliteDb(dbPath)

    // Users
    const adminId = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at)
       VALUES ('admin@plexus.es', 'Admin Demo', 'admin', 'hash', 1, 1, '2026-10-01T10:00:00.000Z')`
    )).lastID!
    const mentor1 = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at)
       VALUES ('mentor1@plexus.es', 'Mentor AWS', 'mentor', 'hash', 0, 1, '2026-10-02T10:00:00.000Z')`
    )).lastID!
    const mentor2 = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at)
       VALUES ('mentor2@plexus.es', 'Mentor DevOps', 'mentor', 'hash', 0, 1, '2026-10-02T10:00:00.000Z')`
    )).lastID!
    const ana = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at)
       VALUES ('ana@plexus.es', 'Ana García', 'user', 'hash', 0, 1, '2026-10-05T10:00:00.000Z')`
    )).lastID!
    const carlos = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at)
       VALUES ('carlos@plexus.es', 'Carlos López', 'user', 'hash', 0, 1, '2026-10-06T10:00:00.000Z')`
    )).lastID!
    const elena = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at)
       VALUES ('elena@plexus.es', 'Elena Ruiz', 'user', 'hash', 0, 1, '2026-10-07T10:00:00.000Z')`
    )).lastID!
    const inactivo = (await db.run(
      `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at)
       VALUES ('old@plexus.es', 'Usuario Baja', 'user', 'hash', 0, 0, '2026-09-01T10:00:00.000Z')`
    )).lastID!

    // Roadmaps, modules, lessons
    const roadmapAws = (await db.run(
      `INSERT INTO roadmaps (title, description) VALUES ('AWS Cantera', 'Ruta AWS')`
    )).lastID!
    const roadmapDevOps = (await db.run(
      `INSERT INTO roadmaps (title, description) VALUES ('DevOps Junior', 'Ruta DevOps')`
    )).lastID!

    const moduleAws1 = (await db.run(
      `INSERT INTO modules (roadmap_id, position, title, quiz_pass_percentage) VALUES (?, 1, 'Fundamentos IAM', 70)`,
      [roadmapAws]
    )).lastID!
    const moduleAws2 = (await db.run(
      `INSERT INTO modules (roadmap_id, position, title, quiz_pass_percentage) VALUES (?, 2, 'Redes VPC', 70)`,
      [roadmapAws]
    )).lastID!
    const moduleDevOps1 = (await db.run(
      `INSERT INTO modules (roadmap_id, position, title, quiz_pass_percentage) VALUES (?, 1, 'Docker Básico', 70)`,
      [roadmapDevOps]
    )).lastID!

    const lAws1 = (await db.run(`INSERT INTO lessons (module_id, title) VALUES (?, 'Usuarios IAM')`, [moduleAws1])).lastID!
    const lAws2 = (await db.run(`INSERT INTO lessons (module_id, title) VALUES (?, 'Políticas IAM')`, [moduleAws1])).lastID!
    const lAws3 = (await db.run(`INSERT INTO lessons (module_id, title) VALUES (?, 'Subredes VPC')`, [moduleAws2])).lastID!
    const lAws4 = (await db.run(`INSERT INTO lessons (module_id, title) VALUES (?, 'Security Groups')`, [moduleAws2])).lastID!
    await db.run(`INSERT INTO lessons (module_id, title) VALUES (?, 'Contenedores')`, [moduleDevOps1])

    // Groups
    const groupAws = (await db.run(
      `INSERT INTO user_groups (name, scope, created_by_user_id, created_at)
       VALUES ('Grupo AWS', 'admin', ?, '2026-10-10T10:00:00.000Z')`,
      [adminId]
    )).lastID!
    const groupDevOps = (await db.run(
      `INSERT INTO user_groups (name, scope, created_by_user_id, created_at)
       VALUES ('Grupo DevOps', 'admin', ?, '2026-10-11T10:00:00.000Z')`,
      [adminId]
    )).lastID!

    await db.run(`INSERT INTO user_group_mentors (group_id, mentor_user_id) VALUES (?, ?)`, [groupAws, mentor1])
    await db.run(`INSERT INTO user_group_mentors (group_id, mentor_user_id) VALUES (?, ?)`, [groupDevOps, mentor2])
    await db.run(`INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)`, [groupAws, roadmapAws])
    await db.run(`INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)`, [groupDevOps, roadmapDevOps])

    await db.run(`INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)`, [groupAws, ana])
    await db.run(`INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)`, [groupAws, carlos])
    await db.run(`INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)`, [groupAws, inactivo])
    await db.run(`INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)`, [groupDevOps, elena])
    // Give Carlos direct access to DevOps too (Mentor 1 must NOT see pair (Carlos, DevOps))
    await db.run(`INSERT INTO user_roadmap_access (user_id, roadmap_id) VALUES (?, ?)`, [carlos, roadmapDevOps])

    // SCORM courses
    const courseIgualdad = (await db.run(
      `INSERT INTO training_courses (title, category, scorm_version, launch_path, storage_key, is_mandatory, is_published, visibility)
       VALUES ('Igualdad Corporativa', 'igualdad', '1.2', 'index.html', 'igualdad-1', 1, 1, 'assigned')`
    )).lastID!
    const courseOptional = (await db.run(
      `INSERT INTO training_courses (title, category, scorm_version, launch_path, storage_key, is_mandatory, is_published, visibility)
       VALUES ('Productividad IA', 'habilidades', '2004', 'index.html', 'ia-opt-1', 0, 1, 'all')`
    )).lastID!
    await db.run(`INSERT INTO user_group_courses (group_id, course_id) VALUES (?, ?)`, [groupAws, courseIgualdad])

    // Progress: Ana completed AWS, Carlos inactive in AWS (50%), Inactivo not started AWS, Elena in progress DevOps
    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, current_lesson_id, started_at, last_activity_at, completed_at, completed_lessons_count, time_spent_seconds)
       VALUES (?, ?, ?, ?, '2026-11-01T10:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z', 4, 3600)`,
      [ana, roadmapAws, moduleAws2, lAws4]
    )
    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, current_lesson_id, started_at, last_activity_at, completed_at, completed_lessons_count, time_spent_seconds)
       VALUES (?, ?, ?, ?, '2026-11-01T10:00:00.000Z', '2026-11-15T10:00:00.000Z', NULL, 2, 1800)`,
      [carlos, roadmapAws, moduleAws2, lAws3]
    )
    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, started_at, last_activity_at, completed_lessons_count, time_spent_seconds)
       VALUES (?, ?, ?, '2026-12-18T10:00:00.000Z', '2026-12-22T10:00:00.000Z', 1, 900)`,
      [carlos, roadmapDevOps, moduleDevOps1]
    )
    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, started_at, last_activity_at, completed_lessons_count, time_spent_seconds)
       VALUES (?, ?, ?, '2026-12-15T10:00:00.000Z', '2026-12-22T12:00:00.000Z', 0, 600)`,
      [elena, roadmapDevOps, moduleDevOps1]
    )

    // Lesson progress for Ana (module 1 complete)
    await db.run(
      `INSERT INTO user_lesson_progress (user_id, lesson_id, started_at, last_activity_at, completed_at, time_spent_seconds)
       VALUES (?, ?, '2026-11-01T10:00:00.000Z', '2026-11-01T10:30:00.000Z', '2026-11-01T10:30:00.000Z', 900)`,
      [ana, lAws1]
    )
    await db.run(
      `INSERT INTO user_lesson_progress (user_id, lesson_id, started_at, last_activity_at, completed_at, time_spent_seconds)
       VALUES (?, ?, '2026-11-02T10:00:00.000Z', '2026-11-02T10:30:00.000Z', '2026-11-02T10:30:00.000Z', 900)`,
      [ana, lAws2]
    )

    // Quiz attempts & evidences
    await db.run(
      `INSERT INTO user_quiz_attempts (user_id, roadmap_id, module_id, quiz_scope, score, max_score, submitted_at)
       VALUES (?, ?, ?, 'module', 9, 10, '2026-11-03T10:00:00.000Z')`,
      [ana, roadmapAws, moduleAws1]
    )
    await db.run(
      `INSERT INTO user_quiz_attempts (user_id, roadmap_id, module_id, quiz_scope, score, max_score, submitted_at)
       VALUES (?, ?, ?, 'module', 5, 10, '2026-11-14T10:00:00.000Z')`,
      [carlos, roadmapAws, moduleAws1]
    )
    await db.run(
      `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, review_status, reviewed_by_user_id, reviewed_at, created_at, updated_at)
       VALUES (?, ?, 'link', 'https://example.com/ana', 'aprobado', ?, '2026-11-05T10:00:00.000Z', '2026-11-04T10:00:00.000Z', '2026-11-04T10:00:00.000Z')`,
      [ana, moduleAws1, mentor1]
    )
    await db.run(
      `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, review_status, created_at, updated_at)
       VALUES (?, ?, 'link', '=HYPERLINK("https://evil")', 'pendiente', '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z')`,
      [carlos, moduleAws1]
    )

    // SCORM progress
    await db.run(
      `INSERT INTO user_training_course_progress (user_id, course_id, status, completion_percent, score_raw, score_max, total_time_seconds, started_at, completed_at, last_accessed_at)
       VALUES (?, ?, 'passed', 100, 100, 100, 1200, '2026-12-01T10:00:00.000Z', '2026-12-01T10:20:00.000Z', '2026-12-01T10:20:00.000Z')`,
      [ana, courseIgualdad]
    )

    // Connection session for Ana
    await db.run(
      `INSERT INTO user_connection_sessions (user_id, started_at, last_seen_at, ended_at, duration_seconds)
       VALUES (?, '2026-12-20T09:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z', 3600)`,
      [ana]
    )

    adminActor = { userId: adminId, role: 'admin', email: 'admin@plexus.es' }
    mentor1Actor = { userId: mentor1, role: 'mentor', email: 'mentor1@plexus.es' }
    ids = {
      roadmapAws,
      roadmapDevOps,
      moduleAws1,
      moduleAws2,
      moduleDevOps1,
      groupAws,
      groupDevOps,
      courseIgualdad,
      courseOptional,
      ana,
      carlos,
      elena,
      inactivo,
      mentor1,
      mentor2
    }
  })

  afterEach(async () => {
    await db.close()
    delete process.env.DB_PATH
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('generates roadmap_progress with completed, inactive and not_started statuses and applies filters', async () => {
    const service = createReportService(db)
    const full = await service.generateReport(adminActor, {
      type: 'roadmap_progress',
      roadmapIds: [ids.roadmapAws],
      inactivityDays: 14
    }, NOW)

    expect(full.total_rows).toBe(3)
    const byEmail = new Map(full.rows.map(r => [r.user_email, r]))
    expect(byEmail.get('ana@plexus.es')?.status_label).toBe('Completado')
    expect(byEmail.get('ana@plexus.es')?.progress_percent).toBe(100)
    expect(byEmail.get('ana@plexus.es')?.quiz_avg_percent).toBe(90)
    expect(byEmail.get('ana@plexus.es')?.evidences_approved).toBe(1)

    expect(byEmail.get('carlos@plexus.es')?.status_label).toBe('Inactivo')
    expect(byEmail.get('carlos@plexus.es')?.progress_percent).toBe(50)
    expect(byEmail.get('carlos@plexus.es')?.evidences_pending).toBe(1)

    expect(byEmail.get('old@plexus.es')?.status_label).toBe('No empezado')
    expect(byEmail.get('old@plexus.es')?.progress_percent).toBe(0)

    const onlyNotStarted = await service.generateReport(adminActor, {
      type: 'roadmap_progress',
      roadmapIds: [ids.roadmapAws],
      statuses: ['not_started'],
      columnGroups: ['identity', 'progress']
    }, NOW)
    expect(onlyNotStarted.total_rows).toBe(1)
    expect(onlyNotStarted.rows[0].user_email).toBe('old@plexus.es')
    expect(Object.keys(onlyNotStarted.rows[0])).not.toContain('quiz_avg_percent')

    const activePartial = await service.generateReport(adminActor, {
      type: 'roadmap_progress',
      roadmapIds: [ids.roadmapAws],
      accountStatus: 'active',
      minProgress: 1,
      maxProgress: 99
    }, NOW)
    expect(activePartial.total_rows).toBe(1)
    expect(activePartial.rows[0].user_email).toBe('carlos@plexus.es')
  })

  it('enforces strict mentor RBAC across filter options and all report types', async () => {
    const service = createReportService(db)
    const options = await service.getFilterOptions(mentor1Actor)

    expect(options.roadmaps.map(r => r.id)).toEqual([ids.roadmapAws])
    expect(options.groups.map(g => g.id)).toEqual([ids.groupAws])
    expect(options.users.map(u => u.id).sort()).toEqual([ids.ana, ids.carlos, ids.inactivo].sort())
    expect(options.users.some(u => u.id === ids.elena)).toBe(false)

    // Mentor 1 must NOT see (Carlos, DevOps) even though Carlos is in Mentor 1's AWS group
    const rmReport = await service.generateReport(mentor1Actor, { type: 'roadmap_progress' }, NOW)
    expect(rmReport.total_rows).toBe(3)
    expect(rmReport.rows.every(r => r.roadmap_title === 'AWS Cantera')).toBe(true)

    const evReport = await service.generateReport(mentor1Actor, { type: 'evaluations' }, NOW)
    expect(evReport.rows.every(r => r.user_email !== 'elena@plexus.es')).toBe(true)

    const grpReport = await service.generateReport(mentor1Actor, { type: 'group_summary' }, NOW)
    expect(grpReport.total_rows).toBe(1)
    expect(grpReport.rows[0].group_name).toBe('Grupo AWS')
  })

  it('generates user_summary, module_detail, course_compliance, group_summary and evaluations accurately', async () => {
    const service = createReportService(db)

    const users = await service.generateReport(adminActor, { type: 'user_summary', accountStatus: 'active' }, NOW)
    const anaRow = users.rows.find(r => r.user_email === 'ana@plexus.es')
    expect(anaRow?.roadmaps_completed).toBe(1)
    expect(anaRow?.courses_completed).toBe(1)
    expect(anaRow?.courses_mandatory_pending).toBe(0)
    expect(anaRow?.connected_minutes_30d).toBe(60)
    const carlosRow = users.rows.find(r => r.user_email === 'carlos@plexus.es')
    expect(carlosRow?.courses_mandatory_pending).toBe(1)

    const modules = await service.generateReport(adminActor, {
      type: 'module_detail',
      roadmapIds: [ids.roadmapAws],
      userIds: [ids.ana]
    }, NOW)
    expect(modules.total_rows).toBe(2)
    const m1 = modules.rows.find(r => r.module_title === 'Fundamentos IAM')
    expect(m1?.completed_lessons).toBe(2)
    expect(m1?.quiz_best_percent).toBe(90)
    expect(m1?.quiz_passed).toBe(true)
    expect(m1?.evidence_status).toBe('Aprobado')

    const mandatoryScorm = await service.generateReport(adminActor, {
      type: 'course_compliance',
      mandatoryOnly: true
    }, NOW)
    expect(mandatoryScorm.total_rows).toBe(3)
    expect(mandatoryScorm.rows.every(r => r.course_title === 'Igualdad Corporativa')).toBe(true)

    const groups = await service.generateReport(adminActor, { type: 'group_summary' }, NOW)
    expect(groups.total_rows).toBe(2)
    const awsGroup = groups.rows.find(r => r.group_name === 'Grupo AWS')
    expect(awsGroup?.members_total).toBe(3)
    expect(awsGroup?.members_active).toBe(2)
    expect(awsGroup?.avg_roadmap_progress_percent).toBe(50)
    expect(awsGroup?.courses_completed_rate_percent).toBe(33)

    const onlyEvidences = await service.generateReport(adminActor, {
      type: 'evaluations',
      evaluationKind: 'evidences',
      statuses: ['in_progress']
    }, NOW)
    expect(onlyEvidences.total_rows).toBe(1)
    expect(onlyEvidences.rows[0].user_email).toBe('carlos@plexus.es')

    const onlyQuizzes = await service.generateReport(adminActor, {
      type: 'evaluations',
      evaluationKind: 'quizzes',
      dateFrom: '2026-11-10',
      dateTo: '2026-11-20'
    }, NOW)
    expect(onlyQuizzes.total_rows).toBe(1)
    expect(onlyQuizzes.rows[0].user_email).toBe('carlos@plexus.es')
    expect(onlyQuizzes.rows[0].passed).toBe(false)
  })

  it('exports CSV (with BOM and formula neutralization), XLSX and JSON', async () => {
    const service = createReportService(db)

    const csvFile = await service.exportReport(
      adminActor,
      { type: 'evaluations', evaluationKind: 'evidences', userIds: [ids.carlos] },
      'csv',
      NOW
    )
    expect(csvFile.filename).toBe('reporte-evaluaciones-evidencias-2026-12-23.csv')
    expect(csvFile.contentType).toBe('text/csv; charset=utf-8')
    const csvText = String(csvFile.body)
    expect(csvText.startsWith('\uFEFF')).toBe(true)
    expect(csvText).toContain('"\'=HYPERLINK(""https://evil"")"')

    const xlsxFile = await service.exportReport(
      adminActor,
      { type: 'roadmap_progress', roadmapIds: [ids.roadmapAws] },
      'xlsx',
      NOW
    )
    expect(xlsxFile.filename).toBe('reporte-progreso-roadmaps-2026-12-23.xlsx')
    expect(Buffer.isBuffer(xlsxFile.body)).toBe(true)
    const sheet2 = unzipEntryText(xlsxFile.body as Buffer, 'xl/worksheets/sheet2.xml') ?? ''
    expect(sheet2).toContain('Ana García')
    expect(sheet2).toContain('AWS Cantera')

    const jsonFile = await service.exportReport(
      adminActor,
      { type: 'group_summary' },
      'json',
      NOW
    )
    const parsed = JSON.parse(String(jsonFile.body))
    expect(parsed.total_rows).toBe(2)
    expect(parsed.columns.length).toBeGreaterThan(0)
  })
})

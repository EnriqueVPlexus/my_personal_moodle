import { inflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createReportService } from '../../lib/domains/reports'
import type { ReportActorContext } from '../../lib/domains/reports/types'
import { PostgresDb } from '../../lib/persistence/postgresDb'

const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip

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

describeIfPostgres('reports service, RBAC & exporters (real postgres)', () => {
  let db: PostgresDb
  let adminActor: ReportActorContext
  let mentor1Actor: ReportActorContext

  const marker = `pg-reports-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const userIds: number[] = []
  const roadmapIds: number[] = []
  const groupIds: number[] = []
  const courseIds: number[] = []

  let roadmapAwsId: number
  let roadmapDevOpsId: number
  let groupAwsId: number
  let groupDevOpsId: number
  let courseIgualdadId: number
  let anaId: number
  let carlosId: number
  let elenaId: number
  let mentor1Id: number
  let mentor2Id: number

  beforeAll(async () => {
    db = new PostgresDb(DATABASE_URL as string)
    await db.migrate()

    const adminId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [`${marker}-admin@example.test`, `${marker} Admin`, 'admin', 'hash', 1, 1]
        )
      ).lastID
    )
    mentor1Id = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [`${marker}-mentor1@example.test`, `${marker} Mentor AWS`, 'mentor', 'hash', 0, 1]
        )
      ).lastID
    )
    mentor2Id = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [`${marker}-mentor2@example.test`, `${marker} Mentor DevOps`, 'mentor', 'hash', 0, 1]
        )
      ).lastID
    )
    anaId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [`${marker}-ana@example.test`, `${marker} Ana García`, 'user', 'hash', 0, 1]
        )
      ).lastID
    )
    carlosId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [`${marker}-carlos@example.test`, `${marker} Carlos López`, 'user', 'hash', 0, 1]
        )
      ).lastID
    )
    elenaId = Number(
      (
        await db.run(
          'INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active) VALUES (?, ?, ?, ?, ?, ?)',
          [`${marker}-elena@example.test`, `${marker} Elena Ruiz`, 'user', 'hash', 0, 1]
        )
      ).lastID
    )
    userIds.push(adminId, mentor1Id, mentor2Id, anaId, carlosId, elenaId)

    roadmapAwsId = Number(
      (await db.run('INSERT INTO roadmaps (title, description) VALUES (?, ?)', [`${marker} AWS`, 'Ruta AWS'])).lastID
    )
    roadmapDevOpsId = Number(
      (await db.run('INSERT INTO roadmaps (title, description) VALUES (?, ?)', [`${marker} DevOps`, 'Ruta DevOps'])).lastID
    )
    roadmapIds.push(roadmapAwsId, roadmapDevOpsId)

    const modAws1 = Number(
      (
        await db.run(
          'INSERT INTO modules (roadmap_id, position, title, quiz_pass_percentage) VALUES (?, 1, ?, 70)',
          [roadmapAwsId, 'IAM']
        )
      ).lastID
    )
    const modAws2 = Number(
      (
        await db.run(
          'INSERT INTO modules (roadmap_id, position, title, quiz_pass_percentage) VALUES (?, 2, ?, 70)',
          [roadmapAwsId, 'VPC']
        )
      ).lastID
    )
    const modDevOps1 = Number(
      (
        await db.run(
          'INSERT INTO modules (roadmap_id, position, title, quiz_pass_percentage) VALUES (?, 1, ?, 70)',
          [roadmapDevOpsId, 'Docker']
        )
      ).lastID
    )

    const lAws1 = Number((await db.run('INSERT INTO lessons (module_id, title) VALUES (?, ?)', [modAws1, 'Usuarios'])).lastID)
    const lAws2 = Number((await db.run('INSERT INTO lessons (module_id, title) VALUES (?, ?)', [modAws1, 'Políticas'])).lastID)
    const lAws3 = Number((await db.run('INSERT INTO lessons (module_id, title) VALUES (?, ?)', [modAws2, 'Subredes'])).lastID)
    const lAws4 = Number((await db.run('INSERT INTO lessons (module_id, title) VALUES (?, ?)', [modAws2, 'SG'])).lastID)
    await db.run('INSERT INTO lessons (module_id, title) VALUES (?, ?)', [modDevOps1, 'Contenedores'])

    groupAwsId = Number(
      (
        await db.run(
          'INSERT INTO user_groups (name, scope, created_by_user_id) VALUES (?, ?, ?)',
          [`${marker} Grupo AWS`, 'admin', adminId]
        )
      ).lastID
    )
    groupDevOpsId = Number(
      (
        await db.run(
          'INSERT INTO user_groups (name, scope, created_by_user_id) VALUES (?, ?, ?)',
          [`${marker} Grupo DevOps`, 'admin', adminId]
        )
      ).lastID
    )
    groupIds.push(groupAwsId, groupDevOpsId)

    await db.run('INSERT INTO user_group_mentors (group_id, mentor_user_id) VALUES (?, ?)', [groupAwsId, mentor1Id])
    await db.run('INSERT INTO user_group_mentors (group_id, mentor_user_id) VALUES (?, ?)', [groupDevOpsId, mentor2Id])
    await db.run('INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)', [groupAwsId, roadmapAwsId])
    await db.run('INSERT INTO user_group_roadmaps (group_id, roadmap_id) VALUES (?, ?)', [groupDevOpsId, roadmapDevOpsId])

    await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [groupAwsId, anaId])
    await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [groupAwsId, carlosId])
    await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [groupDevOpsId, elenaId])

    // Direct access for Carlos to DevOps — mentor1 must NOT see (carlos, DevOps)
    await db.run('INSERT INTO user_roadmap_access (user_id, roadmap_id) VALUES (?, ?)', [carlosId, roadmapDevOpsId])

    courseIgualdadId = Number(
      (
        await db.run(
          `INSERT INTO training_courses (title, category, scorm_version, launch_path, storage_key, is_mandatory, is_published, visibility)
           VALUES (?, 'igualdad', '1.2', 'index.html', ?, 1, 1, 'assigned')`,
          [`${marker} Igualdad`, `${marker}-igualdad`]
        )
      ).lastID
    )
    courseIds.push(courseIgualdadId)
    await db.run('INSERT INTO user_group_courses (group_id, course_id) VALUES (?, ?)', [groupAwsId, courseIgualdadId])

    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, current_lesson_id, started_at, last_activity_at, completed_at, completed_lessons_count, time_spent_seconds)
       VALUES (?, ?, ?, ?, '2026-11-01T10:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z', 4, 3600)`,
      [anaId, roadmapAwsId, modAws2, lAws4]
    )
    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, current_lesson_id, started_at, last_activity_at, completed_at, completed_lessons_count, time_spent_seconds)
       VALUES (?, ?, ?, ?, '2026-11-01T10:00:00.000Z', '2026-11-15T10:00:00.000Z', NULL, 2, 1800)`,
      [carlosId, roadmapAwsId, modAws2, lAws3]
    )
    await db.run(
      `INSERT INTO user_roadmap_progress (user_id, roadmap_id, current_module_id, started_at, last_activity_at, completed_lessons_count, time_spent_seconds)
       VALUES (?, ?, ?, '2026-12-18T10:00:00.000Z', '2026-12-22T10:00:00.000Z', 1, 900)`,
      [carlosId, roadmapDevOpsId, modDevOps1]
    )

    await db.run(
      `INSERT INTO user_lesson_progress (user_id, lesson_id, started_at, last_activity_at, completed_at, time_spent_seconds)
       VALUES (?, ?, '2026-11-01T10:00:00.000Z', '2026-11-01T10:30:00.000Z', '2026-11-01T10:30:00.000Z', 900)`,
      [anaId, lAws1]
    )
    await db.run(
      `INSERT INTO user_lesson_progress (user_id, lesson_id, started_at, last_activity_at, completed_at, time_spent_seconds)
       VALUES (?, ?, '2026-11-02T10:00:00.000Z', '2026-11-02T10:30:00.000Z', '2026-11-02T10:30:00.000Z', 900)`,
      [anaId, lAws2]
    )

    await db.run(
      `INSERT INTO user_quiz_attempts (user_id, roadmap_id, module_id, quiz_scope, score, max_score, submitted_at)
       VALUES (?, ?, ?, 'module', 9, 10, '2026-11-03T10:00:00.000Z')`,
      [anaId, roadmapAwsId, modAws1]
    )
    await db.run(
      `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, review_status, reviewed_by_user_id, reviewed_at)
       VALUES (?, ?, 'link', 'https://example.com/ana', 'aprobado', ?, '2026-11-05T10:00:00.000Z')`,
      [anaId, modAws1, mentor1Id]
    )
    await db.run(
      `INSERT INTO user_module_evidences (user_id, module_id, evidence_type, url, review_status)
       VALUES (?, ?, 'link', '=HYPERLINK("https://evil")', 'pendiente')`,
      [carlosId, modAws1]
    )
    await db.run(
      `INSERT INTO user_training_course_progress (user_id, course_id, status, completion_percent, score_raw, score_max, total_time_seconds, started_at, completed_at, last_accessed_at)
       VALUES (?, ?, 'passed', 100, 100, 100, 1200, '2026-12-01T10:00:00.000Z', '2026-12-01T10:20:00.000Z', '2026-12-01T10:20:00.000Z')`,
      [anaId, courseIgualdadId]
    )
    await db.run(
      `INSERT INTO user_connection_sessions (user_id, started_at, last_seen_at, ended_at, duration_seconds)
       VALUES (?, '2026-12-20T09:00:00.000Z', '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z', 3600)`,
      [anaId]
    )

    adminActor = { userId: adminId, role: 'admin', email: `${marker}-admin@example.test` }
    mentor1Actor = { userId: mentor1Id, role: 'mentor', email: `${marker}-mentor1@example.test` }
  })

  afterAll(async () => {
    if (groupIds.length > 0) {
      await db.run(`DELETE FROM user_groups WHERE id IN (${groupIds.map(() => '?').join(', ')})`, groupIds)
    }
    if (courseIds.length > 0) {
      await db.run(`DELETE FROM training_courses WHERE id IN (${courseIds.map(() => '?').join(', ')})`, courseIds)
    }
    if (roadmapIds.length > 0) {
      await db.run(`DELETE FROM roadmaps WHERE id IN (${roadmapIds.map(() => '?').join(', ')})`, roadmapIds)
    }
    if (userIds.length > 0) {
      await db.run(`DELETE FROM users WHERE id IN (${userIds.map(() => '?').join(', ')})`, userIds)
    }
    await db.close()
  })

  it('aggregates all 6 report types accurately on PostgreSQL with real TIMESTAMPTZ/bigint types', async () => {
    const service = createReportService(db)

    const rm = await service.generateReport(adminActor, {
      type: 'roadmap_progress',
      roadmapIds: [roadmapAwsId],
      inactivityDays: 14
    }, NOW)
    expect(rm.total_rows).toBe(2)
    const anaRm = rm.rows.find(r => r.user_email === `${marker}-ana@example.test`)
    const carlosRm = rm.rows.find(r => r.user_email === `${marker}-carlos@example.test`)
    expect(anaRm?.status_label).toBe('Completado')
    expect(anaRm?.quiz_avg_percent).toBe(90)
    expect(carlosRm?.status_label).toBe('Inactivo')
    expect(carlosRm?.progress_percent).toBe(50)

    const users = await service.generateReport(adminActor, {
      type: 'user_summary',
      userIds: [anaId, carlosId]
    }, NOW)
    expect(users.total_rows).toBe(2)
    expect(users.rows.find(r => r.user_email === `${marker}-ana@example.test`)?.connected_minutes_30d).toBe(60)
    expect(users.rows.find(r => r.user_email === `${marker}-carlos@example.test`)?.courses_mandatory_pending).toBe(1)

    const modules = await service.generateReport(adminActor, {
      type: 'module_detail',
      roadmapIds: [roadmapAwsId],
      userIds: [anaId]
    }, NOW)
    expect(modules.total_rows).toBe(2)
    expect(modules.rows.find(r => r.module_title === 'IAM')?.quiz_passed).toBe(true)

    const scorm = await service.generateReport(adminActor, {
      type: 'course_compliance',
      courseIds: [courseIgualdadId],
      mandatoryOnly: true
    }, NOW)
    expect(scorm.total_rows).toBe(2)

    const groups = await service.generateReport(adminActor, {
      type: 'group_summary',
      groupIds: [groupAwsId]
    }, NOW)
    expect(groups.total_rows).toBe(1)
    expect(groups.rows[0].avg_roadmap_progress_percent).toBe(75)
    expect(groups.rows[0].courses_completed_rate_percent).toBe(50)

    const evs = await service.generateReport(adminActor, {
      type: 'evaluations',
      roadmapIds: [roadmapAwsId]
    }, NOW)
    expect(evs.total_rows).toBe(3)
  })

  it('enforces strict mentor (student, roadmap) pair RBAC on PostgreSQL', async () => {
    const service = createReportService(db)
    const options = await service.getFilterOptions(mentor1Actor)

    expect(options.roadmaps.map(r => r.id)).toEqual([roadmapAwsId])
    expect(options.groups.map(g => g.id)).toEqual([groupAwsId])
    expect(options.users.map(u => u.id).sort()).toEqual([anaId, carlosId].sort())
    expect(options.users.some(u => u.id === elenaId)).toBe(false)

    const rm = await service.generateReport(mentor1Actor, { type: 'roadmap_progress' }, NOW)
    expect(rm.total_rows).toBe(2)
    expect(rm.rows.every(r => r.roadmap_title === `${marker} AWS`)).toBe(true)

    const evs = await service.generateReport(mentor1Actor, { type: 'evaluations' }, NOW)
    expect(evs.rows.every(r => r.user_email !== `${marker}-elena@example.test`)).toBe(true)
  })

  it('exports valid XLSX, CSV (with formula neutralization) and JSON from PostgreSQL', async () => {
    const service = createReportService(db)

    const xlsxFile = await service.exportReport(
      adminActor,
      { type: 'roadmap_progress', roadmapIds: [roadmapAwsId] },
      'xlsx',
      NOW
    )
    expect(Buffer.isBuffer(xlsxFile.body)).toBe(true)
    const sheet2 = unzipEntryText(xlsxFile.body as Buffer, 'xl/worksheets/sheet2.xml') ?? ''
    expect(sheet2).toContain('Ana García')
    expect(sheet2).toContain(`${marker} AWS`)

    const csvFile = await service.exportReport(
      adminActor,
      { type: 'evaluations', evaluationKind: 'evidences', userIds: [carlosId] },
      'csv',
      NOW
    )
    expect(String(csvFile.body).startsWith('\uFEFF')).toBe(true)
    expect(String(csvFile.body)).toContain('"\'=HYPERLINK(""https://evil"")"')

    const jsonFile = await service.exportReport(
      adminActor,
      { type: 'group_summary', groupIds: [groupAwsId] },
      'json',
      NOW
    )
    expect(JSON.parse(String(jsonFile.body)).total_rows).toBe(1)
  })
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createIssueService } from '../../lib/domains/issues'
import { PostgresDb } from '../../lib/persistence/postgresDb'

const DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL
const describeIfPostgres = DATABASE_URL ? describe : describe.skip

describeIfPostgres('issue_reports repository & service (real postgres)', () => {
  let db: PostgresDb
  let reporterId: number
  let otherReporterId: number
  let reviewerId: number

  const marker = `pg-issues-${Date.now()}-${Math.random().toString(36).slice(2)}`
  const reporterEmail = `${marker}-reporter@example.test`
  const otherEmail = `${marker}-other@example.test`
  const reviewerEmail = `${marker}-reviewer@example.test`

  beforeAll(async () => {
    db = new PostgresDb(DATABASE_URL as string)
    await db.migrate()

    reporterId = (await db.run(
      'INSERT INTO users (email, name, role, password_hash, is_active) VALUES (?, ?, ?, ?, ?)',
      [reporterEmail, `${marker} Reporter`, 'user', 'hash', 1]
    )).lastID as number

    otherReporterId = (await db.run(
      'INSERT INTO users (email, name, role, password_hash, is_active) VALUES (?, ?, ?, ?, ?)',
      [otherEmail, `${marker} Other`, 'mentor', 'hash', 1]
    )).lastID as number

    reviewerId = (await db.run(
      'INSERT INTO users (email, name, role, password_hash, is_active) VALUES (?, ?, ?, ?, ?)',
      [reviewerEmail, `${marker} Admin`, 'admin', 'hash', 1]
    )).lastID as number
  })

  afterAll(async () => {
    if (db) {
      await db.run('DELETE FROM users WHERE email IN (?, ?, ?)', [reporterEmail, otherEmail, reviewerEmail])
      await db.close()
    }
  })

  it('creates, filters with LIKE escaping, updates reviews, and enforces FK cascades on Postgres', async () => {
    const service = createIssueService(db)

    const bug = await service.createIssue({
      reporterUserId: reporterId,
      category: 'bug',
      title: `${marker} 100% crash_on_load`,
      description: 'Error al cargar el módulo en Safari.',
      pagePath: 'AWS · S3 (/modules/4)'
    })
    const errata = await service.createIssue({
      reporterUserId: otherReporterId,
      category: 'content_errata',
      title: `${marker} Errata en quiz`,
      description: 'Falta opción correcta.',
      pagePath: null
    })

    expect(bug.id).toBeGreaterThan(0)
    expect(bug.status).toBe('open')
    expect(bug.reporter_email).toBe(reporterEmail)
    expect(bug.reporter_name).toBe(`${marker} Reporter`)
    expect(bug.page_path).toBe('AWS · S3 (/modules/4)')
    expect(bug.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    const own = await service.listIssues({ reporterUserId: reporterId })
    expect(own.map(item => item.id)).toEqual([bug.id])

    const wildcardSearch = await service.listIssues({ search: '100% crash_on' })
    expect(wildcardSearch.map(item => item.id)).toEqual([bug.id])

    const resolved = await service.updateIssue(bug.id, {
      status: 'resolved',
      adminNote: 'Corregido en despliegue.',
      reviewedByUserId: reviewerId
    })
    expect(resolved?.status).toBe('resolved')
    expect(resolved?.admin_note).toBe('Corregido en despliegue.')
    expect(resolved?.reviewed_by_user_id).toBe(reviewerId)
    expect(resolved?.reviewed_by_email).toBe(reviewerEmail)
    expect(resolved?.reviewed_at).toMatch(/^\d{4}-\d{2}-\d{2}T/)

    const clearedNote = await service.updateIssue(bug.id, {
      adminNote: null,
      reviewedByUserId: reviewerId
    })
    expect(clearedNote?.status).toBe('resolved')
    expect(clearedNote?.admin_note).toBeNull()

    // Deleting reviewer sets reviewed_by_user_id to NULL while preserving the issue
    await db.run('DELETE FROM users WHERE id = ?', [reviewerId])
    const afterReviewerDelete = await service.getIssueById(bug.id)
    expect(afterReviewerDelete?.reviewed_by_user_id).toBeNull()

    // Deleting reporter cascades and deletes their reported issues
    await db.run('DELETE FROM users WHERE id = ?', [reporterId])
    expect(await service.getIssueById(bug.id)).toBeNull()
    expect((await service.getIssueById(errata.id))?.id).toBe(errata.id)
  })
})

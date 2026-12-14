import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const originalCwd = process.cwd()

async function withTempDb<T>(prefix: string, run: (db: any) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  process.chdir(tmp)
  const { openDb } = await import('../lib/persistence')
  const db = await openDb()
  try {
    return await run(db)
  } finally {
    await db.close()
  }
}

async function insertUser(db: any, email: string, name: string, role: 'admin' | 'user' = 'user'): Promise<number> {
  const res = await db.run(
    `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
     VALUES (?, ?, ?, 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [email, name, role]
  )
  return Number(res.lastID)
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.resetModules()
})

describe('issueRepository (sqlite backend)', () => {
  it('creates, finds, filters, updates review and honors FK cascades', async () => {
    await withTempDb('moodle-issues-repo-', async db => {
      const { createIssueRepository } = await import('../lib/domains/issues/repositories/issueRepository')
      const repo = createIssueRepository(db)

      const reporterId = await insertUser(db, 'ana@example.com', 'Ana García')
      const otherReporterId = await insertUser(db, 'luis@example.com', 'Luis Pérez')
      const adminId = await insertUser(db, 'admin@example.com', 'Admin Root', 'admin')

      const id1 = await repo.create({
        reporterUserId: reporterId,
        category: 'content_errata',
        title: 'Errata en módulo S3',
        description: 'Falta cerrar comillas en 100%_ejemplo!',
        pagePath: '/modules/4',
        nowIso: '2026-02-01T10:00:00.000Z'
      })
      const id2 = await repo.create({
        reporterUserId: otherReporterId,
        category: 'bug',
        title: 'Botón no responde',
        description: 'Al guardar en perfil.',
        pagePath: '/profile',
        nowIso: '2026-02-01T12:00:00.000Z'
      })

      expect(await repo.findById(99999)).toBeNull()
      const first = await repo.findById(id1)
      expect(first).toMatchObject({
        id: id1,
        reporter_user_id: reporterId,
        reporter_name: 'Ana García',
        reporter_email: 'ana@example.com',
        category: 'content_errata',
        title: 'Errata en módulo S3',
        page_path: '/modules/4',
        status: 'open',
        admin_note: null,
        reviewed_by_user_id: null,
        reviewed_at: null
      })

      // Ordered newest first
      const all = await repo.list()
      expect(all.map(item => item.id)).toEqual([id2, id1])

      // Filter by reporter, category, status, escaped LIKE search & pagination
      expect((await repo.list({ reporterUserId: reporterId })).map(item => item.id)).toEqual([id1])
      expect((await repo.list({ category: 'bug' })).map(item => item.id)).toEqual([id2])
      expect((await repo.list({ search: '100%_' })).map(item => item.id)).toEqual([id1])
      expect((await repo.list({ limit: 1, offset: 1 })).map(item => item.id)).toEqual([id1])

      // Review update + clear admin_note
      expect(await repo.updateReview(99999, {
        status: 'resolved',
        adminNote: 'nope',
        hasAdminNote: true,
        reviewedByUserId: adminId,
        reviewedAt: '2026-02-02T09:00:00.000Z',
        updatedAt: '2026-02-02T09:00:00.000Z'
      })).toBe(false)

      expect(await repo.updateReview(id1, {
        status: 'in_review',
        adminNote: 'Revisando con el mentor',
        hasAdminNote: true,
        reviewedByUserId: adminId,
        reviewedAt: '2026-02-02T09:00:00.000Z',
        updatedAt: '2026-02-02T09:00:00.000Z'
      })).toBe(true)

      const reviewed = await repo.findById(id1)
      expect(reviewed).toMatchObject({
        status: 'in_review',
        admin_note: 'Revisando con el mentor',
        reviewed_by_user_id: adminId,
        reviewed_by_name: 'Admin Root',
        reviewed_by_email: 'admin@example.com',
        reviewed_at: '2026-02-02T09:00:00.000Z'
      })
      expect((await repo.list({ status: 'in_review' })).map(item => item.id)).toEqual([id1])

      // Clearing admin_note sets it back to null without losing status
      await repo.updateReview(id1, {
        adminNote: null,
        hasAdminNote: true,
        reviewedByUserId: adminId,
        reviewedAt: '2026-02-02T10:00:00.000Z',
        updatedAt: '2026-02-02T10:00:00.000Z'
      })
      expect((await repo.findById(id1))?.admin_note).toBeNull()
      expect((await repo.findById(id1))?.status).toBe('in_review')

      // Deleting reviewer sets reviewed_by_user_id to NULL; deleting reporter cascades
      await db.run('DELETE FROM users WHERE id = ?', [adminId])
      expect((await repo.findById(id1))?.reviewed_by_user_id).toBeNull()

      await db.run('DELETE FROM users WHERE id = ?', [reporterId])
      expect(await repo.findById(id1)).toBeNull()
      expect(await repo.findById(id2)).not.toBeNull()
    })
  })
})

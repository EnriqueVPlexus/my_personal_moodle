import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const originalCwd = process.cwd()

afterEach(async () => {
  process.chdir(originalCwd)
  vi.resetModules()
})

describe('audit log repository', () => {
  it('inserts and lists audit logs over the SQLite compatibility path', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-audit-repo-'))
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const { insertAuditLog, listAuditLogs } = await import('../lib/domains/audit/repositories/auditRepository')
    const db = await openDb()

    await insertAuditLog(db, {
      actor_user_id: null,
      actor_email: 'admin@example.com',
      action: 'roadmap.update',
      entity_type: 'roadmap',
      entity_id: '1',
      details: JSON.stringify({ title: 'Test' }),
      ip_address: '127.0.0.1',
      user_agent: 'vitest',
      created_at: new Date().toISOString()
    })

    const rows = await listAuditLogs(db, 10)

    expect(rows[0]).toMatchObject({
      actor_email: 'admin@example.com',
      action: 'roadmap.update',
      entity_type: 'roadmap',
      entity_id: '1'
    })

    await db.close()
  })

  it('limits the number of returned rows', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-audit-repo-limit-'))
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const { insertAuditLog, listAuditLogs } = await import('../lib/domains/audit/repositories/auditRepository')
    const db = await openDb()

    for (let i = 0; i < 3; i += 1) {
      await insertAuditLog(db, {
        actor_user_id: null,
        actor_email: null,
        action: `action.${i}`,
        entity_type: 'test',
        entity_id: null,
        details: null,
        ip_address: null,
        user_agent: null,
        created_at: new Date().toISOString()
      })
    }

    const rows = await listAuditLogs(db, 2)

    expect(rows).toHaveLength(2)

    await db.close()
  })

  it('filters by date range (from/to) and paginates with offset and limit', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-audit-repo-range-'))
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const { insertAuditLog, listAuditLogs } = await import('../lib/domains/audit/repositories/auditRepository')
    const db = await openDb()

    const timestamps = [
      '2026-05-01T10:00:00.000Z',
      '2026-05-10T10:00:00.000Z',
      '2026-05-15T10:00:00.000Z',
      '2026-05-20T10:00:00.000Z',
      '2026-06-01T10:00:00.000Z'
    ]
    for (let i = 0; i < timestamps.length; i += 1) {
      await insertAuditLog(db, {
        actor_user_id: null,
        actor_email: null,
        action: `event.${i}`,
        entity_type: 'test',
        entity_id: String(i),
        details: null,
        ip_address: null,
        user_agent: null,
        created_at: timestamps[i]
      })
    }

    const fromOnly = await listAuditLogs(db, { from: '2026-05-15T00:00:00.000Z' })
    expect(fromOnly.map(row => row.action)).toEqual(['event.4', 'event.3', 'event.2'])

    const toOnly = await listAuditLogs(db, { to: '2026-05-12T00:00:00.000Z' })
    expect(toOnly.map(row => row.action)).toEqual(['event.1', 'event.0'])

    const range = await listAuditLogs(db, {
      from: '2026-05-10T00:00:00.000Z',
      to: '2026-05-20T23:59:59.999Z'
    })
    expect(range.map(row => row.action)).toEqual(['event.3', 'event.2', 'event.1'])

    const page2 = await listAuditLogs(db, {
      from: '2026-05-10T00:00:00.000Z',
      to: '2026-05-20T23:59:59.999Z',
      limit: 1,
      offset: 1
    })
    expect(page2.map(row => row.action)).toEqual(['event.2'])

    await db.close()
  })
})

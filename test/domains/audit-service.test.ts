import { describe, expect, it } from 'vitest'
import { makeAuditService } from '../../lib/domains/audit/service'
import type { AuditLogRepository } from '../../lib/domains/audit/ports'
import type { AuditListQuery, AuditLogEntry, NewAuditLogEntry } from '../../lib/domains/audit/types'

function fakeRepository() {
  const rows: AuditLogEntry[] = []
  const queries: Array<number | AuditListQuery | undefined> = []
  const repository: AuditLogRepository = {
    async insert(entry: NewAuditLogEntry) {
      rows.push({ id: rows.length + 1, ...entry })
    },
    async list(query?: number | AuditListQuery) {
      queries.push(query)
      const limit = typeof query === 'number' ? query : (query?.limit ?? 200)
      const offset = typeof query === 'number' ? 0 : (query?.offset ?? 0)
      const from = typeof query === 'number' ? undefined : query?.from
      const to = typeof query === 'number' ? undefined : query?.to
      const filtered = rows
        .slice()
        .reverse()
        .filter(row => {
          const ts = String(row.created_at)
          if (from && ts < from) return false
          if (to && ts > to) return false
          return true
        })
      return filtered.slice(offset, offset + limit)
    }
  }
  return { rows, queries, repository }
}

const fixedNow = () => new Date('2026-01-02T03:04:05.000Z')

describe('audit service', () => {
  it('maps an event and a plain context to a persisted entry', async () => {
    const { rows, repository } = fakeRepository()
    const service = makeAuditService(repository, fixedNow)

    await service.record(
      {
        actor: { id: 1, email: 'admin@example.com' },
        action: 'user.create',
        entityType: 'user',
        entityId: 2,
        details: { email: 'user@example.com' }
      },
      { ip: '10.0.0.1', userAgent: 'vitest' }
    )

    expect(rows[0]).toEqual({
      id: 1,
      actor_user_id: 1,
      actor_email: 'admin@example.com',
      action: 'user.create',
      entity_type: 'user',
      entity_id: '2',
      details: JSON.stringify({ email: 'user@example.com' }),
      ip_address: '10.0.0.1',
      user_agent: 'vitest',
      created_at: '2026-01-02T03:04:05.000Z'
    })
  })

  it('stores anonymous events with null defaults', async () => {
    const { rows, repository } = fakeRepository()
    const service = makeAuditService(repository, fixedNow)

    await service.record({ action: 'roadmap.read', entityType: 'roadmap' }, { ip: null, userAgent: null })

    expect(rows[0]).toMatchObject({
      actor_user_id: null,
      actor_email: null,
      entity_id: null,
      details: null,
      ip_address: null,
      user_agent: null
    })
  })

  it('lists entries newest first with a default limit of 200', async () => {
    const { repository } = fakeRepository()
    const service = makeAuditService(repository, fixedNow)
    await service.record({ action: 'a', entityType: 'x' }, { ip: null, userAgent: null })
    await service.record({ action: 'b', entityType: 'x' }, { ip: null, userAgent: null })

    expect((await service.list()).map(row => row.action)).toEqual(['b', 'a'])
    expect(await service.list(1)).toHaveLength(1)
  })

  it('forwards structured date range and pagination queries with default limit and offset', async () => {
    const { queries, repository } = fakeRepository()
    const service = makeAuditService(repository, fixedNow)
    await service.record({ action: 'a', entityType: 'x' }, { ip: null, userAgent: null })

    await service.list({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-03T00:00:00.000Z',
      limit: 50,
      offset: 10
    })
    await service.list({ from: '2026-01-01T00:00:00.000Z' })

    expect(queries).toEqual([
      {
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-01-03T00:00:00.000Z',
        limit: 50,
        offset: 10
      },
      {
        from: '2026-01-01T00:00:00.000Z',
        to: undefined,
        limit: 200,
        offset: 0
      }
    ])
  })
})

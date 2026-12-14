import { describe, expect, it } from 'vitest'
import { makeIssueService, type IssueReport, type IssueRepository } from '../../lib/domains/issues'

function makeFakeIssues() {
  let nextId = 1
  const rows = new Map<number, IssueReport>()

  const repo: IssueRepository = {
    async create(input) {
      const id = nextId++
      rows.set(id, {
        id,
        reporter_user_id: input.reporterUserId,
        reporter_name: 'Ana García',
        reporter_email: 'ana@example.com',
        category: input.category,
        title: input.title,
        description: input.description,
        page_path: input.pagePath,
        status: 'open',
        admin_note: null,
        reviewed_by_user_id: null,
        reviewed_by_name: null,
        reviewed_by_email: null,
        reviewed_at: null,
        created_at: input.nowIso,
        updated_at: input.nowIso
      })
      return id
    },
    async findById(id) {
      return rows.get(id) ?? null
    },
    async list(filter) {
      let items = [...rows.values()]
      if (filter?.reporterUserId !== undefined) items = items.filter(i => i.reporter_user_id === filter.reporterUserId)
      if (filter?.status) items = items.filter(i => i.status === filter.status)
      if (filter?.category) items = items.filter(i => i.category === filter.category)
      if (filter?.search) {
        const needle = filter.search.toLowerCase()
        items = items.filter(i => i.title.toLowerCase().includes(needle))
      }
      return items
    },
    async updateReview(id, patch) {
      const existing = rows.get(id)
      if (!existing) return false
      rows.set(id, {
        ...existing,
        status: patch.status ?? existing.status,
        admin_note: patch.hasAdminNote ? (patch.adminNote ?? null) : existing.admin_note,
        reviewed_by_user_id: patch.reviewedByUserId,
        reviewed_by_name: 'Admin',
        reviewed_by_email: 'admin@example.com',
        reviewed_at: patch.reviewedAt,
        updated_at: patch.updatedAt
      })
      return true
    }
  }

  return { rows, repo }
}

describe('makeIssueService', () => {
  it('trims inputs, normalizes blank pagePath to null and retrieves the created issue', async () => {
    const { repo } = makeFakeIssues()
    const service = makeIssueService({ issues: repo }, { now: () => new Date('2026-03-01T10:00:00.000Z') })

    const created = await service.createIssue({
      reporterUserId: 2,
      category: 'bug',
      title: '  Error al guardar  ',
      description: '  Se queda cargando  ',
      pagePath: '   '
    })

    expect(created).toMatchObject({
      id: 1,
      title: 'Error al guardar',
      description: 'Se queda cargando',
      page_path: null,
      status: 'open',
      created_at: '2026-03-01T10:00:00.000Z'
    })

    const withPath = await service.createIssue({
      reporterUserId: 2,
      category: 'improvement',
      title: 'Filtro',
      description: 'Añadir atajo',
      pagePath: ' /roadmaps '
    })
    expect(withPath.page_path).toBe('/roadmaps')
    expect(await service.getIssueById(withPath.id)).toEqual(withPath)
    expect(await service.listIssues({ search: '  guardar  ' })).toHaveLength(1)
  })

  it('updates status and admin note independently, clears blank notes, and handles missing IDs', async () => {
    const { repo } = makeFakeIssues()
    let nowIso = '2026-03-01T10:00:00.000Z'
    const service = makeIssueService({ issues: repo }, { now: () => new Date(nowIso) })

    const created = await service.createIssue({
      reporterUserId: 2,
      category: 'content_errata',
      title: 'Errata',
      description: 'Enlace roto'
    })

    expect(await service.updateIssue(999, { status: 'resolved', reviewedByUserId: 1 })).toBeNull()

    nowIso = '2026-03-02T09:00:00.000Z'
    const withNote = await service.updateIssue(created.id, {
      adminNote: '  Corregido en v2  ',
      reviewedByUserId: 1
    })
    expect(withNote).toMatchObject({
      status: 'open',
      admin_note: 'Corregido en v2',
      reviewed_by_user_id: 1,
      reviewed_at: '2026-03-02T09:00:00.000Z'
    })

    nowIso = '2026-03-02T10:00:00.000Z'
    const resolved = await service.updateIssue(created.id, {
      status: 'resolved',
      reviewedByUserId: 1
    })
    expect(resolved).toMatchObject({
      status: 'resolved',
      admin_note: 'Corregido en v2'
    })

    const cleared = await service.updateIssue(created.id, {
      adminNote: '   ',
      reviewedByUserId: 1
    })
    expect(cleared?.admin_note).toBeNull()
    expect(cleared?.status).toBe('resolved')
  })
})

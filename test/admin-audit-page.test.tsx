import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: headers
      ? {
          get: (name: string) => headers[name] ?? headers[name.toLowerCase()] ?? null
        }
      : undefined,
    json: vi.fn().mockResolvedValue(body)
  } as any
}

// The page also fetches user/roadmap/course names for the event details; only audit-log calls matter here.
function auditUrls(fetchMock: { mock: { calls: unknown[][] } }): string[] {
  return fetchMock.mock.calls.map(call => String(call[0])).filter(url => url.startsWith('/api/audit-logs'))
}

/** Serves audit-log responses in order and an empty list for the name lookups. */
function queuedAuditFetch(responses: unknown[]) {
  const queue = [...responses]
  return async (input: RequestInfo | URL) => {
    if (String(input).startsWith('/api/audit-logs')) return queue.shift() as any
    return jsonResponse([])
  }
}

function mockAdminAuth() {
  const authState = {
    user: { id: 1, email: 'admin@example.com', role: 'admin' as const },
    loading: false,
    isAdmin: true,
    refresh: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined)
  }

  vi.doMock('../components/AuthProvider', () => ({
    AuthProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    useAuth: () => authState
  }))
}

describe('admin audit page search and filters', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
  })

  it('filters audit events by search query, entity, action and actor and resets filters', async () => {
    mockAdminAuth()
    const logs = [
      {
        id: 1,
        actor_email: 'mentor@plexus.es',
        action: 'user.create',
        entity_type: 'user',
        entity_id: '42',
        details: '{"email":"elena@plexus.es"}',
        ip_address: '10.0.0.5',
        created_at: '2026-06-01T10:00:00.000Z'
      },
      {
        id: 2,
        actor_email: 'admin2@plexus.es',
        action: 'roadmap.update',
        entity_type: 'roadmap',
        entity_id: '7',
        details: '{"title":"Kubernetes avanzado"}',
        ip_address: '192.168.1.20',
        created_at: '2026-06-01T11:00:00.000Z'
      },
      {
        id: 3,
        actor_email: null,
        action: 'roadmap.seed',
        entity_type: 'roadmap',
        entity_id: '1',
        details: 'seed automatico inicial',
        ip_address: null,
        created_at: '2026-06-01T09:00:00.000Z'
      }
    ]

    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse(logs))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.getByText('3 eventos', { selector: 'span.text-sm' })).toBeInTheDocument()

    // Search matching JSON details / IP / ID
    fireEvent.change(screen.getByLabelText('Buscar en auditoría'), { target: { value: '192.168.1.20' } })
    expect(screen.getByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Usuario creado' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'roadmap seed' })).not.toBeInTheDocument()
    expect(screen.getByText('Mostrando 1 de 3 eventos')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.getByText('3 eventos', { selector: 'span.text-sm' })).toBeInTheDocument()

    // Entity filter -> roadmap
    fireEvent.change(screen.getByLabelText('Filtrar por entidad'), { target: { value: 'roadmap' } })
    expect(screen.queryByRole('heading', { name: 'Usuario creado' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'roadmap seed' })).toBeInTheDocument()

    // Combine with system actor filter -> only roadmap.seed
    fireEvent.change(screen.getByLabelText('Filtrar por actor'), { target: { value: '__system__' } })
    expect(screen.queryByRole('heading', { name: 'Roadmap editado' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'roadmap seed' })).toBeInTheDocument()

    // Action filter incompatible with current actor/entity -> empty filter state
    fireEvent.change(screen.getByLabelText('Filtrar por acción'), { target: { value: 'user.create' } })
    expect(screen.getByText('No hay eventos que coincidan con los filtros actuales.')).toBeInTheDocument()
    expect(screen.getByText('Mostrando 0 de 3 eventos')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'roadmap seed' })).toBeInTheDocument()

    // Filter directly by action
    fireEvent.change(screen.getByLabelText('Filtrar por acción'), { target: { value: 'user.create' } })
    expect(screen.getByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Roadmap editado' })).not.toBeInTheDocument()
  })

  it('shows the empty audit message when there are no events', async () => {
    mockAdminAuth()
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse([]))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByText('Todavía no hay eventos de auditoría.')).toBeInTheDocument()
    expect(screen.getByText('0 eventos')).toBeInTheDocument()
  })

  it('filters audit events by Desde-Hasta date range, warns on invalid range and clears dates', async () => {
    mockAdminAuth()
    const logs = [
      {
        id: 1,
        actor_email: 'mentor@plexus.es',
        action: 'user.create',
        entity_type: 'user',
        entity_id: '42',
        details: null,
        ip_address: '10.0.0.5',
        created_at: '2026-05-20T12:00:00.000Z'
      },
      {
        id: 2,
        actor_email: 'admin2@plexus.es',
        action: 'roadmap.update',
        entity_type: 'roadmap',
        entity_id: '7',
        details: null,
        ip_address: '192.168.1.20',
        created_at: '2026-06-01T12:00:00.000Z'
      },
      {
        id: 3,
        actor_email: 'admin@plexus.es',
        action: 'evidence.review',
        entity_type: 'evidence',
        entity_id: '9',
        details: null,
        ip_address: '10.0.0.8',
        created_at: '2026-06-15T12:00:00.000Z'
      }
    ]

    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse(logs))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()

    const fromInput = screen.getByLabelText('Filtrar desde fecha') as HTMLInputElement
    const toInput = screen.getByLabelText('Filtrar hasta fecha') as HTMLInputElement

    // Desde only
    fireEvent.change(fromInput, { target: { value: '2026-06-01' } })
    expect(screen.queryByRole('heading', { name: 'Usuario creado' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Evidencia revisada' })).toBeInTheDocument()
    expect(screen.getByText('Mostrando 2 de 3 eventos')).toBeInTheDocument()

    // Desde + Hasta (single day)
    fireEvent.change(toInput, { target: { value: '2026-06-01' } })
    expect(screen.getByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Evidencia revisada' })).not.toBeInTheDocument()
    expect(screen.getByText('Mostrando 1 de 3 eventos')).toBeInTheDocument()

    // Hasta only
    fireEvent.change(fromInput, { target: { value: '' } })
    expect(screen.getByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Evidencia revisada' })).not.toBeInTheDocument()
    expect(screen.getByText('Mostrando 2 de 3 eventos')).toBeInTheDocument()

    // Invalid range (Desde > Hasta)
    fireEvent.change(fromInput, { target: { value: '2026-06-20' } })
    expect(screen.getByRole('alert')).toHaveTextContent('La fecha «Desde» no puede ser posterior a la fecha «Hasta».')
    expect(screen.getByText('Mostrando 0 de 3 eventos')).toBeInTheDocument()

    // Clear filters restores everything
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(fromInput.value).toBe('')
    expect(toInput.value).toBe('')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Evidencia revisada' })).toBeInTheDocument()
    expect(screen.getByText('3 eventos')).toBeInTheDocument()
  })

  it('fetches from the server with ISO UTC bounds on Desde-Hasta changes and skips invalid ranges', async () => {
    mockAdminAuth()
    const initialLogs = [
      {
        id: 2,
        actor_email: 'admin@plexus.es',
        action: 'roadmap.update',
        entity_type: 'roadmap',
        entity_id: '7',
        details: null,
        ip_address: '10.0.0.1',
        created_at: '2026-06-10T12:00:00.000Z'
      }
    ]
    const historicalLogs = [
      {
        id: 1,
        actor_email: 'admin@plexus.es',
        action: 'user.create',
        entity_type: 'user',
        entity_id: '3',
        details: null,
        ip_address: '10.0.0.1',
        created_at: '2026-04-05T12:00:00.000Z'
      }
    ]

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (!url.startsWith('/api/audit-logs')) return jsonResponse([])
      if (url.includes('from=')) {
        return jsonResponse(historicalLogs, 200, { 'X-Has-More': 'false' })
      }
      return jsonResponse(initialLogs, 200, { 'X-Has-More': 'false' })
    })

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Roadmap editado' })).toBeInTheDocument()
    expect(auditUrls(fetchMock)).toEqual(['/api/audit-logs'])

    const fromInput = screen.getByLabelText('Filtrar desde fecha') as HTMLInputElement
    const toInput = screen.getByLabelText('Filtrar hasta fecha') as HTMLInputElement

    fireEvent.change(fromInput, { target: { value: '2026-04-05' } })
    expect(await screen.findByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Roadmap editado' })).not.toBeInTheDocument()

    const expectedFrom = encodeURIComponent(new Date(2026, 3, 5, 0, 0, 0, 0).toISOString())
    expect(auditUrls(fetchMock).at(-1)).toBe(`/api/audit-logs?from=${expectedFrom}`)

    fireEvent.change(toInput, { target: { value: '2026-04-06' } })
    const expectedTo = encodeURIComponent(new Date(2026, 3, 6, 23, 59, 59, 999).toISOString())
    await waitFor(() => {
      expect(auditUrls(fetchMock).at(-1)).toBe(`/api/audit-logs?from=${expectedFrom}&to=${expectedTo}`)
    })

    const callsBeforeInvalid = auditUrls(fetchMock).length
    fireEvent.change(fromInput, { target: { value: '2026-04-20' } })
    expect(screen.getByRole('alert')).toHaveTextContent('La fecha «Desde» no puede ser posterior a la fecha «Hasta».')
    expect(auditUrls(fetchMock)).toHaveLength(callsBeforeInvalid)
  })

  it('loads more than 200 events with Cargar más eventos without duplicates and hides button when exhausted', async () => {
    mockAdminAuth()
    const page1 = [
      {
        id: 2,
        actor_email: 'admin@plexus.es',
        action: 'user.create',
        entity_type: 'user',
        entity_id: '2',
        details: null,
        ip_address: null,
        created_at: '2026-06-10T12:00:00.000Z'
      },
      {
        id: 1,
        actor_email: 'admin@plexus.es',
        action: 'roadmap.create',
        entity_type: 'roadmap',
        entity_id: '1',
        details: null,
        ip_address: null,
        created_at: '2026-06-09T12:00:00.000Z'
      }
    ]
    const page2 = [
      // overlapping id=1 should be deduplicated
      page1[1],
      {
        id: 0,
        actor_email: 'admin@plexus.es',
        action: 'auth.setup_admin',
        entity_type: 'user',
        entity_id: '1',
        details: null,
        ip_address: null,
        created_at: '2026-06-01T08:00:00.000Z'
      }
    ]

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(queuedAuditFetch([
      jsonResponse(page1, 200, { 'X-Has-More': 'true' }),
      jsonResponse(page2, 200, { 'X-Has-More': 'false' })
    ]))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    expect(screen.getByText('2 eventos (hay más disponibles)')).toBeInTheDocument()

    const loadMoreBtn = screen.getByRole('button', { name: 'Cargar más eventos' })
    fireEvent.click(loadMoreBtn)

    expect(await screen.findByRole('heading', { name: 'Setup admin inicial' })).toBeInTheDocument()
    expect(auditUrls(fetchMock).at(-1)).toBe('/api/audit-logs?limit=200&offset=2')
    expect(screen.getAllByRole('heading', { name: 'Roadmap creado' })).toHaveLength(1)
    expect(screen.getByText('3 eventos')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cargar más eventos' })).not.toBeInTheDocument()
  })

  it('shows user and roadmap names instead of ids in event details', async () => {
    mockAdminAuth()
    const logs = [
      {
        id: 1,
        actor_email: 'admin@plexus.es',
        action: 'mentor.update_students',
        entity_type: 'user',
        entity_id: '3',
        details: JSON.stringify({
          email: 'mentor@plexus.es',
          student_ids: [4],
          released_subgroup_memberships: [
            { group_id: 2, group_name: 'Prácticas IA', user_id: 5, roadmap_ids: [2], course_ids: [], access_preserved: true }
          ]
        }),
        ip_address: null,
        created_at: '2026-06-10T12:00:00.000Z'
      }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/users') return jsonResponse([{ id: 4, name: 'Ana García', email: 'ana@plexus.es' }, { id: 5, name: null, email: 'carlos@plexus.es' }])
      if (url === '/api/roadmaps') return jsonResponse([{ id: 2, title: 'Roadmap IA' }])
      if (url === '/api/admin/courses') return jsonResponse([])
      return jsonResponse(logs, 200, { 'X-Has-More': 'false' })
    })

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Alumnos de mentor actualizados' })).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { expanded: false }).at(-1)!)
    expect(await screen.findByText('Ana García')).toBeInTheDocument()
    expect(screen.getByText('carlos@plexus.es de «Prácticas IA» (conserva Roadmap IA como acceso directo)')).toBeInTheDocument()
  })

  it('refreshes events from offset 0 when clicking Actualizar', async () => {
    mockAdminAuth()
    const initial = [
      {
        id: 1,
        actor_email: 'admin@plexus.es',
        action: 'user.create',
        entity_type: 'user',
        entity_id: '1',
        details: null,
        ip_address: null,
        created_at: '2026-06-10T12:00:00.000Z'
      }
    ]
    const refreshed = [
      {
        id: 2,
        actor_email: 'admin@plexus.es',
        action: 'evidence.review',
        entity_type: 'evidence',
        entity_id: '5',
        details: null,
        ip_address: null,
        created_at: '2026-06-10T12:05:00.000Z'
      },
      ...initial
    ]

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(queuedAuditFetch([
      jsonResponse(initial, 200, { 'X-Has-More': 'false' }),
      jsonResponse(refreshed, 200, { 'X-Has-More': 'false' })
    ]))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))

    expect(await screen.findByRole('heading', { name: 'Evidencia revisada' })).toBeInTheDocument()
    expect(auditUrls(fetchMock)).toHaveLength(2)
    expect(auditUrls(fetchMock).at(-1)).toBe('/api/audit-logs')
    expect(screen.getByText('2 eventos', { selector: 'span.text-sm' })).toBeInTheDocument()
  })

  it('renders cards collapsed by default with summary, expands on click with details and links, and searches Spanish labels', async () => {
    mockAdminAuth()
    const logs = [
      {
        id: 1,
        actor_email: 'mentor@plexus.es',
        action: 'evidence.review',
        entity_type: 'evidence',
        entity_id: '9',
        details: JSON.stringify({
          user_id: 5,
          module_id: 12,
          previous_review_status: null,
          review_status: 'aprobado',
          admin_comment: 'Buen esquema.'
        }),
        ip_address: '10.0.0.8',
        created_at: '2026-06-15T12:00:00.000Z'
      },
      {
        id: 2,
        actor_email: 'admin@plexus.es',
        action: 'roadmap.update',
        entity_type: 'roadmap',
        entity_id: '7',
        details: JSON.stringify({ title: 'Cloud AWS', category: 'Cloud' }),
        ip_address: '10.0.0.1',
        created_at: '2026-06-14T12:00:00.000Z'
      }
    ]

    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse(logs, 200, { 'X-Has-More': 'false' }))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Evidencia revisada' })).toBeInTheDocument()
    const dayHeadings = screen.getAllByRole('heading', { level: 2 })
    expect(dayHeadings).toHaveLength(2)

    const evidenceButton = screen.getByRole('button', { name: /Evidencia revisada/i })
    const roadmapButton = screen.getByRole('button', { name: /Roadmap editado/i })

    // Collapsed by default: concise target summary is visible; extra fields, links and technical details are hidden
    expect(evidenceButton).toHaveAttribute('aria-expanded', 'false')
    expect(roadmapButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('Aprobado · Alumno #5 · Módulo #12')).toBeInTheDocument()
    expect(screen.getByText('Cloud AWS · Cloud')).toBeInTheDocument()
    expect(screen.queryByText('Estado anterior:')).not.toBeInTheDocument()
    expect(screen.queryByText('Buen esquema.')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Abrir Roadmap #7' })).not.toBeInTheDocument()
    expect(screen.queryByText('Detalle técnico')).not.toBeInTheDocument()

    // Expanding first row shows only extra non-redundant fields and technical details directly
    fireEvent.click(evidenceButton)
    expect(evidenceButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByText('Revisión marcada como «Aprobado» del alumno #5 en el módulo #12.')).not.toBeInTheDocument()
    expect(screen.queryByText('Veredicto:')).not.toBeInTheDocument()
    expect(screen.getByText('Estado anterior:')).toBeInTheDocument()
    expect(screen.getByText('Sin revisar')).toBeInTheDocument()
    expect(screen.getByText('Comentario:')).toBeInTheDocument()
    expect(screen.getByText('Buen esquema.')).toBeInTheDocument()
    expect(screen.getByText('Detalle técnico')).toBeInTheDocument()
    expect(screen.getByText('evidence.review')).toBeInTheDocument()
    expect(screen.getByText(/"review_status": "aprobado"/)).toBeInTheDocument()
    expect(document.querySelectorAll('details').length).toBe(0)

    // Expanding roadmap row reveals clickable link
    fireEvent.click(roadmapButton)
    expect(roadmapButton).toHaveAttribute('aria-expanded', 'true')
    const roadmapLink = screen.getByRole('link', { name: 'Abrir Roadmap #7' })
    expect(roadmapLink).toHaveAttribute('href', '/roadmaps/7')

    // Clicking again collapses it
    fireEvent.click(evidenceButton)
    expect(evidenceButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Buen esquema.')).not.toBeInTheDocument()

    // Search still matches translated Spanish field value ("Aprobado") even when collapsed
    fireEvent.change(screen.getByLabelText('Buscar en auditoría'), { target: { value: 'Aprobado' } })
    expect(screen.getByRole('heading', { name: 'Evidencia revisada' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Roadmap editado' })).not.toBeInTheDocument()
  })
})

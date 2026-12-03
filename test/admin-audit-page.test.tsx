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

    expect(await screen.findByText('user.create')).toBeInTheDocument()
    expect(screen.getByText('3 eventos')).toBeInTheDocument()

    // Search matching JSON details / IP / ID
    fireEvent.change(screen.getByLabelText('Buscar en auditoría'), { target: { value: '192.168.1.20' } })
    expect(screen.getByText('roadmap.update')).toBeInTheDocument()
    expect(screen.queryByText('user.create')).not.toBeInTheDocument()
    expect(screen.queryByText('roadmap.seed')).not.toBeInTheDocument()
    expect(screen.getByText('Mostrando 1 de 3 eventos')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByText('user.create')).toBeInTheDocument()
    expect(screen.getByText('3 eventos')).toBeInTheDocument()

    // Entity filter -> roadmap
    fireEvent.change(screen.getByLabelText('Filtrar por entidad'), { target: { value: 'roadmap' } })
    expect(screen.queryByText('user.create')).not.toBeInTheDocument()
    expect(screen.getByText('roadmap.update')).toBeInTheDocument()
    expect(screen.getByText('roadmap.seed')).toBeInTheDocument()

    // Combine with system actor filter -> only roadmap.seed
    fireEvent.change(screen.getByLabelText('Filtrar por actor'), { target: { value: '__system__' } })
    expect(screen.queryByText('roadmap.update')).not.toBeInTheDocument()
    expect(screen.getByText('roadmap.seed')).toBeInTheDocument()

    // Action filter incompatible with current actor/entity -> empty filter state
    fireEvent.change(screen.getByLabelText('Filtrar por acción'), { target: { value: 'user.create' } })
    expect(screen.getByText('No hay eventos que coincidan con los filtros actuales.')).toBeInTheDocument()
    expect(screen.getByText('Mostrando 0 de 3 eventos')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByText('user.create')).toBeInTheDocument()
    expect(screen.getByText('roadmap.update')).toBeInTheDocument()
    expect(screen.getByText('roadmap.seed')).toBeInTheDocument()

    // Filter directly by action
    fireEvent.change(screen.getByLabelText('Filtrar por acción'), { target: { value: 'user.create' } })
    expect(screen.getByText('user.create')).toBeInTheDocument()
    expect(screen.queryByText('roadmap.update')).not.toBeInTheDocument()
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

    expect(await screen.findByText('user.create')).toBeInTheDocument()

    const fromInput = screen.getByLabelText('Filtrar desde fecha') as HTMLInputElement
    const toInput = screen.getByLabelText('Filtrar hasta fecha') as HTMLInputElement

    // Desde only
    fireEvent.change(fromInput, { target: { value: '2026-06-01' } })
    expect(screen.queryByText('user.create')).not.toBeInTheDocument()
    expect(screen.getByText('roadmap.update')).toBeInTheDocument()
    expect(screen.getByText('evidence.review')).toBeInTheDocument()
    expect(screen.getByText('Mostrando 2 de 3 eventos')).toBeInTheDocument()

    // Desde + Hasta (single day)
    fireEvent.change(toInput, { target: { value: '2026-06-01' } })
    expect(screen.getByText('roadmap.update')).toBeInTheDocument()
    expect(screen.queryByText('evidence.review')).not.toBeInTheDocument()
    expect(screen.getByText('Mostrando 1 de 3 eventos')).toBeInTheDocument()

    // Hasta only
    fireEvent.change(fromInput, { target: { value: '' } })
    expect(screen.getByText('user.create')).toBeInTheDocument()
    expect(screen.getByText('roadmap.update')).toBeInTheDocument()
    expect(screen.queryByText('evidence.review')).not.toBeInTheDocument()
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
    expect(screen.getByText('user.create')).toBeInTheDocument()
    expect(screen.getByText('roadmap.update')).toBeInTheDocument()
    expect(screen.getByText('evidence.review')).toBeInTheDocument()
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
      if (url.includes('from=')) {
        return jsonResponse(historicalLogs, 200, { 'X-Has-More': 'false' })
      }
      return jsonResponse(initialLogs, 200, { 'X-Has-More': 'false' })
    })

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByText('roadmap.update')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenLastCalledWith('/api/audit-logs')

    const fromInput = screen.getByLabelText('Filtrar desde fecha') as HTMLInputElement
    const toInput = screen.getByLabelText('Filtrar hasta fecha') as HTMLInputElement

    fireEvent.change(fromInput, { target: { value: '2026-04-05' } })
    expect(await screen.findByText('user.create')).toBeInTheDocument()
    expect(screen.queryByText('roadmap.update')).not.toBeInTheDocument()

    const expectedFrom = encodeURIComponent(new Date(2026, 3, 5, 0, 0, 0, 0).toISOString())
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/audit-logs?from=${expectedFrom}`)

    fireEvent.change(toInput, { target: { value: '2026-04-06' } })
    const expectedTo = encodeURIComponent(new Date(2026, 3, 6, 23, 59, 59, 999).toISOString())
    await waitFor(() => {
      expect(fetchMock).toHaveBeenLastCalledWith(`/api/audit-logs?from=${expectedFrom}&to=${expectedTo}`)
    })

    const callsBeforeInvalid = fetchMock.mock.calls.length
    fireEvent.change(fromInput, { target: { value: '2026-04-20' } })
    expect(screen.getByRole('alert')).toHaveTextContent('La fecha «Desde» no puede ser posterior a la fecha «Hasta».')
    expect(fetchMock).toHaveBeenCalledTimes(callsBeforeInvalid)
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

    const fetchMock = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse(page1, 200, { 'X-Has-More': 'true' }))
      .mockResolvedValueOnce(jsonResponse(page2, 200, { 'X-Has-More': 'false' }))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByText('user.create')).toBeInTheDocument()
    expect(screen.getByText('2 eventos (hay más disponibles)')).toBeInTheDocument()

    const loadMoreBtn = screen.getByRole('button', { name: 'Cargar más eventos' })
    fireEvent.click(loadMoreBtn)

    expect(await screen.findByText('auth.setup_admin')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/audit-logs?limit=200&offset=2')
    expect(screen.getAllByText('roadmap.create')).toHaveLength(1)
    expect(screen.getByText('3 eventos')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cargar más eventos' })).not.toBeInTheDocument()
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

    const fetchMock = vi
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse(initial, 200, { 'X-Has-More': 'false' }))
      .mockResolvedValueOnce(jsonResponse(refreshed, 200, { 'X-Has-More': 'false' }))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByText('user.create')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar' }))

    expect(await screen.findByText('evidence.review')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenLastCalledWith('/api/audit-logs')
    expect(screen.getByText('2 eventos')).toBeInTheDocument()
  })
})

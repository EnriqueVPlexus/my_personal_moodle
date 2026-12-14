import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { canUserManageRoadmap, canUserParticipateInRoadmap } from '../lib/domains/auth/roles'

type AuthState = {
  user: any
  loading: boolean
  isAdmin: boolean
  isMentor: boolean
  managedRoadmapIds: number[]
  enrolledRoadmapIds: number[]
  canManageRoadmap: (roadmapId: unknown) => boolean
  canParticipateInRoadmap: (roadmapId: unknown) => boolean
  refresh: ReturnType<typeof vi.fn>
  logout: ReturnType<typeof vi.fn>
}

let authState: AuthState
const nextRouterMock = (globalThis as any).__NEXT_ROUTER_MOCK__ as {
  asPath: string
  pathname: string
  isReady: boolean
  push: ReturnType<typeof vi.fn>
  query: Record<string, unknown>
}

function mockAuth(overrides: Partial<AuthState> = {}) {
  const user = overrides.user ?? null
  const isAdmin = overrides.isAdmin ?? user?.role === 'admin'
  const managedRoadmapIds = overrides.managedRoadmapIds ?? user?.managed_roadmap_ids ?? []
  const enrolledRoadmapIds = overrides.enrolledRoadmapIds ?? user?.enrolled_roadmap_ids ?? []
  const effectiveUser = user ?? (isAdmin ? { id: 1, email: 'admin@example.com', role: 'admin' as const } : null)

  authState = {
    user: null,
    loading: false,
    isAdmin: false,
    isMentor: false,
    managedRoadmapIds: [],
    enrolledRoadmapIds: [],
    canManageRoadmap: roadmapId => canUserManageRoadmap(
      effectiveUser ? { role: effectiveUser.role, managed_roadmap_ids: managedRoadmapIds } : null,
      roadmapId
    ),
    canParticipateInRoadmap: roadmapId => canUserParticipateInRoadmap(
      effectiveUser
        ? {
          role: effectiveUser.role,
          managed_roadmap_ids: managedRoadmapIds,
          enrolled_roadmap_ids: enrolledRoadmapIds
        }
        : null,
      roadmapId
    ),
    refresh: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    ...overrides
  }

  vi.doMock('../components/AuthProvider', () => ({
    AuthProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    useAuth: () => authState
  }))

  return authState
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body)
  } as any
}

function setRouter(pathname: string, query: Record<string, unknown> = {}, asPath = pathname) {
  nextRouterMock.pathname = pathname
  nextRouterMock.asPath = asPath
  nextRouterMock.isReady = true
  nextRouterMock.query = query
}

const studentUser = {
  id: 12,
  email: 'ana@example.com',
  name: 'Ana García',
  role: 'user' as const
}

describe('IssuesPage (/issues)', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    setRouter('/issues')
    mockAuth()
  })

  it('redirects anonymous visitors to login without calling /api/issues', async () => {
    const fetchMock = vi.spyOn(global, 'fetch')
    mockAuth({ user: null, loading: false })

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Fissues')
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('loads the signed-in user own issues and renders admin feedback note', async () => {
    mockAuth({ user: studentUser })
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValueOnce(
      jsonResponse([
        {
          id: 7,
          reporter_user_id: 12,
          reporter_name: 'Ana García',
          reporter_email: 'ana@example.com',
          category: 'content_errata',
          title: 'Enlace roto en módulo S3',
          description: 'El enlace oficial devuelve 404.',
          page_path: '/modules/4',
          status: 'in_review',
          admin_note: 'Lo estamos revisando con el mentor de AWS.',
          reviewed_by_user_id: 1,
          reviewed_by_name: 'Admin',
          reviewed_by_email: 'admin@example.com',
          reviewed_at: '2026-12-14T09:30:00.000Z',
          created_at: '2026-12-14T08:00:00.000Z',
          updated_at: '2026-12-14T09:30:00.000Z'
        }
      ])
    )

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    expect(await screen.findByText('Enlace roto en módulo S3')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/issues?mine=1')
    expect(screen.getByText('Errata de contenido', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('En revisión')).toBeInTheDocument()
    expect(screen.getByText('/modules/4')).toBeInTheDocument()
    expect(screen.getByText('El enlace oficial devuelve 404.')).toBeInTheDocument()
    expect(screen.getByText('Respuesta del equipo')).toBeInTheDocument()
    expect(screen.getByText('Lo estamos revisando con el mentor de AWS.')).toBeInTheDocument()
  })

  it('submits a new issue with trimmed fields, prepends it to the list, and clears the form', async () => {
    mockAuth({ user: studentUser })
    const createdIssue = {
      id: 15,
      reporter_user_id: 12,
      reporter_name: 'Ana García',
      reporter_email: 'ana@example.com',
      category: 'improvement',
      title: 'Añadir filtro por fecha',
      description: 'Sería útil ordenar por fecha en portfolio.',
      page_path: null,
      status: 'open',
      admin_note: null,
      reviewed_by_user_id: null,
      reviewed_by_name: null,
      reviewed_by_email: null,
      reviewed_at: null,
      created_at: '2026-12-14T10:15:00.000Z',
      updated_at: '2026-12-14T10:15:00.000Z'
    }

    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse(createdIssue, 201))

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    expect(await screen.findByText('Todavía no has enviado ningún aviso.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: 'improvement' } })
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: '  Añadir filtro por fecha  ' } })
    fireEvent.change(screen.getByLabelText('Página o módulo afectado (opcional)'), { target: { value: '   ' } })
    fireEvent.change(screen.getByLabelText('Descripción'), {
      target: { value: '  Sería útil ordenar por fecha en portfolio.  ' }
    })

    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Aviso enviado correctamente')
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/issues',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'improvement',
          title: 'Añadir filtro por fecha',
          description: 'Sería útil ordenar por fecha en portfolio.',
          page_path: null
        })
      })
    )

    expect(screen.getByText('Añadir filtro por fecha')).toBeInTheDocument()
    expect(screen.getByLabelText('Título')).toHaveValue('')
    expect(screen.getByLabelText('Descripción')).toHaveValue('')
    expect(screen.getByLabelText('Página o módulo afectado (opcional)')).toHaveValue('')
  })

  it('prefills page_path from ?from= query param and submits it', async () => {
    setRouter('/issues', { from: '/modules/4' }, '/issues?from=%2Fmodules%2F4')
    mockAuth({ user: studentUser })

    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(
        jsonResponse(
          {
            id: 19,
            reporter_user_id: 12,
            reporter_name: 'Ana García',
            reporter_email: 'ana@example.com',
            category: 'bug',
            title: 'Error en quiz',
            description: 'No guarda la respuesta.',
            page_path: '/modules/4',
            status: 'open',
            admin_note: null,
            reviewed_by_user_id: null,
            reviewed_by_name: null,
            reviewed_by_email: null,
            reviewed_at: null,
            created_at: '2026-12-14T10:20:00.000Z',
            updated_at: '2026-12-14T10:20:00.000Z'
          },
          201
        )
      )

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    const pageInput = await screen.findByLabelText('Página o módulo afectado (opcional)')
    expect(pageInput).toHaveValue('/modules/4')

    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Error en quiz' } })
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'No guarda la respuesta.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/issues',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          category: 'bug',
          title: 'Error en quiz',
          description: 'No guarda la respuesta.',
          page_path: '/modules/4'
        })
      })
    )
  })

  it('shows server validation error and preserves form inputs on failure', async () => {
    mockAuth({ user: studentUser })
    vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse({ error: 'El campo «título» es obligatorio.' }, 400))

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    await screen.findByText('Todavía no has enviado ningún aviso.')

    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Título de prueba' } })
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Detalle de prueba' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('El campo «título» es obligatorio.')
    expect(screen.getByLabelText('Título')).toHaveValue('Título de prueba')
    expect(screen.getByLabelText('Descripción')).toHaveValue('Detalle de prueba')
  })

  it('shows an error alert and retries loading when GET /api/issues?mine=1 fails', async () => {
    mockAuth({ user: studentUser })
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ error: 'Error al cargar los avisos.' }, 500))
      .mockResolvedValueOnce(jsonResponse([]))

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Error al cargar los avisos.')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    expect(await screen.findByText('Todavía no has enviado ningún aviso.')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})

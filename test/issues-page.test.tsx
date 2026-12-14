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

const sampleRoadmaps = [
  { id: 1, title: 'AWS Junior' }
]

const sampleModules = [
  { id: 4, roadmap_id: 1, position: 2, title: 'Amazon S3' },
  { id: 5, roadmap_id: 1, position: 1, title: 'EC2 e IAM' }
]

describe('IssuesPage (/issues)', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    setRouter('/issues')
    mockAuth()
  })

  it('redirects anonymous visitors to login without calling fetch', async () => {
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
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      if (url === '/api/issues?mine=1') {
        return jsonResponse([
          {
            id: 7,
            reporter_user_id: 12,
            reporter_name: 'Ana García',
            reporter_email: 'ana@example.com',
            category: 'content_errata',
            title: 'Enlace roto en módulo S3',
            description: 'El enlace oficial devuelve 404.',
            page_path: 'AWS Junior · Amazon S3 (/modules/4)',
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
      }
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/modules') return jsonResponse(sampleModules)
      return jsonResponse(null, 404)
    })

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    expect(await screen.findByText('Enlace roto en módulo S3')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/issues?mine=1')
    expect(screen.getByText('Errata de contenido', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('En revisión')).toBeInTheDocument()
    expect(screen.getByText('AWS Junior · Amazon S3 (/modules/4)')).toBeInTheDocument()
    expect(screen.getByText('El enlace oficial devuelve 404.')).toBeInTheDocument()
    expect(screen.getByText('Respuesta del equipo')).toBeInTheDocument()
    expect(screen.getByText('Lo estamos revisando con el mentor de AWS.')).toBeInTheDocument()
  })

  it('searches and selects a module from the combobox, submits it, and resets the form', async () => {
    mockAuth({ user: studentUser })
    const createdIssue = {
      id: 15,
      reporter_user_id: 12,
      reporter_name: 'Ana García',
      reporter_email: 'ana@example.com',
      category: 'content_errata',
      title: 'Errata en temario S3',
      description: 'Falta actualizar el enlace de buckets.',
      page_path: 'AWS Junior · Amazon S3 (/modules/4)',
      status: 'open',
      admin_note: null,
      reviewed_by_user_id: null,
      reviewed_by_name: null,
      reviewed_by_email: null,
      reviewed_at: null,
      created_at: '2026-12-14T10:15:00.000Z',
      updated_at: '2026-12-14T10:15:00.000Z'
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (url === '/api/issues?mine=1') return jsonResponse([])
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/modules') return jsonResponse(sampleModules)
      if (url === '/api/issues' && init?.method === 'POST') return jsonResponse(createdIssue, 201)
      return jsonResponse(null, 404)
    })

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    expect(await screen.findByText('Todavía no has enviado ningún aviso.')).toBeInTheDocument()

    const locationCombo = screen.getByRole('combobox', { name: 'Lugar afectado (opcional)' })
    fireEvent.focus(locationCombo)
    fireEvent.change(locationCombo, { target: { value: 's3' } })

    const s3Option = await screen.findByRole('option', { name: /Amazon S3/i })
    expect(screen.queryByRole('option', { name: /EC2 e IAM/i })).not.toBeInTheDocument()
    fireEvent.click(s3Option)

    expect(locationCombo).toHaveValue('Amazon S3 · AWS Junior')

    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: 'content_errata' } })
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: '  Errata en temario S3  ' } })
    fireEvent.change(screen.getByLabelText('Descripción'), {
      target: { value: '  Falta actualizar el enlace de buckets.  ' }
    })

    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Aviso enviado correctamente')
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/issues',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'content_errata',
          title: 'Errata en temario S3',
          description: 'Falta actualizar el enlace de buckets.',
          page_path: 'AWS Junior · Amazon S3 (/modules/4)'
        })
      })
    )

    expect(screen.getByText('Errata en temario S3')).toBeInTheDocument()
    expect(screen.getByLabelText('Título')).toHaveValue('')
    expect(screen.getByLabelText('Descripción')).toHaveValue('')
    expect(locationCombo).toHaveValue('')
  })

  it('collapses modules under each roadmap until expanded and lets users pick a roadmap or module', async () => {
    mockAuth({ user: studentUser })
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (url === '/api/issues?mine=1') return jsonResponse([])
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/modules') return jsonResponse(sampleModules)
      if (url === '/api/issues' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'))
        return jsonResponse(
          {
            id: 25,
            reporter_user_id: 12,
            reporter_name: 'Ana García',
            reporter_email: 'ana@example.com',
            category: body.category,
            title: body.title,
            description: body.description,
            page_path: body.page_path,
            status: 'open',
            admin_note: null,
            reviewed_by_user_id: null,
            reviewed_by_name: null,
            reviewed_by_email: null,
            reviewed_at: null,
            created_at: '2026-12-14T10:18:00.000Z',
            updated_at: '2026-12-14T10:18:00.000Z'
          },
          201
        )
      }
      return jsonResponse(null, 404)
    })

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    await screen.findByText('Todavía no has enviado ningún aviso.')

    const locationCombo = screen.getByRole('combobox', { name: 'Lugar afectado (opcional)' })
    fireEvent.focus(locationCombo)

    const roadmapOption = await screen.findByRole('option', { name: /AWS Junior/i })
    expect(roadmapOption).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /Amazon S3/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: /EC2 e IAM/i })).not.toBeInTheDocument()

    const expandButton = screen.getByRole('button', { name: 'Ver módulos de AWS Junior' })
    expect(expandButton).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(expandButton)

    expect(expandButton).toHaveAttribute('aria-expanded', 'true')
    const ec2Option = screen.getByRole('option', { name: /EC2 e IAM/i })
    const s3Option = screen.getByRole('option', { name: /Amazon S3/i })
    expect(ec2Option.compareDocumentPosition(s3Option) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    fireEvent.click(s3Option)
    expect(locationCombo).toHaveValue('Amazon S3 · AWS Junior')
    expect(screen.queryByRole('listbox', { name: 'Lugar afectado' })).not.toBeInTheDocument()

    fireEvent.focus(locationCombo)
    fireEvent.click(screen.getByRole('option', { name: /AWS Junior/i }))
    expect(locationCombo).toHaveValue('AWS Junior')

    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Duda en roadmap AWS' } })
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Falta descripción general.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/issues',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            category: 'bug',
            title: 'Duda en roadmap AWS',
            description: 'Falta descripción general.',
            page_path: 'Roadmap: AWS Junior (/roadmaps/1)'
          })
        })
      )
    })
  })

  it('reveals manual location input when selecting "Ninguno de los anteriores" and submits custom text', async () => {
    mockAuth({ user: studentUser })
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (url === '/api/issues?mine=1') return jsonResponse([])
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/modules') return jsonResponse(sampleModules)
      if (url === '/api/issues' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'))
        return jsonResponse(
          {
            id: 20,
            reporter_user_id: 12,
            reporter_name: 'Ana García',
            reporter_email: 'ana@example.com',
            category: body.category,
            title: body.title,
            description: body.description,
            page_path: body.page_path,
            status: 'open',
            admin_note: null,
            reviewed_by_user_id: null,
            reviewed_by_name: null,
            reviewed_by_email: null,
            reviewed_at: null,
            created_at: '2026-12-14T10:15:00.000Z',
            updated_at: '2026-12-14T10:15:00.000Z'
          },
          201
        )
      }
      return jsonResponse(null, 404)
    })

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    await screen.findByText('Todavía no has enviado ningún aviso.')

    const locationCombo = screen.getByRole('combobox', { name: 'Lugar afectado (opcional)' })
    fireEvent.focus(locationCombo)
    fireEvent.click(screen.getByRole('option', { name: /Ninguno de los anteriores/i }))

    const customInput = screen.getByLabelText('Indica dónde ocurre el problema')
    fireEvent.change(customInput, { target: { value: '  Botón exportar en Portfolio  ' } })
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Fallo al descargar' } })
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Devuelve error al pulsar.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/issues',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            category: 'bug',
            title: 'Fallo al descargar',
            description: 'Devuelve error al pulsar.',
            page_path: 'Botón exportar en Portfolio'
          })
        })
      )
    })
  })

  it('prefills matching module option from ?from=/modules/4 and falls back to manual for unknown paths', async () => {
    setRouter('/issues', { from: '/modules/4' }, '/issues?from=%2Fmodules%2F4')
    mockAuth({ user: studentUser })

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (url === '/api/issues?mine=1') return jsonResponse([])
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/modules') return jsonResponse(sampleModules)
      if (url === '/api/issues' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'))
        return jsonResponse(
          {
            id: 19,
            reporter_user_id: 12,
            reporter_name: 'Ana García',
            reporter_email: 'ana@example.com',
            category: body.category,
            title: body.title,
            description: body.description,
            page_path: body.page_path,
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
      }
      return jsonResponse(null, 404)
    })

    const IssuesPage = (await import('../pages/issues')).default
    const { unmount } = render(<IssuesPage />)

    const locationCombo = screen.getByRole('combobox', { name: 'Lugar afectado (opcional)' })
    await waitFor(() => {
      expect(locationCombo).toHaveValue('Amazon S3 · AWS Junior')
    })

    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Error en quiz' } })
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'No guarda la respuesta.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/issues',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            category: 'bug',
            title: 'Error en quiz',
            description: 'No guarda la respuesta.',
            page_path: 'AWS Junior · Amazon S3 (/modules/4)'
          })
        })
      )
    })

    unmount()
    setRouter('/issues', { from: '/ruta-desconocida' }, '/issues?from=%2Fruta-desconocida')
    render(<IssuesPage />)

    const fallbackInput = await screen.findByLabelText('Indica dónde ocurre el problema')
    expect(fallbackInput).toHaveValue('/ruta-desconocida')
  })

  it('shows server validation error and retries loading when GET /api/issues?mine=1 fails', async () => {
    mockAuth({ user: studentUser })
    let issuesAttempts = 0
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (url === '/api/issues?mine=1') {
        issuesAttempts += 1
        if (issuesAttempts === 1) {
          return jsonResponse({ error: 'Error al cargar los avisos.' }, 500)
        }
        return jsonResponse([])
      }
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/modules') return jsonResponse(sampleModules)
      if (url === '/api/issues' && init?.method === 'POST') {
        return jsonResponse({ error: 'El campo «título» es obligatorio.' }, 400)
      }
      return jsonResponse(null, 404)
    })

    const IssuesPage = (await import('../pages/issues')).default
    render(<IssuesPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Error al cargar los avisos.')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    expect(await screen.findByText('Todavía no has enviado ningún aviso.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Título de prueba' } })
    fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Detalle de prueba' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar aviso' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('El campo «título» es obligatorio.')
    expect(screen.getByLabelText('Título')).toHaveValue('Título de prueba')
    expect(screen.getByLabelText('Descripción')).toHaveValue('Detalle de prueba')
  })
})

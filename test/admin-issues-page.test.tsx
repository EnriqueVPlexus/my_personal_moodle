import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IssueReport } from '../lib/domains/issues/types'
import { formatIssueDayHeading } from '../lib/domains/issues/presentation'

type AuthState = {
  user: any
  loading: boolean
  isAdmin: boolean
  isMentor: boolean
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
  authState = {
    user: null,
    loading: false,
    isAdmin: false,
    isMentor: false,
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

function setRouter(pathname: string, query: Record<string, unknown> = {}) {
  nextRouterMock.pathname = pathname
  nextRouterMock.asPath = pathname
  nextRouterMock.isReady = true
  nextRouterMock.query = query
}

const adminUser = { id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' as const }
const mentorUser = { id: 9, email: 'mentor@example.com', name: 'Mentor', role: 'mentor' as const }
const studentUser = { id: 12, email: 'ana@example.com', name: 'Ana García', role: 'user' as const }

const sampleIssues: IssueReport[] = [
  {
    id: 1,
    reporter_user_id: 12,
    reporter_name: 'Ana García',
    reporter_email: 'ana@example.com',
    category: 'bug',
    title: 'Error en botón de descarga',
    description: 'Al pulsar exportar en portfolio falla en Safari.',
    page_path: '/portfolio',
    status: 'open',
    admin_note: null,
    reviewed_by_user_id: null,
    reviewed_by_name: null,
    reviewed_by_email: null,
    reviewed_at: null,
    created_at: '2026-12-14T08:00:00.000Z',
    updated_at: '2026-12-14T08:00:00.000Z'
  },
  {
    id: 2,
    reporter_user_id: 9,
    reporter_name: 'Mentor AWS',
    reporter_email: 'mentor@example.com',
    category: 'content_errata',
    title: 'Errata en pregunta 3 de S3',
    description: 'Falta una tilde en el enunciado del quiz.',
    page_path: '/modules/4',
    status: 'resolved',
    admin_note: 'Corregido en el banco de preguntas.',
    reviewed_by_user_id: 1,
    reviewed_by_name: 'Admin',
    reviewed_by_email: 'admin@example.com',
    reviewed_at: '2026-12-14T09:00:00.000Z',
    created_at: '2026-12-14T07:30:00.000Z',
    updated_at: '2026-12-14T09:00:00.000Z'
  }
]

describe('AdminIssuesPage (/admin/issues)', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    setRouter('/admin/issues')
    mockAuth()
  })

  it('shows permission check state while auth is loading', async () => {
    mockAuth({ loading: true })
    const AdminIssuesPage = (await import('../pages/admin/issues')).default
    render(<AdminIssuesPage />)
    expect(screen.getByText('Comprobando permisos...')).toBeInTheDocument()
  })

  it('blocks mentors and regular students without fetching /api/issues', async () => {
    const fetchMock = vi.spyOn(global, 'fetch')

    mockAuth({ user: mentorUser, isAdmin: false, isMentor: true })
    const AdminIssuesPage = (await import('../pages/admin/issues')).default
    const { unmount } = render(<AdminIssuesPage />)
    expect(screen.getByText('No autorizado')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    unmount()

    mockAuth({ user: studentUser, isAdmin: false, isMentor: false })
    render(<AdminIssuesPage />)
    expect(screen.getByText('No autorizado')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('loads all issues, filters by status, category and search, and clears filters', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValueOnce(jsonResponse(sampleIssues))

    const AdminIssuesPage = (await import('../pages/admin/issues')).default
    render(<AdminIssuesPage />)

    expect(await screen.findByText('Error en botón de descarga')).toBeInTheDocument()
    expect(screen.getByText('Errata en pregunta 3 de S3')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/issues')
    expect(screen.getByText('Mostrando 2 de 2 incidencias')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'resolved' } })
    expect(screen.queryByText('Error en botón de descarga')).not.toBeInTheDocument()
    expect(screen.getByText('Errata en pregunta 3 de S3')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByText('Error en botón de descarga')).toBeInTheDocument()
    expect(screen.getByText('Errata en pregunta 3 de S3')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: 'bug' } })
    expect(screen.getByText('Error en botón de descarga')).toBeInTheDocument()
    expect(screen.queryByText('Errata en pregunta 3 de S3')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    fireEvent.change(screen.getByLabelText('Buscar'), { target: { value: 'safari' } })
    expect(screen.getByText('Error en botón de descarga')).toBeInTheDocument()
    expect(screen.queryByText('Errata en pregunta 3 de S3')).not.toBeInTheDocument()
  })

  it('expands a collapsible card and updates status and admin_note via PATCH', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const updatedIssue: IssueReport = {
      ...sampleIssues[0],
      status: 'in_review',
      admin_note: 'Reproducido en Safari 18, preparando fix.',
      reviewed_by_user_id: 1,
      reviewed_by_name: 'Admin',
      reviewed_by_email: 'admin@example.com',
      reviewed_at: '2026-12-14T10:30:00.000Z',
      updated_at: '2026-12-14T10:30:00.000Z'
    }

    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse([sampleIssues[0]]))
      .mockResolvedValueOnce(jsonResponse(updatedIssue))

    const AdminIssuesPage = (await import('../pages/admin/issues')).default
    render(<AdminIssuesPage />)

    const toggleButton = await screen.findByRole('button', { name: /Error en botón de descarga/i })
    expect(toggleButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Nota de administración')).not.toBeInTheDocument()

    fireEvent.click(toggleButton)
    expect(toggleButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Al pulsar exportar en portfolio falla en Safari.')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Estado', { selector: '#issue-status-1' }), {
      target: { value: 'in_review' }
    })
    fireEvent.change(screen.getByLabelText('Nota de administración', { selector: '#issue-note-1' }), {
      target: { value: '  Reproducido en Safari 18, preparando fix.  ' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    expect(await screen.findByRole('status')).toHaveTextContent('Cambios guardados.')
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/issues/1',
      expect.objectContaining({
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'in_review',
          admin_note: 'Reproducido en Safari 18, preparando fix.'
        })
      })
    )
    await waitFor(() => {
      expect(screen.getByText(/Última revisión:/i)).toBeInTheDocument()
    })
  })

  it('shows card error when PATCH fails and retries when initial GET fails', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ error: 'No autorizado.' }, 403))
      .mockResolvedValueOnce(jsonResponse([sampleIssues[0]]))
      .mockResolvedValueOnce(jsonResponse({ error: 'No se pudo actualizar.' }, 400))

    const AdminIssuesPage = (await import('../pages/admin/issues')).default
    render(<AdminIssuesPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('No autorizado.')
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    const toggleButton = await screen.findByRole('button', { name: /Error en botón de descarga/i })
    fireEvent.click(toggleButton)
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo actualizar.')
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('filters by Desde/Hasta date range, warns on invalid range, and sorts by date', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const datedIssues: IssueReport[] = [
      {
        ...sampleIssues[0],
        id: 10,
        title: 'Incidencia antigua',
        created_at: '2026-12-10T10:00:00.000Z',
        updated_at: '2026-12-10T10:00:00.000Z'
      },
      {
        ...sampleIssues[1],
        id: 11,
        title: 'Incidencia reciente',
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:00.000Z'
      }
    ]

    vi.spyOn(global, 'fetch').mockResolvedValueOnce(jsonResponse(datedIssues))

    const AdminIssuesPage = (await import('../pages/admin/issues')).default
    render(<AdminIssuesPage />)

    const recentButton = await screen.findByRole('button', { name: /Incidencia reciente/i })
    const olderButton = screen.getByRole('button', { name: /Incidencia antigua/i })
    expect(recentButton.compareDocumentPosition(olderButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const sortSelect = screen.getByLabelText('Ordenar por fecha')
    fireEvent.change(sortSelect, { target: { value: 'oldest' } })

    const olderFirst = screen.getByRole('button', { name: /Incidencia antigua/i })
    const recentSecond = screen.getByRole('button', { name: /Incidencia reciente/i })
    expect(olderFirst.compareDocumentPosition(recentSecond) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const fromInput = screen.getByLabelText('Desde')
    const toInput = screen.getByLabelText('Hasta')

    fireEvent.change(fromInput, { target: { value: '2026-12-12' } })
    expect(screen.queryByText('Incidencia antigua')).not.toBeInTheDocument()
    expect(screen.getByText('Incidencia reciente')).toBeInTheDocument()

    fireEvent.change(fromInput, { target: { value: '2026-12-09' } })
    fireEvent.change(toInput, { target: { value: '2026-12-11' } })
    expect(screen.getByText('Incidencia antigua')).toBeInTheDocument()
    expect(screen.queryByText('Incidencia reciente')).not.toBeInTheDocument()

    fireEvent.change(fromInput, { target: { value: '2026-12-15' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('La fecha «Desde» no puede ser posterior a «Hasta».')

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(fromInput).toHaveValue('')
    expect(toInput).toHaveValue('')
    expect(sortSelect).toHaveValue('newest')
    expect(screen.getByText('Mostrando 2 de 2 incidencias')).toBeInTheDocument()
  })

  it('groups issue cards by day with headings and counts, respecting sort order and filters', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const multiDayIssues: IssueReport[] = [
      {
        ...sampleIssues[0],
        id: 21,
        title: 'Fallo carga de vídeo',
        status: 'open',
        created_at: '2026-12-14T11:30:00.000Z',
        updated_at: '2026-12-14T11:30:00.000Z'
      },
      {
        ...sampleIssues[1],
        id: 22,
        title: 'Errata en módulo 2',
        status: 'resolved',
        created_at: '2026-12-14T08:15:00.000Z',
        updated_at: '2026-12-14T08:15:00.000Z'
      },
      {
        ...sampleIssues[0],
        id: 23,
        title: 'Botón duplicado en filtros',
        status: 'open',
        created_at: '2026-12-10T10:00:00.000Z',
        updated_at: '2026-12-10T10:00:00.000Z'
      }
    ]

    vi.spyOn(global, 'fetch').mockResolvedValueOnce(jsonResponse(multiDayIssues))

    const AdminIssuesPage = (await import('../pages/admin/issues')).default
    render(<AdminIssuesPage />)

    const dec14Label = formatIssueDayHeading('2026-12-14')
    const dec10Label = formatIssueDayHeading('2026-12-10')

    const dec14Heading = await screen.findByRole('heading', { level: 2, name: dec14Label })
    const dec10Heading = screen.getByRole('heading', { level: 2, name: dec10Label })
    expect(dec14Heading.compareDocumentPosition(dec10Heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const dec14Section = screen.getByRole('region', { name: dec14Label })
    const dec10Section = screen.getByRole('region', { name: dec10Label })

    expect(within(dec14Section).getByText('2 incidencias')).toBeInTheDocument()
    expect(within(dec14Section).getByText('Fallo carga de vídeo')).toBeInTheDocument()
    expect(within(dec14Section).getByText('Errata en módulo 2')).toBeInTheDocument()
    expect(within(dec14Section).queryByText('Botón duplicado en filtros')).not.toBeInTheDocument()

    expect(within(dec10Section).getByText('1 incidencia')).toBeInTheDocument()
    expect(within(dec10Section).getByText('Botón duplicado en filtros')).toBeInTheDocument()
    expect(within(dec10Section).queryByText('Fallo carga de vídeo')).not.toBeInTheDocument()

    // Reversing sort order reverses the day headings as well
    fireEvent.change(screen.getByLabelText('Ordenar por fecha'), { target: { value: 'oldest' } })
    const dec10First = screen.getByRole('heading', { level: 2, name: dec10Label })
    const dec14Second = screen.getByRole('heading', { level: 2, name: dec14Label })
    expect(dec10First.compareDocumentPosition(dec14Second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Filtering out every issue from a day removes that day's section
    fireEvent.change(screen.getByLabelText('Estado'), { target: { value: 'resolved' } })
    expect(screen.getByRole('region', { name: dec14Label })).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: dec14Label })).getByText('1 incidencia')).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: dec10Label })).not.toBeInTheDocument()
  })
})

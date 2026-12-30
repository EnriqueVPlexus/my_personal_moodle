import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPORT_COLUMN_GROUPS, REPORT_TYPE_DESCRIPTORS, REPORT_COLUMN_GROUP_LABELS } from '../lib/domains/reports'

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
}

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => {
        if (!headers) return null
        const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name.toLowerCase())
        return entry ? entry[1] : null
      }
    },
    json: vi.fn().mockResolvedValue(body),
    blob: vi.fn().mockResolvedValue(new Blob(['report-bytes'], { type: 'application/octet-stream' }))
  } as any
}

function buildOptions(scope: 'admin' | 'mentor') {
  return {
    scope,
    report_types: REPORT_TYPE_DESCRIPTORS,
    column_groups: REPORT_COLUMN_GROUPS.map(key => ({ key, label: REPORT_COLUMN_GROUP_LABELS[key] })),
    roadmaps: scope === 'admin'
      ? [{ id: 1, title: 'AWS Cantera' }, { id: 2, title: 'DevOps Junior' }]
      : [{ id: 1, title: 'AWS Cantera' }],
    courses: [{ id: 10, title: 'Igualdad Corporativa', category: 'igualdad', is_mandatory: true, is_published: true }],
    groups: [{ id: 5, name: 'Grupo AWS', scope: 'admin', member_count: 2 }],
    users: [{ id: 20, name: 'Ana García', email: 'ana@plexus.es', role: 'user', is_active: true }],
    mentors: scope === 'admin' ? [{ id: 3, name: 'Mentor AWS', email: 'mentor@plexus.es' }] : []
  }
}

function buildPreview(type = 'roadmap_progress', scope: 'admin' | 'mentor' = 'admin') {
  return {
    type,
    title: 'Progreso por roadmap',
    generated_at: '2026-12-23T10:00:00.000Z',
    scope,
    filters: {},
    active_column_groups: ['identity', 'progress'],
    columns: [
      { key: 'user_name', label: 'Usuario', group: 'identity', type: 'string' },
      { key: 'roadmap_title', label: 'Roadmap', group: 'identity', type: 'string' },
      { key: 'status_label', label: 'Estado progreso', group: 'progress', type: 'string' },
      { key: 'progress_percent', label: 'Progreso (%)', group: 'progress', type: 'percent' }
    ],
    summary: [
      { key: 'total', label: 'Total participaciones', value: 2 },
      { key: 'completed', label: 'Completados', value: 1, detail: '50%' }
    ],
    total_rows: 2,
    page: 1,
    page_size: 25,
    total_pages: 1,
    rows: [
      { user_name: 'Ana García', roadmap_title: 'AWS Cantera', status_label: 'Completado', progress_percent: 100 },
      { user_name: 'Carlos López', roadmap_title: 'AWS Cantera', status_label: 'No empezado', progress_percent: 0 }
    ]
  }
}

describe('AdminReportsPage (/admin/reports)', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    nextRouterMock.pathname = '/admin/reports'
    nextRouterMock.asPath = '/admin/reports'
    nextRouterMock.isReady = true
    nextRouterMock.query = {}
    mockAuth()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows loading state while auth is checking', async () => {
    mockAuth({ loading: true })
    const AdminReportsPage = (await import('../pages/admin/reports')).default
    render(<AdminReportsPage />)
    expect(screen.getByText('Comprobando permisos...')).toBeInTheDocument()
  })

  it('blocks regular learners without calling report endpoints', async () => {
    const fetchMock = vi.spyOn(global, 'fetch')
    mockAuth({ user: { id: 20, email: 'ana@plexus.es', role: 'user' }, isAdmin: false, isMentor: false })
    const AdminReportsPage = (await import('../pages/admin/reports')).default
    render(<AdminReportsPage />)
    expect(screen.getByText('No autorizado')).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('loads options and preview for admin, renders KPIs and table, and applies presets and filters', async () => {
    mockAuth({ user: { id: 1, email: 'admin@plexus.es', role: 'admin' }, isAdmin: true })
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/api/admin/reports/options')) {
        return jsonResponse(buildOptions('admin'))
      }
      if (url.startsWith('/api/admin/reports/preview')) {
        return jsonResponse(buildPreview('roadmap_progress', 'admin'))
      }
      return jsonResponse({}, 404)
    })

    const AdminReportsPage = (await import('../pages/admin/reports')).default
    render(<AdminReportsPage />)

    expect(await screen.findByText('Ana García')).toBeInTheDocument()
    expect(screen.getByText('Carlos López')).toBeInTheDocument()
    expect(screen.getByText('Total participaciones')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()

    // Advanced filters and column picker start collapsed to keep the view uncluttered
    const moreFiltersBtn = screen.getByRole('button', { name: /Más filtros/i })
    const columnsBtn = screen.getByRole('button', { name: /Columnas/i })
    expect(moreFiltersBtn).toHaveAttribute('aria-expanded', 'false')
    expect(columnsBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('Desde')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'No empezado' })).not.toBeInTheDocument()

    // Open Presets dropdown and apply HR mandatory SCORM preset
    fireEvent.click(screen.getByRole('button', { name: /Plantillas rápidas/i }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Cumplimiento SCORM obligatorio/i }))
    await waitFor(() => {
      const calls = fetchMock.mock.calls.map(([url]) => String(url))
      expect(calls.some(u => u.includes('type=course_compliance') && u.includes('mandatoryOnly=true'))).toBe(true)
    })
    expect(screen.getByRole('button', { name: /Solo obligatorios/i })).toBeInTheDocument()

    // Expand advanced filters, toggle status chip and validate date range
    fireEvent.click(moreFiltersBtn)
    expect(moreFiltersBtn).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'No empezado' }))
    await waitFor(() => {
      const calls = fetchMock.mock.calls.map(([url]) => String(url))
      expect(calls.some(u => u.includes('statuses=not_started'))).toBe(true)
    })

    // Invalid date range shows warning alert and disables export
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-12-20' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-12-10' } })
    expect(await screen.findByRole('alert')).toHaveTextContent('La fecha «Desde» no puede ser posterior a «Hasta».')
    expect(screen.getByRole('button', { name: 'Descargar Excel (.xlsx)' })).toBeDisabled()

    // Column groups panel opens cleanly and collapses advanced filters
    fireEvent.click(columnsBtn)
    expect(columnsBtn).toHaveAttribute('aria-expanded', 'true')
    expect(moreFiltersBtn).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText(/Elige qué bloques se muestran en la tabla/i)).toBeInTheDocument()
  })

  it('shows mentor scope banner and exports XLSX/CSV with feedback', async () => {
    mockAuth({ user: { id: 3, email: 'mentor@plexus.es', role: 'mentor' }, isAdmin: false, isMentor: true })
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    URL.createObjectURL = vi.fn(() => 'blob:mock-report')
    URL.revokeObjectURL = vi.fn()
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.startsWith('/api/admin/reports/options')) {
        return jsonResponse(buildOptions('mentor'))
      }
      if (url.startsWith('/api/admin/reports/preview')) {
        return jsonResponse(buildPreview('roadmap_progress', 'mentor'))
      }
      if (url.startsWith('/api/admin/reports/export')) {
        return jsonResponse(null, 200, {
          'Content-Disposition': 'attachment; filename="reporte-progreso-roadmaps-2026-12-23.xlsx"',
          'X-Report-Total-Rows': '2'
        })
      }
      return jsonResponse({}, 404)
    })

    try {
      const AdminReportsPage = (await import('../pages/admin/reports')).default
      render(<AdminReportsPage />)

      expect(await screen.findByText('Mentor · Reportes de tu ámbito')).toBeInTheDocument()
      expect(await screen.findByText('Ana García')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Descargar Excel (.xlsx)' }))
      expect(await screen.findByRole('status')).toHaveTextContent(
        'Descargado reporte-progreso-roadmaps-2026-12-23.xlsx (2 registros).'
      )
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/api/admin/reports/export?') && String(u).includes('format=xlsx'))).toBe(true)

      fireEvent.click(screen.getByRole('button', { name: 'CSV' }))
      await waitFor(() => {
        expect(fetchMock.mock.calls.some(([u]) => String(u).includes('format=csv'))).toBe(true)
      })
    } finally {
      URL.createObjectURL = originalCreateObjectURL
      URL.revokeObjectURL = originalRevokeObjectURL
    }
  })
})

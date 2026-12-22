import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDurationSeconds, groupRecentAdvances, matchesOfflineThreshold } from '../components/AdminUserActivitySection'

type AuthState = {
  user: any
  loading: boolean
  isAdmin: boolean
  isMentor?: boolean
  managedRoadmapIds?: number[]
  refresh: ReturnType<typeof vi.fn>
  logout: ReturnType<typeof vi.fn>
}

let authState: AuthState
const nextRouterMock = (globalThis as any).__NEXT_ROUTER_MOCK__ as {
  asPath: string
  pathname: string
  push: ReturnType<typeof vi.fn>
  query: Record<string, unknown>
}

function mockAuth(overrides: Partial<AuthState> = {}) {
  authState = {
    user: null,
    loading: false,
    isAdmin: false,
    isMentor: false,
    managedRoadmapIds: [],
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
    json: async () => body
  } as Response
}

const dashboardFixture = {
  generated_at: '2026-10-26T10:00:00.000Z',
  active_window_days: 30,
  paused_after_days: 14,
  overview: {
    total_users: 3,
    active_users: 2,
    started_roadmaps: 2,
    completed_roadmaps: 1,
    submitted_evidences: 2,
    stalled_users: 0
  },
  popular_roadmaps: [],
  completed_modules: [],
  stalled_learners: []
}

const activityFixture = {
  generated_at: '2026-10-26T10:00:00.000Z',
  online_window_seconds: 120,
  activity_window_days: 30,
  users: [
    {
      user_id: 2,
      email: 'ana@example.com',
      name: 'Ana',
      role: 'user' as const,
      is_active: true,
      is_online: true,
      last_connected_at: '2026-10-26T09:59:00.000Z',
      last_session_duration_seconds: 900,
      total_connected_seconds_30d: 3600,
      sessions_count_30d: 3,
      roadmaps_in_progress_count: 1,
      roadmaps_completed_count: 1,
      completed_lessons_count: 5,
      total_lessons_count: 8,
      quiz_attempts_count: 2,
      quiz_avg_percentage: 80,
      evidences_submitted_count: 1,
      last_learning_activity_at: '2026-10-26T09:50:00.000Z'
    },
    {
      user_id: 3,
      email: 'mentor@example.com',
      name: 'Carlos Mentor',
      role: 'mentor' as const,
      is_active: true,
      is_online: false,
      last_connected_at: '2026-10-25T15:00:00.000Z',
      last_session_duration_seconds: 5400,
      total_connected_seconds_30d: 5400,
      sessions_count_30d: 1,
      roadmaps_in_progress_count: 0,
      roadmaps_completed_count: 0,
      completed_lessons_count: 0,
      total_lessons_count: 0,
      quiz_attempts_count: 0,
      quiz_avg_percentage: null,
      evidences_submitted_count: 0,
      last_learning_activity_at: null
    },
    {
      user_id: 4,
      email: 'luis@example.com',
      name: 'Luis',
      role: 'user' as const,
      is_active: false,
      is_online: false,
      last_connected_at: null,
      last_session_duration_seconds: null,
      total_connected_seconds_30d: 0,
      sessions_count_30d: 0,
      roadmaps_in_progress_count: 0,
      roadmaps_completed_count: 0,
      completed_lessons_count: 1,
      total_lessons_count: 4,
      quiz_attempts_count: 0,
      quiz_avg_percentage: null,
      evidences_submitted_count: 0,
      last_learning_activity_at: null
    }
  ]
}

const anaDetailFixture = {
  generated_at: '2026-10-26T10:00:00.000Z',
  online_window_seconds: 120,
  activity_window_days: 30,
  user: activityFixture.users[0],
  recent_sessions: [
    {
      id: 10,
      started_at: '2026-10-26T09:44:00.000Z',
      last_seen_at: '2026-10-26T09:59:00.000Z',
      ended_at: null,
      duration_seconds: 900,
      is_open: true
    }
  ],
  roadmaps: [
    {
      roadmap_id: 11,
      roadmap_title: 'AWS Cloud',
      status: 'in_progress',
      has_access: true,
      completed_lessons_count: 5,
      total_lessons_count: 8,
      progress_percentage: 63,
      started_at: '2026-10-01T10:00:00.000Z',
      last_activity_at: '2026-10-26T09:50:00.000Z',
      completed_at: null
    }
  ],
  recent_advances: [
    {
      kind: 'lesson_completed' as const,
      occurred_at: '2026-10-26T09:50:00.000Z',
      roadmap_id: 11,
      roadmap_title: 'AWS Cloud',
      module_id: 21,
      module_title: 'Redes',
      lesson_id: 31,
      lesson_title: 'Subnets VPC',
      score: null,
      max_score: null,
      percentage: null,
      review_status: null
    },
    {
      kind: 'quiz_attempt' as const,
      occurred_at: '2026-10-26T09:30:00.000Z',
      roadmap_id: 11,
      roadmap_title: 'AWS Cloud',
      module_id: 21,
      module_title: 'Redes',
      lesson_id: null,
      lesson_title: null,
      score: 4,
      max_score: 5,
      percentage: 80,
      review_status: null
    },
    {
      kind: 'evidence_submitted' as const,
      occurred_at: '2026-10-26T09:20:00.000Z',
      roadmap_id: 11,
      roadmap_title: 'AWS Cloud',
      module_id: 21,
      module_title: 'Redes',
      lesson_id: null,
      lesson_title: null,
      score: null,
      max_score: null,
      percentage: null,
      review_status: 'aprobado'
    }
  ]
}

describe('formatDurationSeconds', () => {
  it('formats null, sub-minute, minute, and hour durations', () => {
    expect(formatDurationSeconds(null)).toBe('—')
    expect(formatDurationSeconds(0)).toBe('< 1 min')
    expect(formatDurationSeconds(45)).toBe('< 1 min')
    expect(formatDurationSeconds(900)).toBe('15 min')
    expect(formatDurationSeconds(3600)).toBe('1 h')
    expect(formatDurationSeconds(5400)).toBe('1 h 30 min')
  })
})

describe('matchesOfflineThreshold', () => {
  const refNowMs = Date.parse('2026-10-26T10:00:00.000Z')

  it('evaluates online users, inactive intervals in hours/days, and never-connected users', () => {
    expect(matchesOfflineThreshold(activityFixture.users[0], refNowMs, null, 'days')).toBe(true)
    expect(matchesOfflineThreshold(activityFixture.users[0], refNowMs, 0, 'days')).toBe(true)
    expect(matchesOfflineThreshold(activityFixture.users[0], refNowMs, -3, 'hours')).toBe(true)

    // Online user is excluded for any positive threshold
    expect(matchesOfflineThreshold(activityFixture.users[0], refNowMs, 1, 'hours')).toBe(false)

    // Carlos Mentor last seen 2026-10-25T15:00:00Z -> 19h before refNowMs
    expect(matchesOfflineThreshold(activityFixture.users[1], refNowMs, 12, 'hours')).toBe(true)
    expect(matchesOfflineThreshold(activityFixture.users[1], refNowMs, 24, 'hours')).toBe(false)
    expect(matchesOfflineThreshold(activityFixture.users[1], refNowMs, 1, 'days')).toBe(false)

    // Never connected user matches any positive offline threshold
    expect(matchesOfflineThreshold(activityFixture.users[2], refNowMs, 30, 'days')).toBe(true)
  })
})

describe('groupRecentAdvances', () => {
  it('merges same-day same-module lessons while keeping different days, modules, quizzes, and evidences distinct', () => {
    const grouped = groupRecentAdvances([
      {
        kind: 'lesson_completed',
        occurred_at: '2026-12-03T11:01:00.000Z',
        roadmap_id: 1,
        roadmap_title: 'AWS',
        module_id: 10,
        module_title: 'Amazon S3',
        lesson_id: 101,
        lesson_title: 'Qué es S3',
        score: null,
        max_score: null,
        percentage: null,
        review_status: null
      },
      {
        kind: 'lesson_completed',
        occurred_at: '2026-12-03T11:01:00.000Z',
        roadmap_id: 1,
        roadmap_title: 'AWS',
        module_id: 10,
        module_title: 'Amazon S3',
        lesson_id: 102,
        lesson_title: 'Buckets y objetos',
        score: null,
        max_score: null,
        percentage: null,
        review_status: null
      },
      {
        kind: 'evidence_submitted',
        occurred_at: '2026-12-03T10:30:00.000Z',
        roadmap_id: 1,
        roadmap_title: 'AWS',
        module_id: 10,
        module_title: 'Amazon S3',
        lesson_id: null,
        lesson_title: null,
        score: null,
        max_score: null,
        percentage: null,
        review_status: 'pendiente'
      },
      {
        kind: 'lesson_completed',
        occurred_at: '2026-12-01T11:01:00.000Z',
        roadmap_id: 1,
        roadmap_title: 'AWS',
        module_id: 10,
        module_title: 'Amazon S3',
        lesson_id: 100,
        lesson_title: 'Introducción',
        score: null,
        max_score: null,
        percentage: null,
        review_status: null
      }
    ])

    expect(grouped).toHaveLength(3)
    expect(grouped[0]).toMatchObject({
      type: 'lesson_group',
      count: 2,
      module_title: 'Amazon S3',
      lessons: ['Qué es S3', 'Buckets y objetos']
    })
    expect(grouped[1]).toMatchObject({ type: 'single', kind: 'evidence_submitted' })
    expect(grouped[2]).toMatchObject({ type: 'lesson_group', count: 1, lessons: ['Introducción'] })
  })
})

describe('AdminDashboardPage user activity section', () => {
  beforeEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.resetModules()
    nextRouterMock.asPath = '/admin'
    nextRouterMock.pathname = '/admin'
    nextRouterMock.query = {}
    nextRouterMock.push = vi.fn().mockResolvedValue(true)
  })

  it('renders admin user connections, filters/sorts rows, and lazily loads expandable details', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', role: 'admin' }, isAdmin: true })
    const fetchSpy = vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url === '/api/admin/dashboard') return jsonResponse(dashboardFixture)
      if (url === '/api/admin/activity') return jsonResponse(activityFixture)
      if (url === '/api/admin/users/2/activity') return jsonResponse(anaDetailFixture)
      return jsonResponse({}, 404)
    })

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)

    const section = await screen.findByRole('region', { name: 'Actividad y conexiones de usuarios' })
    const popularHeading = screen.getByRole('heading', { name: 'Roadmaps más usados' })
    const modulesHeading = screen.getByRole('heading', { name: 'Módulos más completados' })
    expect(popularHeading.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(modulesHeading.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    expect(within(section).getByText('1 en línea')).toBeInTheDocument()
    expect(within(section).getByText('2 conectados (30 d)')).toBeInTheDocument()
    expect(within(section).getByText('3 total')).toBeInTheDocument()

    expect(within(section).getByText('Ana')).toBeInTheDocument()
    expect(within(section).getByText('Carlos Mentor')).toBeInTheDocument()
    expect(within(section).getByText('Luis')).toBeInTheDocument()
    expect(within(section).getByText('Inactivo')).toBeInTheDocument()
    expect(within(section).getByText('15 min')).toBeInTheDocument()
    expect(within(section).getByText('1 h')).toBeInTheDocument()

    // Filter by role (mentors only)
    fireEvent.change(within(section).getByLabelText('Filtrar por rol'), { target: { value: 'mentor' } })
    expect(within(section).queryByText('Ana')).not.toBeInTheDocument()
    expect(within(section).getByText('Carlos Mentor')).toBeInTheDocument()

    // Reset role and filter by status = never
    fireEvent.change(within(section).getByLabelText('Filtrar por rol'), { target: { value: 'all' } })
    fireEvent.change(within(section).getByLabelText('Filtrar por estado de conexión'), { target: { value: 'never' } })
    expect(within(section).getByText('Luis')).toBeInTheDocument()
    expect(within(section).queryByText('Ana')).not.toBeInTheDocument()

    // Reset status, search for Ana, and test sorting
    fireEvent.change(within(section).getByLabelText('Filtrar por estado de conexión'), { target: { value: 'all' } })
    fireEvent.change(within(section).getByLabelText('Ordenar actividad'), { target: { value: 'connected_30d' } })
    const rows = within(section).getAllByTestId(/activity-user-row-/)
    expect(rows.map(el => el.getAttribute('data-testid'))).toEqual([
      'activity-user-row-3',
      'activity-user-row-2',
      'activity-user-row-4'
    ])

    fireEvent.change(within(section).getByLabelText('Buscar usuario por nombre o correo'), { target: { value: 'ana@' } })
    expect(within(section).getByText('Ana')).toBeInTheDocument()
    expect(within(section).queryByText('Luis')).not.toBeInTheDocument()

    // Expand Ana's detail lazily by clicking anywhere on the user card
    const anaRow = within(section).getByTestId('activity-user-row-2')
    const toggleButton = within(anaRow).getByRole('button', { name: /Ana/i })
    expect(toggleButton).toHaveAttribute('aria-expanded', 'false')
    expect(within(anaRow).getByText('Ver detalle')).toBeInTheDocument()

    fireEvent.click(within(anaRow).getByText('Ana'))
    expect(toggleButton).toHaveAttribute('aria-expanded', 'true')
    expect(within(anaRow).getByText('Ocultar detalle')).toBeInTheDocument()

    const detail = await within(anaRow).findByTestId('user-activity-detail-2')
    expect(within(detail).getByText('Sesiones recientes')).toBeInTheDocument()
    expect(within(detail).getAllByText('En curso')).toHaveLength(2)
    expect(within(detail).getByRole('link', { name: 'AWS Cloud' })).toHaveAttribute('href', '/roadmaps/11')
    expect(within(detail).getByText('Subnets VPC')).toBeInTheDocument()
    expect(within(detail).getByText('Resultado: 4/5 (80%)')).toBeInTheDocument()
    expect(within(detail).getByText('Estado: Aprobada')).toBeInTheDocument()

    const detailCallsAfterOpen = fetchSpy.mock.calls.filter(c => String(c[0]) === '/api/admin/users/2/activity').length
    expect(detailCallsAfterOpen).toBe(1)

    // Collapse via the full-card button and re-expand via the indicator text, reusing cache
    fireEvent.click(toggleButton)
    expect(toggleButton).toHaveAttribute('aria-expanded', 'false')
    expect(within(anaRow).queryByTestId('user-activity-detail-2')).not.toBeInTheDocument()

    fireEvent.click(within(anaRow).getByText('Ver detalle'))
    expect(toggleButton).toHaveAttribute('aria-expanded', 'true')
    expect(fetchSpy.mock.calls.filter(c => String(c[0]) === '/api/admin/users/2/activity').length).toBe(1)

    // Manual refresh triggers fresh fetch without collapsing the card
    fireEvent.click(within(anaRow).getByRole('button', { name: 'Actualizar detalle' }))
    await waitFor(() => {
      expect(fetchSpy.mock.calls.filter(c => String(c[0]) === '/api/admin/users/2/activity').length).toBe(2)
    })
    expect(toggleButton).toHaveAttribute('aria-expanded', 'true')
  })

  it('adapts UI for mentors by hiding the role filter and showing student-scoped heading', async () => {
    mockAuth({ user: { id: 10, email: 'mentor@example.com', role: 'mentor' }, isMentor: true })
    vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url === '/api/admin/dashboard') return jsonResponse(dashboardFixture)
      if (url === '/api/admin/activity') {
        return jsonResponse({ ...activityFixture, users: [activityFixture.users[0]] })
      }
      return jsonResponse({}, 404)
    })

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)

    const section = await screen.findByRole('region', { name: 'Actividad y conexiones de tus alumnos' })
    expect(within(section).queryByLabelText('Filtrar por rol')).not.toBeInTheDocument()
    expect(within(section).getByText('Ana')).toBeInTheDocument()
  })

  it('handles activity list and detail errors independently with retry', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', role: 'admin' }, isAdmin: true })
    let failActivityList = true
    let failDetail = true

    vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url === '/api/admin/dashboard') return jsonResponse(dashboardFixture)
      if (url === '/api/admin/activity') {
        return failActivityList
          ? jsonResponse({ error: 'Fallo temporal de actividad.' }, 500)
          : jsonResponse({ ...activityFixture, users: [activityFixture.users[0]] })
      }
      if (url === '/api/admin/users/2/activity') {
        return failDetail
          ? jsonResponse({ error: 'No se pudo cargar el usuario.' }, 500)
          : jsonResponse(anaDetailFixture)
      }
      return jsonResponse({}, 404)
    })

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)

    // Dashboard summary still renders even when /api/admin/activity fails
    expect(await screen.findByRole('heading', { name: 'Resumen' })).toBeInTheDocument()
    const section = screen.getByRole('region', { name: 'Actividad y conexiones de usuarios' })
    expect(within(section).getByText('Fallo temporal de actividad.')).toBeInTheDocument()

    // Retry activity list succeeds
    failActivityList = false
    fireEvent.click(within(section).getByRole('button', { name: 'Reintentar' }))
    expect(await within(section).findByText('Ana')).toBeInTheDocument()

    // Expand detail fails then recovers on retry
    const anaRow = within(section).getByTestId('activity-user-row-2')
    fireEvent.click(within(anaRow).getByRole('button', { name: /Ana/i }))
    expect(await within(anaRow).findByText('No se pudo cargar el usuario.')).toBeInTheDocument()

    failDetail = false
    fireEvent.click(within(anaRow).getByRole('button', { name: 'Reintentar' }))
    expect(await within(anaRow).findByText('Sesiones recientes')).toBeInTheDocument()
  })

  it('filters users by manual offline duration in hours and days and clears filters', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', role: 'admin' }, isAdmin: true })
    vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url === '/api/admin/dashboard') return jsonResponse(dashboardFixture)
      if (url === '/api/admin/activity') return jsonResponse(activityFixture)
      return jsonResponse({}, 404)
    })

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)

    const section = await screen.findByRole('region', { name: 'Actividad y conexiones de usuarios' })
    const amountInput = within(section).getByLabelText('Tiempo mínimo sin conexión')
    const unitSelect = within(section).getByLabelText('Unidad de tiempo sin conexión')

    // Switch to hours and enter 12 -> hides online Ana, keeps 19h-offline Carlos Mentor and never-connected Luis
    fireEvent.change(unitSelect, { target: { value: 'hours' } })
    fireEvent.change(amountInput, { target: { value: '12' } })
    expect(within(section).queryByText('Ana')).not.toBeInTheDocument()
    expect(within(section).getByText('Carlos Mentor')).toBeInTheDocument()
    expect(within(section).getByText('Luis')).toBeInTheDocument()

    // Switch to days with 2 -> hides Carlos Mentor (only 19h offline) and keeps never-connected Luis
    fireEvent.change(unitSelect, { target: { value: 'days' } })
    fireEvent.change(amountInput, { target: { value: '2' } })
    expect(within(section).queryByText('Carlos Mentor')).not.toBeInTheDocument()
    expect(within(section).getByText('Luis')).toBeInTheDocument()

    // Clear filters restores everyone
    fireEvent.click(within(section).getByRole('button', { name: 'Limpiar filtros' }))
    expect(within(section).getByText('Ana')).toBeInTheDocument()
    expect(within(section).getByText('Carlos Mentor')).toBeInTheDocument()
    expect(within(section).getByText('Luis')).toBeInTheDocument()
  })

  it('groups repeated same-day module lessons and filters recent advances by type', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', role: 'admin' }, isAdmin: true })
    const multiLessonDetail = {
      ...anaDetailFixture,
      recent_advances: [
        {
          kind: 'lesson_completed' as const,
          occurred_at: '2026-12-03T11:01:00.000Z',
          roadmap_id: 11,
          roadmap_title: 'AWS Cloud',
          module_id: 21,
          module_title: 'Amazon S3',
          lesson_id: 1,
          lesson_title: 'Qué es S3',
          score: null,
          max_score: null,
          percentage: null,
          review_status: null
        },
        {
          kind: 'lesson_completed' as const,
          occurred_at: '2026-12-03T11:01:00.000Z',
          roadmap_id: 11,
          roadmap_title: 'AWS Cloud',
          module_id: 21,
          module_title: 'Amazon S3',
          lesson_id: 2,
          lesson_title: 'Buckets y objetos',
          score: null,
          max_score: null,
          percentage: null,
          review_status: null
        },
        {
          kind: 'lesson_completed' as const,
          occurred_at: '2026-12-03T11:01:00.000Z',
          roadmap_id: 11,
          roadmap_title: 'AWS Cloud',
          module_id: 21,
          module_title: 'Amazon S3',
          lesson_id: 3,
          lesson_title: 'Permisos',
          score: null,
          max_score: null,
          percentage: null,
          review_status: null
        },
        anaDetailFixture.recent_advances[1],
        anaDetailFixture.recent_advances[2]
      ]
    }

    vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url === '/api/admin/dashboard') return jsonResponse(dashboardFixture)
      if (url === '/api/admin/activity') return jsonResponse({ ...activityFixture, users: [activityFixture.users[0]] })
      if (url === '/api/admin/users/2/activity') return jsonResponse(multiLessonDetail)
      return jsonResponse({}, 404)
    })

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)

    const section = await screen.findByRole('region', { name: 'Actividad y conexiones de usuarios' })
    const anaRow = within(section).getByTestId('activity-user-row-2')
    fireEvent.click(within(anaRow).getByRole('button', { name: /Ana/i }))

    const detail = await within(anaRow).findByTestId('user-activity-detail-2')
    expect(within(detail).getByText('3 lecciones completadas')).toBeInTheDocument()
    expect(within(detail).getByText('Ver lecciones (3)')).toBeInTheDocument()
    expect(within(detail).getByText('Qué es S3')).toBeInTheDocument()

    // Filter advances by Evidencias only
    fireEvent.click(within(detail).getByRole('button', { name: 'Evidencias (1)' }))
    expect(within(detail).getByText('Estado: Aprobada')).toBeInTheDocument()
    expect(within(detail).queryByText('3 lecciones completadas')).not.toBeInTheDocument()
    expect(within(detail).queryByText('Resultado: 4/5 (80%)')).not.toBeInTheDocument()

    // Filter advances by Quizzes only
    fireEvent.click(within(detail).getByRole('button', { name: 'Quizzes (1)' }))
    expect(within(detail).getByText('Resultado: 4/5 (80%)')).toBeInTheDocument()
    expect(within(detail).queryByText('Estado: Aprobada')).not.toBeInTheDocument()

    // Back to Todos
    fireEvent.click(within(detail).getByRole('button', { name: 'Todos (3)' }))
    expect(within(detail).getByText('3 lecciones completadas')).toBeInTheDocument()
    expect(within(detail).getByText('Estado: Aprobada')).toBeInTheDocument()
  })

  it('shows Sin actividad (+14 días) and Sin acceso badge for unenrolled historical roadmaps', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', role: 'admin' }, isAdmin: true })
    const detailWithRevokedAccess = {
      ...anaDetailFixture,
      roadmaps: [
        {
          ...anaDetailFixture.roadmaps[0],
          has_access: true,
          access_origin: { direct: true, groups: [{ id: 7, name: 'Grupo AWS' }] }
        },
        {
          roadmap_id: 12,
          roadmap_title: 'Azure Antiguo',
          status: 'paused',
          has_access: false,
          completed_lessons_count: 2,
          total_lessons_count: 6,
          progress_percentage: 33,
          started_at: '2026-09-01T10:00:00.000Z',
          last_activity_at: '2026-09-10T10:00:00.000Z',
          completed_at: null
        }
      ]
    }

    vi.spyOn(global, 'fetch').mockImplementation(async input => {
      const url = String(input)
      if (url === '/api/admin/dashboard') return jsonResponse(dashboardFixture)
      if (url === '/api/admin/activity') return jsonResponse({ ...activityFixture, users: [activityFixture.users[0]] })
      if (url === '/api/admin/users/2/activity') return jsonResponse(detailWithRevokedAccess)
      return jsonResponse({}, 404)
    })

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)

    const section = await screen.findByRole('region', { name: 'Actividad y conexiones de usuarios' })
    const anaRow = within(section).getByTestId('activity-user-row-2')
    fireEvent.click(within(anaRow).getByRole('button', { name: /Ana/i }))

    const detail = await within(anaRow).findByTestId('user-activity-detail-2')
    expect(within(detail).getByRole('link', { name: 'AWS Cloud' })).toBeInTheDocument()
    expect(within(detail).getByRole('link', { name: 'Azure Antiguo' })).toBeInTheDocument()
    expect(within(detail).getByText('Sin actividad (+14 días)')).toBeInTheDocument()
    expect(within(detail).getAllByText('Sin acceso')).toHaveLength(1)
    // Staff traceability: where the access comes from, linking the exact group
    expect(within(detail).getByText('asignación directa')).toBeInTheDocument()
    expect(within(detail).getByRole('link', { name: 'Grupo AWS' })).toHaveAttribute('href', '/admin/groups?group=7')
  })
})

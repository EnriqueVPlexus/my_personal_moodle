import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AccessWindowEditor, addMonthsToYmd } from '../components/AccessWindowEditor'
import AdminUserActivitySection from '../components/AdminUserActivitySection'

const nextRouterMock = (globalThis as any).__NEXT_ROUTER_MOCK__ as {
  asPath: string
  pathname: string
  isReady: boolean
  push: ReturnType<typeof vi.fn>
  replace: ReturnType<typeof vi.fn>
  query: Record<string, unknown>
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body)
  } as any
}

function mockAuth(overrides: Record<string, any> = {}) {
  const user = overrides.user ?? { id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' }
  vi.doMock('../components/AuthProvider', () => ({
    AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useAuth: () => ({
      user,
      loading: false,
      isAdmin: user?.role === 'admin',
      isMentor: user?.role === 'mentor',
      managedRoadmapIds: overrides.managedRoadmapIds ?? [],
      enrolledRoadmapIds: overrides.enrolledRoadmapIds ?? [],
      roadmapAccessWindows: overrides.roadmapAccessWindows ?? [],
      canManageRoadmap: () => user?.role === 'admin',
      canParticipateInRoadmap: () => true,
      refresh: vi.fn().mockResolvedValue(undefined),
      logout: vi.fn().mockResolvedValue(undefined)
    })
  }))
}

describe('roadmap access windows UI', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    nextRouterMock.pathname = '/'
    nextRouterMock.asPath = '/'
    nextRouterMock.query = {}
  })

  it('supports duration presets and rejects inverted dates in AccessWindowEditor', () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <AccessWindowEditor
        idPrefix="test-win"
        startsAt="2099-06-01"
        expiresAt=""
        showSaveActions
        onChange={onChange}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '+30 días' }))
    expect(onChange).toHaveBeenLastCalledWith({ startsAt: '2099-06-01', expiresAt: '2099-07-01' })

    fireEvent.click(screen.getByRole('button', { name: '+3 meses' }))
    expect(onChange).toHaveBeenLastCalledWith({ startsAt: '2099-06-01', expiresAt: '2099-09-01' })

    fireEvent.click(screen.getByRole('button', { name: 'Sin límite' }))
    expect(onChange).toHaveBeenLastCalledWith({ startsAt: '', expiresAt: '' })

    rerender(
      <AccessWindowEditor
        idPrefix="test-win"
        startsAt="2099-07-10"
        expiresAt="2099-07-01"
        showSaveActions
        onChange={onChange}
      />
    )
    expect(screen.getByRole('alert')).toHaveTextContent('no puede ser posterior')
    expect(screen.getByRole('button', { name: 'Guardar vigencia' })).toBeDisabled()
  })

  it('lets admins edit direct roadmap access windows in /admin/users and displays status badges', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' } })
    const usersPayload = [
      {
        id: 10,
        email: 'ana@example.com',
        name: 'Ana',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
        roadmap_access_ids: [10],
        roadmap_access: [
          {
            roadmap_id: 10,
            starts_at: '2026-01-01T00:00:00.000Z',
            expires_at: '2026-02-01T23:59:59.999Z',
            status: 'expired'
          }
        ],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        groups: [],
        inherited_roadmap_access: []
      }
    ]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/users' && (!init?.method || init.method === 'GET')) return jsonResponse(usersPayload)
      if (url === '/api/roadmaps') return jsonResponse([{ id: 10, title: 'AWS Junior' }])
      if (url === '/api/users/10' && init?.method === 'PATCH') return jsonResponse(usersPayload[0])
      return jsonResponse({}, 404)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByRole('button', { name: /Ana/i }))
    fireEvent.click(screen.getByRole('button', { name: /Acceso a roadmaps/i }))

    expect(screen.getByText('Caducado · 01/02/2026')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Configurar vigencia de AWS Junior' }))
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2026-05-01' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2026-08-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar vigencia' }))

    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(([url, init]) => url === '/api/users/10' && init?.method === 'PATCH')
      expect(patchCall).toBeTruthy()
      expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({
        action: 'set_roadmap_access',
        can_view_all_roadmaps: false,
        roadmap_access: [
          { roadmap_id: 10, starts_at: '2026-05-01', expires_at: '2026-08-01' }
        ]
      })
    })
  })

  it('sends roadmap_assignments when creating a timed group in /admin/groups and renders expiry badge', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' } })
    const createdGroup = {
      id: 7,
      name: 'Cohorte Verano',
      description: null,
      scope: 'admin' as const,
      created_by_user_id: 1,
      created_by_name: 'Admin Root',
      created_by_email: 'admin@example.com',
      created_at: '2026-06-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
      member_ids: [],
      members: [],
      mentor_ids: [],
      mentors: [],
      roadmap_ids: [10],
      roadmaps: [
        {
          id: 10,
          title: 'AWS Junior',
          starts_at: '2099-06-01T00:00:00.000Z',
          expires_at: '2099-09-01T23:59:59.999Z'
        }
      ],
      course_ids: [],
      courses: [],
      can_edit: true
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups' && (!init?.method || init.method === 'GET')) return jsonResponse([])
      if (url === '/api/users') return jsonResponse([])
      if (url === '/api/roadmaps') return jsonResponse([{ id: 10, title: 'AWS Junior' }])
      if (url === '/api/admin/courses') return jsonResponse([])
      if (url === '/api/admin/groups' && init?.method === 'POST') return jsonResponse(createdGroup, 201)
      return jsonResponse({}, 404)
    })

    const AdminGroupsPage = (await import('../pages/admin/groups')).default
    render(<AdminGroupsPage />)

    fireEvent.click(await screen.findByRole('button', { name: '+ Nuevo grupo' }))
    fireEvent.change(screen.getByLabelText('Nombre del grupo *'), { target: { value: 'Cohorte Verano' } })
    fireEvent.click(screen.getByLabelText('AWS Junior'))
    fireEvent.click(screen.getByRole('button', { name: 'Configurar vigencia de AWS Junior' }))
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2099-06-01' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2099-09-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear grupo' }))

    expect(await screen.findByText('Grupo «Cohorte Verano» creado correctamente.')).toBeInTheDocument()
    const postCall = fetchMock.mock.calls.find(([url, init]) => url === '/api/admin/groups' && init?.method === 'POST')
    expect(JSON.parse(String(postCall?.[1]?.body)).roadmap_assignments).toEqual([
      { roadmap_id: 10, starts_at: '2099-06-01', expires_at: '2099-09-01' }
    ])
    const card = screen.getByRole('heading', { name: 'Cohorte Verano' }).closest('article')!
    expect(within(card).getByText('Programado · 01/06/2099 – 01/09/2099')).toBeInTheDocument()
  })

  it('shows Caducado and Programado badges in AdminUserActivitySection detail', async () => {
    const summaryUser = {
      user_id: 10,
      email: 'ana@example.com',
      name: 'Ana',
      role: 'user' as const,
      is_active: true,
      is_online: false,
      last_connected_at: null,
      last_session_duration_seconds: null,
      total_connected_seconds_30d: 0,
      sessions_count_30d: 0,
      roadmaps_in_progress_count: 2,
      roadmaps_completed_count: 0,
      completed_lessons_count: 4,
      total_lessons_count: 10,
      quiz_attempts_count: 0,
      quiz_avg_percentage: null,
      evidences_submitted_count: 0,
      last_learning_activity_at: '2026-05-01T10:00:00.000Z'
    }
    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/activity') {
        return jsonResponse({
          generated_at: '2026-06-01T00:00:00.000Z',
          online_window_seconds: 120,
          activity_window_days: 30,
          users: [summaryUser]
        })
      }
      if (url === '/api/admin/users/10/activity') {
        return jsonResponse({
          generated_at: '2026-06-01T00:00:00.000Z',
          online_window_seconds: 120,
          activity_window_days: 30,
          user: summaryUser,
          recent_sessions: [],
          roadmaps: [
            {
              roadmap_id: 1,
              roadmap_title: 'Roadmap Caducado',
              status: 'started',
              has_access: false,
              access_status: 'expired',
              access_starts_at: null,
              access_expires_at: '2026-05-15T23:59:59.999Z',
              access_origin: { direct: true, groups: [] },
              completed_lessons_count: 3,
              total_lessons_count: 5,
              progress_percentage: 60,
              started_at: '2026-04-01T00:00:00.000Z',
              last_activity_at: '2026-05-01T10:00:00.000Z',
              completed_at: null
            },
            {
              roadmap_id: 2,
              roadmap_title: 'Roadmap Programado',
              status: 'started',
              has_access: false,
              access_status: 'scheduled',
              access_starts_at: '2026-07-01T00:00:00.000Z',
              access_expires_at: null,
              access_origin: { direct: true, groups: [] },
              completed_lessons_count: 1,
              total_lessons_count: 5,
              progress_percentage: 20,
              started_at: '2026-05-01T00:00:00.000Z',
              last_activity_at: '2026-05-01T10:00:00.000Z',
              completed_at: null
            }
          ],
          recent_advances: []
        })
      }
      return jsonResponse({}, 404)
    })

    render(
      <AdminUserActivitySection
        isAdmin
        activity={{
          generated_at: '2026-06-01T00:00:00.000Z',
          online_window_seconds: 120,
          activity_window_days: 30,
          users: [summaryUser]
        }}
        loading={false}
        error=""
        onRetry={vi.fn()}
      />
    )
    fireEvent.click(await screen.findByText('Ana'))
    expect(await screen.findByText('Caducado · 15/05/2026')).toBeInTheDocument()
    expect(screen.getByText('Programado · desde 01/07/2026')).toBeInTheDocument()
  })

  it('shows clear scheduled/expired messages on /roadmaps/[id] 404 and expiry badge when active', async () => {
    nextRouterMock.pathname = '/roadmaps/[id]'
    nextRouterMock.asPath = '/roadmaps/5'
    nextRouterMock.query = { id: '5' }

    mockAuth({
      user: { id: 10, email: 'ana@example.com', name: 'Ana', role: 'user' },
      enrolledRoadmapIds: [],
      roadmapAccessWindows: [
        {
          roadmap_id: 5,
          status: 'expired',
          active_expires_at: null,
          next_starts_at: null,
          latest_expired_at: '2026-05-15T23:59:59.999Z'
        }
      ]
    })

    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ error: 'Not found' }, 404))
    const RoadmapDetailPage = (await import('../pages/roadmaps/[id]')).default
    render(<RoadmapDetailPage />)

    expect(
      await screen.findByText(/Tu acceso a este roadmap caducó el 15\/05\/2026/i)
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument()
  })

  it('clamps end-of-month dates in addMonthsToYmd without overflowing into the next month', () => {
    expect(addMonthsToYmd('2026-08-31', 3)).toBe('2026-11-30')
    expect(addMonthsToYmd('2026-11-30', 3)).toBe('2027-02-28')
    expect(addMonthsToYmd('2028-01-31', 1)).toBe('2028-02-29')
  })

  it('sends course_assignments when creating a group with timed SCORM access in /admin/groups', async () => {
    mockAuth({ user: { id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' } })
    const createdGroup = {
      id: 8,
      name: 'Cohorte SCORM',
      description: null,
      scope: 'admin' as const,
      created_by_user_id: 1,
      created_by_name: 'Admin Root',
      created_by_email: 'admin@example.com',
      created_at: '2026-06-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
      member_ids: [],
      members: [],
      mentor_ids: [],
      mentors: [],
      roadmap_ids: [],
      roadmaps: [],
      course_ids: [22],
      courses: [
        {
          id: 22,
          title: 'Igualdad Anual',
          visibility: 'assigned',
          starts_at: '2099-02-01T00:00:00.000Z',
          expires_at: '2099-04-30T23:59:59.999Z'
        }
      ],
      can_edit: true
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups' && (!init?.method || init.method === 'GET')) return jsonResponse([])
      if (url === '/api/users') return jsonResponse([])
      if (url === '/api/roadmaps') return jsonResponse([])
      if (url === '/api/admin/courses') return jsonResponse([{ id: 22, title: 'Igualdad Anual', visibility: 'assigned' }])
      if (url === '/api/admin/groups' && init?.method === 'POST') return jsonResponse(createdGroup, 201)
      return jsonResponse({}, 404)
    })

    const AdminGroupsPage = (await import('../pages/admin/groups')).default
    render(<AdminGroupsPage />)

    fireEvent.click(await screen.findByRole('button', { name: '+ Nuevo grupo' }))
    fireEvent.change(screen.getByLabelText('Nombre del grupo *'), { target: { value: 'Cohorte SCORM' } })
    fireEvent.click(screen.getByLabelText('Igualdad Anual'))
    fireEvent.click(screen.getByRole('button', { name: 'Configurar vigencia de Igualdad Anual' }))
    fireEvent.change(screen.getByLabelText('Desde'), { target: { value: '2099-02-01' } })
    fireEvent.change(screen.getByLabelText('Hasta'), { target: { value: '2099-04-30' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear grupo' }))

    expect(await screen.findByText('Grupo «Cohorte SCORM» creado correctamente.')).toBeInTheDocument()
    const postCall = fetchMock.mock.calls.find(([url, init]) => url === '/api/admin/groups' && init?.method === 'POST')
    expect(JSON.parse(String(postCall?.[1]?.body)).course_assignments).toEqual([
      { course_id: 22, starts_at: '2099-02-01', expires_at: '2099-04-30' }
    ])
    expect(screen.getByText('Programado · 01/02/2099 – 30/04/2099')).toBeInTheDocument()
  })
})

import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type AuthState = {
  user: any
  loading: boolean
  isAdmin: boolean
  isMentor: boolean
  managedRoadmapIds: number[]
  enrolledRoadmapIds: number[]
  canManageRoadmap: () => boolean
  canParticipateInRoadmap: () => boolean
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

function mockAuth(user: any = null, managedRoadmapIds: number[] = []) {
  authState = {
    user,
    loading: false,
    isAdmin: user?.role === 'admin',
    isMentor: user?.role === 'mentor',
    managedRoadmapIds,
    enrolledRoadmapIds: [],
    canManageRoadmap: () => false,
    canParticipateInRoadmap: () => false,
    refresh: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined)
  }

  vi.doMock('../components/AuthProvider', () => ({
    AuthProvider: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
    useAuth: () => authState
  }))
}

async function openCard(name: RegExp) {
  const button = await screen.findByRole('button', { name })
  fireEvent.click(button)
  return button.parentElement!
}

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body)
  } as any
}

const sampleUsersPayload = [
  {
    id: 2,
    email: 'mentor1@example.com',
    name: 'Mentor 1',
    role: 'mentor',
    is_active: 1,
    can_view_all_roadmaps: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    roadmap_access_ids: [],
    managed_roadmap_ids: [10],
    managed_student_ids: [],
    groups: [{ id: 1, name: 'Grupo AWS', scope: 'admin', membership: 'mentor' }],
    inherited_roadmap_access: [],
    inherited_managed_students: [{ student_user_id: 10, group_names: ['Grupo AWS'], groups: [{ id: 1, name: 'Grupo AWS' }] }]
  },
  {
    id: 10,
    email: 'ana@example.com',
    name: 'Ana AWS',
    role: 'user',
    is_active: 1,
    can_view_all_roadmaps: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    roadmap_access_ids: [],
    managed_roadmap_ids: [],
    managed_student_ids: [],
    groups: [{ id: 1, name: 'Grupo AWS', scope: 'admin', membership: 'member' }],
    inherited_roadmap_access: [{ roadmap_id: 10, group_names: ['Grupo AWS'], groups: [{ id: 1, name: 'Grupo AWS' }] }],
    inherited_managed_students: []
  },
  {
    id: 11,
    email: 'sinacceso@example.com',
    name: 'Alumno Libre',
    role: 'user',
    is_active: 1,
    can_view_all_roadmaps: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    roadmap_access_ids: [],
    managed_roadmap_ids: [],
    managed_student_ids: [],
    groups: [],
    inherited_roadmap_access: [],
    inherited_managed_students: []
  }
]

describe('/admin/users inherited group grants & filters', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    nextRouterMock.pathname = '/admin/users'
    nextRouterMock.asPath = '/admin/users'
  })

  it('displays group memberships and inherited roadmap/student badges in admin view', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })

    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/users') return jsonResponse(sampleUsersPayload)
      if (url === '/api/roadmaps') return jsonResponse([{ id: 10, title: 'Cloud AWS' }])
      return jsonResponse({}, 404)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    // Inspect Ana AWS card
    const anaCardButton = await screen.findByRole('button', { name: /Ana AWS/i })
    fireEvent.click(anaCardButton)
    const anaCard = anaCardButton.parentElement!
    expect(within(anaCard).getByRole('link', { name: 'Grupo AWS' })).toHaveAttribute('href', '/admin/groups?group=1')
    expect(within(anaCard).getByRole('link', { name: 'Gestionar grupos' })).toHaveAttribute('href', '/admin/groups')

    const accessTrigger = within(anaCard).getByRole('button', { name: /Acceso a roadmaps/i })
    expect(accessTrigger).toHaveTextContent('1 por grupo')
    fireEvent.click(accessTrigger)
    const anaCardBadge = within(anaCard).getByText(/Heredado:/)
    expect(anaCardBadge).toHaveTextContent('Heredado: Grupo AWS')
    expect(within(anaCardBadge).getByRole('link', { name: 'Grupo AWS' })).toHaveAttribute('href', '/admin/groups?group=1')
    const anaAwsCheckbox = within(anaCard).getByLabelText(/Cloud AWS/i) as HTMLInputElement
    expect(anaAwsCheckbox.checked).toBe(true)
    expect(anaAwsCheckbox.disabled).toBe(true)

    // Inspect Mentor 1 card -> Alumnos a cargo shows inherited supervision via Grupo AWS
    const mentorCardButton = screen.getByRole('button', { name: /Mentor 1/i })
    fireEvent.click(mentorCardButton)
    const mentorCard = mentorCardButton.parentElement!
    expect(within(mentorCard).getByText('Grupo AWS · mentor')).toBeInTheDocument()

    const studentsTrigger = within(mentorCard).getByRole('button', { name: /Alumnos a cargo/i })
    expect(studentsTrigger).toHaveTextContent('1 por grupo')
    fireEvent.click(studentsTrigger)
    const mentorCardBadge = within(mentorCard).getByText(/Heredado:/)
    expect(mentorCardBadge).toHaveTextContent('Heredado: Grupo AWS')
    expect(within(mentorCardBadge).getByRole('link', { name: 'Grupo AWS' })).toHaveAttribute('href', '/admin/groups?group=1')
    const mentorAnaCheckbox = within(mentorCard).getByLabelText(/Ana AWS/i) as HTMLInputElement
    expect(mentorAnaCheckbox.checked).toBe(true)
    expect(mentorAnaCheckbox.disabled).toBe(true)
  })

  it('keeps redundant direct + inherited roadmap grants enabled so admins can uncheck them', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })

    const overlapUser = {
      ...sampleUsersPayload[1],
      roadmap_access_ids: [10]
    }

    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/users') return jsonResponse([overlapUser])
      if (url === '/api/roadmaps') return jsonResponse([{ id: 10, title: 'Cloud AWS' }])
      return jsonResponse({}, 404)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    const anaCardButton = await screen.findByRole('button', { name: /Ana AWS/i })
    fireEvent.click(anaCardButton)
    const anaCard = anaCardButton.parentElement!
    const accessTrigger = within(anaCard).getByRole('button', { name: /Acceso a roadmaps/i })
    expect(accessTrigger).toHaveTextContent('1 directo · 1 por grupo')
    fireEvent.click(accessTrigger)
    expect(within(anaCard).getByText('También directo (puedes desmarcar)')).toBeInTheDocument()
    const awsCheckbox = within(anaCard).getByRole('checkbox', { name: /Cloud AWS/i }) as HTMLInputElement
    expect(awsCheckbox.checked).toBe(true)
    expect(awsCheckbox.disabled).toBe(false)
  })

  it('shows SCORM course origin and roadmaps a mentor supervises through groups, linking each group', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })

    const anaWithCourses = {
      ...sampleUsersPayload[1],
      course_access: [
        { course_id: 50, course_title: 'Seguridad Cloud', direct: false, groups: [{ id: 1, name: 'Grupo AWS' }] },
        { course_id: 51, course_title: 'Prevención', direct: true, groups: [] }
      ]
    }
    const mentorWithSupervision = {
      ...sampleUsersPayload[0],
      group_supervised_roadmaps: [{ roadmap_id: 10, groups: [{ id: 1, name: 'Grupo AWS' }] }]
    }

    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/users') return jsonResponse([mentorWithSupervision, anaWithCourses])
      if (url === '/api/roadmaps') return jsonResponse([{ id: 10, title: 'Cloud AWS' }])
      return jsonResponse({}, 404)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    const anaCardButton = await screen.findByRole('button', { name: /Ana AWS/i })
    fireEvent.click(anaCardButton)
    const anaCard = anaCardButton.parentElement!
    const coursesSection = within(anaCard).getByText('Cursos SCORM').closest('div')!.parentElement!
    const inheritedCourse = within(coursesSection).getByText('Seguridad Cloud').closest('li')!
    expect(within(inheritedCourse).getByRole('link', { name: 'Grupo AWS' })).toHaveAttribute('href', '/admin/groups?group=1')
    const directCourse = within(coursesSection).getByText('Prevención').closest('li')!
    expect(within(directCourse).getByText('Asignación directa')).toBeInTheDocument()
    expect(within(directCourse).queryByRole('link')).not.toBeInTheDocument()

    const mentorCardButton = screen.getByRole('button', { name: /Mentor 1/i })
    fireEvent.click(mentorCardButton)
    const mentorCard = mentorCardButton.parentElement!
    const supervised = within(mentorCard).getByText('Supervisa por grupo').parentElement!
    const supervisedItem = within(supervised).getByText('Cloud AWS').closest('li')!
    expect(within(supervisedItem).getByRole('link', { name: 'Grupo AWS' })).toHaveAttribute('href', '/admin/groups?group=1')
  })

  it('explains what a role change does for each current role', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })
    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/users') return jsonResponse([sampleUsersPayload[0], sampleUsersPayload[1]])
      if (url === '/api/roadmaps') return jsonResponse([{ id: 10, title: 'Cloud AWS' }])
      return jsonResponse({}, 404)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    const mentorCard = await openCard(/Mentor 1/i)
    expect(within(mentorCard).getByText(/sus subgrupos pasan a ser grupos de admin y los alumnos conservan sus accesos/)).toBeInTheDocument()
    const learnerCard = await openCard(/Ana AWS/i)
    expect(within(learnerCard).getByText(/Si pasa a mentor, conserva sus matrículas y grupos/)).toBeInTheDocument()
    expect(screen.queryByText(/limpia las asignaciones del rol anterior/)).not.toBeInTheDocument()
  })

  it('counts inherited group roadmaps when mentors filter by roadmap on /admin/users', async () => {
    mockAuth({ id: 2, email: 'mentor1@example.com', name: 'Mentor 1', role: 'mentor' }, [10])

    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/users') return jsonResponse([sampleUsersPayload[1], sampleUsersPayload[2]])
      if (url === '/api/roadmaps') return jsonResponse([{ id: 10, title: 'Cloud AWS' }])
      return jsonResponse({}, 404)
    })

    const MentorUsersPage = (await import('../pages/admin/users')).default
    render(<MentorUsersPage />)

    expect(await screen.findByText('Ana AWS')).toBeInTheDocument()
    expect(screen.getByText('Alumno Libre')).toBeInTheDocument()

    // Filtering by Cloud AWS includes Ana AWS even though she inherits it via Grupo AWS
    const roadmapFilter = screen.getByLabelText('Filtrar por roadmap')
    fireEvent.change(roadmapFilter, { target: { value: '10' } })
    expect(screen.getByText('Ana AWS')).toBeInTheDocument()
    expect(screen.queryByText('Alumno Libre')).not.toBeInTheDocument()

    // Filtering by "Sin roadmaps asignados" excludes Ana AWS
    fireEvent.change(roadmapFilter, { target: { value: 'none' } })
    expect(screen.queryByText('Ana AWS')).not.toBeInTheDocument()
    expect(screen.getByText('Alumno Libre')).toBeInTheDocument()
  })
})

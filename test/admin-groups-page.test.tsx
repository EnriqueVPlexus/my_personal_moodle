import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body)
  } as any
}

const sampleUsers = [
  { id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin', is_active: 1, can_view_all_roadmaps: 1, roadmap_access_ids: [], managed_roadmap_ids: [], managed_student_ids: [] },
  { id: 2, email: 'mentor1@example.com', name: 'Mentor 1', role: 'mentor', is_active: 1, can_view_all_roadmaps: 1, roadmap_access_ids: [], managed_roadmap_ids: [10], managed_student_ids: [] },
  { id: 10, email: 'aws1@example.com', name: 'Ana AWS', role: 'user', is_active: 1, can_view_all_roadmaps: 0, roadmap_access_ids: [], managed_roadmap_ids: [], managed_student_ids: [] },
  { id: 20, email: 'devops1@example.com', name: 'Borja DevOps', role: 'user', is_active: 1, can_view_all_roadmaps: 0, roadmap_access_ids: [], managed_roadmap_ids: [], managed_student_ids: [] }
]

const sampleRoadmaps = [
  { id: 10, title: 'Cloud AWS' },
  { id: 11, title: 'DevOps CI/CD' }
]

const sampleCourses = [
  { id: 50, title: 'Seguridad Cloud', visibility: 'assigned' }
]

const awsGroup = {
  id: 1,
  name: 'Grupo AWS',
  description: 'Cohorte AWS',
  scope: 'admin' as const,
  created_by_user_id: 1,
  created_by_name: 'Admin Root',
  created_by_email: 'admin@example.com',
  created_at: '2026-12-18T09:00:00.000Z',
  updated_at: '2026-12-18T09:00:00.000Z',
  member_ids: [10],
  members: [{ id: 10, email: 'aws1@example.com', name: 'Ana AWS', role: 'user', is_active: true }],
  mentor_ids: [2],
  mentors: [{ id: 2, email: 'mentor1@example.com', name: 'Mentor 1', role: 'mentor', is_active: true }],
  roadmap_ids: [10],
  roadmaps: [{ id: 10, title: 'Cloud AWS' }],
  course_ids: [50],
  courses: [{ id: 50, title: 'Seguridad Cloud', visibility: 'assigned' }],
  can_edit: true
}

const devopsGroup = {
  id: 2,
  name: 'Grupo DevOps',
  description: null,
  scope: 'admin' as const,
  created_by_user_id: 1,
  created_by_name: 'Admin Root',
  created_by_email: 'admin@example.com',
  created_at: '2026-12-18T09:00:00.000Z',
  updated_at: '2026-12-18T09:00:00.000Z',
  member_ids: [20],
  members: [{ id: 20, email: 'devops1@example.com', name: 'Borja DevOps', role: 'user', is_active: true }],
  mentor_ids: [2],
  mentors: [{ id: 2, email: 'mentor1@example.com', name: 'Mentor 1', role: 'mentor', is_active: true }],
  roadmap_ids: [11],
  roadmaps: [{ id: 11, title: 'DevOps CI/CD' }],
  course_ids: [],
  courses: [],
  can_edit: true
}

describe('/admin/groups management page', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    nextRouterMock.pathname = '/admin/groups'
    nextRouterMock.asPath = '/admin/groups'
    nextRouterMock.query = {}
  })

  it('opens and highlights the group linked from user/course cards via ?group=<id>', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })
    nextRouterMock.query = { group: '2' }
    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups') return jsonResponse([awsGroup, devopsGroup])
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/admin/courses') return jsonResponse(sampleCourses)
      return jsonResponse({}, 404)
    })

    const AdminGroupsPage = (await import('../pages/admin/groups')).default
    const { container } = render(<AdminGroupsPage />)

    await waitFor(() => {
      expect(container.querySelector('#group-2')).toHaveClass('ring-2')
    })
    expect(container.querySelector('#group-1')).not.toHaveClass('ring-2')
    const linkedCard = container.querySelector('#group-2') as HTMLElement
    expect(within(linkedCard).getAllByRole('button').some((b) => b.getAttribute('aria-expanded') === 'true')).toBe(true)
  })

  it('explains when the linked group does not exist or is not visible', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })
    nextRouterMock.query = { group: '99' }
    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups') return jsonResponse([awsGroup])
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/admin/courses') return jsonResponse(sampleCourses)
      return jsonResponse({}, 404)
    })

    const AdminGroupsPage = (await import('../pages/admin/groups')).default
    render(<AdminGroupsPage />)

    expect(await screen.findByText('El grupo enlazado no existe o no tienes permiso para verlo.')).toBeInTheDocument()
  })

  it('redirects anonymous visitors and blocks plain learners without fetching', async () => {
    mockAuth(null)
    const fetchSpy = vi.spyOn(global, 'fetch')

    const AdminGroupsPage = (await import('../pages/admin/groups')).default
    render(<AdminGroupsPage />)

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Fadmin%2Fgroups')
    })
    expect(fetchSpy).not.toHaveBeenCalled()

    cleanup()
    vi.resetModules()
    mockAuth({ id: 10, email: 'aws1@example.com', name: 'Ana AWS', role: 'user' })
    const learnerFetchSpy = vi.spyOn(global, 'fetch')
    const LearnerBlockedPage = (await import('../pages/admin/groups')).default
    render(<LearnerBlockedPage />)

    expect(
      await screen.findByText('Solo los administradores y mentores pueden gestionar grupos.')
    ).toBeInTheDocument()
    expect(learnerFetchSpy).not.toHaveBeenCalled()
  })

  it('lets admins create, edit and delete groups with members, mentors, roadmaps and SCORM courses', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })

    const createdGroup = {
      ...awsGroup,
      id: 3,
      name: 'Grupo QA',
      description: 'Equipo QA',
      member_ids: [10],
      mentor_ids: [2],
      roadmap_ids: [10],
      course_ids: [50]
    }
    const updatedGroup = { ...createdGroup, name: 'Grupo QA Editado' }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups' && (!init?.method || init.method === 'GET')) {
        return jsonResponse([awsGroup])
      }
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/admin/courses') return jsonResponse(sampleCourses)
      if (url === '/api/admin/groups' && init?.method === 'POST') {
        return jsonResponse(createdGroup, 201)
      }
      if (url === '/api/admin/groups/3' && init?.method === 'PATCH') {
        return jsonResponse(updatedGroup)
      }
      if (url === '/api/admin/groups/3' && init?.method === 'DELETE') {
        return { ok: true, status: 204, json: vi.fn() } as any
      }
      return jsonResponse({}, 404)
    })

    const AdminGroupsPage = (await import('../pages/admin/groups')).default
    render(<AdminGroupsPage />)

    expect(await screen.findByText('Grupo AWS')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo grupo' }))
    fireEvent.change(screen.getByLabelText('Nombre del grupo *'), { target: { value: 'Grupo QA' } })
    fireEvent.change(screen.getByLabelText('Descripción (opcional)'), { target: { value: 'Equipo QA' } })

    fireEvent.click(screen.getByLabelText(/Ana AWS/i))
    const mentorsSection = screen.getByText(/^Mentores asignados \(/i).closest('div')!.parentElement!
    fireEvent.click(within(mentorsSection).getByLabelText(/Mentor 1/i))
    fireEvent.click(screen.getByLabelText('Cloud AWS'))
    fireEvent.click(screen.getByLabelText(/Seguridad Cloud/i))

    fireEvent.click(screen.getByRole('button', { name: 'Crear grupo' }))

    expect(await screen.findByText('Grupo «Grupo QA» creado correctamente.')).toBeInTheDocument()
    const postCall = fetchMock.mock.calls.find((call) => call[0] === '/api/admin/groups' && call[1]?.method === 'POST')
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      name: 'Grupo QA',
      description: 'Equipo QA',
      member_ids: [10],
      mentor_ids: [2],
      roadmap_ids: [10],
      course_ids: [50]
    })

    const qaCard = screen.getByRole('heading', { name: 'Grupo QA' }).closest('article')!
    fireEvent.click(within(qaCard).getByRole('button', { name: 'Editar' }))
    fireEvent.change(within(qaCard).getByLabelText('Nombre del grupo *'), {
      target: { value: 'Grupo QA Editado' }
    })
    fireEvent.click(within(qaCard).getByRole('button', { name: 'Guardar cambios' }))

    expect(await screen.findByText('Grupo «Grupo QA Editado» actualizado correctamente.')).toBeInTheDocument()

    const editedCard = screen.getByRole('heading', { name: 'Grupo QA Editado' }).closest('article')!
    fireEvent.click(within(editedCard).getByRole('button', { name: 'Eliminar' }))
    fireEvent.click(within(editedCard).getByRole('button', { name: 'Confirmar' }))

    expect(await screen.findByText('Grupo eliminado correctamente.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Grupo QA Editado' })).not.toBeInTheDocument()
  })

  it('lets mentors view Admin groups as read-only and filter by source group to create ConjuntoPracticas', async () => {
    mockAuth({ id: 2, email: 'mentor1@example.com', name: 'Mentor 1', role: 'mentor' }, [10])

    const mentorReadOnlyAws = { ...awsGroup, can_edit: false }
    const mentorReadOnlyDevops = { ...devopsGroup, can_edit: false }
    const createdSubgroup = {
      id: 9,
      name: 'ConjuntoPracticas',
      description: 'Combinado AWS + DevOps',
      scope: 'mentor' as const,
      created_by_user_id: 2,
      created_by_name: 'Mentor 1',
      created_by_email: 'mentor1@example.com',
      created_at: '2026-12-18T10:00:00.000Z',
      updated_at: '2026-12-18T10:00:00.000Z',
      member_ids: [10, 20],
      members: [...awsGroup.members, ...devopsGroup.members],
      mentor_ids: [2],
      mentors: awsGroup.mentors,
      roadmap_ids: [10],
      roadmaps: [{ id: 10, title: 'Cloud AWS' }],
      course_ids: [],
      courses: [],
      can_edit: true
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups' && (!init?.method || init.method === 'GET')) {
        return jsonResponse([mentorReadOnlyAws, mentorReadOnlyDevops])
      }
      if (url === '/api/users') {
        return jsonResponse([sampleUsers[2], sampleUsers[3]])
      }
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/admin/groups' && init?.method === 'POST') {
        return jsonResponse(createdSubgroup, 201)
      }
      return jsonResponse({}, 404)
    })

    const MentorGroupsPage = (await import('../pages/admin/groups')).default
    render(<MentorGroupsPage />)

    expect(await screen.findByText('Grupo AWS')).toBeInTheDocument()
    expect(screen.getByText('Grupo DevOps')).toBeInTheDocument()
    // Mentors do not fetch /api/admin/courses
    expect(fetchMock).not.toHaveBeenCalledWith('/api/admin/courses')

    const awsCard = screen.getByRole('heading', { name: 'Grupo AWS' }).closest('article')!
    expect(within(awsCard).getByText('Solo lectura')).toBeInTheDocument()
    expect(within(awsCard).queryByRole('button', { name: 'Editar' })).not.toBeInTheDocument()
    expect(within(awsCard).queryByRole('button', { name: 'Eliminar' })).not.toBeInTheDocument()

    // Mentor creates ConjuntoPracticas filtering by source group AWS then DevOps
    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo grupo propio' }))
    expect(screen.queryByText(/Cursos SCORM heredados/i)).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Nombre del grupo *'), { target: { value: 'ConjuntoPracticas' } })
    fireEvent.change(screen.getByLabelText('Descripción (opcional)'), {
      target: { value: 'Combinado AWS + DevOps' }
    })

    const sourceSelect = screen.getByLabelText('Filtrar alumnos por grupo origen')
    fireEvent.change(sourceSelect, { target: { value: '1' } })
    expect(screen.getByText('Ana AWS')).toBeInTheDocument()
    expect(screen.queryByText('Borja DevOps')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/Ana AWS/i))

    fireEvent.change(sourceSelect, { target: { value: '2' } })
    expect(screen.getByText('Borja DevOps')).toBeInTheDocument()
    expect(screen.queryByText('Ana AWS')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/Borja DevOps/i))

    // Only managed roadmap Cloud AWS is offered to Mentor 1
    expect(screen.getByLabelText('Cloud AWS')).toBeInTheDocument()
    expect(screen.queryByLabelText('DevOps CI/CD')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Cloud AWS'))

    fireEvent.click(screen.getByRole('button', { name: 'Crear subgrupo' }))

    expect(await screen.findByText('Grupo «ConjuntoPracticas» creado correctamente.')).toBeInTheDocument()
    const postCall = fetchMock.mock.calls.find((call) => call[0] === '/api/admin/groups' && call[1]?.method === 'POST')
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      name: 'ConjuntoPracticas',
      description: 'Combinado AWS + DevOps',
      member_ids: [10, 20],
      roadmap_ids: [10]
    })

    const subgroupCard = screen.getByRole('heading', { name: 'ConjuntoPracticas' }).closest('article')!
    expect(within(subgroupCard).getByRole('button', { name: 'Editar' })).toBeInTheDocument()
    expect(within(subgroupCard).getByRole('button', { name: 'Eliminar' })).toBeInTheDocument()
  })

  it('shows clarity hint for all-visibility SCORM courses and allows unchecking out-of-scope fallback members', async () => {
    mockAuth({ id: 2, email: 'mentor1@example.com', name: 'Mentor 1', role: 'mentor' }, [10])

    const subgroupWithOrphan = {
      id: 12,
      name: 'Subgrupo Legacy',
      description: null,
      scope: 'mentor' as const,
      created_by_user_id: 2,
      created_by_name: 'Mentor 1',
      created_by_email: 'mentor1@example.com',
      created_at: '2026-12-18T10:00:00.000Z',
      updated_at: '2026-12-18T10:00:00.000Z',
      member_ids: [10, 99],
      members: [
        { id: 10, email: 'aws1@example.com', name: 'Ana AWS', role: 'user', is_active: true },
        { id: 99, email: 'orphan@example.com', name: 'Alumno Retirado', role: 'user', is_active: true }
      ],
      mentor_ids: [2],
      mentors: awsGroup.mentors,
      roadmap_ids: [10],
      roadmaps: [{ id: 10, title: 'Cloud AWS' }],
      course_ids: [],
      courses: [],
      can_edit: true
    }

    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups') return jsonResponse([subgroupWithOrphan])
      if (url === '/api/users') return jsonResponse([sampleUsers[2]])
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      return jsonResponse({}, 404)
    })

    const GroupsPage = (await import('../pages/admin/groups')).default
    render(<GroupsPage />)

    const card = (await screen.findByRole('heading', { name: 'Subgrupo Legacy' })).closest('article')!
    fireEvent.click(within(card).getByRole('button', { name: 'Editar' }))

    expect(within(card).getByText('Alumno Retirado')).toBeInTheDocument()
    expect(within(card).getByText('Fuera de ámbito')).toBeInTheDocument()

    const orphanCheckbox = within(card).getByLabelText(/Alumno Retirado/i) as HTMLInputElement
    expect(orphanCheckbox.checked).toBe(true)
    fireEvent.click(orphanCheckbox)
    expect(within(card).queryByText('Alumno Retirado')).not.toBeInTheDocument()
  })

  it('marks visibility=all SCORM courses as already visible to everyone in Admin form', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin Root', role: 'admin' })

    vi.spyOn(global, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString()
      if (url === '/api/admin/groups') return jsonResponse([])
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/roadmaps') return jsonResponse(sampleRoadmaps)
      if (url === '/api/admin/courses') {
        return jsonResponse([
          { id: 50, title: 'Seguridad Cloud', visibility: 'assigned' },
          { id: 51, title: 'Igualdad Global', visibility: 'all' }
        ])
      }
      return jsonResponse({}, 404)
    })

    const AdminGroupsPage = (await import('../pages/admin/groups')).default
    render(<AdminGroupsPage />)

    fireEvent.click(await screen.findByRole('button', { name: '+ Nuevo grupo' }))
    expect(screen.getByText('Igualdad Global')).toBeInTheDocument()
    expect(screen.getByText('Todos (ya visible)')).toBeInTheDocument()
    expect(screen.getByText(/Los grupos conceden acceso adicional a cursos con visibilidad «Solo usuarios asignados»/i)).toBeInTheDocument()

    // Search roadmaps by title
    const roadmapSearch = screen.getByLabelText('Buscar roadmaps para el grupo')
    fireEvent.change(roadmapSearch, { target: { value: 'devops' } })
    expect(screen.getByText('DevOps CI/CD')).toBeInTheDocument()
    expect(screen.queryByText('Cloud AWS')).not.toBeInTheDocument()
    fireEvent.change(roadmapSearch, { target: { value: 'inexistente' } })
    expect(screen.getByText('No hay roadmaps que coincidan con la búsqueda.')).toBeInTheDocument()

    // Search SCORM courses by title
    const courseSearch = screen.getByLabelText('Buscar cursos SCORM para el grupo')
    fireEvent.change(courseSearch, { target: { value: 'seguridad' } })
    expect(screen.getByText('Seguridad Cloud')).toBeInTheDocument()
    expect(screen.queryByText('Igualdad Global')).not.toBeInTheDocument()
    fireEvent.change(courseSearch, { target: { value: 'inexistente' } })
    expect(screen.getByText('No hay cursos SCORM que coincidan con la búsqueda.')).toBeInTheDocument()
  })
})

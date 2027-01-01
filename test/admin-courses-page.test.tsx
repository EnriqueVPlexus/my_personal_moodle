import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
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

function mockAuth(user: any = null) {
  authState = {
    user,
    loading: false,
    isAdmin: user?.role === 'admin',
    isMentor: user?.role === 'mentor',
    managedRoadmapIds: [],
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

const sampleAdminCourses = [
  {
    id: 1,
    title: 'Igualdad en la empresa',
    description: 'Plan de igualdad obligatorio.',
    category: 'igualdad',
    scorm_version: '1.2',
    manifest_identifier: 'org-igualdad',
    launch_path: 'index.html',
    launch_parameters: null,
    storage_key: 'scorm-1',
    package_size_bytes: 512000,
    estimated_minutes: 30,
    is_mandatory: true,
    is_published: true,
    visibility: 'all',
    created_by_user_id: 1,
    created_by_name: 'Admin',
    created_by_email: 'admin@example.com',
    created_at: '2026-03-01T09:00:00.000Z',
    updated_at: '2026-03-01T09:00:00.000Z',
    assigned_user_ids: [],
    learners_started: 5,
    learners_completed: 3
  },
  {
    id: 2,
    title: 'Compliance interno',
    description: 'Código ético corporativo.',
    category: 'compliance',
    scorm_version: '2004',
    manifest_identifier: 'org-compliance',
    launch_path: 'scorm/launch.html',
    launch_parameters: null,
    storage_key: 'scorm-2',
    package_size_bytes: 2048000,
    estimated_minutes: 45,
    is_mandatory: false,
    is_published: false,
    visibility: 'assigned',
    created_by_user_id: 1,
    created_by_name: 'Admin',
    created_by_email: 'admin@example.com',
    created_at: '2026-03-02T09:00:00.000Z',
    updated_at: '2026-03-02T09:00:00.000Z',
    assigned_user_ids: [2],
    learners_started: 1,
    learners_completed: 0
  }
]

const sampleUsers = [
  {
    id: 1,
    email: 'admin@example.com',
    name: 'Admin Root',
    role: 'admin',
    is_active: true,
    can_view_all_roadmaps: true,
    roadmap_access_ids: [],
    managed_roadmap_ids: [],
    assigned_student_ids: [],
    mentor_ids: [],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 2,
    email: 'ana@example.com',
    name: 'Ana García',
    role: 'user',
    is_active: true,
    can_view_all_roadmaps: true,
    roadmap_access_ids: [],
    managed_roadmap_ids: [],
    assigned_student_ids: [],
    mentor_ids: [],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z'
  }
]

describe('/admin/courses management page', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    nextRouterMock.pathname = '/admin/courses'
    nextRouterMock.asPath = '/admin/courses'
  })

  it('redirects anonymous visitors and blocks non-admin users without fetching', async () => {
    mockAuth(null)
    const fetchSpy = vi.spyOn(global, 'fetch')

    const AdminCoursesPage = (await import('../pages/admin/courses')).default
    render(<AdminCoursesPage />)

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Fadmin%2Fcourses')
    })
    expect(fetchSpy).not.toHaveBeenCalled()

    cleanup()
    vi.resetModules()
    mockAuth({ id: 3, email: 'mentor@example.com', role: 'mentor' })
    const mentorFetchSpy = vi.spyOn(global, 'fetch')
    const MentorBlockedPage = (await import('../pages/admin/courses')).default
    render(<MentorBlockedPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Solo los administradores pueden gestionar los cursos SCORM.'
    )
    expect(mentorFetchSpy).not.toHaveBeenCalled()
  })

  it('validates file extension/size client-side and imports a SCORM .zip with assigned users', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })

    const importedCourse = {
      id: 3,
      title: 'Ciberseguridad Esencial',
      description: 'Curso phishing',
      category: 'ciberseguridad',
      scorm_version: '1.2',
      manifest_identifier: 'org-cyber',
      launch_path: 'index.html',
      launch_parameters: null,
      storage_key: 'scorm-3',
      package_size_bytes: 12000,
      estimated_minutes: 20,
      is_mandatory: true,
      is_published: true,
      visibility: 'assigned',
      created_by_user_id: 1,
      created_by_name: 'Admin',
      created_by_email: 'admin@example.com',
      created_at: '2026-03-10T09:00:00.000Z',
      updated_at: '2026-03-10T09:00:00.000Z',
      assigned_user_ids: [2],
      learners_started: 0,
      learners_completed: 0
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/admin/courses') return jsonResponse(sampleAdminCourses)
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/courses/import' && init?.method === 'POST') return jsonResponse(importedCourse, 201)
      return jsonResponse({}, 404)
    })

    const AdminCoursesPage = (await import('../pages/admin/courses')).default
    render(<AdminCoursesPage />)

    expect(await screen.findByText('Igualdad en la empresa')).toBeInTheDocument()
    expect(screen.getByText('Compliance interno')).toBeInTheDocument()

    const fileInput = screen.getByLabelText(/Paquete SCORM/i)

    // Reject non-zip client-side without calling fetch
    const badFile = new File(['abc'], 'notes.txt', { type: 'text/plain' })
    fireEvent.change(fileInput, { target: { files: [badFile] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('.zip')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/courses/import', expect.anything())

    // Reject >100 MB client-side without calling fetch
    const hugeFile = new File(['pk'], 'huge.zip', { type: 'application/zip' })
    Object.defineProperty(hugeFile, 'size', { value: 105 * 1024 * 1024 })
    fireEvent.change(fileInput, { target: { files: [hugeFile] } })
    expect(await screen.findByRole('alert')).toHaveTextContent('100 MB')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/courses/import', expect.anything())

    // Valid zip + metadata + assigned user
    const validZip = new File(['PK-demo'], 'cyber.zip', { type: 'application/zip' })
    fireEvent.change(fileInput, { target: { files: [validZip] } })
    fireEvent.change(screen.getByLabelText('Título (opcional)'), { target: { value: 'Ciberseguridad Esencial' } })
    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: 'ciberseguridad' } })
    fireEvent.change(screen.getByLabelText('Visibilidad / Asignación'), { target: { value: 'assigned' } })

    const anaCheckbox = await screen.findByLabelText(/Ana García/i)
    fireEvent.click(anaCheckbox)
    fireEvent.click(screen.getByLabelText('Curso obligatorio'))
    fireEvent.click(screen.getByRole('button', { name: 'Importar curso SCORM' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/courses/import', expect.objectContaining({ method: 'POST' }))
    })
    expect(await screen.findByText('Ciberseguridad Esencial')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('importado correctamente')
  })

  it('filters, edits via PATCH and deletes courses after confirmation', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    const updatedCourse = {
      ...sampleAdminCourses[0],
      title: 'Igualdad Corporativa v2',
      is_mandatory: false
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/admin/courses') return jsonResponse(sampleAdminCourses)
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/courses/1' && init?.method === 'PATCH') return jsonResponse(updatedCourse)
      if (url === '/api/courses/2' && init?.method === 'DELETE') return { ok: true, status: 204, json: vi.fn() } as any
      return jsonResponse({}, 404)
    })

    const AdminCoursesPage = (await import('../pages/admin/courses')).default
    render(<AdminCoursesPage />)

    expect(await screen.findByText('Igualdad en la empresa')).toBeInTheDocument()
    expect(screen.getByText('Compliance interno')).toBeInTheDocument()

    // Filter to drafts
    fireEvent.change(screen.getByLabelText('Filtrar cursos por publicación'), { target: { value: 'draft' } })
    expect(screen.queryByText('Igualdad en la empresa')).not.toBeInTheDocument()
    expect(screen.getByText('Compliance interno')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Filtrar cursos por publicación'), { target: { value: 'all' } })
    expect(screen.getByText('Igualdad en la empresa')).toBeInTheDocument()

    // Edit first course
    const editButtons = screen.getAllByRole('button', { name: 'Editar' })
    fireEvent.click(editButtons[0])
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'Igualdad Corporativa v2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/courses/1',
        expect.objectContaining({ method: 'PATCH' })
      )
    })
    expect(await screen.findByText('Igualdad Corporativa v2')).toBeInTheDocument()

    // Delete second course
    const deleteButtons = screen.getAllByRole('button', { name: 'Eliminar' })
    fireEvent.click(deleteButtons[1])

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/courses/2', { method: 'DELETE' })
    })
    await waitFor(() => {
      expect(screen.queryByText('Compliance interno')).not.toBeInTheDocument()
    })
  })

  it('supports selecting Otros (personalizada) and filling a custom category on import and edit', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })

    const customCourse = {
      ...sampleAdminCourses[0],
      id: 9,
      title: 'Curso ESG',
      category: 'Sostenibilidad ESG'
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/admin/courses') return jsonResponse([])
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/courses/import' && init?.method === 'POST') return jsonResponse(customCourse, 201)
      if (url === '/api/courses/9' && init?.method === 'PATCH') {
        return jsonResponse({ ...customCourse, category: 'Idiomas' })
      }
      return jsonResponse({}, 404)
    })

    const AdminCoursesPage = (await import('../pages/admin/courses')).default
    render(<AdminCoursesPage />)

    const fileInput = await screen.findByLabelText(/Paquete SCORM/i)
    const validZip = new File(['PK-demo'], 'esg.zip', { type: 'application/zip' })
    fireEvent.change(fileInput, { target: { files: [validZip] } })

    fireEvent.change(screen.getByLabelText('Categoría'), { target: { value: '__other__' } })
    const customInput = screen.getByLabelText('Categoría personalizada')

    // Missing custom category text fails client-side before fetch
    fireEvent.click(screen.getByRole('button', { name: 'Importar curso SCORM' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('categoría personalizada')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/courses/import', expect.anything())

    fireEvent.change(customInput, { target: { value: 'Sostenibilidad ESG' } })
    fireEvent.click(screen.getByRole('button', { name: 'Importar curso SCORM' }))

    expect(await screen.findByText('Curso ESG')).toBeInTheDocument()
    expect(screen.getAllByText('Sostenibilidad ESG').length).toBeGreaterThanOrEqual(1)

    // Edit pre-fills Otros + Sostenibilidad ESG cleanly
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
    const customEditInputs = screen.getAllByLabelText('Categoría personalizada')
    expect(customEditInputs[customEditInputs.length - 1]).toHaveValue('Sostenibilidad ESG')
    fireEvent.change(customEditInputs[customEditInputs.length - 1], { target: { value: 'Idiomas' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/courses/9',
        expect.objectContaining({
          method: 'PATCH',
          body: expect.stringContaining('"category":"Idiomas"')
        })
      )
    })
  })

  it('displays assigned_groups count, group links, and edit notice for group-assigned restricted courses', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })

    const groupAssignedCourse = {
      ...sampleAdminCourses[1],
      id: 15,
      title: 'Ciberseguridad Cloud',
      assigned_user_ids: [],
      assigned_groups: [{ id: 1, name: 'Grupo AWS', member_count: 4 }]
    }

    const usersWithGroup = [
      sampleUsers[0],
      {
        ...sampleUsers[1],
        groups: [{ id: 1, name: 'Grupo AWS', scope: 'admin', membership: 'member' }]
      },
      {
        ...sampleUsers[1],
        id: 3,
        email: 'luis@example.com',
        name: 'Luis Libre',
        groups: []
      }
    ]

    vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/admin/courses') return jsonResponse([groupAssignedCourse])
      if (url === '/api/users') return jsonResponse(usersWithGroup)
      return jsonResponse({}, 404)
    })

    const AdminCoursesPage = (await import('../pages/admin/courses')).default
    render(<AdminCoursesPage />)

    expect(await screen.findByText('Ciberseguridad Cloud')).toBeInTheDocument()
    expect(screen.getByText('Asignado (1 grupo)')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Grupo AWS (4)' })).toHaveAttribute('href', '/admin/groups?group=1')

    fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
    expect(screen.getByText(/Además de los usuarios individuales seleccionados abajo, tienen acceso por grupo:/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Gestionar en Grupos' })).toHaveAttribute('href', '/admin/groups')
    expect(screen.getByText('0 directos · 1 por grupo')).toBeInTheDocument()
    expect(screen.getByText('Heredado: Grupo AWS')).toBeInTheDocument()

    // Inherited-only user is visually checked and locked to prevent duplicate direct grants
    const anaCheckbox = screen.getByLabelText(/Ana García/i) as HTMLInputElement
    const luisCheckbox = screen.getByLabelText(/Luis Libre/i) as HTMLInputElement
    expect(anaCheckbox.checked).toBe(true)
    expect(anaCheckbox.disabled).toBe(true)

    // "Seleccionar visibles" selects Admin + Luis Libre without adding Ana to direct assignments
    fireEvent.click(screen.getByRole('button', { name: 'Seleccionar visibles' }))
    expect(luisCheckbox.checked).toBe(true)
    expect(screen.getByText('2 directos · 1 por grupo')).toBeInTheDocument()

    // A user with BOTH a pre-existing direct grant and group inheritance stays editable to clean up
    cleanup()
    vi.resetModules()
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })
    vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/admin/courses') {
        return jsonResponse([{ ...groupAssignedCourse, assigned_user_ids: [2] }])
      }
      if (url === '/api/users') return jsonResponse(usersWithGroup)
      return jsonResponse({}, 404)
    })

    const AdminCoursesPageOverlap = (await import('../pages/admin/courses')).default
    render(<AdminCoursesPageOverlap />)
    expect(await screen.findByText('Ciberseguridad Cloud')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
    expect(screen.getByText('También directo (puedes desmarcar)')).toBeInTheDocument()
    const overlapAnaCheckbox = screen.getByLabelText(/Ana García/i) as HTMLInputElement
    expect(overlapAnaCheckbox.checked).toBe(true)
    expect(overlapAnaCheckbox.disabled).toBe(false)

    // Unchecking removes the redundant direct grant and locks it back as inherited-only
    fireEvent.click(overlapAnaCheckbox)
    expect(screen.getByText('0 directos · 1 por grupo')).toBeInTheDocument()
    expect(overlapAnaCheckbox.checked).toBe(true)
    expect(overlapAnaCheckbox.disabled).toBe(true)
    expect(screen.queryByText('También directo (puedes desmarcar)')).not.toBeInTheDocument()
  })

  it('edits global and per-user SCORM access windows and renders badges', async () => {
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })
    const timedCourse = {
      ...sampleAdminCourses[1],
      is_published: true,
      starts_at: '2099-01-01T00:00:00.000Z',
      expires_at: '2099-03-31T23:59:59.999Z',
      assigned_user_ids: [2],
      assigned_user_access: [
        { user_id: 2, starts_at: '2099-01-10T00:00:00.000Z', expires_at: '2099-04-30T23:59:59.999Z', status: 'scheduled' }
      ]
    }
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/admin/courses') return jsonResponse([timedCourse])
      if (url === '/api/users') return jsonResponse(sampleUsers)
      if (url === '/api/courses/2' && init?.method === 'PATCH') return jsonResponse(timedCourse)
      return jsonResponse({}, 404)
    })

    const AdminCoursesPage = (await import('../pages/admin/courses')).default
    render(<AdminCoursesPage />)

    expect(await screen.findByText('Programado · 01/01/2099 – 31/03/2099')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Editar' }))
    fireEvent.click(screen.getByRole('button', { name: 'Vigencia usuario #2' }))
    fireEvent.change(screen.getByLabelText('Hasta', { selector: '#edit-assign-2-win-2-expires-at' }), {
      target: { value: '2099-05-15' }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(([url, init]) => url === '/api/courses/2' && init?.method === 'PATCH')
      expect(patchCall).toBeTruthy()
      const body = JSON.parse(String(patchCall?.[1]?.body))
      expect(body.starts_at).toBe('2099-01-01')
      expect(body.expires_at).toBe('2099-03-31')
      expect(body.assigned_user_access).toEqual([
        { user_id: 2, starts_at: '2099-01-10', expires_at: '2099-05-15' }
      ])
    })
  })
})

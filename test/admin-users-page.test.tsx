import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
    json: vi.fn().mockResolvedValue(body)
  } as any
}

function setRouter(pathname: string, query: Record<string, unknown> = {}) {
  nextRouterMock.pathname = pathname
  nextRouterMock.asPath = pathname
  nextRouterMock.query = query
}

const adminUser = { id: 1, email: 'admin@example.com', role: 'admin' as const }
const mentorUser = { id: 10, email: 'mentor@example.com', role: 'mentor' as const, managed_roadmap_ids: [1] }

describe('admin users page', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    setRouter('/admin/users')
    mockAuth()
  })

  it('does not fetch when the users/roadmaps GET requests fail, leaving the lists empty', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ error: 'nope' }, 500))
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    expect(await screen.findByText('Cuentas existentes')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reactivar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument()
  })

  it('hides the creation form until "Crear usuario" is clicked and shows an error when creation fails', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'POST') return jsonResponse({ error: 'email already exists' }, 409)
      return jsonResponse([])
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    expect(await screen.findByText('Cuentas existentes')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('email@empresa.com')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }))
    expect(screen.getByPlaceholderText('email@empresa.com')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'dup@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña de al menos 12 caracteres'), { target: { value: 'valid-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }))

    expect(await screen.findByText('email already exists')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
    expect(screen.queryByPlaceholderText('email@empresa.com')).not.toBeInTheDocument()
  })

  it('creates a mentor user when mentor role is selected', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (_url: any, init: any) => {
      if (init?.method === 'POST') return jsonResponse({ id: 2, email: 'mentor@example.com', role: 'mentor' }, 201)
      return jsonResponse([])
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    await screen.findByText('Cuentas existentes')
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }))
    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'mentor@example.com' } })
    fireEvent.change(screen.getByLabelText('Rol del nuevo usuario'), { target: { value: 'mentor' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña de al menos 12 caracteres'), { target: { value: 'valid-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'mentor@example.com', name: '', role: 'mentor', password: 'valid-password-123' })
      }))
    })
  })

  it('collapses user cards by default, expands on click, disables self-deactivation/self-role change and toggles others off', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 1,
        email: 'admin@example.com',
        name: 'Admin',
        role: 'admin',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 2,
        email: 'user@example.com',
        name: 'User Two',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ ok: true })
      if (url === '/api/roadmaps') return jsonResponse([])
      return jsonResponse(users)
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    expect(await screen.findByText('admin@example.com')).toBeInTheDocument()
    expect(screen.getByText('User Two')).toBeInTheDocument()
    expect(screen.getAllByText('activo')).toHaveLength(2)

    // Details are hidden while collapsed
    expect(screen.queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument()
    expect(screen.queryByText('Acceso a roadmaps')).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Nueva contraseña')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('admin@example.com'))
    fireEvent.click(screen.getByText('user@example.com'))

    const deactivateButtons = screen.getAllByRole('button', { name: 'Desactivar' })
    expect(deactivateButtons).toHaveLength(2)
    // The current admin's own row (active) must be disabled.
    expect(deactivateButtons[0]).toBeDisabled()
    expect(deactivateButtons[1]).not.toBeDisabled()
    expect(screen.getByLabelText('Rol de admin@example.com')).toBeDisabled()
    expect(screen.getByLabelText('Rol de user@example.com')).not.toBeDisabled()

    fireEvent.click(deactivateButtons[1])
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"set_active"')
      }))
    })

    fireEvent.change(screen.getByLabelText('Rol de user@example.com'), { target: { value: 'mentor' } })
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ action: 'set_role', role: 'mentor' })
      }))
    })

    // Clicking header again collapses the card
    fireEvent.click(screen.getByText('user@example.com'))
    expect(screen.getAllByRole('button', { name: 'Desactivar' })).toHaveLength(1)
  })

  it('does not render admin roadmap-access notice or view-all toggle for students', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 1,
        email: 'admin@example.com',
        name: 'Admin',
        role: 'admin',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 2,
        email: 'user@example.com',
        name: null,
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      if (url === '/api/roadmaps') return jsonResponse([{ id: 1, title: 'AWS Roadmap' }])
      return jsonResponse(users)
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('admin@example.com'))
    fireEvent.click(screen.getByText('user@example.com'))

    expect(await screen.findByRole('button', { name: /Acceso a roadmaps/i })).toBeInTheDocument()
    expect(screen.queryByText('Las cuentas admin pueden ver y gestionar todos los roadmaps.')).not.toBeInTheDocument()
    expect(screen.queryByText('Puede ver todos los roadmaps')).not.toBeInTheDocument()

    // Student roadmap access starts collapsed
    const studentAccessToggle = screen.getByRole('button', { name: /Acceso a roadmaps/i })
    expect(studentAccessToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('AWS Roadmap')).not.toBeInTheDocument()

    fireEvent.click(studentAccessToggle)
    expect(studentAccessToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByLabelText('AWS Roadmap')).toBeInTheDocument()

    fireEvent.click(studentAccessToggle)
    expect(studentAccessToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('AWS Roadmap')).not.toBeInTheDocument()
  })

  it('shows "no roadmaps available" when a student has no roadmaps in the catalog', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 2,
        email: 'user@example.com',
        name: 'User Two',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      if (url === '/api/roadmaps') return jsonResponse([])
      return jsonResponse(users)
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('user@example.com'))
    fireEvent.click(screen.getByRole('button', { name: /Acceso a roadmaps/i }))
    expect(await screen.findByText('No hay roadmaps disponibles.')).toBeInTheDocument()
  })

  it('assigns managed roadmaps and students to a mentor account', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 2,
        email: 'mentor@example.com',
        name: 'Mentor AWS',
        role: 'mentor',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [1],
        managed_student_ids: [3],
        created_at: '2026-05-30'
      },
      {
        id: 3,
        email: 'ana@example.com',
        name: 'Ana García',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [1],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 4,
        email: 'luis@example.com',
        name: 'Luis Pérez',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [
      { id: 1, title: 'AWS Roadmap' },
      { id: 2, title: 'Kubernetes Roadmap' }
    ]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ ok: true })
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('mentor@example.com'))
    const managedRoadmapsToggle = screen.getByRole('button', { name: /Roadmaps gestionados/i })
    const managedStudentsToggle = screen.getByRole('button', { name: /Alumnos a cargo/i })
    expect(managedRoadmapsToggle).toHaveAttribute('aria-expanded', 'false')
    expect(managedStudentsToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByLabelText('AWS Roadmap')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Ana García (ana@example.com)')).not.toBeInTheDocument()

    fireEvent.click(managedRoadmapsToggle)
    expect(screen.getByLabelText('AWS Roadmap')).toBeChecked()
    fireEvent.click(screen.getByLabelText('Kubernetes Roadmap'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ action: 'set_mentor_roadmaps', roadmap_ids: [1, 2] })
      }))
    })

    fireEvent.click(managedStudentsToggle)
    expect(screen.getByLabelText('Ana García (ana@example.com)')).toBeChecked()
    fireEvent.click(screen.getByLabelText('Luis Pérez (luis@example.com)'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ action: 'set_mentor_students', student_ids: [3, 4] })
      }))
    })
  })

  it('toggles a roadmap checkbox off, removing it from the access list', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 2,
        email: 'user@example.com',
        name: 'User Two',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [1],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [{ id: 1, title: 'AWS Roadmap' }]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ ok: true })
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('user@example.com'))
    fireEvent.click(screen.getByRole('button', { name: /Acceso a roadmaps/i }))
    const checkbox = await screen.findByLabelText('AWS Roadmap')
    expect(checkbox).toBeChecked()
    fireEvent.click(checkbox)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ action: 'set_roadmap_access', can_view_all_roadmaps: false, roadmap_access: [] })
      }))
    })
  })

  it('shows an action error and does not block the UI when set_active fails', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 2,
        email: 'user@example.com',
        name: 'User Two',
        role: 'user',
        is_active: 0,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ error: 'No se pudo actualizar el usuario.' }, 400)
      if (url === '/api/roadmaps') return jsonResponse([])
      return jsonResponse(users)
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('user@example.com'))
    fireEvent.click(await screen.findByRole('button', { name: 'Reactivar' }))
    expect(await screen.findByText('No se pudo actualizar el usuario.')).toBeInTheDocument()
  })

  it('shows an action error when the roadmap access update fails', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 2,
        email: 'user@example.com',
        name: 'User Two',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ error: 'No se pudo actualizar el acceso.' }, 400)
      if (url === '/api/roadmaps') return jsonResponse([{ id: 1, title: 'AWS Roadmap' }])
      return jsonResponse(users)
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('user@example.com'))
    fireEvent.click(screen.getByRole('button', { name: /Acceso a roadmaps/i }))
    fireEvent.click(await screen.findByLabelText('AWS Roadmap'))
    expect(await screen.findByText('No se pudo actualizar el acceso.')).toBeInTheDocument()
  })

  it('shows an action error when resetting a password fails', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 2,
        email: 'user@example.com',
        name: 'User Two',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ error: 'password too weak' }, 400)
      if (url === '/api/roadmaps') return jsonResponse([])
      return jsonResponse(users)
    })
    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('user@example.com'))
    const passwordInput = await screen.findByPlaceholderText('Nueva contraseña')
    fireEvent.change(passwordInput, { target: { value: 'short-pass-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Resetear' }))

    expect(await screen.findByText('password too weak')).toBeInTheDocument()
  })

  it('filters users by search query, role and active status and clears filters', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 1,
        email: 'admin.demo@plexus.es',
        name: 'Admin Demo',
        role: 'admin',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 2,
        email: 'elena.martinez@plexus.es',
        name: 'Elena Martínez',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [1],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 3,
        email: 'carlos.lopez@plexus.es',
        name: 'Carlos López',
        role: 'mentor',
        is_active: 0,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [1],
        managed_student_ids: [2],
        created_at: '2026-05-30'
      }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      if (url === '/api/roadmaps') return jsonResponse([{ id: 1, title: 'AWS' }])
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    expect(await screen.findByText('admin.demo@plexus.es')).toBeInTheDocument()
    expect(screen.getByText('3 cuentas')).toBeInTheDocument()

    // Accent/case-insensitive search
    fireEvent.change(screen.getByLabelText('Buscar usuarios'), { target: { value: 'martinez' } })
    expect(screen.getByText('elena.martinez@plexus.es')).toBeInTheDocument()
    expect(screen.queryByText('admin.demo@plexus.es')).not.toBeInTheDocument()
    expect(screen.queryByText('carlos.lopez@plexus.es')).not.toBeInTheDocument()
    expect(screen.getByText('Mostrando 1 de 3 cuentas')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByText('admin.demo@plexus.es')).toBeInTheDocument()
    expect(screen.getByText('carlos.lopez@plexus.es')).toBeInTheDocument()

    // Role filter -> mentor
    fireEvent.change(screen.getByLabelText('Filtrar por rol'), { target: { value: 'mentor' } })
    expect(screen.getByText('carlos.lopez@plexus.es')).toBeInTheDocument()
    expect(screen.queryByText('admin.demo@plexus.es')).not.toBeInTheDocument()
    expect(screen.queryByText('elena.martinez@plexus.es')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))

    // Status filter -> inactive
    fireEvent.change(screen.getByLabelText('Filtrar por estado'), { target: { value: 'inactive' } })
    expect(screen.getByText('carlos.lopez@plexus.es')).toBeInTheDocument()
    expect(screen.queryByText('admin.demo@plexus.es')).not.toBeInTheDocument()
    expect(screen.queryByText('elena.martinez@plexus.es')).not.toBeInTheDocument()

    // Combine incompatible filters -> empty state
    fireEvent.change(screen.getByLabelText('Filtrar por rol'), { target: { value: 'admin' } })
    expect(screen.getByText('No hay usuarios que coincidan con los filtros actuales.')).toBeInTheDocument()
    expect(screen.getByText('Mostrando 0 de 3 cuentas')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByText('admin.demo@plexus.es')).toBeInTheDocument()
    expect(screen.getByText('elena.martinez@plexus.es')).toBeInTheDocument()
    expect(screen.getByText('carlos.lopez@plexus.es')).toBeInTheDocument()
    expect(screen.getByText('3 cuentas')).toBeInTheDocument()
  })

  it('filters roadmaps by search query when assigning restricted roadmap access', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 2,
        email: 'user@example.com',
        name: 'User Two',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [1],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [
      { id: 1, title: 'Roadmap AWS para cantera junior DevOps' },
      { id: 2, title: 'Roadmap IA para SRE/DevOps' },
      { id: 3, title: 'Roadmap desde 0 a DevOps Junior' }
    ]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ ok: true })
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('user@example.com'))
    expect(screen.getByText('1 asignado')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Acceso a roadmaps/i }))

    const searchInput = screen.getByLabelText('Buscar roadmaps para user@example.com')
    fireEvent.change(searchInput, { target: { value: 'ia' } })

    expect(screen.getByLabelText('Roadmap IA para SRE/DevOps')).toBeInTheDocument()
    expect(screen.queryByLabelText('Roadmap AWS para cantera junior DevOps')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Roadmap desde 0 a DevOps Junior')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Roadmap IA para SRE/DevOps'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          action: 'set_roadmap_access',
          can_view_all_roadmaps: false,
          roadmap_access: [
            { roadmap_id: 1, starts_at: null, expires_at: null },
            { roadmap_id: 2, starts_at: null, expires_at: null }
          ]
        })
      }))
    })

    fireEvent.change(searchInput, { target: { value: 'inexistente' } })
    expect(screen.getByText('No hay roadmaps que coincidan con la búsqueda.')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
    expect(screen.getByLabelText('Roadmap AWS para cantera junior DevOps')).toBeInTheDocument()
    expect(screen.getByLabelText('Roadmap IA para SRE/DevOps')).toBeInTheDocument()
    expect(screen.getByLabelText('Roadmap desde 0 a DevOps Junior')).toBeInTheDocument()
  })

  it('lets mentors enroll their assigned students only in managed roadmaps without admin controls', async () => {
    mockAuth({ user: mentorUser, isMentor: true, managedRoadmapIds: [1] })
    const users = [
      {
        id: 2,
        email: 'ana@example.com',
        name: 'Ana García',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [
      { id: 1, title: 'Roadmap AWS' },
      { id: 2, title: 'Roadmap IA' }
    ]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ ...users[0], roadmap_access_ids: [1] })
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    expect(await screen.findByText('ana@example.com')).toBeInTheDocument()
    expect(screen.getByText('Mentor')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Mis alumnos' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Alumnos a cargo' })).toBeInTheDocument()

    // Admin-only UI must stay hidden for mentors
    expect(screen.queryByRole('button', { name: 'Crear usuario' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Filtrar por rol')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('ana@example.com'))
    expect(screen.queryByLabelText('Rol de ana@example.com')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Desactivar' })).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText('Nueva contraseña')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Acceso a roadmaps/i }))
    expect(screen.getByLabelText('Roadmap AWS')).toBeInTheDocument()
    expect(screen.queryByLabelText('Roadmap IA')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Roadmap AWS'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          action: 'set_roadmap_access',
          can_view_all_roadmaps: false,
          roadmap_access: [{ roadmap_id: 1, starts_at: null, expires_at: null }]
        })
      }))
    })
  })

  it('lets mentors filter assigned students by managed roadmap, unassigned state, and clear filters', async () => {
    mockAuth({ user: mentorUser, isMentor: true, managedRoadmapIds: [1, 2] })
    const users = [
      {
        id: 2,
        email: 'ana@example.com',
        name: 'Ana García',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [1],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 3,
        email: 'luis@example.com',
        name: 'Luis Pérez',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [2],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 4,
        email: 'elena@example.com',
        name: 'Elena Ruiz',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [
      { id: 1, title: 'Roadmap AWS' },
      { id: 2, title: 'Roadmap DevOps' },
      { id: 3, title: 'Roadmap Privado Admin' }
    ]
    vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    expect(await screen.findByText('ana@example.com')).toBeInTheDocument()
    const roadmapSelect = screen.getByLabelText('Filtrar por roadmap')
    expect(screen.getByRole('option', { name: 'Roadmap AWS' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Roadmap DevOps' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Roadmap Privado Admin' })).not.toBeInTheDocument()

    // Filter by Roadmap AWS -> only Ana
    fireEvent.change(roadmapSelect, { target: { value: '1' } })
    expect(screen.getByText('ana@example.com')).toBeInTheDocument()
    expect(screen.queryByText('luis@example.com')).not.toBeInTheDocument()
    expect(screen.queryByText('elena@example.com')).not.toBeInTheDocument()
    expect(screen.getByText('Mostrando 1 de 3 cuentas')).toBeInTheDocument()

    // Filter by "Sin roadmaps asignados" -> only Elena
    fireEvent.change(roadmapSelect, { target: { value: 'none' } })
    expect(screen.getByText('elena@example.com')).toBeInTheDocument()
    expect(screen.queryByText('ana@example.com')).not.toBeInTheDocument()
    expect(screen.queryByText('luis@example.com')).not.toBeInTheDocument()

    // Clear filters restores all 3
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }))
    expect(screen.getByText('ana@example.com')).toBeInTheDocument()
    expect(screen.getByText('luis@example.com')).toBeInTheDocument()
    expect(screen.getByText('elena@example.com')).toBeInTheDocument()
    expect(screen.getByText('3 cuentas')).toBeInTheDocument()
  })

  it('lets admins enroll mentors in non-managed roadmaps and assign peer mentors as students', async () => {
    mockAuth({ user: adminUser, isAdmin: true })
    const users = [
      {
        id: 1,
        email: 'admin@example.com',
        name: 'Admin',
        role: 'admin',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 2,
        email: 'mentor-aws@example.com',
        name: 'Mentor AWS',
        role: 'mentor',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [1],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 3,
        email: 'mentor-k8s@example.com',
        name: 'Mentor K8s',
        role: 'mentor',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [2],
        managed_student_ids: [],
        created_at: '2026-05-30'
      },
      {
        id: 4,
        email: 'ana@example.com',
        name: 'Ana García',
        role: 'user',
        is_active: 1,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [
      { id: 1, title: 'Roadmap AWS' },
      { id: 2, title: 'Roadmap Kubernetes' }
    ]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ ok: true })
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('mentor-aws@example.com'))

    const mentorEnrolledToggle = screen.getByRole('button', { name: /Roadmaps cursados como alumno/i })
    expect(mentorEnrolledToggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(mentorEnrolledToggle)

    // Excludes Roadmap AWS (already managed by mentor-aws), keeps Roadmap Kubernetes
    expect(screen.queryByLabelText('Roadmap AWS')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('Roadmap Kubernetes'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          action: 'set_roadmap_access',
          roadmap_access: [{ roadmap_id: 2, starts_at: null, expires_at: null }]
        })
      }))
    })

    // Collapse enrollment section, open "Alumnos a cargo": includes peer mentor (with hint) and user, excludes self and admin
    fireEvent.click(mentorEnrolledToggle)
    fireEvent.click(screen.getByRole('button', { name: /Alumnos a cargo/i }))
    expect(screen.queryByLabelText(/Mentor AWS/)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Admin/)).not.toBeInTheDocument()
    expect(screen.getByLabelText('Ana García (ana@example.com)')).toBeInTheDocument()

    const peerMentorCheckbox = screen.getByLabelText(/Mentor K8s \(mentor-k8s@example\.com\)/)
    expect(peerMentorCheckbox.closest('label')).toHaveTextContent('mentor')
    fireEvent.click(peerMentorCheckbox)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ action: 'set_mentor_students', student_ids: [3] })
      }))
    })
  })

  it('lets mentors manage roadmap enrollments for assigned peer mentors in Mis alumnos', async () => {
    mockAuth({ user: mentorUser, isMentor: true, managedRoadmapIds: [1, 2] })
    const users = [
      {
        id: 11,
        email: 'peer@example.com',
        name: 'Mentor Compañero',
        role: 'mentor',
        is_active: 1,
        can_view_all_roadmaps: 1,
        roadmap_access_ids: [],
        managed_roadmap_ids: [2],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [
      { id: 1, title: 'Roadmap AWS' },
      { id: 2, title: 'Roadmap Kubernetes' }
    ]
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      if (init?.method === 'PATCH') return jsonResponse({ ok: true })
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    fireEvent.click(await screen.findByText('peer@example.com'))
    expect(screen.queryByLabelText('Rol de peer@example.com')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Roadmaps cursados como alumno/i }))
    expect(screen.getByLabelText('Roadmap AWS')).toBeInTheDocument()
    expect(screen.queryByLabelText('Roadmap Kubernetes')).not.toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Roadmap AWS'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/11', expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({
          action: 'set_roadmap_access',
          roadmap_access: [{ roadmap_id: 1, starts_at: null, expires_at: null }]
        })
      }))
    })
  })
})

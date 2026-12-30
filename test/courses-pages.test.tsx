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

const sampleCourses = [
  {
    id: 1,
    title: 'Igualdad en la empresa',
    description: 'Formación anual obligatoria en igualdad.',
    category: 'igualdad',
    scorm_version: '1.2',
    manifest_identifier: 'org-igualdad',
    launch_path: 'content/index.html',
    launch_parameters: '?lang=es',
    storage_key: 'scorm-1',
    package_size_bytes: 2048,
    estimated_minutes: 30,
    is_mandatory: true,
    is_published: true,
    visibility: 'all',
    created_by_user_id: 1,
    created_by_name: 'Admin',
    created_by_email: 'admin@example.com',
    created_at: '2026-03-01T10:00:00.000Z',
    updated_at: '2026-03-01T10:00:00.000Z',
    progress: null
  },
  {
    id: 2,
    title: 'Ciberseguridad corporativa',
    description: 'Buenas prácticas frente a phishing y contraseñas.',
    category: 'ciberseguridad',
    scorm_version: '2004',
    manifest_identifier: 'org-cyber',
    launch_path: 'index.html',
    launch_parameters: null,
    storage_key: 'scorm-2',
    package_size_bytes: 4096,
    estimated_minutes: 45,
    is_mandatory: false,
    is_published: true,
    visibility: 'assigned',
    created_by_user_id: 1,
    created_by_name: 'Admin',
    created_by_email: 'admin@example.com',
    created_at: '2026-03-02T10:00:00.000Z',
    updated_at: '2026-03-02T10:00:00.000Z',
    progress: {
      id: 10,
      user_id: 2,
      course_id: 2,
      status: 'passed',
      completion_percent: 100,
      score_raw: 90,
      score_min: 0,
      score_max: 100,
      score_scaled: 0.9,
      lesson_location: 'end',
      suspend_data: null,
      cmi_data: {},
      total_time_seconds: 1200,
      started_at: '2026-03-03T10:00:00.000Z',
      completed_at: '2026-03-03T10:20:00.000Z',
      last_accessed_at: '2026-03-03T10:20:00.000Z',
      updated_at: '2026-03-03T10:20:00.000Z'
    }
  }
]

describe('/courses & /courses/[id] pages', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    delete (window as any).API
    delete (window as any).API_1484_11
  })

  it('redirects unauthenticated users from /courses without fetching', async () => {
    nextRouterMock.pathname = '/courses'
    nextRouterMock.asPath = '/courses'
    mockAuth(null)
    const fetchSpy = vi.spyOn(global, 'fetch')

    const CoursesCatalogPage = (await import('../pages/courses/index')).default
    render(<CoursesCatalogPage />)

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Fcourses')
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('lists and filters courses for authenticated users and shows admin link for admins', async () => {
    nextRouterMock.pathname = '/courses'
    nextRouterMock.asPath = '/courses'
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse(sampleCourses))

    const CoursesCatalogPage = (await import('../pages/courses/index')).default
    render(<CoursesCatalogPage />)

    expect(await screen.findByText('Igualdad en la empresa')).toBeInTheDocument()
    expect(screen.getByText('Ciberseguridad corporativa')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Gestionar cursos SCORM' })).toHaveAttribute('href', '/admin/courses')

    fireEvent.change(screen.getByLabelText('Filtrar por categoría'), { target: { value: 'igualdad' } })
    expect(screen.getByText('Igualdad en la empresa')).toBeInTheDocument()
    expect(screen.queryByText('Ciberseguridad corporativa')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }))
    expect(screen.getByText('Ciberseguridad corporativa')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Buscar cursos'), { target: { value: 'phishing' } })
    expect(screen.queryByText('Igualdad en la empresa')).not.toBeInTheDocument()
    expect(screen.getByText('Ciberseguridad corporativa')).toBeInTheDocument()
  })

  it('mounts SCORM 1.2 + 2004 runtime bridge before iframe and saves progress via API', async () => {
    nextRouterMock.pathname = '/courses/[id]'
    nextRouterMock.asPath = '/courses/1'
    nextRouterMock.isReady = true
    nextRouterMock.query = { id: '1' }
    mockAuth({ id: 2, email: 'ana@example.com', name: 'Ana García', role: 'user' })

    const updatedProgress = {
      id: 11,
      user_id: 2,
      course_id: 1,
      status: 'completed' as const,
      completion_percent: 100,
      score_raw: 100,
      score_min: 0,
      score_max: 100,
      score_scaled: 1,
      lesson_location: 'fin',
      suspend_data: 'done',
      cmi_data: { 'cmi.core.lesson_status': 'completed' },
      total_time_seconds: 95,
      started_at: '2026-03-10T10:00:00.000Z',
      completed_at: '2026-03-10T10:01:35.000Z',
      last_accessed_at: '2026-03-10T10:01:35.000Z',
      updated_at: '2026-03-10T10:01:35.000Z'
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') {
        return jsonResponse({ progress: updatedProgress })
      }
      return jsonResponse(sampleCourses[0])
    })

    const CoursePlayerPage = (await import('../pages/courses/[id]')).default
    const { unmount } = render(<CoursePlayerPage />)

    const iframe = (await screen.findByTitle('Igualdad en la empresa')) as HTMLIFrameElement
    expect(iframe.getAttribute('src')).toBe('/api/courses/1/content/content/index.html?lang=es')
    expect(window.API).toBeDefined()
    expect(window.API_1484_11).toBeDefined()

    expect(window.API!.LMSInitialize('')).toBe('true')
    expect(window.API!.LMSSetValue('cmi.core.lesson_status', 'completed')).toBe('true')
    expect(window.API!.LMSSetValue('cmi.core.score.raw', '100')).toBe('true')
    expect(window.API!.LMSCommit('')).toBe('true')

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/courses/1/progress',
        expect.objectContaining({ method: 'PUT' })
      )
    })
    expect(await screen.findByText('Progreso guardado')).toBeInTheDocument()
    expect(screen.getAllByText('Completado').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Completado 100/100 · Solo lectura')).toBeInTheDocument()
    expect(screen.getByText('100%')).toBeInTheDocument()
    // Iframe remains open during the active session so the learner can finish viewing the final slide
    expect(screen.getByTitle('Igualdad en la empresa')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Finalizar y ver resumen' })).toBeInTheDocument()

    // Terminating the SCORM session switches the active view to the locked summary card
    expect(window.API!.LMSFinish('')).toBe('true')
    expect(await screen.findByText('Curso completado con puntuación máxima (100/100)')).toBeInTheDocument()
    expect(screen.queryByTitle('Igualdad en la empresa')).not.toBeInTheDocument()

    unmount()
    expect(window.API).toBeUndefined()
    expect(window.API_1484_11).toBeUndefined()
  })

  it('locks ScormPlayer in read-only review mode when progress is 100/100', async () => {
    nextRouterMock.pathname = '/courses/[id]'
    nextRouterMock.asPath = '/courses/1'
    nextRouterMock.isReady = true
    nextRouterMock.query = { id: '1' }
    mockAuth({ id: 2, email: 'ana@example.com', name: 'Ana García', role: 'user' })

    const perfectCourse = {
      ...sampleCourses[0],
      progress: {
        id: 12,
        user_id: 2,
        course_id: 1,
        status: 'passed' as const,
        completion_percent: 100,
        score_raw: 100,
        score_min: 0,
        score_max: 100,
        score_scaled: 1,
        lesson_location: '3',
        suspend_data: 'locked',
        cmi_data: {},
        total_time_seconds: 180,
        started_at: '2026-03-10T10:00:00.000Z',
        completed_at: '2026-03-10T10:03:00.000Z',
        last_accessed_at: '2026-03-10T10:03:00.000Z',
        updated_at: '2026-03-10T10:03:00.000Z'
      }
    }

    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse(perfectCourse))

    const CoursePlayerPage = (await import('../pages/courses/[id]')).default
    render(<CoursePlayerPage />)

    expect(await screen.findByText('Completado 100/100 · Solo lectura')).toBeInTheDocument()
    expect(screen.getByText('Curso completado con puntuación máxima (100/100)')).toBeInTheDocument()
    expect(screen.queryByTitle('Igualdad en la empresa')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Guardar progreso' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Recargar visor' })).not.toBeInTheDocument()
    expect(window.API!.LMSInitialize('')).toBe('true')
    expect(window.API!.LMSSetValue('cmi.core.score.raw', '20')).toBe('false')
  })

  it('uses a single-viewport flex layout without double scroll and toggles course details', async () => {
    nextRouterMock.pathname = '/courses/[id]'
    nextRouterMock.asPath = '/courses/1'
    nextRouterMock.isReady = true
    nextRouterMock.query = { id: '1' }
    mockAuth({ id: 2, email: 'ana@example.com', name: 'Ana García', role: 'user' })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse(sampleCourses[0]))

    const CoursePlayerPage = (await import('../pages/courses/[id]')).default
    const { container } = render(<CoursePlayerPage />)

    const iframe = (await screen.findByTitle('Igualdad en la empresa')) as HTMLIFrameElement
    const rootShell = container.firstElementChild as HTMLElement
    expect(rootShell.className).toContain('h-dvh')
    expect(rootShell.className).toContain('overflow-hidden')

    const iframeWrapper = iframe.parentElement as HTMLElement
    expect(iframeWrapper.className).toContain('flex-1')
    expect(iframeWrapper.className).toContain('min-h-0')
    expect(iframeWrapper.className).not.toContain('h-[72vh]')
    expect(iframeWrapper.className).not.toContain('min-h-[540px]')

    expect(screen.queryByText('Formación anual obligatoria en igualdad.')).not.toBeInTheDocument()
    const detailsBtn = screen.getByRole('button', { name: 'Detalles' })
    fireEvent.click(detailsBtn)
    expect(screen.getByText('Formación anual obligatoria en igualdad.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Ocultar detalles' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('keeps history visible in /courses with disabled launch for expired/scheduled courses and shows 403 panel in /courses/[id]', async () => {
    mockAuth({ id: 2, email: 'ana@example.com', name: 'Ana García', role: 'user' })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse([
      {
        ...sampleCourses[1],
        access_status: 'expired',
        access_expires_at: '2026-05-15T23:59:59.999Z'
      },
      {
        ...sampleCourses[0],
        access_status: 'scheduled',
        access_starts_at: '2099-01-01T00:00:00.000Z'
      }
    ]))

    const CoursesCatalogPage = (await import('../pages/courses')).default
    render(<CoursesCatalogPage />)

    expect(await screen.findByText('Caducado · 15/05/2026')).toBeInTheDocument()
    expect(screen.getByText('Programado · desde 01/01/2099')).toBeInTheDocument()
    expect(screen.getByText('Puntuación: 90 / 100')).toBeInTheDocument()
    expect(screen.getByText('Acceso caducado')).toBeInTheDocument()
    expect(screen.getByText('No disponible aún')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Repasar curso' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Empezar curso' })).not.toBeInTheDocument()

    cleanup()
    vi.resetModules()
    nextRouterMock.pathname = '/courses/[id]'
    nextRouterMock.asPath = '/courses/2'
    nextRouterMock.isReady = true
    nextRouterMock.query = { id: '2' }
    mockAuth({ id: 2, email: 'ana@example.com', name: 'Ana García', role: 'user' })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      error: 'Tu acceso a este curso caducó el 15/05/2026. Tu progreso y puntuación se conservan en tu historial.'
    }, 403))

    const CoursePlayerPage = (await import('../pages/courses/[id]')).default
    render(<CoursePlayerPage />)

    expect(await screen.findByText('Acceso no disponible')).toBeInTheDocument()
    expect(screen.getByText(/Tu acceso a este curso caducó el 15\/05\/2026/i)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reintentar' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ir al catálogo de cursos' })).toHaveAttribute('href', '/courses')
  })

  it('handles 404, 500 with retry, 401 redirect, and admin/draft/window badges in /courses/[id]', async () => {
    nextRouterMock.pathname = '/courses/[id]'
    nextRouterMock.asPath = '/courses/99'
    nextRouterMock.isReady = true
    nextRouterMock.query = { id: '99' }
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })

    const fetchSpy = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ error: 'No encontrado' }, 404))

    const CoursePlayerPage = (await import('../pages/courses/[id]')).default
    render(<CoursePlayerPage />)
    expect(await screen.findByText('Curso no encontrado')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Administrar cursos' })).toHaveAttribute('href', '/admin/courses')

    cleanup()
    vi.resetModules()
    nextRouterMock.asPath = '/courses/1'
    nextRouterMock.query = { id: '1' }
    mockAuth({ id: 1, email: 'admin@example.com', name: 'Admin', role: 'admin' })
    fetchSpy.mockReset()
      .mockResolvedValueOnce(jsonResponse({ error: 'Fallo temporal' }, 500))
      .mockResolvedValueOnce(jsonResponse({
        ...sampleCourses[0],
        is_published: false,
        access_status: 'active',
        access_expires_at: '2099-12-31T23:59:59.999Z'
      }))

    const CoursePlayerPageRetry = (await import('../pages/courses/[id]')).default
    render(<CoursePlayerPageRetry />)
    expect(await screen.findByText('Fallo temporal')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('Borrador')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Administrar' })).toHaveAttribute('href', '/admin/courses')

    cleanup()
    vi.resetModules()
    nextRouterMock.push.mockClear()
    nextRouterMock.asPath = '/courses/1'
    nextRouterMock.query = { id: '1' }
    mockAuth({ id: 2, email: 'ana@example.com', name: 'Ana', role: 'user' })
    fetchSpy.mockReset().mockResolvedValueOnce(jsonResponse({}, 401))

    const CoursePlayerPageUnauth = (await import('../pages/courses/[id]')).default
    render(<CoursePlayerPageUnauth />)
    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Fcourses%2F1')
    })
  })
})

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

function setRouter(pathname: string, query: Record<string, unknown> = {}) {
  nextRouterMock.pathname = pathname
  nextRouterMock.asPath = pathname
  nextRouterMock.query = query
}

const adminUser = { id: 1, email: 'admin@example.com', role: 'admin' as const }

describe('Next pages', () => {
  beforeEach(() => {
    cleanup()
    vi.resetModules()
    setRouter('/')
    mockAuth()
  })

  it('renders the app wrapper and hides roadmap navigation for anonymous visitors on home', async () => {
    const App = (await import('../pages/_app')).default
    const HomePage = (await import('../pages/index')).default

    function DemoPage({ label }: { label: string }) {
      return <div>{label}</div>
    }

    render(<App Component={DemoPage as any} pageProps={{ label: 'inside app' }} /> as any)
    expect(screen.getByText('inside app')).toBeInTheDocument()

    render(<HomePage />)
    expect(screen.getByRole('heading', { name: /itinerarios formativos internos/i })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /iniciar sesión/i })).toHaveAttribute('href', '/login')
    expect(screen.queryByRole('link', { name: /explorar roadmaps/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Roadmaps' })).not.toBeInTheDocument()
    expect(screen.getByText('AWS')).toBeInTheDocument()
    expect(screen.getByText('DevOps')).toBeInTheDocument()
    expect(screen.getByText('SRE')).toBeInTheDocument()
    expect(screen.getByText('Acceso privado')).toBeInTheDocument()
    expect(screen.queryByText('Libre')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Ver roadmaps de/i })).not.toBeInTheDocument()
    expect(screen.getByText('Control de acceso por rol')).toBeInTheDocument()
  })

  it('links main tracks on the home page directly to catalog searches for authenticated users', async () => {
    setRouter('/')
    mockAuth({ user: { id: 2, email: 'user@example.com', role: 'user' } })
    const fetchMock = vi.spyOn(global, 'fetch')

    const HomePage = (await import('../pages/index')).default
    render(<HomePage />)

    expect(screen.getByRole('link', { name: /explorar roadmaps/i })).toHaveAttribute('href', '/roadmaps')
    expect(screen.getByRole('link', { name: 'Cursos de formación' })).toHaveAttribute('href', '/courses')
    fireEvent.click(screen.getByRole('button', { name: 'Formación ▼' }))
    expect(screen.getByRole('link', { name: 'Roadmaps' })).toHaveAttribute('href', '/roadmaps')
    expect(screen.getAllByRole('link', { name: 'Cursos de formación' })[0]).toHaveAttribute('href', '/courses')
    expect(screen.getByRole('link', { name: /Ver roadmaps de AWS/i })).toHaveAttribute('href', '/roadmaps?topic=aws')
    expect(screen.getByRole('link', { name: /Ver roadmaps de DevOps/i })).toHaveAttribute('href', '/roadmaps?topic=devops')
    expect(screen.getByRole('link', { name: /Ver roadmaps de SRE/i })).toHaveAttribute('href', '/roadmaps?topic=sre')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('loads roadmaps, redirects protected reads and lets admins create routes', async () => {
    setRouter('/roadmaps')
    mockAuth({ user: adminUser, isAdmin: true })

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (init?.method === 'POST') return jsonResponse({ id: 2, title: 'DevOps' }, 201)
      return jsonResponse([{ id: 1, title: 'AWS Roadmap', description: 'Cloud path', module_count: 11 }])
    })

    const RoadmapsPage = (await import('../pages/roadmaps/index')).default
    render(<RoadmapsPage />)

    expect(await screen.findByText('AWS Roadmap')).toBeInTheDocument()
    expect(screen.getByText('Crear nuevo roadmap')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('Título del roadmap'), { target: { value: 'DevOps' } })
    fireEvent.change(screen.getByPlaceholderText('Descripción (opcional)'), { target: { value: 'Delivery path' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear roadmap' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/roadmaps', expect.objectContaining({ method: 'POST' }))
    })

    cleanup()
    vi.resetModules()
    setRouter('/roadmaps')
    mockAuth()
    const anonFetchMock = vi.spyOn(global, 'fetch')
    anonFetchMock.mockClear()

    const ProtectedRoadmapsPage = (await import('../pages/roadmaps/index')).default
    render(<ProtectedRoadmapsPage />)

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Froadmaps')
    })
    expect(anonFetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('searchbox', { name: 'Buscar roadmaps' })).not.toBeInTheDocument()
  })

  it('renders roadmap details and reloads after adding an admin module', async () => {
    setRouter('/roadmaps/7', { id: '7' })
    mockAuth({ user: adminUser, isAdmin: true })

    const roadmap = {
      id: 7,
      title: 'AWS Roadmap',
      duration: '6 meses (5-8 h/semana)',
      description: 'Cloud path',
      objectives: '["Launch AWS"]',
      methodology: ['Practicar con evidencias'],
      evaluation_weights: '{"Quiz":"20%","Laboratorio":"80%"}',
      progress: {
        completed_lessons_count: 1,
        total_lessons: 3,
        total_modules: 2,
        time_spent_seconds: 3900,
        progress_percentage: 33,
        status: 'in_progress',
        next_href: '/modules/10',
        next_step_label: 'Continuar con Instance review'
      },
      modules: [
        {
          id: 10,
          position: 1,
          title: 'EC2',
          duration: '1 o 2 semanas',
          objective: 'Deploy compute',
          has_evidence: true,
          evidence_review_status: 'aprobado',
          contents: '["AMI","Security groups"]',
          importance: 'Base operativa',
          official_resources: '[{"label":"Amazon EC2","url":"https://aws.amazon.com/ec2/"}]',
          support_videos: '["Curso AWS"]',
          practical_activity: '["Crear instancia"]',
          deliverable_evidence: '["Captura"]',
          evaluation: 'Revisión práctica',
          progress: {
            total_lessons: 2,
            completed_lessons_count: 1,
            progress_percentage: 50,
            status: 'in_progress',
            next_lesson_title: 'Instance review'
          }
        },
        {
          id: 11,
          position: 2,
          title: 'IAM',
          duration: '1 semana',
          objective: 'Gestionar accesos',
          progress: {
            total_lessons: 1,
            completed_lessons_count: 0,
            progress_percentage: 0,
            status: 'not_started',
            next_lesson_title: 'Policies'
          }
        }
      ]
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/modules' && init?.method === 'POST') return jsonResponse({ id: 99, title: 'S3' }, 201)
      return jsonResponse(roadmap)
    })

    const RoadmapDetailPage = (await import('../pages/roadmaps/[id]')).default
    render(<RoadmapDetailPage />)

    expect(await screen.findByRole('heading', { name: 'AWS Roadmap' })).toBeInTheDocument()
    expect(screen.getByText('6 meses (5-8 h/semana)')).toBeInTheDocument()
    expect(screen.queryByText('Launch AWS')).not.toBeInTheDocument()

    const guideToggle = screen.getByRole('button', { name: /Información del itinerario/i })
    expect(guideToggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(guideToggle)
    expect(guideToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Launch AWS')).toBeInTheDocument()

    expect(screen.getByText('Tu progreso en este roadmap')).toBeInTheDocument()
    expect(screen.getByText('Continuar con Instance review')).toBeInTheDocument()
    expect(screen.getByText('Entrega aprobada')).toBeInTheDocument()
    expect(screen.getByText('Pendiente de entrega')).toBeInTheDocument()
    expect(screen.getByText((_content, element) => (
      element?.tagName.toLowerCase() === 'p' &&
      Boolean(element.textContent?.includes('1/3 lecciones completadas'))
    ))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir módulo EC2' })).toHaveAttribute('href', '/modules/10')
    expect(screen.getByRole('link', { name: 'Abrir módulo IAM' })).toHaveAttribute('href', '/modules/11')
    expect(screen.getByRole('link', { name: 'Editar módulo EC2' })).toHaveAttribute('href', '/modules/10?edit=1')
    expect(screen.getByRole('link', { name: 'Editar módulo IAM' })).toHaveAttribute('href', '/modules/11?edit=1')
    expect(screen.getAllByText('Ver detalle')).toHaveLength(2)

    // Clicking direct links in the header must not toggle the module disclosure
    fireEvent.click(screen.getByRole('link', { name: 'Abrir módulo IAM' }))
    expect(screen.getAllByText('Ver detalle')).toHaveLength(2)

    fireEvent.click(screen.getByRole('heading', { name: 'IAM' }))
    expect(screen.getAllByText('Ocultar detalle')).toHaveLength(1)
    expect(screen.getAllByText('Ver detalle')).toHaveLength(1)

    fireEvent.click(screen.getByRole('heading', { name: 'EC2' }))
    expect(screen.getAllByText('Ocultar detalle')).toHaveLength(2)
    expect(screen.getByRole('link', { name: /Amazon EC2/i })).toHaveAttribute('href', 'https://aws.amazon.com/ec2/')

    fireEvent.change(screen.getByPlaceholderText('Título del módulo'), { target: { value: 'S3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir módulo' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/modules', expect.objectContaining({ method: 'POST' }))
    })
  })

  it('shows an error state instead of hanging on Cargando when roadmap returns 404', async () => {
    setRouter('/roadmaps/999', { id: '999' })
    mockAuth({ user: { id: 2, email: 'user@example.com', role: 'user' } })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ error: 'No encontrado.' }, 404))

    const RoadmapDetailPage = (await import('../pages/roadmaps/[id]')).default
    render(<RoadmapDetailPage />)

    expect(await screen.findByRole('alert')).toHaveTextContent('El roadmap no existe o no tienes acceso.')
    expect(screen.getByRole('link', { name: 'Volver al catálogo' })).toHaveAttribute('href', '/roadmaps')
  })

  it('lets admins edit and delete a roadmap from the detail page', async () => {
    setRouter('/roadmaps/4', { id: '4' })
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/roadmaps/4' && init?.method === 'PUT') return jsonResponse({ id: 4, title: 'AWS v2' })
      if (url === '/api/roadmaps/4' && init?.method === 'DELETE') return jsonResponse({}, 204)
      return jsonResponse({
        id: 4,
        title: 'AWS v1',
        description: 'Desc',
        version: 'v1.0.0',
        category: { key: 'cloud', label: 'Cloud' },
        topics: [{ key: 'aws', label: 'AWS' }],
        modules: []
      })
    })

    const RoadmapDetailPage = (await import('../pages/roadmaps/[id]')).default
    render(<RoadmapDetailPage />)

    fireEvent.click(await screen.findByRole('button', { name: 'Editar roadmap' }))
    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'AWS v2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/roadmaps/4', expect.objectContaining({
        method: 'PUT',
        body: expect.stringContaining('"title":"AWS v2"')
      }))
    })

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar roadmap' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/roadmaps/4', { method: 'DELETE' })
      expect(nextRouterMock.push).toHaveBeenCalledWith('/roadmaps')
    })
  })

  it('lets mentors edit assigned roadmaps without delete/export, and keeps unassigned ones read-only', async () => {
    const mentorUser = { id: 3, email: 'mentor@example.com', role: 'mentor' as const, managed_roadmap_ids: [4] }
    setRouter('/roadmaps/4', { id: '4' })
    mockAuth({ user: mentorUser, isAdmin: false, isMentor: true, managedRoadmapIds: [4] })

    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      id: 4,
      title: 'AWS v1',
      description: 'Desc',
      version: 'v1.0.0',
      modules: [{ id: 12, position: 1, title: 'VPC', level: 'beginner' }]
    }))

    const RoadmapDetailPage = (await import('../pages/roadmaps/[id]')).default
    render(<RoadmapDetailPage />)

    expect(await screen.findByRole('button', { name: 'Editar roadmap' })).toBeInTheDocument()
    expect(screen.getByText('Modo mentor')).toBeInTheDocument()
    expect(screen.queryByText('Pendiente de entrega')).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Editar módulo VPC' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Añadir módulo' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Eliminar roadmap' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Exportar JSON' })).not.toBeInTheDocument()

    cleanup()
    vi.resetModules()
    setRouter('/roadmaps/9', { id: '9' })
    mockAuth({ user: mentorUser, isAdmin: false, isMentor: true, managedRoadmapIds: [4], enrolledRoadmapIds: [] })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      id: 9,
      title: 'K8s',
      description: 'Read-only roadmap',
      version: 'v1.0.0',
      modules: [{ id: 15, position: 1, title: 'Pods', level: 'beginner' }]
    }))

    const ReadOnlyRoadmapPage = (await import('../pages/roadmaps/[id]')).default
    render(<ReadOnlyRoadmapPage />)

    expect(await screen.findByRole('heading', { name: 'K8s' })).toBeInTheDocument()
    expect(screen.getByText('Solo lectura')).toBeInTheDocument()
    expect(screen.queryByText('Pendiente de entrega')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar roadmap' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Editar módulo Pods' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Añadir módulo' })).not.toBeInTheDocument()

    cleanup()
    vi.resetModules()
    setRouter('/roadmaps/12', { id: '12' })
    const enrolledMentorUser = { ...mentorUser, enrolled_roadmap_ids: [12] }
    mockAuth({ user: enrolledMentorUser, isAdmin: false, isMentor: true, managedRoadmapIds: [4], enrolledRoadmapIds: [12] })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      id: 12,
      title: 'Terraform',
      description: 'Enrolled roadmap',
      version: 'v1.0.0',
      modules: [{ id: 18, position: 1, title: 'State', level: 'beginner', has_evidence: false }]
    }))

    const EnrolledRoadmapPage = (await import('../pages/roadmaps/[id]')).default
    render(<EnrolledRoadmapPage />)

    expect(await screen.findByRole('heading', { name: 'Terraform' })).toBeInTheDocument()
    expect(screen.getByText('Cursando como alumno')).toBeInTheDocument()
    expect(screen.getByText('Pendiente de entrega')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar roadmap' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Añadir módulo' })).not.toBeInTheDocument()
  })

  it('renders module details, redirects protected reads and updates personal lesson progress', async () => {
    setRouter('/modules/4', { id: '4' })
    mockAuth({ user: adminUser, isAdmin: true })

    const moduleDetail = {
      id: 4,
      title: 'EC2',
      position: 1,
      duration: '1 semana',
      objective: 'Compute foundations',
      contents: '["SSH basics","Instance review"]',
      official_resources: '[{"label":"Docs EC2","url":"https://docs.aws.amazon.com/ec2/"}]',
      practical_activity: '["Conectar por SSH","Revisar instancia"]',
      progress: {
        total_lessons: 2,
        completed_lessons_count: 1,
        progress_percentage: 50,
        status: 'in_progress',
        next_lesson_title: 'SSH basics',
        time_spent_seconds: 900
      },
      quiz: {
        questions: [
          {
            id: 'module-content',
            prompt: 'Que tema aparece en EC2?',
            options: ['AMI', 'S3'],
            explanation: 'Sale del contenido.'
          }
        ]
      },
      quiz_summary: {
        attempts_count: 1,
        best_score_percentage: 50,
        average_score_percentage: 50
      },
      lessons: [
        {
          id: 9,
          title: 'SSH basics',
          description: 'Busca diferencias entre instancias On-Demand y Spot.',
          content: '## Claves SSH\n\nUsa **ssh-keygen** para crearlas.\n\n- [Guía oficial](https://example.com/ssh)\n\n<script>window.__pwned = true</script>',
          completed: 0,
          progress_time_spent_seconds: 0
        },
        { id: 10, title: 'Instance review', completed: 1, progress_time_spent_seconds: 900 }
      ]
    }

    const sessionQuiz = (attemptId: string, options: string[]) => ({
      attempt_id: attemptId,
      quiz: {
        scope: 'module',
        module_id: 4,
        title: 'EC2',
        questions: [{ id: 'bank-3', type: 'multiple_choice', prompt: 'Que tema aparece en EC2?', options, explanation: 'Sale del contenido.' }]
      },
      summary: null,
      eligibility: { allowed: true, remaining_attempts: 2, cooldown_ends_at: null, pass_percentage: 70 }
    })
    let quizFetches = 0

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/evidences/modules/4') {
        return jsonResponse({
          evidence: {
            id: 3,
            user_id: 2,
            module_id: 4,
            evidence_type: 'github',
            url: 'https://github.com/example/ec2-lab',
            note: 'Desplegado',
            review_status: 'requiere_cambios',
            admin_comment: 'Añade el diagrama de red',
            reviewed_at: '2026-07-22T10:00:00.000Z',
            created_at: '2026-07-20T10:00:00.000Z',
            updated_at: '2026-07-21T10:00:00.000Z'
          }
        })
      }
      if (url === '/api/progress/lessons/9' && init?.method === 'PUT') return jsonResponse({ ok: true })
      if (url === '/api/quizzes/modules/4' && !init?.method) {
        quizFetches += 1
        return jsonResponse(quizFetches === 1 ? sessionQuiz('attempt-1', ['S3', 'AMI']) : sessionQuiz('attempt-2', ['AMI', 'S3']))
      }
      if (url === '/api/quizzes/modules/4' && init?.method === 'POST') {
        return jsonResponse({
          score: 1,
          max_score: 1,
          percentage: 100,
          passed: true,
          feedback: [
            {
              question_id: 'module-content',
              prompt: 'Que tema aparece en EC2?',
              selected_option: 'AMI',
              correct_option: 'AMI',
              is_correct: true,
              explanation: 'Sale del contenido.'
            }
          ],
          summary: {
            attempts_count: 2,
            best_score_percentage: 100,
            average_score_percentage: 75
          }
        }, 201)
      }
      if (url === '/api/lessons' && init?.method === 'POST') return jsonResponse({ id: 11, title: 'Security groups' }, 201)
      return jsonResponse(moduleDetail)
    })

    const ModulePage = (await import('../pages/modules/[id]')).default
    render(<ModulePage />)

    expect(await screen.findByRole('heading', { name: 'EC2' })).toBeInTheDocument()
    expect(screen.getByText('Progreso del módulo')).toBeInTheDocument()
    expect(screen.getByText('Estado de la entrega')).toBeInTheDocument()
    expect(screen.getByText('Con comentario del mentor')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Ver corrección ↓' })).toHaveAttribute('href', '#entrega-modulo')
    expect(await screen.findByText(/Veredicto del mentor: Requiere cambios/)).toBeInTheDocument()
    expect(screen.getByText('Añade el diagrama de red')).toBeInTheDocument()
    expect(screen.getByText('1/2 lecciones')).toBeInTheDocument()
    expect(screen.getByText('15 min acumulado en este módulo.')).toBeInTheDocument()
    expect(screen.getByText('Lección 1')).toBeInTheDocument()

    const moduleGuideToggle = screen.getByRole('button', { name: /Guía y recursos del módulo/i })
    expect(moduleGuideToggle).toHaveAttribute('aria-expanded', 'false')

    const firstLessonToggle = screen.getByRole('button', { name: /Lección 1.*SSH basics/i })
    expect(firstLessonToggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(firstLessonToggle)
    expect(firstLessonToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Directrices de la lección')).toBeInTheDocument()
    expect(screen.getByText('Busca diferencias entre instancias On-Demand y Spot.')).toBeInTheDocument()
    expect(screen.getByText('Material de estudio')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Claves SSH' })).toBeInTheDocument()
    expect(screen.getByText('ssh-keygen').tagName).toBe('STRONG')
    const studyLink = screen.getByRole('link', { name: 'Guía oficial' })
    expect(studyLink).toHaveAttribute('href', 'https://example.com/ssh')
    expect(studyLink).toHaveAttribute('target', '_blank')
    expect(studyLink).toHaveAttribute('rel', 'noopener noreferrer')
    // Raw HTML is never rendered as elements.
    expect(document.querySelector('script')).toBeNull()
    expect(screen.queryByRole('link', { name: /Docs EC2/i })).not.toBeInTheDocument()

    const secondLessonToggle = screen.getByRole('button', { name: /Lección 2.*Instance review/i })
    fireEvent.click(secondLessonToggle)
    expect(screen.getByText(/Esta lección todavía no tiene material de estudio/)).toBeInTheDocument()

    fireEvent.click(moduleGuideToggle)
    expect(moduleGuideToggle).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getAllByRole('link', { name: /Docs EC2/i })).toHaveLength(1)

    fireEvent.click(firstLessonToggle)
    expect(firstLessonToggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Directrices de la lección')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Expandir todas' }))
    expect(screen.getByRole('button', { name: 'Colapsar todas' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Colapsar todas' }))
    expect(screen.getByRole('button', { name: 'Expandir todas' })).toBeInTheDocument()

    expect(await screen.findByText('Quiz del módulo')).toBeInTheDocument()
    // The learner answers the quiz of the attempt session, not the module-detail preview.
    expect(await screen.findByText('Te quedan 2 intentos.')).toBeInTheDocument()
    expect(screen.getAllByRole('radio').map(radio => (radio as HTMLInputElement).labels?.[0]?.textContent)).toEqual(['S3', 'AMI'])
    fireEvent.click(screen.getByLabelText('AMI'))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar quiz' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/quizzes/modules/4', expect.objectContaining({ method: 'POST' }))
    })
    const submit = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST' && String(init?.body).includes('attempt_id'))
    expect(JSON.parse(String(submit?.[1]?.body))).toEqual({ attempt_id: 'attempt-1', answers: { 'bank-3': 1 } })
    expect(await screen.findByText('1/1 respuestas correctas')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Enviar quiz' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Nuevo intento' }))
    await waitFor(() => {
      expect(screen.getAllByRole('radio').map(radio => (radio as HTMLInputElement).labels?.[0]?.textContent)).toEqual(['AMI', 'S3'])
    })
    expect(screen.queryByText('1/1 respuestas correctas')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Responde todas las preguntas' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Marcar completada' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/progress/lessons/9', expect.objectContaining({ method: 'PUT' }))
    })

    fireEvent.change(screen.getByPlaceholderText('Título de la lección'), { target: { value: 'Security groups' } })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir lección' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/lessons', expect.objectContaining({ method: 'POST' }))
    })

    cleanup()
    vi.resetModules()
    setRouter('/modules/5', { id: '5' })
    mockAuth({ user: { id: 2, email: 'user@example.com', role: 'user' } })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      id: 5,
      title: 'IAM',
      position: 2,
      duration: '2 semanas',
      objective: 'Access foundations',
      contents: '[]',
      lessons: [
        { id: 12, title: 'Policies', completed: 1, progress_time_spent_seconds: 3600 }
      ]
    }))

    const CompletedModulePage = (await import('../pages/modules/[id]')).default
    render(<CompletedModulePage />)

    expect(await screen.findByRole('heading', { name: 'IAM' })).toBeInTheDocument()
    expect(screen.getByText('Módulo completado')).toBeInTheDocument()
    expect(screen.getByText('1 h acumulado en este módulo.')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    setRouter('/modules/4', { id: '4' })
    mockAuth()
    const anonModuleFetch = vi.spyOn(global, 'fetch')
    anonModuleFetch.mockClear()

    const ProtectedModulePage = (await import('../pages/modules/[id]')).default
    render(<ProtectedModulePage />)
    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Fmodules%2F4')
    })
    expect(anonModuleFetch).not.toHaveBeenCalled()
  })

  it('lets admins edit and delete modules and lessons from the module detail page', async () => {
    setRouter('/modules/4', { id: '4' })
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    const emptyQuiz = {
      attempt_id: null,
      quiz: { scope: 'module', module_id: 4, title: 'EC2', questions: [] },
      summary: null,
      eligibility: null
    }
    const modulePayload = {
      id: 4,
      roadmap_id: 7,
      title: 'EC2',
      position: 1,
      level: 'beginner',
      duration: '1 semana',
      duration_weeks_min: 1,
      duration_weeks_max: 2,
      objective: 'Compute foundations',
      importance: 'Core compute service',
      contents: '["AMI","Key pairs"]',
      official_resources: '[{"label":"Docs EC2","url":"https://docs.aws.amazon.com/ec2/"}]',
      support_videos: '[{"label":"Video intro","url":"https://example.com/video"}]',
      practical_activity: '["Lanzar instancia"]',
      deliverable_evidence: '["Captura consola"]',
      evaluation: 'Quiz final',
      lessons: [{ id: 9, title: 'SSH basics', completed: 0 }],
      quiz: emptyQuiz.quiz,
      quiz_summary: null
    }

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/modules/4' && init?.method === 'PUT') return jsonResponse({ id: 4, title: 'EC2 avanzado' })
      if (url === '/api/modules/4' && init?.method === 'DELETE') return jsonResponse({}, 204)
      if (url === '/api/lessons/9' && init?.method === 'PUT') return jsonResponse({ id: 9, title: 'SSH avanzado', module_id: 4, completed: 0 })
      if (url === '/api/lessons/9' && init?.method === 'DELETE') return jsonResponse({}, 204)
      if (url === '/api/quizzes/modules/4/bank') {
        return jsonResponse({
          module_id: 4,
          roadmap_id: 7,
          title: 'EC2',
          pass_percentage: 70,
          max_attempts: null,
          cooldown_minutes: null,
          questions: []
        })
      }
      if (url === '/api/quizzes/modules/4') return jsonResponse(emptyQuiz)
      if (url === '/api/evidences/modules/4') return jsonResponse({ evidence: null })
      return jsonResponse(modulePayload)
    })

    const ModulePage = (await import('../pages/modules/[id]')).default
    render(<ModulePage />)

    expect(await screen.findByRole('link', { name: /Volver al roadmap/ })).toHaveAttribute('href', '/roadmaps/7')

    fireEvent.click(screen.getByRole('button', { name: 'Editar módulo' }))
    expect(screen.getByLabelText('Objetivo')).toHaveValue('Compute foundations')
    expect(screen.getByLabelText('Contenidos (uno por línea)')).toHaveValue('AMI\nKey pairs')
    expect(screen.getByLabelText('Título del recurso oficial 1')).toHaveValue('Docs EC2')

    fireEvent.change(screen.getByLabelText('Título'), { target: { value: 'EC2 avanzado' } })
    fireEvent.change(screen.getByLabelText('Nivel'), { target: { value: 'advanced' } })
    fireEvent.change(screen.getByLabelText('Objetivo'), { target: { value: 'Compute avanzado' } })
    fireEvent.change(screen.getByLabelText('Contenidos (uno por línea)'), { target: { value: 'AMI\nAuto Scaling' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Añadir recurso oficial' }))
    fireEvent.change(screen.getByLabelText('Título del recurso oficial 2'), { target: { value: 'Auto Scaling Guide' } })
    fireEvent.change(screen.getByLabelText('URL del recurso oficial 2'), { target: { value: 'https://docs.aws.amazon.com/autoscaling/' } })
    fireEvent.click(screen.getByRole('button', { name: 'Quitar recurso complementario 1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/modules/4', expect.objectContaining({
        method: 'PUT',
        body: expect.stringContaining('"title":"EC2 avanzado"')
      }))
    })
    const modulePut = fetchMock.mock.calls.find(([url, init]) => url === '/api/modules/4' && init?.method === 'PUT')
    expect(JSON.parse(String(modulePut?.[1]?.body))).toMatchObject({
      title: 'EC2 avanzado',
      level: 'advanced',
      objective: 'Compute avanzado',
      contents: ['AMI', 'Auto Scaling'],
      importance: 'Core compute service',
      official_resources: [
        { label: 'Docs EC2', url: 'https://docs.aws.amazon.com/ec2/' },
        { label: 'Auto Scaling Guide', url: 'https://docs.aws.amazon.com/autoscaling/' }
      ],
      support_videos: [],
      practical_activity: ['Lanzar instancia'],
      deliverable_evidence: ['Captura consola'],
      evaluation: 'Quiz final'
    })
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Editar módulo' })).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Editar lección SSH basics' }))
    fireEvent.change(screen.getByLabelText('Editar título de la lección'), { target: { value: 'SSH avanzado' } })
    fireEvent.change(screen.getByLabelText('Editar directrices de la lección'), { target: { value: 'Compara claves Ed25519 vs RSA.' } })
    fireEvent.change(screen.getByLabelText('Editar material de estudio (Markdown)'), { target: { value: '# Claves\n\nEd25519 es **rápida**.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/lessons/9', expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ title: 'SSH avanzado', description: 'Compara claves Ed25519 vs RSA.', content: '# Claves\n\nEd25519 es **rápida**.' })
      }))
    })
    await waitFor(() => {
      expect(screen.queryByLabelText('Editar título de la lección')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar lección SSH basics' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/lessons/9', { method: 'DELETE' })
      expect(screen.getByRole('button', { name: 'Eliminar lección SSH basics' })).toBeEnabled()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar módulo' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/modules/4', { method: 'DELETE' })
      expect(nextRouterMock.push).toHaveBeenCalledWith('/roadmaps/7')
    })

    cleanup()
    vi.resetModules()
    setRouter('/modules/4', { id: '4' })
    mockAuth({ user: { id: 2, email: 'user@example.com', role: 'user' }, isAdmin: false })

    const StudentModulePage = (await import('../pages/modules/[id]')).default
    render(<StudentModulePage />)

    expect(await screen.findByRole('heading', { name: 'EC2' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar módulo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Eliminar módulo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar lección SSH basics' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Eliminar lección SSH basics' })).not.toBeInTheDocument()

    // Opening /modules/[id]?edit=1 automatically expands the edit form for admins only
    cleanup()
    vi.resetModules()
    setRouter('/modules/4?edit=1', { id: '4', edit: '1' })
    mockAuth({ user: adminUser, isAdmin: true })

    const AutoEditModulePage = (await import('../pages/modules/[id]')).default
    render(<AutoEditModulePage />)

    expect(await screen.findByRole('heading', { name: 'Editar módulo' })).toBeInTheDocument()
    expect(screen.getByLabelText('Título')).toHaveValue('EC2')

    // Mentors assigned to the owning roadmap see mentor mode & edit controls, but NO learner controls/progress.
    cleanup()
    vi.resetModules()
    fetchMock.mockClear()
    setRouter('/modules/4', { id: '4' })
    mockAuth({
      user: { id: 3, email: 'mentor@example.com', role: 'mentor', managed_roadmap_ids: [7], enrolled_roadmap_ids: [12] },
      isAdmin: false,
      isMentor: true,
      managedRoadmapIds: [7],
      enrolledRoadmapIds: [12]
    })
    const AssignedMentorModulePage = (await import('../pages/modules/[id]')).default
    render(<AssignedMentorModulePage />)

    expect(await screen.findByRole('button', { name: 'Editar módulo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar quiz' })).toBeInTheDocument()
    expect(screen.getByText('Modo mentor')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Eliminar módulo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar lección SSH basics' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Eliminar lección SSH basics' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Añadir lección' })).toBeInTheDocument()
    expect(screen.queryByText('Progreso del módulo')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Marcar completada' })).not.toBeInTheDocument()
    expect(screen.getByText(/Eres mentor de este roadmap: las entregas solo están habilitadas/)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalledWith('/api/evidences/modules/4')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/quizzes/modules/4')
    expect(fetchMock).not.toHaveBeenCalledWith('/api/quizzes/modules/4/bank')

    fireEvent.click(screen.getByRole('button', { name: 'Editar quiz' }))
    expect(await screen.findByText('Preguntas del banco (0)')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/quizzes/modules/4/bank')
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar editor' }))

    // Unassigned & non-enrolled mentors see Solo lectura (no edit controls, no learner controls).
    cleanup()
    vi.resetModules()
    fetchMock.mockClear()
    setRouter('/modules/4', { id: '4' })
    mockAuth({
      user: { id: 3, email: 'mentor@example.com', role: 'mentor', managed_roadmap_ids: [99], enrolled_roadmap_ids: [12] },
      isAdmin: false,
      isMentor: true,
      managedRoadmapIds: [99],
      enrolledRoadmapIds: [12]
    })
    const UnassignedMentorModulePage = (await import('../pages/modules/[id]')).default
    render(<UnassignedMentorModulePage />)

    expect(await screen.findByRole('heading', { name: 'EC2' })).toBeInTheDocument()
    expect(screen.getByText('Solo lectura')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar módulo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar quiz' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Eliminar módulo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar lección SSH basics' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Añadir lección' })).not.toBeInTheDocument()
    expect(screen.queryByText('Progreso del módulo')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Marcar completada' })).not.toBeInTheDocument()
    expect(screen.getByText(/No estás matriculado como alumno en este roadmap/)).toBeInTheDocument()

    // Mentors enrolled as learners in another roadmap (7) participate normally as learners without edit controls.
    cleanup()
    vi.resetModules()
    fetchMock.mockClear()
    setRouter('/modules/4', { id: '4' })
    mockAuth({
      user: { id: 3, email: 'mentor@example.com', role: 'mentor', managed_roadmap_ids: [99], enrolled_roadmap_ids: [7] },
      isAdmin: false,
      isMentor: true,
      managedRoadmapIds: [99],
      enrolledRoadmapIds: [7]
    })
    const EnrolledMentorModulePage = (await import('../pages/modules/[id]')).default
    render(<EnrolledMentorModulePage />)

    expect(await screen.findByRole('heading', { name: 'EC2' })).toBeInTheDocument()
    expect(screen.getByText('Cursando como alumno')).toBeInTheDocument()
    expect(await screen.findByText('Progreso del módulo')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Marcar completada' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar módulo' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar quiz' })).not.toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/evidences/modules/4')
    expect(fetchMock).toHaveBeenCalledWith('/api/quizzes/modules/4')
  })

  it('shows the server error and loads a fresh attempt when the attempt was already sent or expired', async () => {
    setRouter('/modules/4', { id: '4' })
    mockAuth({ user: { id: 2, email: 'user@example.com', role: 'user' } })
    const quiz = (attemptId: string) => ({
      attempt_id: attemptId,
      quiz: {
        scope: 'module', module_id: 4, title: 'EC2',
        questions: [{ id: 'bank-0', type: 'multiple_choice', prompt: 'Pregunta?', options: ['Si', 'No'], explanation: 'e' }]
      },
      summary: null,
      eligibility: null
    })
    let quizFetches = 0
    vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/quizzes/modules/4' && init?.method === 'POST') {
        return jsonResponse({ error: 'El intento ya se envió o ha caducado. Recarga el cuestionario para empezar uno nuevo.' }, 409)
      }
      if (url === '/api/quizzes/modules/4') return jsonResponse(quiz(`attempt-${++quizFetches}`))
      if (String(url).startsWith('/api/evidences/')) return jsonResponse({ evidence: null })
      return jsonResponse({ id: 4, title: 'EC2', position: 1, objective: 'Compute', contents: '[]', lessons: [], quiz: quiz('preview').quiz, quiz_summary: null })
    })

    const ModulePage = (await import('../pages/modules/[id]')).default
    render(<ModulePage />)

    fireEvent.click(await screen.findByLabelText('Si'))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar quiz' }))

    expect(await screen.findByText(/El intento ya se envió o ha caducado/)).toBeInTheDocument()
    expect(quizFetches).toBe(2)
    // The fresh attempt starts with no answers selected.
    expect(screen.getByLabelText('Si')).not.toBeChecked()
  })

  it('drops the dead attempt and offers a retry when reloading the quiz fails after a 409', async () => {
    setRouter('/modules/4', { id: '4' })
    mockAuth({ user: { id: 2, email: 'user@example.com', role: 'user' } })
    const quiz = {
      attempt_id: 'attempt-1',
      quiz: {
        scope: 'module', module_id: 4, title: 'EC2',
        questions: [{ id: 'bank-0', type: 'multiple_choice', prompt: 'Pregunta?', options: ['Si', 'No'], explanation: 'e' }]
      },
      summary: null,
      eligibility: null
    }
    let rejected = false
    let reloadFailed = false
    vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/quizzes/modules/4' && init?.method === 'POST') {
        rejected = true
        return jsonResponse({ error: 'El intento ya se envió o ha caducado. Recarga el cuestionario para empezar uno nuevo.' }, 409)
      }
      if (url === '/api/quizzes/modules/4') {
        // The reload right after the 409 fails; the retry works.
        if (rejected && !reloadFailed) {
          reloadFailed = true
          return jsonResponse({}, 500)
        }
        return jsonResponse(quiz)
      }
      if (String(url).startsWith('/api/evidences/')) return jsonResponse({ evidence: null })
      return jsonResponse({ id: 4, title: 'EC2', position: 1, objective: 'Compute', contents: '[]', lessons: [], quiz: quiz.quiz, quiz_summary: null })
    })

    const ModulePage = (await import('../pages/modules/[id]')).default
    render(<ModulePage />)

    fireEvent.click(await screen.findByLabelText('Si'))
    fireEvent.click(screen.getByRole('button', { name: 'Enviar quiz' }))

    expect(await screen.findByText(/El intento ya se envió o ha caducado/)).toBeInTheDocument()
    expect(reloadFailed).toBe(true)
    expect(screen.queryByRole('button', { name: 'Enviar quiz' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Si')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByLabelText('Si')).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Responde todas las preguntas' })).toBeInTheDocument()
  })

  it('fetches an invalid module id only once and shows a catalog back link', async () => {
    setRouter('/modules/abc', { id: 'abc' })
    mockAuth({ user: { id: 2, email: 'user@example.com', role: 'user' } })
    const fetchMock = vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ error: 'Invalid id' }, 400))

    const ModulePage = (await import('../pages/modules/[id]')).default
    const { rerender } = render(<ModulePage />)

    expect(await screen.findByText('No se pudo cargar el módulo.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Volver al catálogo' })).toHaveAttribute('href', '/roadmaps')

    rerender(<ModulePage />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
    expect(fetchMock).toHaveBeenCalledWith('/api/modules/abc')
  })

  it('handles login success and invalid credentials', async () => {
    setRouter('/login', { next: '/admin/users' })
    const auth = mockAuth()
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ user: adminUser }))

    const LoginPage = (await import('../pages/login')).default
    render(<LoginPage />)

    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'admin@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña'), { target: { value: 'valid-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))

    await waitFor(() => expect(auth.refresh).toHaveBeenCalled())
    expect(nextRouterMock.push).toHaveBeenCalledWith('/admin/users')

    cleanup()
    vi.resetModules()
    setRouter('/login')
    mockAuth()
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ user: adminUser }))

    const DefaultLoginPage = (await import('../pages/login')).default
    render(<DefaultLoginPage />)
    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'admin@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña'), { target: { value: 'valid-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/my-roadmaps')
    })

    cleanup()
    vi.resetModules()
    setRouter('/login', { next: 'https://evil.example' })
    mockAuth()
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ user: adminUser }))

    const ExternalNextLoginPage = (await import('../pages/login')).default
    render(<ExternalNextLoginPage />)
    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'admin@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña'), { target: { value: 'valid-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/my-roadmaps')
    })

    cleanup()
    vi.resetModules()
    setRouter('/login')
    mockAuth()
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({ error: 'Credenciales no válidas.' }, 401))

    const InvalidLoginPage = (await import('../pages/login')).default
    render(<InvalidLoginPage />)
    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'admin@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña'), { target: { value: 'wrong-password' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))

    expect(await screen.findByText('Credenciales no válidas.')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    setRouter('/login')
    mockAuth()
    vi.spyOn(global, 'fetch').mockRejectedValue(new TypeError('network failed'))

    const FailedLoginPage = (await import('../pages/login')).default
    render(<FailedLoginPage />)
    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'admin@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña'), { target: { value: 'valid-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Entrar' }))

    expect(await screen.findByText(/No se pudo conectar con el servidor/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Entrar' })).not.toBeDisabled()
  })

  it('renders personal roadmap dashboard and redirects anonymous users', async () => {
    setRouter('/my-roadmaps')
    mockAuth({ user: adminUser, isAdmin: true })

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (url === '/api/progress/roadmaps') {
        return jsonResponse([
          {
            roadmap_id: 7,
            title: 'IA para DevOps',
            description: 'Ruta aplicada',
            duration: '8 semanas',
            last_activity_at: '2026-07-06T08:30:00.000Z',
            completed_lessons_count: 3,
            total_lessons: 8,
            total_modules: 5,
            time_spent_seconds: 4500,
            progress_percentage: 38,
            status: 'in_progress',
            next_href: '/modules/15',
            next_step_label: 'Continuar con Evaluacion de prompts',
            current_module_title: 'Observabilidad',
            quiz_attempts_count: 1,
            average_quiz_percentage: 70,
            best_quiz_percentage: 80,
            last_quiz_percentage: 70
          },
          {
            roadmap_id: 8,
            title: 'AWS',
            description: 'Cloud path',
            duration: '6 meses',
            last_activity_at: '2026-07-07T10:00:00.000Z',
            completed_lessons_count: 4,
            total_lessons: 4,
            total_modules: 2,
            time_spent_seconds: 7200,
            progress_percentage: 100,
            status: 'completed',
            next_href: '/modules/20',
            next_step_label: 'Volver al roadmap',
            current_module_title: 'EC2',
            quiz_attempts_count: 2,
            average_quiz_percentage: 90,
            best_quiz_percentage: 100,
            last_quiz_percentage: 90
          },
          {
            roadmap_id: 9,
            title: 'Kubernetes',
            description: 'Cluster path',
            duration: '4 semanas',
            last_activity_at: '2026-07-01T10:00:00.000Z',
            completed_lessons_count: 1,
            total_lessons: 5,
            total_modules: 2,
            time_spent_seconds: 0,
            progress_percentage: 20,
            status: 'paused',
            next_href: '/modules/30',
            next_step_label: 'Continuar con Pods',
            current_module_title: 'Pods',
            quiz_attempts_count: 0
          }
        ])
      }
      return jsonResponse({})
    })

    const MyRoadmapsPage = (await import('../pages/my-roadmaps')).default
    render(<MyRoadmapsPage />)

    expect(await screen.findByRole('heading', { name: 'Mis roadmaps' })).toBeInTheDocument()
    expect(screen.getByText('IA para DevOps')).toBeInTheDocument()
    expect(screen.getByText('AWS')).toBeInTheDocument()
    expect(screen.getByText('Kubernetes')).toBeInTheDocument()
    expect(screen.getByText('sin actividad (+14 días)')).toBeInTheDocument()
    expect(screen.getByText('media quiz')).toBeInTheDocument()
    expect(screen.getByText('83%')).toBeInTheDocument()
    expect(screen.getByText('3 h 15 min')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/progress/roadmaps')

    cleanup()
    vi.resetModules()
    setRouter('/my-roadmaps')
    mockAuth()
    fetchMock.mockClear()
    const anonFetchMock = fetchMock.mockResolvedValue(jsonResponse({}, 401))

    const ProtectedMyRoadmapsPage = (await import('../pages/my-roadmaps')).default
    render(<ProtectedMyRoadmapsPage />)

    await waitFor(() => {
      expect(nextRouterMock.push).toHaveBeenCalledWith('/login?next=%2Fmy-roadmaps')
    })
    expect(anonFetchMock).not.toHaveBeenCalled()
  })

  it('shows an empty state when the user has no started roadmaps', async () => {
    setRouter('/my-roadmaps')
    mockAuth({ user: adminUser })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse([]))

    const MyRoadmapsPage = (await import('../pages/my-roadmaps')).default
    render(<MyRoadmapsPage />)

    expect(await screen.findByText('Aún no has empezado ningún roadmap')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Explorar roadmaps' })).toHaveAttribute('href', '/roadmaps')
  })

  it('shows progress loading errors and allows retrying', async () => {
    setRouter('/my-roadmaps')
    mockAuth({ user: adminUser })
    let attempts = 0
    vi.spyOn(global, 'fetch').mockImplementation(async () => {
      attempts += 1
      return attempts === 1
        ? jsonResponse({ error: 'temporary failure' }, 500)
        : jsonResponse([])
    })

    const MyRoadmapsPage = (await import('../pages/my-roadmaps')).default
    render(<MyRoadmapsPage />)

    expect(await screen.findByText('No se pudo cargar tu progreso.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))

    expect(await screen.findByText('Aún no has empezado ningún roadmap')).toBeInTheDocument()
    expect(attempts).toBe(2)
  })

  it('runs setup states, validation errors and successful first-admin creation', async () => {
    setRouter('/setup')
    const auth = mockAuth()
    let setupAttempts = 0

    vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (url === '/api/auth/setup-status') {
        return jsonResponse({ needsSetup: true, requiresToken: true, productionRequiresToken: false })
      }
      if (url === '/api/auth/setup' && init?.method === 'POST') {
        setupAttempts += 1
        return setupAttempts === 1
          ? jsonResponse({ error: 'weak password' }, 400)
          : jsonResponse({ user: adminUser }, 201)
      }
      return jsonResponse({})
    })

    const SetupPage = (await import('../pages/setup')).default
    render(<SetupPage />)

    expect(await screen.findByPlaceholderText('AUTH_SETUP_TOKEN')).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText('Email admin'), { target: { value: 'admin@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Nombre'), { target: { value: 'Admin' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña de al menos 12 caracteres'), { target: { value: 'valid-password-123' } })
    fireEvent.change(screen.getByPlaceholderText('AUTH_SETUP_TOKEN'), { target: { value: 'token' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear admin' }))

    expect(await screen.findByText('weak password')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Crear admin' }))
    await waitFor(() => expect(auth.refresh).toHaveBeenCalled())
    expect(nextRouterMock.push).toHaveBeenCalledWith('/roadmaps')

    cleanup()
    vi.resetModules()
    setRouter('/setup')
    mockAuth()
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      needsSetup: false,
      requiresToken: false,
      productionRequiresToken: false
    }))

    const CompletedSetupPage = (await import('../pages/setup')).default
    render(<CompletedSetupPage />)
    expect(await screen.findByText(/Ya existe al menos un usuario/i)).toBeInTheDocument()
  })

  it('renders admin user states and performs create, activation and reset actions', async () => {
    setRouter('/admin/users')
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
        is_active: 0,
        can_view_all_roadmaps: 0,
        roadmap_access_ids: [1],
        managed_roadmap_ids: [],
        managed_student_ids: [],
        created_at: '2026-05-30'
      }
    ]
    const roadmaps = [
      { id: 1, title: 'AWS Roadmap' },
      { id: 2, title: 'DevOps Roadmap' }
    ]

    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (init?.method === 'POST') return jsonResponse({ id: 3, email: 'new@example.com' }, 201)
      if (init?.method === 'PATCH') return jsonResponse({ ok: true })
      if (url === '/api/roadmaps') return jsonResponse(roadmaps)
      return jsonResponse(users)
    })

    const AdminUsersPage = (await import('../pages/admin/users')).default
    render(<AdminUsersPage />)

    expect(await screen.findByText('user@example.com')).toBeInTheDocument()
    expect(screen.queryByPlaceholderText('email@empresa.com')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }))
    fireEvent.change(screen.getByPlaceholderText('email@empresa.com'), { target: { value: 'new@example.com' } })
    fireEvent.change(screen.getByPlaceholderText('Nombre'), { target: { value: 'New User' } })
    fireEvent.change(screen.getByPlaceholderText('Contraseña de al menos 12 caracteres'), { target: { value: 'valid-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear usuario' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users', expect.objectContaining({ method: 'POST' }))
    })
    await waitFor(() => {
      expect(screen.queryByPlaceholderText('email@empresa.com')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('user@example.com'))

    fireEvent.click(screen.getByRole('button', { name: 'Reactivar' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({ method: 'PATCH' }))
    })

    fireEvent.click(screen.getByRole('button', { name: /Acceso a roadmaps/i }))
    expect(await screen.findByText('AWS Roadmap')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('DevOps Roadmap'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"set_roadmap_access"')
      }))
    })

    fireEvent.change(screen.getByPlaceholderText('Nueva contraseña'), { target: { value: 'reset-password-123' } })
    fireEvent.click(screen.getByRole('button', { name: 'Resetear' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/users/2', expect.objectContaining({ method: 'PATCH' }))
    })
  })

  it('renders admin guards and audit log details', async () => {
    setRouter('/admin/users')
    mockAuth({ loading: true })
    const LoadingUsersPage = (await import('../pages/admin/users')).default
    render(<LoadingUsersPage />)
    expect(screen.getByText('Comprobando permisos...')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    setRouter('/admin/users')
    mockAuth()
    const UnauthorizedUsersPage = (await import('../pages/admin/users')).default
    render(<UnauthorizedUsersPage />)
    expect(screen.getByText('Necesitas una cuenta de mentor o administrador para gestionar usuarios.')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    setRouter('/admin/audit')
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse([
      {
        id: 1,
        actor_email: 'admin@example.com',
        action: 'user.create',
        entity_type: 'user',
        entity_id: '2',
        details: '{"email":"user@example.com"}',
        ip_address: '127.0.0.1',
        created_at: '2026-05-30T12:00:00.000Z'
      },
      {
        id: 2,
        actor_email: null,
        action: 'roadmap.seed',
        entity_type: 'roadmap',
        details: 'raw details',
        created_at: '2026-05-30T12:05:00.000Z'
      }
    ]))

    const AuditPage = (await import('../pages/admin/audit')).default
    render(<AuditPage />)

    expect(await screen.findByRole('heading', { name: 'Usuario creado' })).toBeInTheDocument()
    const userCardButton = screen.getByRole('button', { name: /Usuario creado/i })
    expect(userCardButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByText('user@example.com')).toBeInTheDocument()
    expect(screen.getByText('admin@example.com', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('Sistema', { selector: 'span' })).toBeInTheDocument()
    expect(screen.getByText('raw details')).toBeInTheDocument()
    expect(screen.queryByText('Se dio de alta la cuenta de user@example.com.')).not.toBeInTheDocument()
    expect(screen.queryByText('Detalle técnico')).not.toBeInTheDocument()
    expect(screen.queryByText(/"email": "user@example.com"/)).not.toBeInTheDocument()

    fireEvent.click(userCardButton)
    expect(userCardButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByText('Se dio de alta la cuenta de user@example.com.')).not.toBeInTheDocument()
    expect(screen.queryByText('Correo:')).not.toBeInTheDocument()
    expect(screen.getByText('Detalle técnico')).toBeInTheDocument()
    expect(screen.getByText(/"email": "user@example.com"/)).toBeInTheDocument()

    vi.resetModules()
    setRouter('/admin/audit')
    mockAuth()
    const UnauthorizedAuditPage = (await import('../pages/admin/audit')).default
    render(<UnauthorizedAuditPage />)
    expect(screen.getByText('Necesitas una cuenta admin para consultar auditoría.')).toBeInTheDocument()
  })

  it('previews and publishes a roadmap from pasted JSON', async () => {
    setRouter('/admin/import-roadmap')
    mockAuth({ user: adminUser, isAdmin: true })
    const normalized = {
      title: 'Roadmap de ejemplo',
      description: 'Ruta importada manualmente desde JSON.',
      duration: '2 semanas',
      category: 'Desarrollo',
      topics: ['TypeScript', 'Testing'],
      modules: [{ position: 0, title: 'Fundamentos', duration: '2 semanas' }]
    }
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ roadmap: normalized, existing: null }))
      .mockResolvedValueOnce(jsonResponse({ roadmap_id: 42, created_modules: 1, updated_modules: 0 }, 201))
    const ImportPage = (await import('../pages/admin/import-roadmap')).default
    render(<ImportPage />)

    fireEvent.click(screen.getByRole('button', { name: 'Cargar ejemplo' }))
    fireEvent.click(screen.getByRole('button', { name: 'Validar y previsualizar' }))

    expect(await screen.findByText('Vista previa válida')).toBeInTheDocument()
    expect(screen.getByText('El título es nuevo. Se creará un roadmap.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Publicar roadmap' }))
    expect(await screen.findByText('Roadmap importado correctamente')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir roadmap' })).toHaveAttribute('href', '/roadmaps/42')
    expect(fetchMock).toHaveBeenLastCalledWith('/api/roadmaps/import', expect.objectContaining({
      method: 'POST', body: expect.stringContaining('"strategy":"create"')
    }))
  })

  it('shows import guards and readable JSON and server errors', async () => {
    setRouter('/admin/import-roadmap')
    mockAuth({ loading: true })
    const LoadingImportPage = (await import('../pages/admin/import-roadmap')).default
    render(<LoadingImportPage />)
    expect(screen.getByText('Comprobando permisos...')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    mockAuth()
    const UnauthorizedImportPage = (await import('../pages/admin/import-roadmap')).default
    render(<UnauthorizedImportPage />)
    expect(screen.getByText('Necesitas una cuenta admin para importar roadmaps.')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    mockAuth({ user: adminUser, isAdmin: true })
    const ImportPage = (await import('../pages/admin/import-roadmap')).default
    render(<ImportPage />)
    fireEvent.change(screen.getByLabelText('Contenido JSON'), { target: { value: '{bad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Validar y previsualizar' }))
    expect(screen.getByRole('alert')).toHaveTextContent('No se puede leer el JSON')

    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      error: 'El roadmap contiene errores.',
      issues: [{ path: 'modules', message: 'Debe incluir al menos un módulo.' }]
    }, 400))
    fireEvent.change(screen.getByLabelText('Contenido JSON'), { target: { value: '{"title":"Ruta"}' } })
    fireEvent.click(screen.getByRole('button', { name: 'Validar y previsualizar' }))
    expect(await screen.findByText('Errores que debes corregir')).toBeInTheDocument()
    expect(screen.getByText(/Debe incluir al menos un módulo/)).toBeInTheDocument()
  })

  it('lets admins consult submitted module evidence', async () => {
    setRouter('/admin/evidences')
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse([
      {
        id: 3,
        evidence_type: 'github',
        url: 'https://github.com/example/project',
        note: 'Incluye pipeline y documentación.',
        updated_at: '2026-07-20T10:00:00.000Z',
        user_email: 'user@example.com',
        user_name: 'Ada',
        module_id: 7,
        module_title: 'CI/CD',
        roadmap_title: 'DevOps Junior'
      }
    ]))

    const EvidencesPage = (await import('../pages/admin/evidences')).default
    render(<EvidencesPage />)

    expect(await screen.findByRole('heading', { name: 'Evidencias entregadas' })).toBeInTheDocument()
    expect(screen.getByText('CI/CD')).toBeInTheDocument()
    expect(screen.getByText('Ada · user@example.com')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir evidencia' })).toHaveAttribute(
      'href',
      'https://github.com/example/project'
    )
    expect(screen.getByRole('link', { name: 'Ver módulo' })).toHaveAttribute('href', '/modules/7')

    cleanup()
    vi.resetModules()
    mockAuth()
    const UnauthorizedEvidencesPage = (await import('../pages/admin/evidences')).default
    render(<UnauthorizedEvidencesPage />)
    expect(screen.getByText('Necesitas una cuenta de mentor o administrador para consultar evidencias.')).toBeInTheDocument()
  })

  it('renders the admin dashboard with activity and stalled learners', async () => {
    setRouter('/admin')
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      generated_at: '2026-07-23T12:00:00.000Z',
      active_window_days: 30,
      paused_after_days: 14,
      overview: {
        total_users: 8,
        active_users: 5,
        started_roadmaps: 12,
        completed_roadmaps: 3,
        submitted_evidences: 6,
        stalled_users: 1
      },
      popular_roadmaps: [
        {
          roadmap_id: 10,
          title: 'DevOps Junior',
          learners_count: 6,
          active_learners_count: 4,
          completed_learners_count: 2
        }
      ],
      completed_modules: [
        {
          module_id: 100,
          title: 'CI/CD',
          roadmap_id: 10,
          roadmap_title: 'DevOps Junior',
          total_lessons: 3,
          learners_count: 5,
          completed_learners_count: 4
        }
      ],
      stalled_learners: [
        {
          user_id: 2,
          email: 'user@example.com',
          name: 'Ada',
          roadmap_id: 10,
          roadmap_title: 'DevOps Junior',
          current_module_title: 'Docker',
          completed_lessons_count: 2,
          total_lessons: 8,
          progress_percentage: 25,
          last_activity_at: '2026-06-20T10:00:00.000Z',
          inactivity_days: 33
        }
      ]
    }))

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument()
    expect(screen.getByText('Roadmaps más usados')).toBeInTheDocument()
    expect(screen.getByText('Módulos más completados')).toBeInTheDocument()
    expect(screen.getByText('Actividad y conexiones de usuarios')).toBeInTheDocument()
    expect(screen.getAllByText(/DevOps Junior/).length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('link', { name: 'CI/CD' })).toHaveAttribute('href', '/modules/100')

    cleanup()
    vi.resetModules()
    mockAuth({ user: { id: 10, email: 'mentor@example.com', role: 'mentor' }, isMentor: true })
    vi.spyOn(global, 'fetch').mockResolvedValue(jsonResponse({
      generated_at: '2026-07-23T12:00:00.000Z',
      active_window_days: 30,
      paused_after_days: 14,
      overview: {
        total_users: 2,
        active_users: 1,
        started_roadmaps: 2,
        completed_roadmaps: 1,
        submitted_evidences: 1,
        stalled_users: 0
      },
      popular_roadmaps: [],
      completed_modules: [],
      stalled_learners: []
    }))
    const MentorDashboardPage = (await import('../pages/admin/index')).default
    render(<MentorDashboardPage />)
    expect(await screen.findByText('Mis alumnos')).toBeInTheDocument()
    expect(screen.getByText('Mentor')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    mockAuth()
    const UnauthorizedDashboardPage = (await import('../pages/admin/index')).default
    render(<UnauthorizedDashboardPage />)
    expect(screen.getByText('Necesitas una cuenta de mentor o administrador para consultar el dashboard.')).toBeInTheDocument()
  })

  it('handles dashboard loading, API errors and empty metrics', async () => {
    setRouter('/admin')
    mockAuth({ loading: true })
    const LoadingDashboardPage = (await import('../pages/admin/index')).default
    render(<LoadingDashboardPage />)
    expect(screen.getByText('Comprobando permisos...')).toBeInTheDocument()

    cleanup()
    vi.resetModules()
    mockAuth({ user: adminUser, isAdmin: true })
    vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce(jsonResponse({ error: 'dashboard unavailable' }, 500))
      .mockResolvedValueOnce(jsonResponse({
        generated_at: '2026-07-23T12:00:00.000Z',
        active_window_days: 30,
        paused_after_days: 14,
        overview: {
          total_users: 0,
          active_users: 0,
          started_roadmaps: 0,
          completed_roadmaps: 0,
          submitted_evidences: 0,
          stalled_users: 0
        },
        popular_roadmaps: [],
        completed_modules: [],
        stalled_learners: []
      }))

    const DashboardPage = (await import('../pages/admin/index')).default
    render(<DashboardPage />)
    expect(await screen.findByRole('alert')).toHaveTextContent('dashboard unavailable')

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('Todavía no hay roadmaps iniciados.')).toBeInTheDocument()
    expect(screen.getByText('Todavía no hay módulos completados.')).toBeInTheDocument()
  })
})

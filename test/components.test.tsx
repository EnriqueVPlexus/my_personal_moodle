import React, { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthProvider, HEARTBEAT_INTERVAL_MS, useAuth } from '../components/AuthProvider'
import Header from '../components/Header'
import Layout from '../components/Layout'
import LessonCard from '../components/LessonCard'
import LessonForm from '../components/LessonForm'
import ModuleCard from '../components/ModuleCard'
import ModuleEvidencePanel, { ModuleEvidence } from '../components/ModuleEvidencePanel'
import ModuleForm from '../components/ModuleForm'
import ModuleLearningContent from '../components/ModuleLearningContent'
import ProgressBar from '../components/ProgressBar'
import RoadmapCard from '../components/RoadmapCard'
import RoadmapForm from '../components/RoadmapForm'

function mockFetch(response: unknown, ok = true) {
  vi.spyOn(global, 'fetch').mockResolvedValue({
    ok,
    status: ok ? 200 : 400,
    json: vi.fn().mockResolvedValue(response)
  } as any)
}

describe('cards and layout components', () => {
  it('renders cards, progress and layout chrome', () => {
    mockFetch({ user: null })

    render(
      <AuthProvider>
        <Layout>
          <RoadmapCard title="AWS Roadmap" description="Cloud path" moduleCount={11} />
          <RoadmapCard title="Single Module Roadmap" moduleCount={1} />
          <ModuleCard title="EC2" objective="Deploy compute" duration="1 semana" position={1} />
          <LessonCard title="SSH basics" />
          <ProgressBar value={125} />
        </Layout>
      </AuthProvider>
    )

    expect(screen.getByText('CanteraHub')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Avisos e incidencias' })).not.toBeInTheDocument()
    expect(screen.getByText('AWS Roadmap')).toBeInTheDocument()
    expect(screen.getByText('11 módulos')).toBeInTheDocument()
    expect(screen.getByText('1 módulo')).toBeInTheDocument()
    expect(screen.getByText('Deploy compute')).toBeInTheDocument()
    expect(screen.getByText('SSH basics')).toBeInTheDocument()
  })

  it('shows the app version in the layout footer', () => {
    vi.stubEnv('NEXT_PUBLIC_APP_VERSION', '1.2.3')
    mockFetch({ user: null })

    render(
      <AuthProvider>
        <Layout>
          <p>content</p>
        </Layout>
      </AuthProvider>
    )

    expect(screen.getByText('v1.2.3')).toBeInTheDocument()
    vi.unstubAllEnvs()
  })

  it('renders learning module detail with external links and fallback text', () => {
    render(
      <ModuleLearningContent
        module={{
          title: 'EC2',
          objective: 'Aprender cómputo',
          contents: JSON.stringify(['AMI', 'Security Groups']),
          importance: 'Base de despliegue',
          official_resources: JSON.stringify([{ label: 'Amazon EC2', url: 'https://aws.amazon.com/ec2/' }]),
          support_videos: JSON.stringify([{ label: 'Curso AWS' }]),
          practical_activity: JSON.stringify(['Crear instancia']),
          deliverable_evidence: JSON.stringify(['Captura']),
          evaluation: 'Quiz'
        }}
      />
    )

    expect(screen.getByText('Aprender cómputo')).toBeInTheDocument()
    expect(screen.getByText('AMI')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Amazon EC2/i })).toHaveAttribute('href', 'https://aws.amazon.com/ec2/')
    expect(screen.getByText('Quiz')).toBeInTheDocument()
  })
})

describe('form components', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('creates roadmaps through the API', async () => {
    const onCreate = vi.fn()
    mockFetch({ id: 1, title: 'New roadmap' })

    render(<RoadmapForm onCreate={onCreate} />)
    fireEvent.change(screen.getByPlaceholderText('Título del roadmap'), { target: { value: 'New roadmap' } })
    fireEvent.change(screen.getByPlaceholderText('Descripción (opcional)'), { target: { value: 'Description' } })
    fireEvent.click(screen.getByRole('button', { name: 'Crear roadmap' }))

    await waitFor(() => expect(onCreate).toHaveBeenCalledWith({ id: 1, title: 'New roadmap' }))
    expect(global.fetch).toHaveBeenCalledWith('/api/roadmaps', expect.objectContaining({ method: 'POST' }))
  })

  it('creates modules and lessons through the API', async () => {
    const onModuleCreate = vi.fn()
    const onLessonCreate = vi.fn()
    mockFetch({ id: 1 })

    const { rerender } = render(<ModuleForm roadmapId={1} onCreate={onModuleCreate} />)
    fireEvent.change(screen.getByPlaceholderText('Título del módulo'), { target: { value: 'IAM' } })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir módulo' }))
    await waitFor(() => expect(onModuleCreate).toHaveBeenCalled())

    rerender(<LessonForm moduleId={1} onCreate={onLessonCreate} />)
    fireEvent.change(screen.getByPlaceholderText('Título de la lección'), { target: { value: 'Roles' } })
    fireEvent.click(screen.getByRole('button', { name: 'Añadir lección' }))
    await waitFor(() => expect(onLessonCreate).toHaveBeenCalled())
  })

  it('creates, edits and removes module evidence', async () => {
    const firstEvidence: ModuleEvidence = {
      id: 3,
      evidence_type: 'github',
      url: 'https://github.com/example/project',
      note: 'Pipeline funcional',
      created_at: '2026-07-20T10:00:00.000Z',
      updated_at: '2026-07-20T10:00:00.000Z'
    }
    const updatedEvidence: ModuleEvidence = {
      ...firstEvidence,
      evidence_type: 'demo',
      url: 'https://example.com/demo',
      updated_at: '2026-07-21T12:00:00.000Z'
    }
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ evidence: firstEvidence })
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ evidence: updatedEvidence })
      } as any)
      .mockResolvedValueOnce({ ok: true, status: 204 } as any)
    vi.spyOn(window, 'confirm').mockReturnValue(true)

    function Harness() {
      const [evidence, setEvidence] = useState<ModuleEvidence | null>(null)
      return <ModuleEvidencePanel moduleId={7} evidence={evidence} onChange={setEvidence} />
    }

    render(<Harness />)
    expect(screen.getByText('Pendiente de entrega')).toBeInTheDocument()
    expect(screen.queryByText('Paso 1')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Marcar como entregada' })).toBeDisabled()

    fireEvent.change(screen.getByPlaceholderText('https://github.com/usuario/proyecto'), {
      target: { value: firstEvidence.url }
    })
    fireEvent.change(screen.getByPlaceholderText(/Describe brevemente/i), {
      target: { value: firstEvidence.note }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como entregada' }))

    expect(await screen.findByText('Pendiente de revisión')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.getByText('Entrega enviada · Pendiente de revisión')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Abrir evidencia' })).toHaveAttribute('href', firstEvidence.url)
    expect(screen.getByText('Pipeline funcional')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Editar entrega' }))
    fireEvent.change(screen.getByLabelText('Tipo de evidencia'), { target: { value: 'demo' } })
    fireEvent.change(screen.getByLabelText('Enlace'), { target: { value: updatedEvidence.url } })
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar entrega' }))

    expect(await screen.findByText('Demo', { selector: 'span' })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/evidences/modules/7', expect.objectContaining({
      method: 'PUT',
      body: expect.stringContaining('"evidence_type":"demo"')
    }))

    fireEvent.click(screen.getByRole('button', { name: 'Eliminar entrega' }))
    expect(await screen.findByText('Pendiente de entrega')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenLastCalledWith('/api/evidences/modules/7', { method: 'DELETE' })
  })

  it('shows mentor verdicts, comments and resubmit flow across review states', async () => {
    const baseEvidence: ModuleEvidence = {
      id: 4,
      user_id: 2,
      module_id: 7,
      evidence_type: 'github',
      url: 'https://github.com/example/project',
      note: 'Mi práctica',
      review_status: 'aprobado',
      admin_comment: null,
      reviewed_at: '2026-07-22T09:30:00.000Z',
      created_at: '2026-07-20T10:00:00.000Z',
      updated_at: '2026-07-21T10:00:00.000Z'
    }

    const { rerender } = render(
      <ModuleEvidencePanel moduleId={7} evidence={baseEvidence} onChange={vi.fn()} />
    )
    expect(screen.getByText('Entrega aprobada')).toBeInTheDocument()
    expect(screen.getByText(/Veredicto del mentor: Entrega aprobada/)).toBeInTheDocument()
    expect(screen.getByText('Tu mentor ha revisado y aprobado tu entrega.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Editar entrega' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Corregir y reentregar' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Eliminar entrega' })).not.toBeInTheDocument()
    expect(screen.getByText('Esta entrega ya ha sido aprobada y no se puede modificar ni eliminar.')).toBeInTheDocument()

    rerender(
      <ModuleEvidencePanel
        moduleId={7}
        evidence={{
          ...baseEvidence,
          review_status: 'requiere_cambios',
          admin_comment: 'Falta añadir pruebas en CI'
        }}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText('Requiere cambios')).toBeInTheDocument()
    expect(screen.getByText(/Veredicto del mentor: Requiere cambios/)).toBeInTheDocument()
    expect(screen.getByText('Falta añadir pruebas en CI')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Eliminar entrega' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Corregir y reentregar' }))
    expect(screen.getByRole('button', { name: 'Reentregar para corrección' })).toBeInTheDocument()

    rerender(
      <ModuleEvidencePanel
        moduleId={7}
        evidence={{
          ...baseEvidence,
          review_status: 'pendiente',
          admin_comment: 'Revisión previa'
        }}
        onChange={vi.fn()}
      />
    )
    expect(screen.getByText('Entrega enviada · Pendiente de revisión')).toBeInTheDocument()
    expect(screen.getByText(/Comentario de la revisión anterior/)).toBeInTheDocument()
    expect(screen.getByText('Revisión previa')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Editar entrega' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Eliminar entrega' })).toBeInTheDocument()
  })

  it('keeps the evidence form open and shows API errors', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValue({
      ok: false,
      json: vi.fn().mockResolvedValue({ error: 'invalid url' })
    } as any)

    render(<ModuleEvidencePanel moduleId={7} evidence={null} onChange={vi.fn()} />)
    fireEvent.change(screen.getByLabelText('Nota'), { target: { value: 'Mi entrega' } })
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como entregada' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('invalid url')
    expect(screen.getByRole('button', { name: 'Marcar como entregada' })).toBeInTheDocument()
  })
})

describe('auth provider and header', () => {
  it('shows admin navigation and logs out', async () => {
    const fetchMock = vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ user: { id: 1, email: 'admin@example.com', role: 'admin' } })
      } as any)
      .mockResolvedValueOnce({
        ok: true,
        json: vi.fn().mockResolvedValue({ ok: true })
      } as any)

    render(
      <AuthProvider>
        <Header />
      </AuthProvider>
    )

    const userToggle = await screen.findByRole('button', { name: 'admin ▼' })
    expect(screen.getByText('Mi progreso')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Avisos' })).not.toBeInTheDocument()

    const trainingToggle = screen.getByRole('button', { name: 'Formación ▼' })
    fireEvent.click(trainingToggle)
    expect(screen.getByRole('link', { name: 'Roadmaps' })).toHaveAttribute('href', '/roadmaps')
    expect(screen.getByRole('link', { name: 'Cursos de formación' })).toHaveAttribute('href', '/courses')
    fireEvent.click(trainingToggle)

    fireEvent.click(userToggle)
    const profileLink = screen.getByRole('link', { name: 'Mi perfil' })
    expect(profileLink).toHaveAttribute('href', '/profile')
    expect(screen.getByRole('link', { name: 'Avisos e incidencias' })).toHaveAttribute('href', '/issues')

    fireEvent.click(profileLink)
    expect(fetchMock).not.toHaveBeenCalledWith('/api/auth/logout', expect.anything())

    fireEvent.click(screen.getByRole('button', { name: 'Admin ▼' }))
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
    expect(screen.getByText('Usuarios')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Grupos' })).toHaveAttribute('href', '/admin/groups')
    expect(screen.getByText('Evidencias')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Importar / Gestionar SCORM' })).toHaveAttribute('href', '/admin/courses')
    expect(screen.getByText('Importar JSON')).toBeInTheDocument()
    expect(screen.getByText('Auditoría')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Incidencias' })).toHaveAttribute('href', '/admin/issues')

    fireEvent.click(screen.getByRole('button', { name: 'admin ▼' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' }))
  })

  it('exposes auth context refresh and logout', async () => {
    vi.spyOn(global, 'fetch')
      .mockResolvedValueOnce({ json: vi.fn().mockResolvedValue({ user: null }) } as any)
      .mockResolvedValueOnce({ json: vi.fn().mockResolvedValue({ user: { id: 2, email: 'user@example.com', role: 'user' } }) } as any)
      .mockResolvedValueOnce({ json: vi.fn().mockResolvedValue({ ok: true }) } as any)

    function Consumer() {
      const { user, refresh, logout } = useAuth()
      return (
        <div>
          <span>{user?.email || 'anonymous'}</span>
          <button onClick={refresh}>refresh</button>
          <button onClick={logout}>logout</button>
        </div>
      )
    }

    render(
      <AuthProvider>
        <Consumer />
      </AuthProvider>
    )

    expect(await screen.findByText('anonymous')).toBeInTheDocument()
    fireEvent.click(screen.getByText('refresh'))
    expect(await screen.findByText('user@example.com')).toBeInTheDocument()
    fireEvent.click(screen.getByText('logout'))
    await waitFor(() => expect(screen.getByText('anonymous')).toBeInTheDocument())
  })

  it('exposes mentor role helpers and canManageRoadmap from AuthProvider', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      json: vi.fn().mockResolvedValue({
        user: { id: 9, email: 'mentor@example.com', role: 'mentor', managed_roadmap_ids: [2, 5] }
      })
    } as any)

    function Consumer() {
      const { isAdmin, isMentor, managedRoadmapIds, canManageRoadmap } = useAuth()
      return (
        <div>
          <span>{`admin:${String(isAdmin)}`}</span>
          <span>{`mentor:${String(isMentor)}`}</span>
          <span>{`managed:${managedRoadmapIds.join(',')}`}</span>
          <span>{`can2:${String(canManageRoadmap(2))}`}</span>
          <span>{`can9:${String(canManageRoadmap(9))}`}</span>
        </div>
      )
    }

    render(
      <AuthProvider>
        <Consumer />
      </AuthProvider>
    )

    expect(await screen.findByText('mentor:true')).toBeInTheDocument()
    expect(screen.getByText('admin:false')).toBeInTheDocument()
    expect(screen.getByText('managed:2,5')).toBeInTheDocument()
    expect(screen.getByText('can2:true')).toBeInTheDocument()
    expect(screen.getByText('can9:false')).toBeInTheDocument()
  })

  it('shows mentor dropdown navigation without admin-only routes', async () => {
    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        user: { id: 9, email: 'mentor@example.com', name: 'Mentor', role: 'mentor', managed_roadmap_ids: [1] }
      })
    } as any)

    render(
      <AuthProvider>
        <Header />
      </AuthProvider>
    )

    const mentorToggle = await screen.findByRole('button', { name: 'Mentor ▼' })
    expect(screen.queryByRole('button', { name: 'Admin ▼' })).not.toBeInTheDocument()

    fireEvent.click(mentorToggle)
    expect(screen.getByText('Dashboard')).toBeInTheDocument()
    expect(screen.getByText('Mis alumnos')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Grupos' })).toHaveAttribute('href', '/admin/groups')
    expect(screen.getByText('Evidencias')).toBeInTheDocument()
    expect(screen.queryByText('Importar JSON')).not.toBeInTheDocument()
    expect(screen.queryByText('Importar / Gestionar SCORM')).not.toBeInTheDocument()
    expect(screen.queryByText('Auditoría')).not.toBeInTheDocument()
    expect(screen.queryByText('Incidencias')).not.toBeInTheDocument()
  })

  it('prefills ?from= on the user dropdown issues link when browsing a nested page', async () => {
    const routerMock = (globalThis as any).__NEXT_ROUTER_MOCK__
    routerMock.pathname = '/modules/[id]'
    routerMock.asPath = '/modules/4'

    vi.spyOn(global, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({ user: { id: 2, email: 'ana@example.com', role: 'user' } })
    } as any)

    render(
      <AuthProvider>
        <Header />
      </AuthProvider>
    )

    fireEvent.click(await screen.findByRole('button', { name: 'ana ▼' }))
    expect(screen.getByRole('link', { name: 'Avisos e incidencias' })).toHaveAttribute('href', '/issues?from=%2Fmodules%2F4')
  })

  it('sends lightweight heartbeat only when authenticated and tab is visible', async () => {
    vi.useFakeTimers()
    const visibilityGetter = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (url: any) => {
      if (url === '/api/auth/me') {
        return { ok: true, json: vi.fn().mockResolvedValue({ user: { id: 2, email: 'ana@example.com', role: 'user' } }) } as any
      }
      return { ok: true, json: vi.fn().mockResolvedValue({ ok: true }) } as any
    })

    try {
      const { unmount } = render(
        <AuthProvider>
          <span>logged-in</span>
        </AuthProvider>
      )

      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledWith('/api/auth/me')
      expect(fetchMock).not.toHaveBeenCalledWith('/api/auth/heartbeat', expect.anything())

      await vi.advanceTimersByTimeAsync(HEARTBEAT_INTERVAL_MS)
      expect(fetchMock).toHaveBeenCalledWith('/api/auth/heartbeat', { method: 'POST' })

      // While hidden, periodic ticks must skip heartbeat; returning to visible triggers immediately
      visibilityGetter.mockReturnValue('hidden')
      fireEvent(document, new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(HEARTBEAT_INTERVAL_MS)
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/heartbeat')).toHaveLength(1)

      visibilityGetter.mockReturnValue('visible')
      fireEvent(document, new Event('visibilitychange'))
      expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/heartbeat')).toHaveLength(2)

      unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

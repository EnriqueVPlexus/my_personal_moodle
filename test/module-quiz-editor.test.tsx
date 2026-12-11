import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ModuleQuizEditor from '../components/ModuleQuizEditor'

function jsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body)
  } as any
}

describe('ModuleQuizEditor', () => {
  beforeEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('loads bank + config, edits questions and rules, reorders, and submits PUT', async () => {
    const initialBank = {
      module_id: 4,
      roadmap_id: 1,
      title: 'EC2',
      pass_percentage: 70,
      max_attempts: 3,
      cooldown_minutes: null,
      questions: [
        {
          type: 'multiple_choice',
          question: '¿Qué es una AMI?',
          options: ['Imagen de máquina', 'Balanceador'],
          answer: 'Imagen de máquina',
          explanation: 'Plantilla inicial de EC2.'
        },
        {
          type: 'code_snippet',
          question: 'Comando para listar instancias',
          options: ['aws ec2 describe-instances', 'aws s3 ls'],
          answer: 'aws ec2 describe-instances',
          explanation: ''
        }
      ]
    }
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') return jsonResponse(initialBank, 200)
      return jsonResponse(initialBank, 200)
    })
    const onSaved = vi.fn()
    const onCancel = vi.fn()

    render(<ModuleQuizEditor moduleId={4} onSaved={onSaved} onCancel={onCancel} />)

    expect(screen.getByText('Cargando editor del quiz...')).toBeInTheDocument()
    expect(await screen.findByText('Preguntas del banco (2)')).toBeInTheDocument()
    expect(screen.getByLabelText('Porcentaje mínimo de aprobado (%)')).toHaveValue(70)
    expect(screen.getByLabelText('Máximo de intentos')).toHaveValue(3)
    expect(screen.getByLabelText('Espera entre intentos (min)')).toHaveValue(null)

    fireEvent.change(screen.getByLabelText('Porcentaje mínimo de aprobado (%)'), { target: { value: '85' } })
    fireEvent.change(screen.getByLabelText('Máximo de intentos'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Espera entre intentos (min)'), { target: { value: '15' } })

    // Change option 2 to be the correct answer on Question 1, add a 3rd option
    fireEvent.click(screen.getByLabelText('Respuesta correcta opción 2 de la pregunta 1'))
    fireEvent.change(screen.getByLabelText('Opción 2 de la pregunta 1'), { target: { value: 'Plantilla AMI' } })

    // Reorder: move question 2 up so it becomes question 1
    fireEvent.click(screen.getByRole('button', { name: 'Subir pregunta 2' }))
    expect(screen.getByLabelText('Enunciado de la pregunta 1')).toHaveValue('Comando para listar instancias')

    // Add a True/False question as question 3
    fireEvent.click(screen.getByRole('button', { name: '+ Añadir pregunta' }))
    expect(screen.getByText('Preguntas del banco (3)')).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('Tipo de pregunta 3'), { target: { value: 'true_false' } })
    fireEvent.change(screen.getByLabelText('Enunciado de la pregunta 3'), { target: { value: 'EC2 escala en varias AZ' } })
    fireEvent.click(screen.getAllByLabelText('Verdadero')[0])

    // Delete question 2 (the original Q1)
    fireEvent.click(screen.getByRole('button', { name: 'Eliminar pregunta 2' }))
    expect(screen.getByText('Preguntas del banco (2)')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Guardar quiz' }))

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1)
    })

    const putCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(putCall?.[0]).toBe('/api/quizzes/modules/4/bank')
    expect(JSON.parse(String(putCall?.[1]?.body))).toEqual({
      questions: [
        {
          type: 'code_snippet',
          question: 'Comando para listar instancias',
          options: ['aws ec2 describe-instances', 'aws s3 ls'],
          answer: 'aws ec2 describe-instances',
          explanation: ''
        },
        {
          type: 'true_false',
          question: 'EC2 escala en varias AZ',
          options: ['Verdadero', 'Falso'],
          answer: 'Verdadero',
          explanation: ''
        }
      ],
      pass_percentage: 85,
      max_attempts: null,
      cooldown_minutes: 15
    })
  })

  it('validates duplicate options client-side and surfaces server save errors', async () => {
    const bank = {
      module_id: 4,
      roadmap_id: 1,
      title: 'EC2',
      pass_percentage: null,
      max_attempts: null,
      cooldown_minutes: null,
      questions: [
        {
          type: 'multiple_choice',
          question: '¿Puerto SSH?',
          options: ['22', '80'],
          answer: '22',
          explanation: ''
        }
      ]
    }
    const fetchMock = vi.spyOn(global, 'fetch').mockImplementation(async (_url, init) => {
      if (init?.method === 'PUT') return jsonResponse({ error: 'Regla rechazada en servidor.' }, 400)
      return jsonResponse(bank, 200)
    })
    const onSaved = vi.fn()

    render(<ModuleQuizEditor moduleId={4} onSaved={onSaved} onCancel={vi.fn()} />)
    expect(await screen.findByText('Preguntas del banco (1)')).toBeInTheDocument()

    // Duplicate option -> blocked client-side before PUT
    fireEvent.change(screen.getByLabelText('Opción 2 de la pregunta 1'), { target: { value: '22' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar quiz' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Las opciones de la pregunta 1 no pueden repetirse.')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false)

    // Fix option and trigger server 400 error
    fireEvent.change(screen.getByLabelText('Opción 2 de la pregunta 1'), { target: { value: '443' } })
    fireEvent.click(screen.getByRole('button', { name: 'Guardar quiz' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Regla rechazada en servidor.')
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('shows load error and retries loading the quiz bank', async () => {
    let calls = 0
    vi.spyOn(global, 'fetch').mockImplementation(async () => {
      calls += 1
      if (calls === 1) return jsonResponse({ error: 'Error de lectura' }, 500)
      return jsonResponse({
        module_id: 4,
        roadmap_id: 1,
        title: 'EC2',
        pass_percentage: null,
        max_attempts: null,
        cooldown_minutes: null,
        questions: []
      }, 200)
    })

    render(<ModuleQuizEditor moduleId={4} onSaved={vi.fn()} onCancel={vi.fn()} />)
    expect(await screen.findByRole('alert')).toHaveTextContent('Error de lectura')

    fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
    expect(await screen.findByText('Preguntas del banco (0)')).toBeInTheDocument()
  })
})

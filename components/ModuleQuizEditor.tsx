import React, { useCallback, useEffect, useRef, useState } from 'react'
import type { EditableQuizQuestionContract, ModuleQuizBankResponse } from '../lib/contracts'

type QuestionType = EditableQuizQuestionContract['type']

type DraftQuestion = {
  id: string
  type: QuestionType
  question: string
  options: string[]
  correctIndex: number
  explanation: string
}

type Props = {
  moduleId: number
  onSaved: () => Promise<void> | void
  onCancel: () => void
}

const MAX_QUESTIONS = 50
const MAX_OPTIONS = 6

function toDraftQuestion(item: EditableQuizQuestionContract, id: string): DraftQuestion {
  if (item.type === 'true_false') {
    const isFalse = item.answer.trim().toLowerCase() === 'falso'
    return {
      id,
      type: 'true_false',
      question: item.question,
      options: ['Verdadero', 'Falso'],
      correctIndex: isFalse ? 1 : 0,
      explanation: item.explanation || ''
    }
  }

  const options = item.options.length >= 2 ? [...item.options] : [item.options[0] || '', '']
  const foundIndex = options.findIndex(opt => opt.trim().toLowerCase() === item.answer.trim().toLowerCase())
  return {
    id,
    type: item.type,
    question: item.question,
    options,
    correctIndex: foundIndex >= 0 ? foundIndex : 0,
    explanation: item.explanation || ''
  }
}

function parseOptionalInt(value: string): number | null {
  const trimmed = value.trim()
  return trimmed === '' ? null : Number(trimmed)
}

function validateAndSerialize(
  questions: DraftQuestion[],
  passPercentage: string,
  maxAttempts: string,
  cooldownMinutes: string
): { error: string } | { payload: Record<string, unknown> } {
  const parsedPass = parseOptionalInt(passPercentage)
  if (parsedPass !== null && (!Number.isInteger(parsedPass) || parsedPass < 1 || parsedPass > 100)) {
    return { error: 'El porcentaje mínimo de aprobado debe ser un entero entre 1 y 100.' }
  }

  const parsedMaxAttempts = parseOptionalInt(maxAttempts)
  if (parsedMaxAttempts !== null && (!Number.isInteger(parsedMaxAttempts) || parsedMaxAttempts < 1 || parsedMaxAttempts > 100)) {
    return { error: 'El máximo de intentos debe ser un entero entre 1 y 100.' }
  }

  const parsedCooldown = parseOptionalInt(cooldownMinutes)
  if (parsedCooldown !== null && (!Number.isInteger(parsedCooldown) || parsedCooldown < 1 || parsedCooldown > 10080)) {
    return { error: 'El tiempo de espera debe ser un entero entre 1 y 10080 minutos.' }
  }

  const serializedQuestions: EditableQuizQuestionContract[] = []
  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i]
    const num = i + 1
    const cleanQuestion = q.question.trim()
    if (!cleanQuestion) {
      return { error: `El enunciado de la pregunta ${num} no puede estar vacío.` }
    }

    if (q.type === 'true_false') {
      const answer = q.correctIndex === 1 ? 'Falso' : 'Verdadero'
      serializedQuestions.push({
        type: 'true_false',
        question: cleanQuestion,
        options: ['Verdadero', 'Falso'],
        answer,
        explanation: q.explanation.trim()
      })
      continue
    }

    const cleanOptions = q.options.map(opt => opt.trim())
    if (cleanOptions.some(opt => !opt)) {
      return { error: `Todas las opciones de la pregunta ${num} deben tener texto.` }
    }
    if (cleanOptions.length < 2) {
      return { error: `La pregunta ${num} debe tener al menos 2 opciones.` }
    }

    const seen = new Set<string>()
    for (const option of cleanOptions) {
      const key = option.toLowerCase()
      if (seen.has(key)) {
        return { error: `Las opciones de la pregunta ${num} no pueden repetirse.` }
      }
      seen.add(key)
    }

    const answer = cleanOptions[q.correctIndex]
    if (!answer) {
      return { error: `Selecciona una respuesta correcta válida en la pregunta ${num}.` }
    }

    serializedQuestions.push({
      type: q.type,
      question: cleanQuestion,
      options: cleanOptions,
      answer,
      explanation: q.explanation.trim()
    })
  }

  return {
    payload: {
      questions: serializedQuestions,
      pass_percentage: parsedPass,
      max_attempts: parsedMaxAttempts,
      cooldown_minutes: parsedCooldown
    }
  }
}

export default function ModuleQuizEditor({ moduleId, onSaved, onCancel }: Props) {
  const nextIdRef = useRef(0)
  const makeKey = useCallback(() => {
    nextIdRef.current += 1
    return `draft-${nextIdRef.current}`
  }, [])

  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [passPercentage, setPassPercentage] = useState('')
  const [maxAttempts, setMaxAttempts] = useState('')
  const [cooldownMinutes, setCooldownMinutes] = useState('')
  const [questions, setQuestions] = useState<DraftQuestion[]>([])

  const loadBank = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const res = await fetch(`/api/quizzes/modules/${moduleId}/bank`)
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setLoadError(data.error || 'No se pudo cargar el editor del quiz.')
        return
      }
      const bank = data as ModuleQuizBankResponse
      setPassPercentage(bank.pass_percentage !== null && bank.pass_percentage !== undefined ? String(bank.pass_percentage) : '')
      setMaxAttempts(bank.max_attempts !== null && bank.max_attempts !== undefined ? String(bank.max_attempts) : '')
      setCooldownMinutes(bank.cooldown_minutes !== null && bank.cooldown_minutes !== undefined ? String(bank.cooldown_minutes) : '')
      setQuestions((bank.questions || []).map(item => toDraftQuestion(item, makeKey())))
    } catch {
      setLoadError('No se pudo conectar con el servidor.')
    } finally {
      setLoading(false)
    }
  }, [makeKey, moduleId])

  useEffect(() => {
    void loadBank()
  }, [loadBank])

  function addQuestion() {
    if (questions.length >= MAX_QUESTIONS) return
    setSaveError('')
    setQuestions(current => [
      ...current,
      {
        id: makeKey(),
        type: 'multiple_choice',
        question: '',
        options: ['', ''],
        correctIndex: 0,
        explanation: ''
      }
    ])
  }

  function removeQuestion(index: number) {
    setSaveError('')
    setQuestions(current => current.filter((_, i) => i !== index))
  }

  function moveQuestion(index: number, direction: -1 | 1) {
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= questions.length) return
    setQuestions(current => {
      const next = [...current]
      ;[next[index], next[targetIndex]] = [next[targetIndex], next[index]]
      return next
    })
  }

  function updateQuestion(index: number, patch: Partial<DraftQuestion>) {
    setSaveError('')
    setQuestions(current => current.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  function handleTypeChange(index: number, nextType: QuestionType) {
    setSaveError('')
    setQuestions(current => current.map((item, i) => {
      if (i !== index) return item
      if (nextType === 'true_false') {
        const currentSelected = (item.options[item.correctIndex] || '').trim().toLowerCase()
        return {
          ...item,
          type: 'true_false',
          options: ['Verdadero', 'Falso'],
          correctIndex: currentSelected === 'falso' ? 1 : 0
        }
      }
      const wasTrueFalse = item.type === 'true_false'
        || (item.options.length === 2 && item.options[0] === 'Verdadero' && item.options[1] === 'Falso')
      return {
        ...item,
        type: nextType,
        options: wasTrueFalse ? ['', ''] : (item.options.length >= 2 ? item.options : ['', '']),
        correctIndex: wasTrueFalse ? 0 : Math.min(item.correctIndex, Math.max(0, item.options.length - 1))
      }
    }))
  }

  function updateOption(questionIndex: number, optionIndex: number, value: string) {
    setSaveError('')
    setQuestions(current => current.map((item, i) => {
      if (i !== questionIndex) return item
      const nextOptions = item.options.map((opt, oi) => (oi === optionIndex ? value : opt))
      return { ...item, options: nextOptions }
    }))
  }

  function addOption(questionIndex: number) {
    setSaveError('')
    setQuestions(current => current.map((item, i) => {
      if (i !== questionIndex || item.options.length >= MAX_OPTIONS) return item
      return { ...item, options: [...item.options, ''] }
    }))
  }

  function removeOption(questionIndex: number, optionIndex: number) {
    setSaveError('')
    setQuestions(current => current.map((item, i) => {
      if (i !== questionIndex || item.options.length <= 2) return item
      const nextOptions = item.options.filter((_, oi) => oi !== optionIndex)
      let nextCorrect = item.correctIndex
      if (optionIndex === item.correctIndex) nextCorrect = 0
      else if (optionIndex < item.correctIndex) nextCorrect = item.correctIndex - 1
      return {
        ...item,
        options: nextOptions,
        correctIndex: Math.min(nextCorrect, nextOptions.length - 1)
      }
    }))
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setSaveError('')
    const validation = validateAndSerialize(questions, passPercentage, maxAttempts, cooldownMinutes)
    if ('error' in validation) {
      setSaveError(validation.error)
      return
    }

    setSaving(true)
    try {
      const res = await fetch(`/api/quizzes/modules/${moduleId}/bank`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validation.payload)
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSaveError(data.error || 'No se pudo guardar el quiz.')
        return
      }
      await onSaved()
    } catch {
      setSaveError('No se pudo conectar con el servidor.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return <p className="mt-4 text-sm text-slate-600">Cargando editor del quiz...</p>
  }

  if (loadError) {
    return (
      <div role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 p-4 text-sm text-red-700">
        <p>{loadError}</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" onClick={() => void loadBank()} className="font-semibold underline">
            Reintentar
          </button>
          <button type="button" onClick={onCancel} className="font-semibold underline text-slate-700">
            Cancelar
          </button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="mt-5 grid gap-5 border-t border-slate-200 pt-5">
      <div className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Porcentaje mínimo de aprobado (%)
          <input
            type="number"
            min={1}
            max={100}
            value={passPercentage}
            onChange={e => { setSaveError(''); setPassPercentage(e.target.value) }}
            placeholder="70 (por defecto)"
            className="form-field bg-white"
          />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Máximo de intentos
          <input
            type="number"
            min={1}
            max={100}
            value={maxAttempts}
            onChange={e => { setSaveError(''); setMaxAttempts(e.target.value) }}
            placeholder="Sin límite"
            className="form-field bg-white"
          />
        </label>
        <label className="grid gap-1 text-sm font-medium text-slate-700">
          Espera entre intentos (min)
          <input
            type="number"
            min={1}
            max={10080}
            value={cooldownMinutes}
            onChange={e => { setSaveError(''); setCooldownMinutes(e.target.value) }}
            placeholder="Sin espera"
            className="form-field bg-white"
          />
        </label>
      </div>

      <div className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-950">
            Preguntas del banco ({questions.length})
          </h3>
          <button
            type="button"
            disabled={saving || questions.length >= MAX_QUESTIONS}
            onClick={addQuestion}
            className="secondary-action px-3 py-1.5 text-xs"
          >
            + Añadir pregunta
          </button>
        </div>

        {questions.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-600">
            No hay preguntas personalizadas en el banco. Si guardas vacío, el módulo usará el cuestionario autogenerado.
          </p>
        ) : (
          <div className="grid gap-4">
            {questions.map((question, index) => (
              <div key={question.id} className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-950">Pregunta {index + 1}</span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Subir pregunta ${index + 1}`}
                      disabled={saving || index === 0}
                      onClick={() => moveQuestion(index, -1)}
                      className="secondary-action px-2 py-1 text-xs"
                    >
                      Subir
                    </button>
                    <button
                      type="button"
                      aria-label={`Bajar pregunta ${index + 1}`}
                      disabled={saving || index === questions.length - 1}
                      onClick={() => moveQuestion(index, 1)}
                      className="secondary-action px-2 py-1 text-xs"
                    >
                      Bajar
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar pregunta ${index + 1}`}
                      disabled={saving}
                      onClick={() => removeQuestion(index)}
                      className="secondary-action px-2.5 py-1 text-xs text-red-700 hover:bg-red-50"
                    >
                      Eliminar
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-[200px_1fr]">
                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Tipo de pregunta
                    <select
                      aria-label={`Tipo de pregunta ${index + 1}`}
                      value={question.type}
                      disabled={saving}
                      onChange={e => handleTypeChange(index, e.target.value as QuestionType)}
                      className="form-field bg-white"
                    >
                      <option value="multiple_choice">Opción múltiple</option>
                      <option value="true_false">Verdadero / Falso</option>
                      <option value="code_snippet">Código / comando</option>
                    </select>
                  </label>

                  <label className="grid gap-1 text-sm font-medium text-slate-700">
                    Enunciado
                    <input
                      aria-label={`Enunciado de la pregunta ${index + 1}`}
                      value={question.question}
                      disabled={saving}
                      onChange={e => updateQuestion(index, { question: e.target.value })}
                      placeholder="Escribe la pregunta..."
                      className="form-field bg-white"
                    />
                  </label>
                </div>

                {question.type === 'true_false' ? (
                  <div className="grid gap-2">
                    <span className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                      Respuesta correcta
                    </span>
                    <div className="flex flex-wrap gap-3">
                      {['Verdadero', 'Falso'].map((label, optionIndex) => (
                        <label
                          key={label}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800"
                        >
                          <input
                            type="radio"
                            name={`tf-answer-${question.id}`}
                            checked={question.correctIndex === optionIndex}
                            disabled={saving}
                            onChange={() => updateQuestion(index, { correctIndex: optionIndex })}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">
                        Opciones (marca la correcta)
                      </span>
                      <button
                        type="button"
                        disabled={saving || question.options.length >= MAX_OPTIONS}
                        onClick={() => addOption(index)}
                        className="secondary-action px-2.5 py-1 text-xs"
                      >
                        + Añadir opción
                      </button>
                    </div>
                    <div className="grid gap-2">
                      {question.options.map((option, optionIndex) => (
                        <div key={optionIndex} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name={`correct-option-${question.id}`}
                            aria-label={`Respuesta correcta opción ${optionIndex + 1} de la pregunta ${index + 1}`}
                            checked={question.correctIndex === optionIndex}
                            disabled={saving}
                            onChange={() => updateQuestion(index, { correctIndex: optionIndex })}
                          />
                          <input
                            aria-label={`Opción ${optionIndex + 1} de la pregunta ${index + 1}`}
                            value={option}
                            disabled={saving}
                            onChange={e => updateOption(index, optionIndex, e.target.value)}
                            placeholder={`Opción ${optionIndex + 1}`}
                            className={`form-field min-w-0 flex-1 bg-white ${question.type === 'code_snippet' ? 'font-mono text-xs' : ''}`}
                          />
                          {question.options.length > 2 && (
                            <button
                              type="button"
                              aria-label={`Quitar opción ${optionIndex + 1} de la pregunta ${index + 1}`}
                              disabled={saving}
                              onClick={() => removeOption(index, optionIndex)}
                              className="secondary-action px-2 py-1.5 text-xs text-red-700 hover:bg-red-50"
                            >
                              Quitar
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <label className="grid gap-1 text-sm font-medium text-slate-700">
                  Explicación (opcional)
                  <textarea
                    rows={2}
                    aria-label={`Explicación de la pregunta ${index + 1}`}
                    value={question.explanation}
                    disabled={saving}
                    onChange={e => updateQuestion(index, { explanation: e.target.value })}
                    placeholder="Se mostrará al alumno tras responder."
                    className="form-field bg-white"
                  />
                </label>
              </div>
            ))}
          </div>
        )}
      </div>

      {saveError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {saveError}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={saving} className="primary-action">
          {saving ? 'Guardando...' : 'Guardar quiz'}
        </button>
        <button type="button" disabled={saving} onClick={onCancel} className="secondary-action">
          Cancelar
        </button>
      </div>
    </form>
  )
}

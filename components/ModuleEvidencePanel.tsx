import React, { useEffect, useState } from 'react'
import type { ModuleEvidence as ModuleEvidenceContract } from '../lib/contracts'

export type ModuleEvidence = ModuleEvidenceContract

type Props = {
  moduleId: number
  evidence: ModuleEvidence | null
  onChange: (evidence: ModuleEvidence | null) => void
}

const typeLabels: Record<ModuleEvidence['evidence_type'], string> = {
  github: 'GitHub',
  demo: 'Demo',
  document: 'Documento',
  note: 'Nota'
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(new Date(value))
}

export function getDeliveryStatusPresentation(
  hasEvidence: boolean,
  reviewStatus?: ModuleEvidence['review_status'] | null
) {
  if (!hasEvidence) {
    return {
      label: 'Pendiente de entrega',
      badgeClass: 'bg-slate-100 text-slate-700',
      itemClass: 'border-slate-200 bg-slate-50 text-slate-800',
      dotClass: 'bg-slate-400',
      summary: 'Todavía no has enviado ninguna entrega para este módulo.'
    }
  }
  if (reviewStatus === 'aprobado') {
    return {
      label: 'Entrega aprobada',
      badgeClass: 'bg-emerald-100 text-emerald-800',
      itemClass: 'border-emerald-300 bg-emerald-50 text-emerald-900',
      dotClass: 'bg-emerald-500',
      summary: 'Tu mentor ha aprobado esta entrega.'
    }
  }
  if (reviewStatus === 'requiere_cambios') {
    return {
      label: 'Requiere cambios',
      badgeClass: 'bg-amber-100 text-amber-800',
      itemClass: 'border-amber-300 bg-amber-50 text-amber-900',
      dotClass: 'bg-amber-500',
      summary: 'Tu mentor ha solicitado cambios antes de aprobarla.'
    }
  }
  return {
    label: 'Pendiente de revisión',
    badgeClass: 'bg-sky-100 text-sky-800',
    itemClass: 'border-sky-300 bg-sky-50 text-sky-900',
    dotClass: 'bg-sky-500',
    summary: 'Entrega enviada y pendiente de revisión por parte del mentor.'
  }
}

export default function ModuleEvidencePanel({ moduleId, evidence, onChange }: Props) {
  const [evidenceType, setEvidenceType] = useState<ModuleEvidence['evidence_type']>('github')
  const [url, setUrl] = useState('')
  const [note, setNote] = useState('')
  const [editing, setEditing] = useState(!evidence)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setEvidenceType(evidence?.evidence_type || 'github')
    setUrl(evidence?.url || '')
    setNote(evidence?.note || '')
    setEditing(!evidence)
  }, [evidence])

  function openEditForm() {
    if (evidence?.review_status === 'aprobado') return
    setError('')
    setEditing(true)
  }

  async function save(event: React.FormEvent) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`/api/evidences/modules/${moduleId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          evidence_type: evidenceType,
          url,
          note
        })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'No se pudo guardar la evidencia.')
        return
      }
      onChange(data.evidence)
      setEditing(false)
    } catch {
      setError('No se pudo conectar con el servidor.')
    } finally {
      setSaving(false)
    }
  }

  async function remove() {
    if (!window.confirm('¿Eliminar esta entrega?')) return
    setSaving(true)
    setError('')
    try {
      const res = await fetch(`/api/evidences/modules/${moduleId}`, { method: 'DELETE' })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.error || 'No se pudo eliminar la evidencia.')
        return
      }
      onChange(null)
      setEditing(true)
    } catch {
      setError('No se pudo conectar con el servidor.')
    } finally {
      setSaving(false)
    }
  }

  const isApproved = evidence?.review_status === 'aprobado'
  const status = getDeliveryStatusPresentation(Boolean(evidence), evidence?.review_status)
  const submitLabel = saving
    ? 'Enviando...'
    : !evidence
      ? 'Marcar como entregada'
      : evidence.review_status === 'requiere_cambios'
        ? 'Reentregar para corrección'
        : 'Actualizar entrega'

  return (
    <section id="entrega-modulo" className="panel mt-6 p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-slate-950">Entrega y corrección</h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Sube el enlace o detalle de tu práctica y márcala como entregada para que tu mentor la revise y te deje su veredicto.
          </p>
        </div>
        {evidence && !editing && !isApproved && evidence.review_status !== 'requiere_cambios' && (
          <button type="button" onClick={openEditForm} className="secondary-action shrink-0">
            Editar entrega
          </button>
        )}
      </div>

      <div aria-label="Estado de la entrega" className={`mt-4 inline-flex items-center gap-3 rounded-md border px-3.5 py-2 text-xs ${status.itemClass}`}>
        <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${status.dotClass}`} />
        <div>
          <span className="block uppercase tracking-wider opacity-75">Estado</span>
          <span className="block text-sm font-semibold">{status.label}</span>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      {evidence && (!editing || isApproved) ? (
        <div className="mt-4 space-y-4">
          {evidence.review_status === 'aprobado' && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-emerald-950">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                Veredicto del mentor: Entrega aprobada
                {evidence.reviewed_at && ` · ${formatDate(evidence.reviewed_at)}`}
              </p>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6">
                {evidence.admin_comment || 'Tu mentor ha revisado y aprobado tu entrega.'}
              </p>
            </div>
          )}

          {evidence.review_status === 'requiere_cambios' && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-amber-950">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                Veredicto del mentor: Requiere cambios
                {evidence.reviewed_at && ` · ${formatDate(evidence.reviewed_at)}`}
              </p>
              <p className="mt-1.5 whitespace-pre-wrap text-sm leading-6">
                {evidence.admin_comment || 'Tu mentor ha solicitado cambios en tu entrega antes de aprobarla.'}
              </p>
              <button type="button" onClick={openEditForm} className="primary-action mt-3">
                Corregir y reentregar
              </button>
            </div>
          )}

          {(!evidence.review_status || evidence.review_status === 'pendiente') && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sky-950">
              <p className="text-xs font-bold uppercase tracking-wider text-sky-800">
                Entrega enviada · Pendiente de revisión
              </p>
              <p className="mt-1.5 text-sm leading-6">
                Tu mentor aún no ha revisado esta entrega. Cuando la corrija verás su veredicto y comentarios aquí mismo.
              </p>
              {evidence.admin_comment && (
                <div className="mt-3 rounded-md border border-slate-200 bg-white p-3 text-slate-800">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Comentario de la revisión anterior
                    {evidence.reviewed_at && ` · ${formatDate(evidence.reviewed_at)}`}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-6">{evidence.admin_comment}</p>
                </div>
              )}
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md bg-white px-2 py-1 text-xs font-semibold text-slate-800 shadow-sm">
                {typeLabels[evidence.evidence_type]}
              </span>
              <span className="text-xs text-slate-600">Entregada el {formatDate(evidence.updated_at)}</span>
            </div>
            {evidence.url && (
              <a
                href={evidence.url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-3 block break-all text-sm font-semibold text-sky-800 underline"
              >
                Abrir evidencia
              </a>
            )}
            {evidence.note && <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-900">{evidence.note}</p>}

            {isApproved ? (
              <p className="mt-4 text-xs text-slate-500">
                Esta entrega ya ha sido aprobada y no se puede modificar ni eliminar.
              </p>
            ) : (
              <button
                type="button"
                onClick={remove}
                disabled={saving}
                className="mt-4 text-sm font-semibold text-red-700 disabled:text-slate-400"
              >
                {saving ? 'Eliminando...' : 'Eliminar entrega'}
              </button>
            )}
          </div>
        </div>
      ) : (
        <form onSubmit={save} className="mt-4 grid gap-4">
          <label className="grid gap-1.5 text-sm font-medium text-slate-700">
            Tipo de evidencia
            <select
              value={evidenceType}
              onChange={event => setEvidenceType(event.target.value as ModuleEvidence['evidence_type'])}
              className="form-field"
            >
              {Object.entries(typeLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="grid gap-1.5 text-sm font-medium text-slate-700">
            Enlace
            <input
              type="url"
              value={url}
              onChange={event => setUrl(event.target.value)}
              placeholder="https://github.com/usuario/proyecto"
              maxLength={2048}
              className="form-field"
            />
          </label>
          <label className="grid gap-1.5 text-sm font-medium text-slate-700">
            Nota
            <textarea
              value={note}
              onChange={event => setNote(event.target.value)}
              placeholder="Describe brevemente qué has entregado y qué demuestra."
              maxLength={4000}
              rows={4}
              className="form-field"
            />
          </label>
          <p className="text-xs text-slate-500">
            Añade al menos un enlace o una nota. Al enviar, la entrega quedará marcada como entregada y pendiente de revisión por parte del mentor.
            {evidence ? ' Si modificas una entrega ya revisada, volverá a estado pendiente de revisión.' : ''}
          </p>
          <div className="flex flex-wrap gap-2">
            <button disabled={saving || (!url.trim() && !note.trim())} className="primary-action">
              {submitLabel}
            </button>
            {evidence && (
              <button type="button" onClick={() => setEditing(false)} className="secondary-action">
                Cancelar
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  )
}

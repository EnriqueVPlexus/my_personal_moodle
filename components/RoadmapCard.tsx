import React from 'react'
import { formatShortDateEs } from './AccessWindowEditor'

type Props = {
  title: string
  description?: string
  moduleCount?: number
  category?: string | null
  topics?: string[]
  isManagedByMentor?: boolean
  isEnrolledAsLearner?: boolean
  accessExpiresAt?: string | null
}

export default function RoadmapCard({
  title,
  description,
  moduleCount,
  category,
  topics = [],
  isManagedByMentor = false,
  isEnrolledAsLearner = false,
  accessExpiresAt = null
}: Props) {
  const expiresLabel = formatShortDateEs(accessExpiresAt)
  return (
    <article
      className={`h-full rounded-lg border bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${
        isManagedByMentor
          ? 'border-indigo-200 hover:border-indigo-400'
          : isEnrolledAsLearner
            ? 'border-emerald-200 hover:border-emerald-400'
            : 'border-slate-200 hover:border-sky-300'
      }`}
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-sky-700">Ruta formativa</p>
            {isManagedByMentor && (
              <span className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-800">
                Mentor
              </span>
            )}
            {!isManagedByMentor && isEnrolledAsLearner && (
              <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                Cursando
              </span>
            )}
          </div>
          <h3 className="mt-2 text-lg font-semibold leading-snug text-slate-950">{title}</h3>
        </div>
        {typeof moduleCount === 'number' && (
          <span className="shrink-0 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
            {moduleCount} {moduleCount === 1 ? 'módulo' : 'módulos'}
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        <span className="rounded-md bg-sky-50 px-2.5 py-1 font-semibold text-sky-700">
          {category || 'Sin clasificar'}
        </span>
        {topics.slice(0, 3).map(topic => (
          <span key={topic} className="rounded-md bg-slate-100 px-2.5 py-1 text-slate-600">{topic}</span>
        ))}
      </div>
      {description && <p className="mt-3 line-clamp-3 text-sm leading-6 text-slate-600">{description}</p>}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-sm">
        <span className="font-medium text-slate-700">Ver itinerario</span>
        {expiresLabel ? (
          <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
            {`Disponible hasta ${expiresLabel}`}
          </span>
        ) : (
          <span className="text-sky-700">Detalles</span>
        )}
      </div>
    </article>
  )
}

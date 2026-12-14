import type { IssueCategory, IssueStatus } from './types'

export const ISSUE_CATEGORY_LABELS: Record<IssueCategory, string> = {
  bug: 'Error técnico',
  content_errata: 'Errata de contenido',
  improvement: 'Mejora / sugerencia'
}

export const ISSUE_CATEGORY_DESCRIPTIONS: Record<IssueCategory, string> = {
  bug: 'Fallos de carga, botones rotos o comportamientos inesperados.',
  content_errata: 'Errores en textos, enlaces rotos, quizzes o módulos.',
  improvement: 'Ideas para mejorar la plataforma o los roadmaps.'
}

export const ISSUE_CATEGORY_BADGE_CLASSES: Record<IssueCategory, string> = {
  bug: 'bg-rose-50 text-rose-800 border-rose-200',
  content_errata: 'bg-amber-50 text-amber-800 border-amber-200',
  improvement: 'bg-indigo-50 text-indigo-800 border-indigo-200'
}

export const ISSUE_STATUS_LABELS: Record<IssueStatus, string> = {
  open: 'Abierto',
  in_review: 'En revisión',
  resolved: 'Resuelto',
  dismissed: 'Descartado'
}

export const ISSUE_STATUS_BADGE_CLASSES: Record<IssueStatus, string> = {
  open: 'bg-sky-50 text-sky-800 border-sky-200',
  in_review: 'bg-amber-50 text-amber-800 border-amber-200',
  resolved: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  dismissed: 'bg-slate-100 text-slate-700 border-slate-200'
}

export function formatIssueDate(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeStyle: 'short'
  }).format(date)
}

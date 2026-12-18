import {
  COURSE_CATEGORIES,
  type CourseProgressStatus,
  type CourseVisibility,
  type PredefinedCourseCategory,
  type ScormVersion
} from './types'

export const COURSE_CATEGORY_LABELS: Record<PredefinedCourseCategory, string> = {
  general: 'General',
  igualdad: 'Igualdad y Diversidad',
  ciberseguridad: 'Ciberseguridad',
  compliance: 'Compliance y Ética',
  prevencion: 'Prevención (PRL)',
  habilidades: 'Habilidades y Soft Skills',
  tecnica: 'Formación Técnica',
  onboarding: 'Onboarding'
}

export const COURSE_CATEGORY_BADGE_CLASSES: Record<PredefinedCourseCategory, string> = {
  general: 'border-slate-200 bg-slate-100 text-slate-700',
  igualdad: 'border-fuchsia-200 bg-fuchsia-50 text-fuchsia-800',
  ciberseguridad: 'border-cyan-200 bg-cyan-50 text-cyan-800',
  compliance: 'border-indigo-200 bg-indigo-50 text-indigo-800',
  prevencion: 'border-amber-200 bg-amber-50 text-amber-800',
  habilidades: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  tecnica: 'border-sky-200 bg-sky-50 text-sky-800',
  onboarding: 'border-violet-200 bg-violet-50 text-violet-800'
}

const CUSTOM_CATEGORY_BADGE_CLASS = 'border-teal-200 bg-teal-50 text-teal-800'

/** Returns true when a category key belongs to the predefined corporate list. */
export function isPredefinedCourseCategory(category: string): category is PredefinedCourseCategory {
  return (COURSE_CATEGORIES as readonly string[]).includes(category)
}

/** Resolves the display label for either a predefined or a custom course category. */
export function getCourseCategoryLabel(category: string): string {
  if (isPredefinedCourseCategory(category)) {
    return COURSE_CATEGORY_LABELS[category]
  }
  const trimmed = category.trim()
  return trimmed || COURSE_CATEGORY_LABELS.general
}

/** Resolves the Tailwind badge classes for predefined or custom course categories. */
export function getCourseCategoryBadgeClass(category: string): string {
  if (isPredefinedCourseCategory(category)) {
    return COURSE_CATEGORY_BADGE_CLASSES[category]
  }
  return CUSTOM_CATEGORY_BADGE_CLASS
}

/** Builds select options containing all predefined categories plus any custom ones in `courses`. */
export function buildCourseCategoryFilterOptions(
  courses: ReadonlyArray<{ category: string }>
): Array<{ value: string; label: string }> {
  const options: Array<{ value: string; label: string }> = COURSE_CATEGORIES.map((category) => ({
    value: category,
    label: COURSE_CATEGORY_LABELS[category]
  }))
  const seen = new Set<string>(COURSE_CATEGORIES)
  const customOptions: Array<{ value: string; label: string }> = []
  for (const course of courses) {
    const trimmed = course.category.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    customOptions.push({ value: trimmed, label: trimmed })
  }
  customOptions.sort((a, b) => a.label.localeCompare(b.label, 'es'))
  return [...options, ...customOptions]
}

export const COURSE_VISIBILITY_LABELS: Record<CourseVisibility, string> = {
  all: 'Toda la empresa',
  assigned: 'Solo usuarios asignados'
}

export const COURSE_VISIBILITY_BADGE_CLASSES: Record<CourseVisibility, string> = {
  all: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  assigned: 'border-amber-200 bg-amber-50 text-amber-800'
}

export const COURSE_PROGRESS_STATUS_LABELS: Record<CourseProgressStatus, string> = {
  not_started: 'Sin empezar',
  incomplete: 'En progreso',
  completed: 'Completado',
  passed: 'Superado',
  failed: 'No superado'
}

export const COURSE_PROGRESS_STATUS_BADGE_CLASSES: Record<CourseProgressStatus, string> = {
  not_started: 'border-slate-200 bg-slate-100 text-slate-700',
  incomplete: 'border-amber-200 bg-amber-50 text-amber-800',
  completed: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  passed: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  failed: 'border-rose-200 bg-rose-50 text-rose-700'
}

export const SCORM_VERSION_LABELS: Record<ScormVersion, string> = {
  '1.2': 'SCORM 1.2',
  '2004': 'SCORM 2004'
}

/** Formats an estimated course duration in minutes for UI badges. */
export function formatCourseDuration(minutes: number | null | undefined): string | null {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) {
    return null
  }
  const rounded = Math.round(minutes)
  if (rounded < 60) {
    return `${rounded} min`
  }
  const hours = Math.floor(rounded / 60)
  const remainder = rounded % 60
  return remainder === 0 ? `${hours} h` : `${hours} h ${remainder} min`
}

/** Formats total tracked SCORM time in seconds cleanly for player and progress cards. */
export function formatTimeSpent(seconds: number | null | undefined): string {
  const safe = Math.max(0, Math.trunc(seconds ?? 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  if (hours > 0) {
    return `${hours} h ${String(minutes).padStart(2, '0')} min`
  }
  if (minutes > 0) {
    return `${minutes} min ${String(secs).padStart(2, '0')} s`
  }
  return `${secs} s`
}

/** Formats package size in bytes into human-readable B / KB / MB text. */
export function formatFileSize(bytes: number | null | undefined): string {
  const safe = Math.max(0, Math.round(bytes ?? 0))
  if (safe < 1024) return `${safe} B`
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`
  return `${(safe / (1024 * 1024)).toFixed(1)} MB`
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import {
  AccessWindowBadge,
  AccessWindowEditor,
  isoToDateInput,
  type AccessWindowDraft
} from '../../components/AccessWindowEditor'
import { useAuth } from '../../components/AuthProvider'
import CourseUserAssignmentPicker, { type AssignableUser } from '../../components/CourseUserAssignmentPicker'
import Layout from '../../components/Layout'
import type { AdminUserWithAccess } from '../../lib/contracts/admin'
import type { TrainingCourseAdminSummaryContract } from '../../lib/contracts/courses'
import {
  COURSE_CATEGORY_LABELS,
  COURSE_VISIBILITY_BADGE_CLASSES,
  COURSE_VISIBILITY_LABELS,
  SCORM_VERSION_LABELS,
  buildCourseCategoryFilterOptions,
  formatCourseDuration,
  formatFileSize,
  getCourseCategoryBadgeClass,
  getCourseCategoryLabel,
  isPredefinedCourseCategory
} from '../../lib/domains/courses/presentation'
import {
  COURSE_CATEGORIES,
  COURSE_OTHER_CATEGORY_VALUE,
  COURSE_VISIBILITIES,
  MAX_COURSE_CATEGORY_LENGTH,
  type CourseCategory,
  type CourseVisibility
} from '../../lib/domains/courses/types'
import { branding } from '../../lib/branding'

const MAX_COURSE_ZIP_BYTES = 100 * 1024 * 1024

type AdminStatusFilter = 'all' | 'published' | 'draft' | 'mandatory'

type CourseEditDraft = {
  title: string
  description: string
  category: CourseCategory
  customCategory: string
  estimatedMinutes: string
  isMandatory: boolean
  isPublished: boolean
  visibility: CourseVisibility
  startsAt: string
  expiresAt: string
  assignedUserIds: number[]
  assignedUserWindows: Record<number, AccessWindowDraft>
  hadTimedUsers: boolean
}

function resolveCategorySubmission(selected: string, custom: string): string | null {
  if (selected !== COURSE_OTHER_CATEGORY_VALUE) {
    return selected
  }
  const trimmed = custom.trim()
  return trimmed ? trimmed.slice(0, MAX_COURSE_CATEGORY_LENGTH) : null
}

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function toAssignableUser(user: AdminUserWithAccess): AssignableUser {
  return {
    id: user.id,
    name: user.name ?? null,
    email: user.email,
    role: user.role ?? 'user',
    is_active: Boolean(user.is_active),
    groups: user.groups ?? []
  }
}

export default function AdminCoursesPage() {
  const router = useRouter()
  const { user, loading: authLoading, isAdmin } = useAuth()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [courses, setCourses] = useState<TrainingCourseAdminSummaryContract[]>([])
  const [users, setUsers] = useState<AssignableUser[]>([])
  const [loadingData, setLoadingData] = useState(true)
  const [loadError, setLoadError] = useState('')

  // Import form state
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [importTitle, setImportTitle] = useState('')
  const [importDescription, setImportDescription] = useState('')
  const [importCategory, setImportCategory] = useState<CourseCategory>('general')
  const [importCustomCategory, setImportCustomCategory] = useState('')
  const [importEstimatedMinutes, setImportEstimatedMinutes] = useState('')
  const [importVisibility, setImportVisibility] = useState<CourseVisibility>('all')
  const [importMandatory, setImportMandatory] = useState(false)
  const [importPublished, setImportPublished] = useState(true)
  const [importWindow, setImportWindow] = useState<AccessWindowDraft>({ startsAt: '', expiresAt: '' })
  const [showImportWindow, setShowImportWindow] = useState(false)
  const [importAssignedUserIds, setImportAssignedUserIds] = useState<number[]>([])
  const [importAssignedUserWindows, setImportAssignedUserWindows] = useState<Record<number, AccessWindowDraft>>({})
  const [importing, setImporting] = useState(false)
  const [importError, setImportError] = useState('')
  const [importSuccess, setImportSuccess] = useState('')

  // Catalog filters
  const [searchQuery, setSearchQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<AdminStatusFilter>('all')

  // Inline edit / delete state
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editDraft, setEditDraft] = useState<CourseEditDraft | null>(null)
  const [savingEditId, setSavingEditId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [cardFeedback, setCardFeedback] = useState<
    Record<number, { type: 'success' | 'error'; message: string } | undefined>
  >({})
  const [globalFeedback, setGlobalFeedback] = useState('')

  const loadAll = useCallback(async () => {
    setLoadingData(true)
    setLoadError('')
    try {
      const [coursesRes, usersRes] = await Promise.all([
        fetch('/api/admin/courses'),
        fetch('/api/users')
      ])

      const coursesPayload = await coursesRes.json().catch(() => null)
      if (!coursesRes.ok) {
        throw new Error(coursesPayload?.error || 'No se pudieron cargar los cursos SCORM.')
      }

      setCourses(Array.isArray(coursesPayload) ? coursesPayload : [])

      if (usersRes.ok) {
        const usersPayload = await usersRes.json().catch(() => null)
        if (Array.isArray(usersPayload)) {
          setUsers((usersPayload as AdminUserWithAccess[]).map(toAssignableUser))
        }
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.')
    } finally {
      setLoadingData(false)
    }
  }, [])

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      router.push('/login?next=%2Fadmin%2Fcourses')
      return
    }
    if (!isAdmin) {
      setLoadingData(false)
      return
    }
    void loadAll()
  }, [authLoading, user, isAdmin, router, loadAll])

  const kpis = useMemo(() => {
    let published = 0
    let drafts = 0
    let mandatory = 0
    for (const course of courses) {
      if (course.is_published) published += 1
      else drafts += 1
      if (course.is_mandatory) mandatory += 1
    }
    return {
      total: courses.length,
      published,
      drafts,
      mandatory
    }
  }, [courses])

  const categoryFilterOptions = useMemo(() => buildCourseCategoryFilterOptions(courses), [courses])

  const filteredCourses = useMemo(() => {
    const query = normalizeSearchText(searchQuery)
    return courses.filter((course) => {
      if (categoryFilter !== 'all' && course.category !== categoryFilter) return false
      if (statusFilter === 'published' && !course.is_published) return false
      if (statusFilter === 'draft' && course.is_published) return false
      if (statusFilter === 'mandatory' && !course.is_mandatory) return false
      if (query) {
        const titleHit = normalizeSearchText(course.title).includes(query)
        const descHit = normalizeSearchText(course.description ?? '').includes(query)
        const catHit = normalizeSearchText(getCourseCategoryLabel(course.category)).includes(query)
        if (!titleHit && !descHit && !catHit) return false
      }
      return true
    })
  }, [courses, searchQuery, categoryFilter, statusFilter])

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    setImportError('')
    setImportSuccess('')
    const file = event.target.files?.[0] ?? null
    if (!file) {
      setSelectedFile(null)
      return
    }
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setSelectedFile(null)
      setImportError('Solo se permiten paquetes SCORM comprimidos en formato .zip.')
      return
    }
    if (file.size <= 0) {
      setSelectedFile(null)
      setImportError('El archivo .zip seleccionado está vacío.')
      return
    }
    if (file.size > MAX_COURSE_ZIP_BYTES) {
      setSelectedFile(null)
      setImportError('El paquete .zip supera el tamaño máximo permitido de 100 MB.')
      return
    }
    setSelectedFile(file)
  }

  async function handleImportSubmit(event: React.FormEvent) {
    event.preventDefault()
    setImportError('')
    setImportSuccess('')
    setGlobalFeedback('')

    if (!selectedFile) {
      setImportError('Selecciona un paquete SCORM (.zip) antes de importar.')
      return
    }
    if (!selectedFile.name.toLowerCase().endsWith('.zip')) {
      setImportError('Solo se permiten paquetes SCORM comprimidos en formato .zip.')
      return
    }
    if (selectedFile.size > MAX_COURSE_ZIP_BYTES) {
      setImportError('El paquete .zip supera el tamaño máximo permitido de 100 MB.')
      return
    }

    const trimmedMinutes = importEstimatedMinutes.trim()
    if (trimmedMinutes) {
      const parsedMinutes = Number(trimmedMinutes)
      if (!Number.isInteger(parsedMinutes) || parsedMinutes < 1 || parsedMinutes > 10000) {
        setImportError('La duración estimada debe ser un número entero entre 1 y 10000 minutos.')
        return
      }
    }

    const resolvedCategory = resolveCategorySubmission(importCategory, importCustomCategory)
    if (!resolvedCategory) {
      setImportError('Indica el nombre de la categoría personalizada.')
      return
    }

    if (importWindow.startsAt && importWindow.expiresAt && importWindow.startsAt > importWindow.expiresAt) {
      setImportError('La fecha de inicio no puede ser posterior a la fecha de caducidad.')
      return
    }
    if (importVisibility === 'assigned') {
      const invalidUser = importAssignedUserIds.find((uid) => {
        const win = importAssignedUserWindows[uid]
        return Boolean(win && win.startsAt && win.expiresAt && win.startsAt > win.expiresAt)
      })
      if (invalidUser !== undefined) {
        setImportError('La fecha de inicio no puede ser posterior a la fecha de caducidad en los usuarios asignados.')
        return
      }
    }

    const formData = new FormData()
    formData.append('file', selectedFile)
    if (importTitle.trim()) formData.append('title', importTitle.trim())
    if (importDescription.trim()) formData.append('description', importDescription.trim())
    formData.append('category', resolvedCategory)
    if (trimmedMinutes) formData.append('estimated_minutes', trimmedMinutes)
    formData.append('is_mandatory', String(importMandatory))
    formData.append('is_published', String(importPublished))
    formData.append('visibility', importVisibility)
    if (importWindow.startsAt) formData.append('starts_at', importWindow.startsAt)
    if (importWindow.expiresAt) formData.append('expires_at', importWindow.expiresAt)
    if (importVisibility === 'assigned') {
      formData.append('assigned_user_ids', JSON.stringify(importAssignedUserIds))
      const hasTimedUsers = importAssignedUserIds.some((uid) => {
        const win = importAssignedUserWindows[uid]
        return Boolean(win && (win.startsAt || win.expiresAt))
      })
      if (hasTimedUsers) {
        formData.append(
          'assigned_user_access',
          JSON.stringify(
            importAssignedUserIds.map((uid) => ({
              user_id: uid,
              starts_at: importAssignedUserWindows[uid]?.startsAt || null,
              expires_at: importAssignedUserWindows[uid]?.expiresAt || null
            }))
          )
        )
      }
    }

    setImporting(true)
    try {
      const res = await fetch('/api/courses/import', {
        method: 'POST',
        body: formData
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || 'No se pudo importar el paquete SCORM.')
      }

      const created = data as TrainingCourseAdminSummaryContract
      setCourses((prev) => [created, ...prev])
      setImportSuccess(`Curso «${created.title}» importado correctamente (${SCORM_VERSION_LABELS[created.scorm_version]}).`)
      setSelectedFile(null)
      setImportTitle('')
      setImportDescription('')
      setImportCategory('general')
      setImportCustomCategory('')
      setImportEstimatedMinutes('')
      setImportVisibility('all')
      setImportMandatory(false)
      setImportPublished(true)
      setImportWindow({ startsAt: '', expiresAt: '' })
      setShowImportWindow(false)
      setImportAssignedUserIds([])
      setImportAssignedUserWindows({})
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Error al importar el paquete SCORM.')
    } finally {
      setImporting(false)
    }
  }

  function startEditing(course: TrainingCourseAdminSummaryContract) {
    if (editingId === course.id) {
      setEditingId(null)
      setEditDraft(null)
      return
    }
    const predefined = isPredefinedCourseCategory(course.category)
    const assignedUserWindows: Record<number, AccessWindowDraft> = {}
    let hadTimedUsers = false
    for (const entry of course.assigned_user_access ?? []) {
      const startsAt = isoToDateInput(entry.starts_at)
      const expiresAt = isoToDateInput(entry.expires_at)
      if (startsAt || expiresAt) hadTimedUsers = true
      assignedUserWindows[entry.user_id] = { startsAt, expiresAt }
    }
    setEditingId(course.id)
    setEditDraft({
      title: course.title,
      description: course.description ?? '',
      category: predefined ? course.category : COURSE_OTHER_CATEGORY_VALUE,
      customCategory: predefined ? '' : course.category,
      estimatedMinutes: course.estimated_minutes !== null ? String(course.estimated_minutes) : '',
      isMandatory: course.is_mandatory,
      isPublished: course.is_published,
      visibility: course.visibility,
      startsAt: isoToDateInput(course.starts_at),
      expiresAt: isoToDateInput(course.expires_at),
      assignedUserIds: [...course.assigned_user_ids],
      assignedUserWindows,
      hadTimedUsers
    })
    setCardFeedback((prev) => ({ ...prev, [course.id]: undefined }))
  }

  async function handleSaveEdit(courseId: number) {
    if (!editDraft) return
    const trimmedTitle = editDraft.title.trim()
    if (!trimmedTitle) {
      setCardFeedback((prev) => ({
        ...prev,
        [courseId]: { type: 'error', message: 'El título no puede estar vacío.' }
      }))
      return
    }

    const resolvedCategory = resolveCategorySubmission(editDraft.category, editDraft.customCategory)
    if (!resolvedCategory) {
      setCardFeedback((prev) => ({
        ...prev,
        [courseId]: { type: 'error', message: 'Indica el nombre de la categoría personalizada.' }
      }))
      return
    }

    let estimatedMinutes: number | null = null
    const trimmedMinutes = editDraft.estimatedMinutes.trim()
    if (trimmedMinutes) {
      const parsed = Number(trimmedMinutes)
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 10000) {
        setCardFeedback((prev) => ({
          ...prev,
          [courseId]: { type: 'error', message: 'La duración estimada debe estar entre 1 y 10000 minutos.' }
        }))
        return
      }
      estimatedMinutes = parsed
    }

    if (editDraft.startsAt && editDraft.expiresAt && editDraft.startsAt > editDraft.expiresAt) {
      setCardFeedback((prev) => ({
        ...prev,
        [courseId]: { type: 'error', message: 'La fecha de inicio no puede ser posterior a la fecha de caducidad.' }
      }))
      return
    }
    if (editDraft.visibility === 'assigned') {
      const invalidUser = editDraft.assignedUserIds.find((uid) => {
        const win = editDraft.assignedUserWindows[uid]
        return Boolean(win && win.startsAt && win.expiresAt && win.startsAt > win.expiresAt)
      })
      if (invalidUser !== undefined) {
        setCardFeedback((prev) => ({
          ...prev,
          [courseId]: { type: 'error', message: 'Corrige las fechas invertidas en los usuarios asignados.' }
        }))
        return
      }
    }

    setSavingEditId(courseId)
    setCardFeedback((prev) => ({ ...prev, [courseId]: undefined }))
    try {
      const hasTimedUsers = editDraft.assignedUserIds.some((uid) => {
        const win = editDraft.assignedUserWindows[uid]
        return Boolean(win && (win.startsAt || win.expiresAt))
      })
      const assignedPayload = editDraft.visibility === 'assigned'
        ? {
            assigned_user_ids: editDraft.assignedUserIds,
            ...(hasTimedUsers || editDraft.hadTimedUsers
              ? {
                  assigned_user_access: editDraft.assignedUserIds.map((uid) => ({
                    user_id: uid,
                    starts_at: editDraft.assignedUserWindows[uid]?.startsAt || null,
                    expires_at: editDraft.assignedUserWindows[uid]?.expiresAt || null
                  }))
                }
              : {})
          }
        : {
            assigned_user_ids: [],
            ...(editDraft.hadTimedUsers ? { assigned_user_access: [] } : {})
          }

      const res = await fetch(`/api/courses/${courseId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: trimmedTitle,
          description: editDraft.description.trim() || null,
          category: resolvedCategory,
          estimated_minutes: estimatedMinutes,
          is_mandatory: editDraft.isMandatory,
          is_published: editDraft.isPublished,
          visibility: editDraft.visibility,
          starts_at: editDraft.startsAt || null,
          expires_at: editDraft.expiresAt || null,
          ...assignedPayload
        })
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || 'No se pudo actualizar el curso.')
      }

      const updated = data as TrainingCourseAdminSummaryContract
      setCourses((prev) => prev.map((item) => (item.id === courseId ? updated : item)))
      setEditingId(null)
      setEditDraft(null)
      setCardFeedback((prev) => ({
        ...prev,
        [courseId]: { type: 'success', message: 'Cambios guardados.' }
      }))
    } catch (err) {
      setCardFeedback((prev) => ({
        ...prev,
        [courseId]: { type: 'error', message: err instanceof Error ? err.message : 'Error al guardar.' }
      }))
    } finally {
      setSavingEditId(null)
    }
  }

  async function handleDelete(course: TrainingCourseAdminSummaryContract) {
    if (!window.confirm(`¿Eliminar el curso «${course.title}» y todo su historial SCORM? Esta acción no se puede deshacer.`)) {
      return
    }
    setDeletingId(course.id)
    setGlobalFeedback('')
    setCardFeedback((prev) => ({ ...prev, [course.id]: undefined }))
    try {
      const res = await fetch(`/api/courses/${course.id}`, { method: 'DELETE' })
      if (!res.ok && res.status !== 204) {
        const data = await res.json().catch(() => null)
        throw new Error(data?.error || 'No se pudo eliminar el curso.')
      }
      setCourses((prev) => prev.filter((item) => item.id !== course.id))
      if (editingId === course.id) {
        setEditingId(null)
        setEditDraft(null)
      }
      setGlobalFeedback(`Curso «${course.title}» eliminado correctamente.`)
    } catch (err) {
      setCardFeedback((prev) => ({
        ...prev,
        [course.id]: { type: 'error', message: err instanceof Error ? err.message : 'Error al eliminar.' }
      }))
    } finally {
      setDeletingId(null)
    }
  }

  return (
    <Layout>
      <Head>
        <title>{`Gestión de cursos SCORM | ${branding.productName}`}</title>
      </Head>

      <main className="app-band py-8">
        <div className="container space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-950">Gestión de cursos SCORM</h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">
                Importa paquetes SCORM 1.2 o SCORM 2004 (.zip), configura obligatoriedad y asigna cursos a toda la empresa
                o a usuarios concretos.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/admin/reports?type=course_compliance"
                className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-100"
              >
                Exportar cumplimiento
              </Link>
              <Link
                href="/courses"
                className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 shadow-sm transition hover:bg-slate-100"
              >
                Ver catálogo de alumnos
              </Link>
            </div>
          </div>

          {!authLoading && user && !isAdmin ? (
            <div role="alert" className="panel border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
              Solo los administradores pueden gestionar los cursos SCORM.
            </div>
          ) : (
            <>
              <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="panel p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Cursos totales</p>
                  <p className="mt-2 text-2xl font-bold text-slate-950">{kpis.total}</p>
                </div>
                <div className="panel p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Publicados</p>
                  <p className="mt-2 text-2xl font-bold text-emerald-700">{kpis.published}</p>
                </div>
                <div className="panel p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Borradores</p>
                  <p className="mt-2 text-2xl font-bold text-amber-700">{kpis.drafts}</p>
                </div>
                <div className="panel p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Obligatorios</p>
                  <p className="mt-2 text-2xl font-bold text-rose-700">{kpis.mandatory}</p>
                </div>
              </section>

              <section className="panel p-6">
                <div className="border-b border-slate-200 pb-4">
                  <h2 className="text-lg font-bold text-slate-950">Importar nuevo paquete SCORM (.zip)</h2>
                  <p className="mt-1 text-sm text-slate-600">
                    Sube un archivo .zip con imsmanifest.xml (SCORM 1.2 o 2004). Si dejas el título vacío, se usará el del manifiesto.
                  </p>
                </div>

                <form onSubmit={(e) => void handleImportSubmit(e)} className="mt-5 space-y-4">
                  <div className="grid gap-4 md:grid-cols-2">
                    <div className="md:col-span-2">
                      <label htmlFor="scorm-zip-file" className="block text-sm font-medium text-slate-800">
                        Paquete SCORM (.zip, máx. 100 MB)
                      </label>
                      <div className="mt-1.5 flex flex-wrap items-center gap-3">
                        <input
                          ref={fileInputRef}
                          id="scorm-zip-file"
                          type="file"
                          accept=".zip,application/zip,application/x-zip-compressed"
                          onChange={handleFileChange}
                          className="block w-full max-w-md text-sm text-slate-700 file:mr-3 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-50"
                        />
                        {selectedFile && (
                          <span className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-800">
                            {selectedFile.name} ({formatFileSize(selectedFile.size)})
                          </span>
                        )}
                      </div>
                    </div>

                    <div>
                      <label htmlFor="import-title" className="block text-sm font-medium text-slate-800">
                        Título (opcional)
                      </label>
                      <input
                        id="import-title"
                        type="text"
                        value={importTitle}
                        onChange={(e) => setImportTitle(e.target.value)}
                        maxLength={180}
                        placeholder="Se tomará de imsmanifest.xml si se deja vacío"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>

                    <div>
                      <label htmlFor="import-category" className="block text-sm font-medium text-slate-800">
                        Categoría
                      </label>
                      <select
                        id="import-category"
                        value={importCategory}
                        onChange={(e) => setImportCategory(e.target.value as CourseCategory)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                      >
                        {COURSE_CATEGORIES.map((category) => (
                          <option key={category} value={category}>
                            {COURSE_CATEGORY_LABELS[category]}
                          </option>
                        ))}
                        <option value={COURSE_OTHER_CATEGORY_VALUE}>Otros (personalizada)</option>
                      </select>
                      {importCategory === COURSE_OTHER_CATEGORY_VALUE && (
                        <div className="mt-2">
                          <label htmlFor="import-custom-category" className="block text-xs font-medium text-slate-700">
                            Categoría personalizada
                          </label>
                          <input
                            id="import-custom-category"
                            type="text"
                            value={importCustomCategory}
                            onChange={(e) => setImportCustomCategory(e.target.value)}
                            maxLength={MAX_COURSE_CATEGORY_LENGTH}
                            placeholder="Ej. Sostenibilidad ESG, Idiomas, Liderazgo…"
                            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                          />
                        </div>
                      )}
                    </div>

                    <div className="md:col-span-2">
                      <label htmlFor="import-description" className="block text-sm font-medium text-slate-800">
                        Descripción (opcional)
                      </label>
                      <textarea
                        id="import-description"
                        value={importDescription}
                        onChange={(e) => setImportDescription(e.target.value)}
                        rows={2}
                        maxLength={2000}
                        placeholder="Objetivos del curso, público recomendado o instrucciones para el empleado…"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>

                    <div>
                      <label htmlFor="import-minutes" className="block text-sm font-medium text-slate-800">
                        Duración estimada en minutos (opcional)
                      </label>
                      <input
                        id="import-minutes"
                        type="number"
                        min={1}
                        max={10000}
                        value={importEstimatedMinutes}
                        onChange={(e) => setImportEstimatedMinutes(e.target.value)}
                        placeholder="Ej. 30"
                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>

                    <div>
                      <label htmlFor="import-visibility" className="block text-sm font-medium text-slate-800">
                        Visibilidad / Asignación
                      </label>
                      <select
                        id="import-visibility"
                        value={importVisibility}
                        onChange={(e) => setImportVisibility(e.target.value as CourseVisibility)}
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                      >
                        {COURSE_VISIBILITIES.map((vis) => (
                          <option key={vis} value={vis}>
                            {COURSE_VISIBILITY_LABELS[vis]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-6 pt-1">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={importMandatory}
                        onChange={(e) => setImportMandatory(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-slate-900"
                      />
                      Curso obligatorio
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-800">
                      <input
                        type="checkbox"
                        checked={importPublished}
                        onChange={(e) => setImportPublished(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 text-slate-900"
                      />
                      Publicar inmediatamente
                    </label>
                  </div>

                  <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-slate-800">Vigencia global del curso (opcional)</span>
                        {(importWindow.startsAt || importWindow.expiresAt) && (
                          <AccessWindowBadge
                            startsAt={importWindow.startsAt ? `${importWindow.startsAt}T00:00:00.000Z` : null}
                            expiresAt={importWindow.expiresAt ? `${importWindow.expiresAt}T23:59:59.999Z` : null}
                          />
                        )}
                      </div>
                      <button
                        type="button"
                        aria-expanded={showImportWindow}
                        onClick={() => setShowImportWindow((prev) => !prev)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {showImportWindow ? 'Ocultar vigencia' : 'Configurar vigencia'}
                      </button>
                    </div>
                    {showImportWindow && (
                      <AccessWindowEditor
                        idPrefix="import-course-window"
                        startsAt={importWindow.startsAt}
                        expiresAt={importWindow.expiresAt}
                        showSaveActions={false}
                        onChange={setImportWindow}
                      />
                    )}
                  </div>

                  {importVisibility === 'assigned' && (
                    <div>
                      <p className="mb-1.5 text-sm font-medium text-slate-800">Usuarios con acceso al curso</p>
                      <CourseUserAssignmentPicker
                        users={users}
                        selectedIds={importAssignedUserIds}
                        userWindows={importAssignedUserWindows}
                        onUserWindowChange={(userId, next) =>
                          setImportAssignedUserWindows((prev) => ({ ...prev, [userId]: next }))
                        }
                        onChange={setImportAssignedUserIds}
                        idPrefix="import-assign"
                      />
                    </div>
                  )}

                  {importError && (
                    <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
                      {importError}
                    </div>
                  )}
                  {importSuccess && (
                    <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                      {importSuccess}
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={importing}
                      className="inline-flex items-center rounded-md bg-slate-950 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-700 disabled:opacity-60"
                    >
                      {importing ? 'Importando paquete…' : 'Importar curso SCORM'}
                    </button>
                  </div>
                </form>
              </section>

              <section className="space-y-4">
                <div className="panel p-4">
                  <div className="grid gap-3 md:grid-cols-[1fr_220px_200px]">
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Buscar curso por título o descripción…"
                      aria-label="Buscar cursos administrados"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                    <select
                      value={categoryFilter}
                      onChange={(e) => setCategoryFilter(e.target.value)}
                      aria-label="Filtrar cursos por categoría"
                      className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                    >
                      <option value="all">Todas las categorías</option>
                      {categoryFilterOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as AdminStatusFilter)}
                      aria-label="Filtrar cursos por publicación"
                      className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800"
                    >
                      <option value="all">Todos los estados</option>
                      <option value="published">Publicados</option>
                      <option value="draft">Borradores</option>
                      <option value="mandatory">Obligatorios</option>
                    </select>
                  </div>
                </div>

                {globalFeedback && (
                  <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
                    {globalFeedback}
                  </div>
                )}

                {loadingData ? (
                  <div className="panel p-8 text-center text-sm text-slate-500">Cargando cursos SCORM…</div>
                ) : loadError ? (
                  <div role="alert" className="panel flex flex-wrap items-center justify-between gap-4 border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
                    <span>{loadError}</span>
                    <button
                      type="button"
                      onClick={() => void loadAll()}
                      className="rounded-md bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800"
                    >
                      Reintentar
                    </button>
                  </div>
                ) : filteredCourses.length === 0 ? (
                  <div className="panel p-8 text-center text-sm text-slate-600">
                    {courses.length === 0
                      ? 'Todavía no hay ningún curso SCORM importado.'
                      : 'Ningún curso coincide con los filtros actuales.'}
                  </div>
                ) : (
                  <div className="space-y-4">
                    {filteredCourses.map((course) => {
                      const isEditing = editingId === course.id && editDraft !== null
                      const feedback = cardFeedback[course.id]
                      const durationLabel = formatCourseDuration(course.estimated_minutes)
                      const directCount = course.assigned_user_ids.length
                      const assignedGroups = course.assigned_groups ?? []
                      const assignedGroupIds = new Set(assignedGroups.map((g) => g.id))
                      const inheritedGroupsByUserId: Record<number, string[]> = {}
                      if (assignedGroupIds.size > 0) {
                        for (const candidate of users) {
                          const matchingNames = (candidate.groups ?? [])
                            .filter((g) => g.membership === 'member' && assignedGroupIds.has(g.id))
                            .map((g) => g.name)
                          if (matchingNames.length > 0) {
                            inheritedGroupsByUserId[candidate.id] = Array.from(new Set(matchingNames))
                          }
                        }
                      }
                      const assignedBadgeLabel = assignedGroups.length === 0
                        ? `Asignado (${directCount})`
                        : directCount === 0
                          ? `Asignado (${assignedGroups.length} ${assignedGroups.length === 1 ? 'grupo' : 'grupos'})`
                          : `Asignado (${directCount} ${directCount === 1 ? 'usuario' : 'usuarios'} · ${assignedGroups.length} ${assignedGroups.length === 1 ? 'grupo' : 'grupos'})`

                      return (
                        <article key={course.id} className="panel p-5">
                          <div className="flex flex-wrap items-start justify-between gap-4">
                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${getCourseCategoryBadgeClass(
                                    course.category
                                  )}`}
                                >
                                  {getCourseCategoryLabel(course.category)}
                                </span>
                                <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700">
                                  {SCORM_VERSION_LABELS[course.scorm_version]}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${
                                    course.is_published
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                      : 'border-amber-200 bg-amber-50 text-amber-800'
                                  }`}
                                >
                                  {course.is_published ? 'Publicado' : 'Borrador'}
                                </span>
                                {course.is_mandatory && (
                                  <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">
                                    Obligatorio
                                  </span>
                                )}
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                                    COURSE_VISIBILITY_BADGE_CLASSES[course.visibility]
                                  }`}
                                >
                                  {course.visibility === 'assigned'
                                    ? assignedBadgeLabel
                                    : COURSE_VISIBILITY_LABELS.all}
                                </span>
                                {(course.starts_at || course.expires_at) && (
                                  <AccessWindowBadge
                                    startsAt={course.starts_at}
                                    expiresAt={course.expires_at}
                                  />
                                )}
                              </div>

                              <h3 className="text-lg font-bold text-slate-950">{course.title}</h3>
                              {course.description && (
                                <p className="text-sm text-slate-600">{course.description}</p>
                              )}
                              <p className="text-xs text-slate-500">
                                {[
                                  `Inicio: ${course.launch_path}`,
                                  formatFileSize(course.package_size_bytes),
                                  durationLabel ? `Duración aprox. ${durationLabel}` : null,
                                  `Iniciados: ${course.learners_started}`,
                                  `Completados: ${course.learners_completed}`
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </p>
                              {assignedGroups.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-slate-600">
                                  <span className="font-medium text-slate-700">Grupos con acceso:</span>
                                  {assignedGroups.map((group) => (
                                    <Link
                                      key={group.id}
                                      href={`/admin/groups?group=${group.id}`}
                                      title={`Abrir el grupo «${group.name}»`}
                                      className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 hover:bg-sky-100"
                                    >
                                      <span>{group.name} ({group.member_count})</span>
                                      {(group.starts_at || group.expires_at) && (
                                        <AccessWindowBadge
                                          startsAt={group.starts_at}
                                          expiresAt={group.expires_at}
                                        />
                                      )}
                                    </Link>
                                  ))}
                                  {course.visibility === 'all' && (
                                    <span className="text-slate-500">(actualmente visible para todos)</span>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/courses/${course.id}`}
                                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                              >
                                Abrir visor
                              </Link>
                              <button
                                type="button"
                                onClick={() => startEditing(course)}
                                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                              >
                                {isEditing ? 'Cancelar' : 'Editar'}
                              </button>
                              <button
                                type="button"
                                disabled={deletingId === course.id}
                                onClick={() => void handleDelete(course)}
                                className="rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                              >
                                {deletingId === course.id ? 'Eliminando…' : 'Eliminar'}
                              </button>
                            </div>
                          </div>

                          {feedback && (
                            <div
                              role={feedback.type === 'error' ? 'alert' : 'status'}
                              className={`mt-3 rounded-md border px-3 py-2 text-xs font-medium ${
                                feedback.type === 'error'
                                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              }`}
                            >
                              {feedback.message}
                            </div>
                          )}

                          {isEditing && editDraft && (
                            <div className="mt-4 space-y-4 border-t border-slate-200 pt-4">
                              <div className="grid gap-4 md:grid-cols-2">
                                <div>
                                  <label
                                    htmlFor={`edit-title-${course.id}`}
                                    className="block text-xs font-semibold text-slate-700"
                                  >
                                    Título
                                  </label>
                                  <input
                                    id={`edit-title-${course.id}`}
                                    type="text"
                                    value={editDraft.title}
                                    onChange={(e) =>
                                      setEditDraft((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                                    }
                                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor={`edit-category-${course.id}`}
                                    className="block text-xs font-semibold text-slate-700"
                                  >
                                    Categoría
                                  </label>
                                  <select
                                    id={`edit-category-${course.id}`}
                                    value={editDraft.category}
                                    onChange={(e) =>
                                      setEditDraft((prev) =>
                                        prev ? { ...prev, category: e.target.value as CourseCategory } : prev
                                      )
                                    }
                                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                                  >
                                    {COURSE_CATEGORIES.map((category) => (
                                      <option key={category} value={category}>
                                        {COURSE_CATEGORY_LABELS[category]}
                                      </option>
                                    ))}
                                    <option value={COURSE_OTHER_CATEGORY_VALUE}>Otros (personalizada)</option>
                                  </select>
                                  {editDraft.category === COURSE_OTHER_CATEGORY_VALUE && (
                                    <div className="mt-2">
                                      <label
                                        htmlFor={`edit-custom-category-${course.id}`}
                                        className="block text-xs font-medium text-slate-700"
                                      >
                                        Categoría personalizada
                                      </label>
                                      <input
                                        id={`edit-custom-category-${course.id}`}
                                        type="text"
                                        value={editDraft.customCategory}
                                        onChange={(e) =>
                                          setEditDraft((prev) =>
                                            prev ? { ...prev, customCategory: e.target.value } : prev
                                          )
                                        }
                                        maxLength={MAX_COURSE_CATEGORY_LENGTH}
                                        placeholder="Ej. Sostenibilidad ESG, Idiomas…"
                                        className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                                      />
                                    </div>
                                  )}
                                </div>

                                <div className="md:col-span-2">
                                  <label
                                    htmlFor={`edit-desc-${course.id}`}
                                    className="block text-xs font-semibold text-slate-700"
                                  >
                                    Descripción
                                  </label>
                                  <textarea
                                    id={`edit-desc-${course.id}`}
                                    rows={2}
                                    value={editDraft.description}
                                    onChange={(e) =>
                                      setEditDraft((prev) => (prev ? { ...prev, description: e.target.value } : prev))
                                    }
                                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor={`edit-minutes-${course.id}`}
                                    className="block text-xs font-semibold text-slate-700"
                                  >
                                    Duración estimada (min)
                                  </label>
                                  <input
                                    id={`edit-minutes-${course.id}`}
                                    type="number"
                                    min={1}
                                    max={10000}
                                    value={editDraft.estimatedMinutes}
                                    onChange={(e) =>
                                      setEditDraft((prev) =>
                                        prev ? { ...prev, estimatedMinutes: e.target.value } : prev
                                      )
                                    }
                                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-900"
                                  />
                                </div>

                                <div>
                                  <label
                                    htmlFor={`edit-visibility-${course.id}`}
                                    className="block text-xs font-semibold text-slate-700"
                                  >
                                    Visibilidad
                                  </label>
                                  <select
                                    id={`edit-visibility-${course.id}`}
                                    value={editDraft.visibility}
                                    onChange={(e) =>
                                      setEditDraft((prev) =>
                                        prev ? { ...prev, visibility: e.target.value as CourseVisibility } : prev
                                      )
                                    }
                                    className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                                  >
                                    {COURSE_VISIBILITIES.map((vis) => (
                                      <option key={vis} value={vis}>
                                        {COURSE_VISIBILITY_LABELS[vis]}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              </div>

                              <div className="flex flex-wrap gap-6">
                                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={editDraft.isMandatory}
                                    onChange={(e) =>
                                      setEditDraft((prev) =>
                                        prev ? { ...prev, isMandatory: e.target.checked } : prev
                                      )
                                    }
                                    className="h-4 w-4 rounded border-slate-300"
                                  />
                                  Curso obligatorio
                                </label>
                                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={editDraft.isPublished}
                                    onChange={(e) =>
                                      setEditDraft((prev) =>
                                        prev ? { ...prev, isPublished: e.target.checked } : prev
                                      )
                                    }
                                    className="h-4 w-4 rounded border-slate-300"
                                  />
                                  Publicado
                                </label>
                              </div>

                              <div className="space-y-1.5">
                                <span className="block text-xs font-semibold text-slate-700">
                                  Vigencia global del curso (opcional)
                                </span>
                                <AccessWindowEditor
                                  idPrefix={`edit-course-window-${course.id}`}
                                  startsAt={editDraft.startsAt}
                                  expiresAt={editDraft.expiresAt}
                                  showSaveActions={false}
                                  onChange={(next) =>
                                    setEditDraft((prev) =>
                                      prev ? { ...prev, startsAt: next.startsAt, expiresAt: next.expiresAt } : prev
                                    )
                                  }
                                />
                              </div>

                              {editDraft.visibility === 'assigned' && (
                                <div className="space-y-2">
                                  {assignedGroups.length > 0 && (
                                    <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
                                      Además de los usuarios individuales seleccionados abajo, tienen acceso por grupo:{' '}
                                      <strong>
                                        {assignedGroups.map((g, index) => (
                                          <span key={g.id}>
                                            {index > 0 && ', '}
                                            <Link href={`/admin/groups?group=${g.id}`} className="underline">
                                              {g.name}
                                            </Link>
                                            {` (${g.member_count})`}
                                          </span>
                                        ))}
                                      </strong>
                                      .{' '}
                                      <Link href="/admin/groups" className="font-semibold text-sky-900 underline">
                                        Gestionar en Grupos
                                      </Link>
                                    </p>
                                  )}
                                  <CourseUserAssignmentPicker
                                    users={users}
                                    selectedIds={editDraft.assignedUserIds}
                                    inheritedGroupsByUserId={inheritedGroupsByUserId}
                                    userWindows={editDraft.assignedUserWindows}
                                    onUserWindowChange={(userId, next) =>
                                      setEditDraft((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              assignedUserWindows: {
                                                ...prev.assignedUserWindows,
                                                [userId]: next
                                              }
                                            }
                                          : prev
                                      )
                                    }
                                    onChange={(ids) =>
                                      setEditDraft((prev) => (prev ? { ...prev, assignedUserIds: ids } : prev))
                                    }
                                    idPrefix={`edit-assign-${course.id}`}
                                  />
                                </div>
                              )}

                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => startEditing(course)}
                                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  Cancelar
                                </button>
                                <button
                                  type="button"
                                  disabled={savingEditId === course.id}
                                  onClick={() => void handleSaveEdit(course.id)}
                                  className="rounded-md bg-slate-950 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
                                >
                                  {savingEditId === course.id ? 'Guardando…' : 'Guardar cambios'}
                                </button>
                              </div>
                            </div>
                          )}
                        </article>
                      )
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </main>
    </Layout>
  )
}

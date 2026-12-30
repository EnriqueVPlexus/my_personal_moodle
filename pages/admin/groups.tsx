import Head from 'next/head'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  AccessWindowBadge,
  AccessWindowEditor,
  isoToDateInput,
  type AccessWindowDraft
} from '../../components/AccessWindowEditor'
import { useAuth } from '../../components/AuthProvider'
import GroupMemberPicker, {
  type GroupCandidateUser,
  type SourceGroupOption
} from '../../components/GroupMemberPicker'
import Layout from '../../components/Layout'
import { branding } from '../../lib/branding'
import type {
  AdminUserWithAccess,
  TrainingCourseAdminSummaryContract,
  UserGroupDetailContract
} from '../../lib/contracts'
import { MAX_GROUP_DESCRIPTION_LENGTH, MAX_GROUP_NAME_LENGTH } from '../../lib/domains/groups/types'

type RoadmapOption = {
  id: number
  title: string
}

type GroupFormState = {
  name: string
  description: string
  memberIds: number[]
  mentorIds: number[]
  roadmapIds: number[]
  roadmapWindows: Record<number, AccessWindowDraft>
  hadTimedRoadmaps?: boolean
  courseIds: number[]
  courseWindows: Record<number, AccessWindowDraft>
  hadTimedCourses?: boolean
}

const EMPTY_FORM: GroupFormState = {
  name: '',
  description: '',
  memberIds: [],
  mentorIds: [],
  roadmapIds: [],
  roadmapWindows: {},
  hadTimedRoadmaps: false,
  courseIds: [],
  courseWindows: {},
  hadTimedCourses: false
}

function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function toggleId(current: number[], id: number): number[] {
  return current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
}

type GroupFormFieldsProps = {
  idPrefix: string
  state: GroupFormState
  onChange: (next: GroupFormState) => void
  isAdmin: boolean
  candidateMembers: GroupCandidateUser[]
  selectedFallbackMembers?: GroupCandidateUser[]
  candidateMentors: GroupCandidateUser[]
  candidateRoadmaps: RoadmapOption[]
  candidateCourses: TrainingCourseAdminSummaryContract[]
  sourceGroups: SourceGroupOption[]
  submitting: boolean
  submitLabel: string
  onSubmit: (event: FormEvent) => void
  onCancel: () => void
}

function GroupFormFields({
  idPrefix,
  state,
  onChange,
  isAdmin,
  candidateMembers,
  selectedFallbackMembers,
  candidateMentors,
  candidateRoadmaps,
  candidateCourses,
  sourceGroups,
  submitting,
  submitLabel,
  onSubmit,
  onCancel
}: GroupFormFieldsProps) {
  const [mentorSearch, setMentorSearch] = useState('')
  const [roadmapSearch, setRoadmapSearch] = useState('')
  const [courseSearch, setCourseSearch] = useState('')
  const [openWindowRoadmapId, setOpenWindowRoadmapId] = useState<number | null>(null)
  const [openWindowCourseId, setOpenWindowCourseId] = useState<number | null>(null)

  const mentorSet = useMemo(() => new Set(state.mentorIds), [state.mentorIds])
  const memberSet = useMemo(() => new Set(state.memberIds), [state.memberIds])

  const availableMemberUsers = useMemo(
    () => candidateMembers.filter((u) => !mentorSet.has(u.id)),
    [candidateMembers, mentorSet]
  )

  const filteredMentors = useMemo(() => {
    const query = normalizeSearch(mentorSearch)
    return candidateMentors.filter((m) => {
      if (memberSet.has(m.id)) return false
      if (!query) return true
      return (
        normalizeSearch(m.name ?? '').includes(query) ||
        normalizeSearch(m.email).includes(query)
      )
    })
  }, [candidateMentors, memberSet, mentorSearch])

  const filteredRoadmaps = useMemo(() => {
    const query = normalizeSearch(roadmapSearch)
    if (!query) return candidateRoadmaps
    return candidateRoadmaps.filter((r) => normalizeSearch(r.title).includes(query))
  }, [candidateRoadmaps, roadmapSearch])

  const filteredCourses = useMemo(() => {
    const query = normalizeSearch(courseSearch)
    if (!query) return candidateCourses
    return candidateCourses.filter((c) => normalizeSearch(c.title).includes(query))
  }, [candidateCourses, courseSearch])

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${idPrefix}-name`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Nombre del grupo *
          </label>
          <input
            id={`${idPrefix}-name`}
            type="text"
            required
            maxLength={MAX_GROUP_NAME_LENGTH}
            value={state.name}
            onChange={(e) => onChange({ ...state, name: e.target.value })}
            placeholder={isAdmin ? 'Ej. Grupo AWS o Grupo DevOps' : 'Ej. ConjuntoPracticas'}
            className="form-field"
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-description`} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Descripción (opcional)
          </label>
          <input
            id={`${idPrefix}-description`}
            type="text"
            maxLength={MAX_GROUP_DESCRIPTION_LENGTH}
            value={state.description}
            onChange={(e) => onChange({ ...state, description: e.target.value })}
            placeholder="Cohorte, equipo o proyecto de prácticas"
            className="form-field"
          />
        </div>
      </div>

      <div>
        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600">
          Alumnos del grupo
        </span>
        <GroupMemberPicker
          idPrefix={idPrefix}
          users={availableMemberUsers}
          selectedFallbackUsers={selectedFallbackMembers}
          sourceGroups={sourceGroups}
          selectedIds={state.memberIds}
          onChange={(memberIds) => onChange({ ...state, memberIds })}
          emptyMessage={
            isAdmin
              ? 'No hay usuarios disponibles para incluir en este grupo.'
              : 'No tienes alumnos supervisados disponibles todavía. Pide a Administración que te asigne un grupo o alumnos.'
          }
        />
      </div>

      {isAdmin && (
        <div>
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Mentores asignados ({state.mentorIds.length})
            </span>
            <span className="text-xs text-slate-500">
              Los mentores asignados supervisan automáticamente a los alumnos de este grupo.
            </span>
          </div>
          <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
            <input
              id={`${idPrefix}-mentor-search`}
              type="search"
              value={mentorSearch}
              onChange={(e) => setMentorSearch(e.target.value)}
              placeholder="Buscar mentor por nombre o correo…"
              aria-label="Buscar mentores para el grupo"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            <div className="max-h-36 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 bg-white">
              {filteredMentors.length === 0 ? (
                <p className="p-2.5 text-center text-xs text-slate-500">
                  No hay mentores disponibles para asignar.
                </p>
              ) : (
                filteredMentors.map((mentor) => {
                  const checked = state.mentorIds.includes(mentor.id)
                  const cbId = `${idPrefix}-mentor-${mentor.id}`
                  return (
                    <label
                      key={mentor.id}
                      htmlFor={cbId}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm hover:bg-slate-50"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <input
                          id={cbId}
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            onChange({ ...state, mentorIds: toggleId(state.mentorIds, mentor.id) })
                          }
                          className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-sky-500"
                        />
                        <span className="truncate font-medium text-slate-900">
                          {mentor.name?.trim() || mentor.email}
                        </span>
                      </span>
                      {mentor.name?.trim() && (
                        <span className="truncate text-xs text-slate-500">{mentor.email}</span>
                      )}
                    </label>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}

      <div className={`grid gap-4 ${isAdmin ? 'sm:grid-cols-2' : ''}`}>
        <div>
          <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600">
            Roadmaps heredados por el grupo ({state.roadmapIds.length})
          </span>
          <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
            <input
              id={`${idPrefix}-roadmap-search`}
              type="search"
              value={roadmapSearch}
              onChange={(e) => setRoadmapSearch(e.target.value)}
              placeholder="Buscar roadmap por título…"
              aria-label="Buscar roadmaps para el grupo"
              className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
            <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 bg-white">
              {candidateRoadmaps.length === 0 ? (
                <p className="p-3 text-xs text-slate-500">
                  {isAdmin
                    ? 'No hay roadmaps disponibles.'
                    : 'No tienes roadmaps asignados como mentor para vincular a este grupo.'}
                </p>
              ) : filteredRoadmaps.length === 0 ? (
                <p className="p-3 text-center text-xs text-slate-500">
                  No hay roadmaps que coincidan con la búsqueda.
                </p>
              ) : (
                filteredRoadmaps.map((roadmap) => {
                  const checked = state.roadmapIds.includes(roadmap.id)
                  const cbId = `${idPrefix}-roadmap-${roadmap.id}`
                  const win = state.roadmapWindows[roadmap.id] ?? { startsAt: '', expiresAt: '' }
                  const hasWindow = Boolean(win.startsAt || win.expiresAt)
                  const isWindowOpen = checked && openWindowRoadmapId === roadmap.id
                  return (
                    <div key={roadmap.id} className="px-3 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor={cbId}
                          className="flex min-w-0 cursor-pointer items-center gap-2 text-sm hover:text-slate-950"
                        >
                          <input
                            id={cbId}
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              const nextIds = toggleId(state.roadmapIds, roadmap.id)
                              if (checked && openWindowRoadmapId === roadmap.id) {
                                setOpenWindowRoadmapId(null)
                              }
                              const nextWindows = { ...state.roadmapWindows }
                              if (checked) {
                                delete nextWindows[roadmap.id]
                              }
                              onChange({ ...state, roadmapIds: nextIds, roadmapWindows: nextWindows })
                            }}
                            className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-sky-500"
                          />
                          <span className="truncate text-slate-800">{roadmap.title}</span>
                        </label>
                        {checked && (
                          <div className="flex shrink-0 items-center gap-1.5">
                            {hasWindow && (
                              <AccessWindowBadge
                                startsAt={win.startsAt ? `${win.startsAt}T00:00:00.000Z` : null}
                                expiresAt={win.expiresAt ? `${win.expiresAt}T23:59:59.999Z` : null}
                              />
                            )}
                            <button
                              type="button"
                              aria-label={`Configurar vigencia de ${roadmap.title}`}
                              aria-expanded={isWindowOpen}
                              onClick={() => setOpenWindowRoadmapId(isWindowOpen ? null : roadmap.id)}
                              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                            >
                              {isWindowOpen ? 'Cerrar fechas' : 'Vigencia'}
                            </button>
                          </div>
                        )}
                      </div>
                      {isWindowOpen && (
                        <AccessWindowEditor
                          idPrefix={`${idPrefix}-roadmap-${roadmap.id}`}
                          startsAt={win.startsAt}
                          expiresAt={win.expiresAt}
                          showSaveActions={false}
                          onChange={(nextWin) =>
                            onChange({
                              ...state,
                              roadmapWindows: {
                                ...state.roadmapWindows,
                                [roadmap.id]: nextWin
                              }
                            })
                          }
                        />
                      )}
                    </div>
                  )
                })
              )}
            </div>
          </div>
          {isAdmin && candidateMembers.some((u) => memberSet.has(u.id) && u.role === 'mentor') && (
            <p className="mt-1.5 text-xs text-slate-500">
              Si un mentor incluido como alumno también gestiona alguno de estos roadmaps, mantendrá su rol de mentor en ese roadmap (sin entregas).
            </p>
          )}
        </div>

        {isAdmin && (
          <div>
            <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Cursos SCORM heredados por el grupo ({state.courseIds.length})
            </span>
            <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
              <input
                id={`${idPrefix}-course-search`}
                type="search"
                value={courseSearch}
                onChange={(e) => setCourseSearch(e.target.value)}
                placeholder="Buscar curso SCORM por título…"
                aria-label="Buscar cursos SCORM para el grupo"
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
              <div className="max-h-40 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 bg-white">
                {candidateCourses.length === 0 ? (
                  <p className="p-3 text-xs text-slate-500">No hay cursos SCORM importados todavía.</p>
                ) : filteredCourses.length === 0 ? (
                  <p className="p-3 text-center text-xs text-slate-500">
                    No hay cursos SCORM que coincidan con la búsqueda.
                  </p>
                ) : (
                  filteredCourses.map((course) => {
                    const checked = state.courseIds.includes(course.id)
                    const cbId = `${idPrefix}-course-${course.id}`
                    const win = state.courseWindows[course.id] ?? { startsAt: '', expiresAt: '' }
                    const hasWindow = Boolean(win.startsAt || win.expiresAt)
                    const isWindowOpen = checked && openWindowCourseId === course.id
                    return (
                      <div key={course.id} className="px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label
                            htmlFor={cbId}
                            className="flex min-w-0 cursor-pointer items-center gap-2 text-sm hover:text-slate-950"
                          >
                            <input
                              id={cbId}
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const nextIds = toggleId(state.courseIds, course.id)
                                if (checked && openWindowCourseId === course.id) {
                                  setOpenWindowCourseId(null)
                                }
                                const nextWindows = { ...state.courseWindows }
                                if (checked) {
                                  delete nextWindows[course.id]
                                }
                                onChange({ ...state, courseIds: nextIds, courseWindows: nextWindows })
                              }}
                              className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-sky-500"
                            />
                            <span className="truncate text-slate-800">{course.title}</span>
                          </label>
                          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                            <span
                              className={`shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium ${
                                course.visibility === 'assigned'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : 'border-slate-200 bg-slate-50 text-slate-600'
                              }`}
                            >
                              {course.visibility === 'assigned' ? 'Restringido' : 'Todos (ya visible)'}
                            </span>
                            {checked && hasWindow && (
                              <AccessWindowBadge
                                startsAt={win.startsAt ? `${win.startsAt}T00:00:00.000Z` : null}
                                expiresAt={win.expiresAt ? `${win.expiresAt}T23:59:59.999Z` : null}
                              />
                            )}
                            {checked && (
                              <button
                                type="button"
                                aria-label={`Configurar vigencia de ${course.title}`}
                                aria-expanded={isWindowOpen}
                                onClick={() => setOpenWindowCourseId(isWindowOpen ? null : course.id)}
                                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                              >
                                {isWindowOpen ? 'Cerrar fechas' : 'Vigencia'}
                              </button>
                            )}
                          </div>
                        </div>
                        {isWindowOpen && (
                          <AccessWindowEditor
                            idPrefix={`${idPrefix}-course-${course.id}`}
                            startsAt={win.startsAt}
                            expiresAt={win.expiresAt}
                            showSaveActions={false}
                            onChange={(nextWin) =>
                              onChange({
                                ...state,
                                courseWindows: {
                                  ...state.courseWindows,
                                  [course.id]: nextWin
                                }
                              })
                            }
                          />
                        )}
                      </div>
                    )
                  })
                )}
              </div>
            </div>
            <p className="mt-1.5 text-xs text-slate-500">
              Los grupos conceden acceso adicional a cursos con visibilidad «Solo usuarios asignados».
            </p>
          </div>
        )}
      </div>

      {(() => {
        const invalidRoadmaps = state.roadmapIds
          .filter((rid) => {
            const win = state.roadmapWindows[rid]
            return Boolean(win && win.startsAt && win.expiresAt && win.startsAt > win.expiresAt)
          })
          .map((rid) => candidateRoadmaps.find((r) => r.id === rid)?.title ?? `#${rid}`)
        const invalidCourses = isAdmin
          ? state.courseIds
            .filter((cid) => {
              const win = state.courseWindows[cid]
              return Boolean(win && win.startsAt && win.expiresAt && win.startsAt > win.expiresAt)
            })
            .map((cid) => candidateCourses.find((c) => c.id === cid)?.title ?? `SCORM #${cid}`)
          : []
        const invalidItems = [...invalidRoadmaps, ...invalidCourses]
        const hasInvalidWindows = invalidItems.length > 0
        return (
          <div className="space-y-2 pt-1">
            {hasInvalidWindows && (
              <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                Corrige las fechas (inicio posterior a caducidad) en: {invalidItems.join(', ')}.
              </p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={onCancel} disabled={submitting} className="secondary-action">
                Cancelar
              </button>
              <button type="submit" disabled={submitting || hasInvalidWindows} className="primary-action">
                {submitting ? 'Guardando…' : submitLabel}
              </button>
            </div>
          </div>
        )
      })()}
    </form>
  )
}

export default function AdminGroupsPage() {
  const router = useRouter()
  const { user, loading: authLoading, isAdmin, isMentor, managedRoadmapIds } = useAuth()
  const canAccess = isAdmin || isMentor

  const [groups, setGroups] = useState<UserGroupDetailContract[]>([])
  const [users, setUsers] = useState<AdminUserWithAccess[]>([])
  const [roadmaps, setRoadmaps] = useState<RoadmapOption[]>([])
  const [courses, setCourses] = useState<TrainingCourseAdminSummaryContract[]>([])
  const [loadingData, setLoadingData] = useState(true)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')

  const [showCreateForm, setShowCreateForm] = useState(false)
  const [createForm, setCreateForm] = useState<GroupFormState>(EMPTY_FORM)
  const [creating, setCreating] = useState(false)

  const [editingGroupId, setEditingGroupId] = useState<number | null>(null)
  const [editForm, setEditForm] = useState<GroupFormState>(EMPTY_FORM)
  const [savingEdit, setSavingEdit] = useState(false)

  const [expandedGroupIds, setExpandedGroupIds] = useState<Record<number, boolean>>({})
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)

  const [searchQuery, setSearchQuery] = useState('')
  const [scopeFilter, setScopeFilter] = useState<'all' | 'admin' | 'mentor'>('all')
  // Deep link from user/course cards (`/admin/groups?group=<id>`): open and highlight that group.
  const [highlightedGroupId, setHighlightedGroupId] = useState<number | null>(null)
  const [deepLinkNotice, setDeepLinkNotice] = useState('')

  const loadData = useCallback(async () => {
    setLoadingData(true)
    setError('')
    try {
      const [groupsRes, usersRes, roadmapsRes, coursesRes] = await Promise.all([
        fetch('/api/admin/groups'),
        fetch('/api/users'),
        fetch('/api/roadmaps'),
        isAdmin ? fetch('/api/admin/courses') : Promise.resolve(null)
      ])

      if (groupsRes.status === 401 || usersRes.status === 401) {
        router.push('/login?next=%2Fadmin%2Fgroups')
        return
      }
      if (!groupsRes.ok) {
        const body = await groupsRes.json().catch(() => ({}))
        throw new Error(body.error || 'No se pudieron cargar los grupos.')
      }

      const [groupsData, usersData, roadmapsData] = await Promise.all([
        groupsRes.json() as Promise<UserGroupDetailContract[]>,
        usersRes.ok ? (usersRes.json() as Promise<AdminUserWithAccess[]>) : Promise.resolve([]),
        roadmapsRes.ok ? (roadmapsRes.json() as Promise<RoadmapOption[]>) : Promise.resolve([])
      ])

      setGroups(Array.isArray(groupsData) ? groupsData : [])
      setUsers(Array.isArray(usersData) ? usersData : [])
      setRoadmaps(Array.isArray(roadmapsData) ? roadmapsData : [])

      if (coursesRes && coursesRes.ok) {
        const coursesData = (await coursesRes.json()) as TrainingCourseAdminSummaryContract[]
        setCourses(Array.isArray(coursesData) ? coursesData : [])
      } else {
        setCourses([])
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al cargar los grupos.')
    } finally {
      setLoadingData(false)
    }
  }, [isAdmin, router])

  useEffect(() => {
    if (authLoading) return
    if (!user) {
      router.push('/login?next=%2Fadmin%2Fgroups')
      return
    }
    if (!canAccess) {
      setLoadingData(false)
      return
    }
    void loadData()
  }, [authLoading, user, canAccess, router, loadData])

  const deepLinkGroupId = useMemo(() => {
    const raw = Array.isArray(router.query.group) ? router.query.group[0] : router.query.group
    const parsed = Number(raw)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null
  }, [router.query.group])

  useEffect(() => {
    if (loadingData || deepLinkGroupId === null) return
    if (!groups.some(group => group.id === deepLinkGroupId)) {
      setDeepLinkNotice('El grupo enlazado no existe o no tienes permiso para verlo.')
      return
    }
    setDeepLinkNotice('')
    setSearchQuery('')
    setScopeFilter('all')
    setExpandedGroupIds(current => ({ ...current, [deepLinkGroupId]: true }))
    setHighlightedGroupId(deepLinkGroupId)
    const frame = window.requestAnimationFrame(() => {
      document.getElementById(`group-${deepLinkGroupId}`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [loadingData, deepLinkGroupId, groups])

  const candidateMembers = useMemo<GroupCandidateUser[]>(() => {
    const byId = new Map<number, GroupCandidateUser>()
    for (const u of users) {
      if (u.role === 'admin') continue
      if (isMentor && user && u.id === user.id) continue
      byId.set(u.id, {
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role ?? 'user',
        is_active: Boolean(u.is_active)
      })
    }
    if (isMentor) {
      for (const group of groups) {
        if (group.scope !== 'admin') continue
        for (const member of group.members) {
          if (user && member.id === user.id) continue
          if (!byId.has(member.id)) {
            byId.set(member.id, member)
          }
        }
      }
    }
    return Array.from(byId.values()).sort((a, b) =>
      (a.name?.trim() || a.email).localeCompare(b.name?.trim() || b.email, 'es')
    )
  }, [users, groups, isMentor, user])

  const candidateMentors = useMemo<GroupCandidateUser[]>(() => {
    if (!isAdmin) return []
    return users
      .filter((u) => u.role === 'mentor')
      .map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role ?? 'mentor',
        is_active: Boolean(u.is_active)
      }))
  }, [users, isAdmin])

  const candidateRoadmaps = useMemo<RoadmapOption[]>(() => {
    if (isAdmin) return roadmaps
    const managedSet = new Set(managedRoadmapIds)
    return roadmaps.filter((r) => managedSet.has(r.id))
  }, [roadmaps, isAdmin, managedRoadmapIds])

  const sourceGroupsForCreate = useMemo<SourceGroupOption[]>(() => {
    return groups
      .filter((g) => (isMentor ? g.scope === 'admin' : true))
      .map((g) => ({ id: g.id, name: g.name, member_ids: g.member_ids }))
  }, [groups, isMentor])

  const sourceGroupsForEdit = useMemo<SourceGroupOption[]>(() => {
    return groups
      .filter((g) => g.id !== editingGroupId && (isMentor ? g.scope === 'admin' : true))
      .map((g) => ({ id: g.id, name: g.name, member_ids: g.member_ids }))
  }, [groups, editingGroupId, isMentor])

  const filteredGroups = useMemo(() => {
    const query = normalizeSearch(searchQuery)
    return groups.filter((group) => {
      if (scopeFilter !== 'all' && group.scope !== scopeFilter) return false
      if (!query) return true
      const haystack = [
        group.name,
        group.description ?? '',
        ...group.members.flatMap((m) => [m.name ?? '', m.email]),
        ...group.mentors.flatMap((m) => [m.name ?? '', m.email]),
        ...group.roadmaps.map((r) => r.title),
        ...group.courses.map((c) => c.title)
      ].join(' ')
      return normalizeSearch(haystack).includes(query)
    })
  }, [groups, scopeFilter, searchQuery])

  async function handleCreateSubmit(event: FormEvent) {
    event.preventDefault()
    if (!createForm.name.trim()) {
      setError('El nombre del grupo es obligatorio.')
      return
    }
    setCreating(true)
    setError('')
    setFeedback('')
    try {
      const hasTimedRoadmaps = createForm.roadmapIds.some(
        (id) => Boolean(createForm.roadmapWindows[id]?.startsAt || createForm.roadmapWindows[id]?.expiresAt)
      )
      const roadmapAssignmentsPayload = hasTimedRoadmaps
        ? {
            roadmap_assignments: createForm.roadmapIds.map((id) => ({
              roadmap_id: id,
              starts_at: createForm.roadmapWindows[id]?.startsAt || null,
              expires_at: createForm.roadmapWindows[id]?.expiresAt || null
            }))
          }
        : {}
      const hasTimedCourses = createForm.courseIds.some(
        (id) => Boolean(createForm.courseWindows[id]?.startsAt || createForm.courseWindows[id]?.expiresAt)
      )
      const courseAssignmentsPayload = hasTimedCourses
        ? {
            course_assignments: createForm.courseIds.map((id) => ({
              course_id: id,
              starts_at: createForm.courseWindows[id]?.startsAt || null,
              expires_at: createForm.courseWindows[id]?.expiresAt || null
            }))
          }
        : {}
      const payload = isAdmin
        ? {
            name: createForm.name.trim(),
            description: createForm.description.trim() || null,
            member_ids: createForm.memberIds,
            mentor_ids: createForm.mentorIds,
            roadmap_ids: createForm.roadmapIds,
            ...roadmapAssignmentsPayload,
            course_ids: createForm.courseIds,
            ...courseAssignmentsPayload
          }
        : {
            name: createForm.name.trim(),
            description: createForm.description.trim() || null,
            member_ids: createForm.memberIds,
            roadmap_ids: createForm.roadmapIds,
            ...roadmapAssignmentsPayload
          }

      const res = await fetch('/api/admin/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(body.error || 'No se pudo crear el grupo.')
      }

      const created = body as UserGroupDetailContract
      setGroups((prev) => [...prev, created])
      setExpandedGroupIds((prev) => ({ ...prev, [created.id]: true }))
      setCreateForm(EMPTY_FORM)
      setShowCreateForm(false)
      setFeedback(`Grupo «${created.name}» creado correctamente.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al crear el grupo.')
    } finally {
      setCreating(false)
    }
  }

  function startEdit(group: UserGroupDetailContract) {
    setEditingGroupId(group.id)
    const roadmapWindows: Record<number, AccessWindowDraft> = {}
    let hadTimedRoadmaps = false
    for (const roadmap of group.roadmaps) {
      const startsAt = isoToDateInput(roadmap.starts_at)
      const expiresAt = isoToDateInput(roadmap.expires_at)
      if (startsAt || expiresAt) hadTimedRoadmaps = true
      roadmapWindows[roadmap.id] = { startsAt, expiresAt }
    }
    const courseWindows: Record<number, AccessWindowDraft> = {}
    let hadTimedCourses = false
    for (const course of group.courses) {
      const startsAt = isoToDateInput(course.starts_at)
      const expiresAt = isoToDateInput(course.expires_at)
      if (startsAt || expiresAt) hadTimedCourses = true
      courseWindows[course.id] = { startsAt, expiresAt }
    }
    setEditForm({
      name: group.name,
      description: group.description ?? '',
      memberIds: [...group.member_ids],
      mentorIds: [...group.mentor_ids],
      roadmapIds: [...group.roadmap_ids],
      roadmapWindows,
      hadTimedRoadmaps,
      courseIds: [...group.course_ids],
      courseWindows,
      hadTimedCourses
    })
    setExpandedGroupIds((prev) => ({ ...prev, [group.id]: true }))
    setPendingDeleteId(null)
    setError('')
    setFeedback('')
  }

  async function handleEditSubmit(event: FormEvent, groupId: number) {
    event.preventDefault()
    if (!editForm.name.trim()) {
      setError('El nombre del grupo es obligatorio.')
      return
    }
    setSavingEdit(true)
    setError('')
    setFeedback('')
    try {
      const hasTimedRoadmaps = editForm.roadmapIds.some(
        (id) => Boolean(editForm.roadmapWindows[id]?.startsAt || editForm.roadmapWindows[id]?.expiresAt)
      )
      const roadmapAssignmentsPayload = hasTimedRoadmaps || Boolean(editForm.hadTimedRoadmaps)
        ? {
            roadmap_assignments: editForm.roadmapIds.map((id) => ({
              roadmap_id: id,
              starts_at: editForm.roadmapWindows[id]?.startsAt || null,
              expires_at: editForm.roadmapWindows[id]?.expiresAt || null
            }))
          }
        : {}
      const hasTimedCourses = editForm.courseIds.some(
        (id) => Boolean(editForm.courseWindows[id]?.startsAt || editForm.courseWindows[id]?.expiresAt)
      )
      const courseAssignmentsPayload = hasTimedCourses || Boolean(editForm.hadTimedCourses)
        ? {
            course_assignments: editForm.courseIds.map((id) => ({
              course_id: id,
              starts_at: editForm.courseWindows[id]?.startsAt || null,
              expires_at: editForm.courseWindows[id]?.expiresAt || null
            }))
          }
        : {}
      const payload = isAdmin
        ? {
            name: editForm.name.trim(),
            description: editForm.description.trim() || null,
            member_ids: editForm.memberIds,
            mentor_ids: editForm.mentorIds,
            roadmap_ids: editForm.roadmapIds,
            ...roadmapAssignmentsPayload,
            course_ids: editForm.courseIds,
            ...courseAssignmentsPayload
          }
        : {
            name: editForm.name.trim(),
            description: editForm.description.trim() || null,
            member_ids: editForm.memberIds,
            roadmap_ids: editForm.roadmapIds,
            ...roadmapAssignmentsPayload
          }

      const res = await fetch(`/api/admin/groups/${groupId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(body.error || 'No se pudo actualizar el grupo.')
      }

      const updated = body as UserGroupDetailContract
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)))
      setEditingGroupId(null)
      setFeedback(`Grupo «${updated.name}» actualizado correctamente.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al actualizar el grupo.')
    } finally {
      setSavingEdit(false)
    }
  }

  async function confirmDelete(groupId: number) {
    setDeletingId(groupId)
    setError('')
    setFeedback('')
    try {
      const res = await fetch(`/api/admin/groups/${groupId}`, { method: 'DELETE' })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || 'No se pudo eliminar el grupo.')
      }
      setGroups((prev) => prev.filter((g) => g.id !== groupId))
      setPendingDeleteId(null)
      if (editingGroupId === groupId) setEditingGroupId(null)
      setFeedback('Grupo eliminado correctamente.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error al eliminar el grupo.')
    } finally {
      setDeletingId(null)
    }
  }

  const createPanelTitle = isAdmin ? '+ Nuevo grupo' : '+ Nuevo grupo propio'

  return (
    <Layout>
      <Head>
        <title>{`Gestión de grupos | ${branding.productName}`}</title>
      </Head>

      <main className="app-band py-8">
        <div className="container space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold tracking-tight text-slate-950">Gestión de grupos</h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-600">
                {isAdmin
                  ? 'Organiza alumnos en cohortes o áreas (por ejemplo AWS o DevOps), asigna mentores responsables y vincula roadmaps y cursos SCORM heredados automáticamente.'
                  : 'Consulta los grupos asignados por administración y crea subgrupos propios combinando alumnos bajo tu supervisión.'}
              </p>
            </div>
            {canAccess && (
              <div className="flex flex-wrap gap-2">
                <Link href="/admin/reports?type=group_summary" className="secondary-action">
                  Exportar reporte
                </Link>
                <Link href="/admin/users" className="secondary-action">
                  {isAdmin ? 'Ir a Usuarios' : 'Mis alumnos'}
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateForm((prev) => !prev)
                    setError('')
                    setFeedback('')
                  }}
                  className="primary-action"
                >
                  {showCreateForm ? 'Cerrar formulario' : createPanelTitle}
                </button>
              </div>
            )}
          </div>

          {!authLoading && user && !canAccess ? (
            <div role="alert" className="panel border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
              Solo los administradores y mentores pueden gestionar grupos.
            </div>
          ) : (
            <>
              {error && (
                <div role="alert" className="panel border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                  {error}
                </div>
              )}

              {feedback && (
                <div role="status" className="panel border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
                  {feedback}
                </div>
              )}

              {showCreateForm && (
                <section className="panel p-5">
                  <div className="mb-4 border-b border-slate-100 pb-3">
                    <h2 className="text-lg font-bold text-slate-950">
                      {isAdmin ? 'Crear grupo de formación' : 'Crear subgrupo con tus alumnos'}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {isAdmin
                        ? 'Los alumnos incluidos heredarán automáticamente los roadmaps y cursos SCORM del grupo.'
                        : 'Puedes filtrar alumnos por su grupo de origen (p. ej. AWS y DevOps) para combinarlos en un nuevo grupo de prácticas.'}
                    </p>
                  </div>
                  <GroupFormFields
                    idPrefix="create-group"
                    state={createForm}
                    onChange={setCreateForm}
                    isAdmin={isAdmin}
                    candidateMembers={candidateMembers}
                    candidateMentors={candidateMentors}
                    candidateRoadmaps={candidateRoadmaps}
                    candidateCourses={courses}
                    sourceGroups={sourceGroupsForCreate}
                    submitting={creating}
                    submitLabel={isAdmin ? 'Crear grupo' : 'Crear subgrupo'}
                    onSubmit={handleCreateSubmit}
                    onCancel={() => {
                      setShowCreateForm(false)
                      setCreateForm(EMPTY_FORM)
                    }}
                  />
                </section>
              )}

              <section className="panel p-4">
                <div className="grid gap-3 sm:grid-cols-[1fr_220px]">
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar grupo, alumno, mentor o roadmap…"
                    aria-label="Buscar grupos"
                    className="form-field"
                  />
                  <select
                    aria-label="Filtrar por tipo de grupo"
                    value={scopeFilter}
                    onChange={(e) => setScopeFilter(e.target.value as 'all' | 'admin' | 'mentor')}
                    className="form-field"
                  >
                    <option value="all">Todos los grupos</option>
                    <option value="admin">Grupos base (Admin)</option>
                    <option value="mentor">Subgrupos de mentor</option>
                  </select>
                </div>
              </section>

              {deepLinkNotice && (
                <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {deepLinkNotice}
                </p>
              )}

              {loadingData ? (
                <div className="panel p-8 text-center text-sm text-slate-500">Cargando grupos…</div>
              ) : filteredGroups.length === 0 ? (
                <div className="panel p-8 text-center text-sm text-slate-500">
                  {groups.length === 0
                    ? 'Aún no hay grupos creados.'
                    : 'Ningún grupo coincide con los filtros actuales.'}
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredGroups.map((group) => {
                    const isExpanded = Boolean(expandedGroupIds[group.id])
                    const isEditing = editingGroupId === group.id
                    const isDeleting = deletingId === group.id

                    return (
                      <article
                        key={group.id}
                        id={`group-${group.id}`}
                        className={`panel scroll-mt-24 p-5 ${highlightedGroupId === group.id ? 'ring-2 ring-sky-400' : ''}`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h2 className="text-lg font-bold text-slate-950">{group.name}</h2>
                              {!group.can_edit && (
                                <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
                                  Solo lectura
                                </span>
                              )}
                            </div>

                            {group.description && (
                              <p className="mt-1 text-sm text-slate-600">{group.description}</p>
                            )}

                            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                              <span>
                                <strong>{group.members.length}</strong>{' '}
                                {group.members.length === 1 ? 'alumno' : 'alumnos'}
                              </span>
                              <span>
                                <strong>{group.mentors.length}</strong>{' '}
                                {group.mentors.length === 1 ? 'mentor' : 'mentores'}
                              </span>
                              <span>
                                <strong>{group.roadmaps.length}</strong>{' '}
                                {group.roadmaps.length === 1 ? 'roadmap' : 'roadmaps'}
                              </span>
                              <span>
                                <strong>{group.courses.length}</strong>{' '}
                                {group.courses.length === 1 ? 'curso SCORM' : 'cursos SCORM'}
                              </span>
                              {(group.created_by_name || group.created_by_email) && (
                                <span>
                                  Creado por {group.created_by_name || group.created_by_email}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              onClick={() =>
                                setExpandedGroupIds((prev) => ({ ...prev, [group.id]: !isExpanded }))
                              }
                              className="secondary-action"
                            >
                              {isExpanded ? 'Ocultar detalle' : 'Ver detalle'}
                            </button>

                            {group.can_edit && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => (isEditing ? setEditingGroupId(null) : startEdit(group))}
                                  className="secondary-action"
                                >
                                  {isEditing ? 'Cerrar edición' : 'Editar'}
                                </button>

                                {pendingDeleteId === group.id ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => void confirmDelete(group.id)}
                                      className="rounded-md bg-rose-700 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-800 disabled:opacity-50"
                                    >
                                      {isDeleting ? 'Eliminando…' : 'Confirmar'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => setPendingDeleteId(null)}
                                      className="secondary-action"
                                    >
                                      Cancelar
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteId(group.id)}
                                    className="rounded-md border border-rose-300 bg-white px-3 py-2 text-sm font-semibold text-rose-700 transition hover:bg-rose-50"
                                  >
                                    Eliminar
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>

                        {isExpanded && !isEditing && (
                          <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
                            <div>
                              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                Alumnos ({group.members.length})
                              </h3>
                              {group.members.length === 0 ? (
                                <p className="mt-1 text-xs text-slate-400">Sin alumnos asignados.</p>
                              ) : (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {group.members.map((member) => (
                                    <span
                                      key={member.id}
                                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700"
                                    >
                                      {member.name?.trim() || member.email}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div>
                              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                Mentores ({group.mentors.length})
                              </h3>
                              {group.mentors.length === 0 ? (
                                <p className="mt-1 text-xs text-slate-400">Sin mentores asignados.</p>
                              ) : (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {group.mentors.map((mentor) => (
                                    <span
                                      key={mentor.id}
                                      className="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-xs font-medium text-violet-800"
                                    >
                                      {mentor.name?.trim() || mentor.email}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div>
                              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                Roadmaps heredados ({group.roadmaps.length})
                              </h3>
                              {group.roadmaps.length === 0 ? (
                                <p className="mt-1 text-xs text-slate-400">Sin roadmaps vinculados.</p>
                              ) : (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {group.roadmaps.map((roadmap) => (
                                    <span
                                      key={roadmap.id}
                                      className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800"
                                    >
                                      <span>{roadmap.title}</span>
                                      <AccessWindowBadge
                                        startsAt={roadmap.starts_at}
                                        expiresAt={roadmap.expires_at}
                                      />
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div>
                              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                                Cursos SCORM heredados ({group.courses.length})
                              </h3>
                              {group.courses.length === 0 ? (
                                <p className="mt-1 text-xs text-slate-400">Sin cursos SCORM vinculados.</p>
                              ) : (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {group.courses.map((course) => (
                                    <span
                                      key={course.id}
                                      className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800"
                                    >
                                      <span>{course.title}</span>
                                      <AccessWindowBadge
                                        startsAt={course.starts_at}
                                        expiresAt={course.expires_at}
                                      />
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        {isEditing && (
                          <div className="mt-4 border-t border-slate-100 pt-4">
                            <GroupFormFields
                              idPrefix={`edit-group-${group.id}`}
                              state={editForm}
                              onChange={setEditForm}
                              isAdmin={isAdmin}
                              candidateMembers={candidateMembers}
                              selectedFallbackMembers={group.members}
                              candidateMentors={candidateMentors}
                              candidateRoadmaps={candidateRoadmaps}
                              candidateCourses={courses}
                              sourceGroups={sourceGroupsForEdit}
                              submitting={savingEdit}
                              submitLabel="Guardar cambios"
                              onSubmit={(e) => void handleEditSubmit(e, group.id)}
                              onCancel={() => setEditingGroupId(null)}
                            />
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </main>
    </Layout>
  )
}

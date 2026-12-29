import React, { useEffect, useMemo, useState } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import {
  AccessWindowBadge,
  AccessWindowEditor,
  isoToDateInput,
  type AccessWindowDraft
} from '../../components/AccessWindowEditor'
import Layout from '../../components/Layout'
import { useAuth } from '../../components/AuthProvider'
import { branding } from '../../lib/branding'
import type { AdminUserWithAccess, CatalogRoadmap } from '../../lib/contracts'
import type { UserRole } from '../../lib/domains/auth/roles'

type UserRow = AdminUserWithAccess
type RoadmapRow = Pick<CatalogRoadmap, 'id' | 'title'>

type AssignmentItem = {
  id: number
  label: string
  hint?: string
}

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Admin',
  mentor: 'Mentor',
  user: 'Alumno'
}

function getRoleBadge(role: string | null) {
  if (role === 'admin') return { label: ROLE_LABELS.admin, className: 'border border-sky-200 bg-sky-50 text-sky-800' }
  if (role === 'mentor') return { label: ROLE_LABELS.mentor, className: 'border border-indigo-200 bg-indigo-50 text-indigo-800' }
  return { label: ROLE_LABELS.user, className: 'border border-slate-200 bg-white text-slate-700' }
}

/** What a role change does to this account (mirrors the set_role cascade in admin/service.ts). */
function roleChangeHint(role: string | null) {
  if (role === 'mentor') {
    return 'Cambiar el rol cierra sus sesiones. Deja de gestionar sus roadmaps, sus alumnos a cargo y la mentoría de sus grupos; sus subgrupos pasan a ser grupos de admin y los alumnos conservan sus accesos. Si pasa a alumno, mantiene sus propias matrículas.'
  }
  if (role === 'admin') {
    return 'Cambiar el rol cierra sus sesiones. Empezará sin matrículas ni grupos: asígnaselos después.'
  }
  return 'Cambiar el rol cierra sus sesiones. Si pasa a mentor, conserva sus matrículas y grupos. Si pasa a admin, se quitan sus matrículas y grupos (un admin ya ve todo).'
}

function normalizeSearchText(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function toggleId(ids: number[], targetId: number, enabled: boolean) {
  return enabled ? Array.from(new Set([...ids, targetId])) : ids.filter(id => id !== targetId)
}

type GroupRef = { id: number; name: string }

function groupHref(groupId: number) {
  return `/admin/groups?group=${groupId}`
}

function toInheritedMap<T extends { groups?: GroupRef[] }>(
  grants: T[] | undefined,
  getId: (grant: T) => number
): Record<number, GroupRef[]> {
  const map: Record<number, GroupRef[]> = {}
  for (const grant of grants || []) {
    // Tolerate responses from before group ids were sent (rolling deploys).
    const groups = grant.groups ?? []
    if (groups.length > 0) {
      map[getId(grant)] = groups
    }
  }
  return map
}

/** Comma-separated links to each origin group, so staff can open the exact group to change it. */
function GroupOriginLinks({ groups }: { groups: GroupRef[] }) {
  return (
    <>
      {groups.map((group, index) => (
        <React.Fragment key={group.id}>
          {index > 0 && ', '}
          <Link
            href={groupHref(group.id)}
            className="underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
            title={`Abrir el grupo «${group.name}»`}
          >
            {group.name}
          </Link>
        </React.Fragment>
      ))}
    </>
  )
}

type DirectAccessMeta = {
  starts_at: string | null
  expires_at: string | null
  status: 'active' | 'scheduled' | 'expired'
}

type InheritedAccessMeta = {
  effective_status?: 'active' | 'scheduled' | 'expired'
  active_expires_at?: string | null
  next_starts_at?: string | null
  latest_expired_at?: string | null
}

function SearchableAssignmentList({
  title,
  items,
  selectedIds,
  inheritedById,
  directAccessById,
  inheritedStatusById,
  onSaveWindow,
  query,
  onQueryChange,
  onToggle,
  disabled,
  searchAriaLabel,
  searchPlaceholder,
  emptyListMessage,
  emptySearchMessage,
  idPrefix = 'assign'
}: {
  title: string
  items: AssignmentItem[]
  selectedIds: number[]
  inheritedById?: Record<number, GroupRef[]>
  directAccessById?: Record<number, DirectAccessMeta>
  inheritedStatusById?: Record<number, InheritedAccessMeta>
  onSaveWindow?: (itemId: number, window: AccessWindowDraft) => Promise<boolean> | boolean
  query: string
  onQueryChange: (value: string) => void
  onToggle: (id: number, enabled: boolean) => void
  disabled: boolean
  searchAriaLabel: string
  searchPlaceholder: string
  emptyListMessage: string
  emptySearchMessage: string
  idPrefix?: string
}) {
  const [isOpen, setIsOpen] = useState(false)
  const [editingWindowId, setEditingWindowId] = useState<number | null>(null)
  const [draftWindow, setDraftWindow] = useState<AccessWindowDraft>({ startsAt: '', expiresAt: '' })
  const [savingWindow, setSavingWindow] = useState(false)
  const normalizedQuery = normalizeSearchText(query)
  const matchingItems = normalizedQuery
    ? items.filter(item => normalizeSearchText(`${item.label} ${item.hint || ''}`).includes(normalizedQuery))
    : items
  const assignedCount = selectedIds.length
  const inheritedEntriesCount = Object.keys(inheritedById || {}).length

  return (
    <div className="rounded-md border border-slate-200 bg-white">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(current => !current)}
        className="flex w-full items-center justify-between gap-2 rounded-md px-3 py-2.5 text-left transition hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500"
      >
        <span className="font-semibold text-slate-950">{title}</span>
        <span className="flex shrink-0 items-center gap-2 text-xs font-medium text-slate-500">
          <span>
            {inheritedEntriesCount > 0 && assignedCount > 0
              ? `${assignedCount} ${assignedCount === 1 ? 'directo' : 'directos'} · ${inheritedEntriesCount} por grupo`
              : inheritedEntriesCount > 0
                ? `${inheritedEntriesCount} por grupo`
                : `${assignedCount} ${assignedCount === 1 ? 'asignado' : 'asignados'}`}
          </span>
          <span aria-hidden="true">{isOpen ? '▲' : '▼'}</span>
        </span>
      </button>

      {isOpen && (
        <div className="grid gap-2.5 border-t border-slate-200 p-3">
          {inheritedEntriesCount > 0 && (
            <p className="rounded border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-xs text-sky-800">
              Las asignaciones marcadas como «Heredado» provienen de{' '}
              <Link href="/admin/groups" className="font-semibold text-sky-900 underline">
                Grupos
              </Link>
              .
            </p>
          )}
          {items.length === 0 ? (
            <p className="text-slate-500">{emptyListMessage}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  aria-label={searchAriaLabel}
                  value={query}
                  onChange={e => onQueryChange(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="form-field min-w-0 flex-1 py-1.5 text-sm"
                />
                {query.trim() && (
                  <button
                    type="button"
                    onClick={() => onQueryChange('')}
                    className="shrink-0 text-xs font-semibold text-sky-700 hover:text-sky-900"
                  >
                    Limpiar
                  </button>
                )}
              </div>
              <div className="grid max-h-56 gap-2 overflow-y-auto pr-1">
                {matchingItems.length > 0 ? (
                  matchingItems.map(item => {
                    const isDirectlySelected = selectedIds.includes(item.id)
                    const inheritedGroups = inheritedById?.[item.id]
                    const isInherited = Boolean(inheritedGroups && inheritedGroups.length > 0)
                    const inheritedStatus = inheritedStatusById?.[item.id]
                    const isLockedByGroup =
                      isInherited &&
                      !isDirectlySelected &&
                      (inheritedStatus?.effective_status ?? 'active') === 'active'
                    const directMeta = directAccessById?.[item.id]
                    const isEditingThisWindow = editingWindowId === item.id && isDirectlySelected
                    const inheritedStartsAt = inheritedStatus?.effective_status === 'scheduled'
                      ? inheritedStatus.next_starts_at
                      : null
                    const inheritedExpiresAt = inheritedStatus?.effective_status === 'expired'
                      ? inheritedStatus.latest_expired_at
                      : inheritedStatus?.effective_status === 'active'
                        ? inheritedStatus.active_expires_at
                        : null
                    return (
                      <div key={item.id} className="grid gap-1">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <label className="flex items-start gap-2 text-slate-700">
                            <input
                              type="checkbox"
                              checked={isDirectlySelected || (isInherited && (inheritedStatus?.effective_status ?? 'active') === 'active')}
                              disabled={disabled || isLockedByGroup}
                              title={
                                isLockedByGroup
                                  ? `Asignación ya concedida vía ${inheritedGroups!.map(group => group.name).join(', ')}`
                                  : undefined
                              }
                              onChange={e => {
                                if (!isLockedByGroup) {
                                  if (!e.target.checked && editingWindowId === item.id) {
                                    setEditingWindowId(null)
                                  }
                                  onToggle(item.id, e.target.checked)
                                }
                              }}
                              className="mt-1 h-4 w-4 rounded border-slate-300 disabled:cursor-not-allowed disabled:opacity-60"
                            />
                            <span>
                              {item.label}
                              {item.hint && <span className="ml-1.5 text-xs text-slate-500">{item.hint}</span>}
                              {isInherited && (
                                <span className="ml-1.5 inline-flex items-center rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">
                                  Heredado:&nbsp;<GroupOriginLinks groups={inheritedGroups!} />
                                </span>
                              )}
                              {isInherited && isDirectlySelected && (
                                <span className="ml-1.5 inline-flex items-center rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                                  También directo (puedes desmarcar)
                                </span>
                              )}
                              {isDirectlySelected && directMeta && (
                                <AccessWindowBadge
                                  startsAt={directMeta.starts_at}
                                  expiresAt={directMeta.expires_at}
                                  status={directMeta.status}
                                  className="ml-1.5"
                                />
                              )}
                              {isInherited && !isDirectlySelected && inheritedStatus && (inheritedStartsAt || inheritedExpiresAt) && (
                                <AccessWindowBadge
                                  startsAt={inheritedStartsAt}
                                  expiresAt={inheritedExpiresAt}
                                  status={inheritedStatus.effective_status}
                                  className="ml-1.5"
                                />
                              )}
                            </span>
                          </label>
                          {isDirectlySelected && onSaveWindow && (
                            <button
                              type="button"
                              aria-label={`Configurar vigencia de ${item.label}`}
                              aria-expanded={isEditingThisWindow}
                              disabled={disabled}
                              onClick={() => {
                                if (isEditingThisWindow) {
                                  setEditingWindowId(null)
                                  return
                                }
                                setDraftWindow({
                                  startsAt: isoToDateInput(directMeta?.starts_at),
                                  expiresAt: isoToDateInput(directMeta?.expires_at)
                                })
                                setEditingWindowId(item.id)
                              }}
                              className="shrink-0 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-50"
                            >
                              {isEditingThisWindow ? 'Cerrar fechas' : 'Vigencia'}
                            </button>
                          )}
                        </div>
                        {isEditingThisWindow && onSaveWindow && (
                          <AccessWindowEditor
                            idPrefix={`${idPrefix}-item-${item.id}`}
                            startsAt={draftWindow.startsAt}
                            expiresAt={draftWindow.expiresAt}
                            disabled={disabled}
                            saving={savingWindow}
                            showSaveActions
                            onChange={setDraftWindow}
                            onCancel={() => setEditingWindowId(null)}
                            onSave={async () => {
                              setSavingWindow(true)
                              try {
                                const ok = await onSaveWindow(item.id, draftWindow)
                                if (ok) setEditingWindowId(null)
                              } finally {
                                setSavingWindow(false)
                              }
                            }}
                          />
                        )}
                      </div>
                    )
                  })
                ) : (
                  <p className="text-xs text-slate-500">{emptySearchMessage}</p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export default function AdminUsersPage() {
  const { user, isAdmin, isMentor, managedRoadmapIds, loading } = useAuth()
  const canManageUsers = isAdmin || isMentor
  const [users, setUsers] = useState<UserRow[]>([])
  const [roadmaps, setRoadmaps] = useState<RoadmapRow[]>([])
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [role, setRole] = useState<UserRole>('user')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [saving, setSaving] = useState(false)
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [expandedUserIds, setExpandedUserIds] = useState<Record<number, boolean>>({})
  const [roadmapAccessSearch, setRoadmapAccessSearch] = useState<Record<number, string>>({})
  const [mentorRoadmapSearch, setMentorRoadmapSearch] = useState<Record<number, string>>({})
  const [mentorStudentSearch, setMentorStudentSearch] = useState<Record<number, string>>({})
  const [resetPasswords, setResetPasswords] = useState<Record<number, string>>({})
  const [resetFeedback, setResetFeedback] = useState<Record<number, { type: 'error' | 'success'; message: string } | undefined>>({})
  const [accessSaving, setAccessSaving] = useState<Record<number, boolean>>({})
  const [roleSaving, setRoleSaving] = useState<Record<number, boolean>>({})
  const [searchQuery, setSearchQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState<'all' | UserRole>('all')
  const [roadmapFilter, setRoadmapFilter] = useState<string>('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all')

  const hasActiveFilters = Boolean(
    searchQuery.trim() || roleFilter !== 'all' || roadmapFilter !== 'all' || statusFilter !== 'all'
  )

  const filteredUsers = useMemo(() => {
    const normalizedQuery = normalizeSearchText(searchQuery)
    return users.filter(account => {
      if (normalizedQuery) {
        const matchesEmail = normalizeSearchText(account.email).includes(normalizedQuery)
        const matchesName = normalizeSearchText(account.name || '').includes(normalizedQuery)
        if (!matchesEmail && !matchesName) return false
      }
      if (roleFilter !== 'all' && account.role !== roleFilter) return false
      const effectiveRoadmapIds = new Set([
        ...(account.roadmap_access_ids || []),
        ...((account.inherited_roadmap_access || []).map(grant => grant.roadmap_id))
      ])
      if (roadmapFilter === 'none') {
        if (effectiveRoadmapIds.size > 0) return false
      } else if (roadmapFilter !== 'all') {
        if (!effectiveRoadmapIds.has(Number(roadmapFilter))) return false
      }
      if (statusFilter === 'active' && !account.is_active) return false
      if (statusFilter === 'inactive' && Boolean(account.is_active)) return false
      return true
    })
  }, [users, searchQuery, roleFilter, roadmapFilter, statusFilter])

  const learnerCandidates = useMemo(() => (
    users.filter(candidate => candidate.role === 'user' || candidate.role === 'mentor')
  ), [users])

  // Mentors see their managed roadmaps plus every roadmap they supervise some student in.
  const visibleRoadmaps = useMemo(() => {
    if (isAdmin) return roadmaps
    const visibleIds = new Set(managedRoadmapIds)
    for (const account of users) {
      for (const roadmapId of account.actionable_roadmap_ids || []) visibleIds.add(roadmapId)
    }
    return roadmaps.filter(roadmap => visibleIds.has(roadmap.id))
  }, [isAdmin, roadmaps, managedRoadmapIds, users])

  const roadmapTitleById = useMemo(
    () => new Map(roadmaps.map(roadmap => [roadmap.id, roadmap.title])),
    [roadmaps]
  )
  const roadmapItems = useMemo<AssignmentItem[]>(() => (
    visibleRoadmaps.map(roadmap => ({ id: roadmap.id, label: roadmap.title }))
  ), [visibleRoadmaps])

  function clearFilters() {
    setSearchQuery('')
    setRoleFilter('all')
    setRoadmapFilter('all')
    setStatusFilter('all')
  }

  function toggleUserExpanded(userId: number) {
    setExpandedUserIds(current => ({ ...current, [userId]: !current[userId] }))
  }

  async function loadUsers() {
    const res = await fetch('/api/users')
    if (res.ok) setUsers(await res.json())
  }

  async function loadRoadmaps() {
    const res = await fetch('/api/roadmaps')
    if (res.ok) setRoadmaps(await res.json())
  }

  useEffect(() => {
    if (canManageUsers) {
      loadUsers()
      loadRoadmaps()
    }
  }, [canManageUsers])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setSaving(true)

    const res = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, name, role, password })
    })
    const data = await res.json()
    setSaving(false)

    if (!res.ok) {
      setError(data.error || 'No se pudo crear el usuario.')
      return
    }

    setEmail('')
    setName('')
    setRole('user')
    setPassword('')
    setShowCreateForm(false)
    loadUsers()
  }

  async function patchUser(userId: number, payload: Record<string, unknown>) {
    const res = await fetch(`/api/users/${userId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar el usuario.')
    await loadUsers()
    return data
  }

  async function handleSetActive(target: UserRow, isActive: boolean) {
    setActionError('')
    try {
      await patchUser(target.id, { action: 'set_active', is_active: isActive })
    } catch (err: any) {
      setActionError(err.message)
    }
  }

  async function handleSetRole(target: UserRow, nextRole: UserRole) {
    if (target.role === nextRole) return
    setActionError('')
    setRoleSaving(current => ({ ...current, [target.id]: true }))
    try {
      await patchUser(target.id, { action: 'set_role', role: nextRole })
    } catch (err: any) {
      setActionError(err.message)
    } finally {
      setRoleSaving(current => ({ ...current, [target.id]: false }))
    }
  }

  async function saveAssignmentPatch(targetId: number, payload: Record<string, unknown>): Promise<boolean> {
    setActionError('')
    setAccessSaving(current => ({ ...current, [targetId]: true }))
    try {
      await patchUser(targetId, payload)
      return true
    } catch (err: any) {
      setActionError(err.message)
      return false
    } finally {
      setAccessSaving(current => ({ ...current, [targetId]: false }))
    }
  }

  function handleRoadmapToggle(target: UserRow, roadmapId: number, enabled: boolean) {
    const nextIds = toggleId(target.roadmap_access_ids || [], roadmapId, enabled)
    const prevById = new Map((target.roadmap_access || []).map(entry => [entry.roadmap_id, entry]))
    const roadmapAccess = nextIds.map(id => {
      const prev = prevById.get(id)
      return {
        roadmap_id: id,
        starts_at: prev?.starts_at ?? null,
        expires_at: prev?.expires_at ?? null
      }
    })
    void saveAssignmentPatch(target.id, {
      action: 'set_roadmap_access',
      ...(target.role === 'mentor' ? {} : { can_view_all_roadmaps: false }),
      roadmap_access: roadmapAccess
    })
  }

  async function handleSaveRoadmapWindow(
    target: UserRow,
    roadmapId: number,
    window: AccessWindowDraft
  ): Promise<boolean> {
    const prevById = new Map((target.roadmap_access || []).map(entry => [entry.roadmap_id, entry]))
    const roadmapAccess = (target.roadmap_access_ids || []).map(id => {
      if (id === roadmapId) {
        return {
          roadmap_id: id,
          starts_at: window.startsAt || null,
          expires_at: window.expiresAt || null
        }
      }
      const prev = prevById.get(id)
      return {
        roadmap_id: id,
        starts_at: prev?.starts_at ?? null,
        expires_at: prev?.expires_at ?? null
      }
    })
    return saveAssignmentPatch(target.id, {
      action: 'set_roadmap_access',
      ...(target.role === 'mentor' ? {} : { can_view_all_roadmaps: false }),
      roadmap_access: roadmapAccess
    })
  }

  function handleMentorRoadmapToggle(target: UserRow, roadmapId: number, enabled: boolean) {
    const nextIds = toggleId(target.managed_roadmap_ids || [], roadmapId, enabled)
    void saveAssignmentPatch(target.id, {
      action: 'set_mentor_roadmaps',
      roadmap_ids: nextIds
    })
  }

  function handleMentorStudentToggle(target: UserRow, studentId: number, enabled: boolean) {
    const nextIds = toggleId(target.managed_student_ids || [], studentId, enabled)
    void saveAssignmentPatch(target.id, {
      action: 'set_mentor_students',
      student_ids: nextIds
    })
  }

  async function handleResetPassword(target: UserRow) {
    setActionError('')
    const nextPassword = resetPasswords[target.id] || ''
    if (nextPassword.length < 12) {
      setResetFeedback(current => ({
        ...current,
        [target.id]: { type: 'error', message: 'La contraseña debe tener al menos 12 caracteres.' }
      }))
      return
    }
    setResetFeedback(current => ({ ...current, [target.id]: undefined }))
    try {
      await patchUser(target.id, { action: 'reset_password', password: nextPassword })
      setResetPasswords(current => ({ ...current, [target.id]: '' }))
      setResetFeedback(current => ({
        ...current,
        [target.id]: { type: 'success', message: 'Contraseña actualizada correctamente.' }
      }))
    } catch (err: any) {
      setResetFeedback(current => ({
        ...current,
        [target.id]: { type: 'error', message: err.message }
      }))
    }
  }

  if (loading) {
    return (
      <Layout>
        <main className="container py-8 text-sm text-slate-600">Comprobando permisos...</main>
      </Layout>
    )
  }

  if (!canManageUsers) {
    return (
      <Layout>
        <main className="container py-8">
          <section className="rounded-lg border border-red-200 bg-red-50 p-6 text-red-800">
            <h1 className="text-xl font-bold">No autorizado</h1>
            <p className="mt-2 text-sm">Necesitas una cuenta de mentor o administrador para gestionar usuarios.</p>
            <Link href="/login" className="mt-4 inline-flex rounded-md bg-red-700 px-3 py-2 text-sm font-semibold text-white">Entrar</Link>
          </section>
        </main>
      </Layout>
    )
  }

  return (
    <Layout>
      <Head>
        <title>{`${isAdmin ? 'Usuarios' : 'Mis alumnos'} | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container flex flex-col gap-4 py-8 md:flex-row md:items-end md:justify-between">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">
                {isAdmin ? 'Admin' : 'Mentor'}
              </p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">
                {isAdmin ? 'Usuarios' : 'Mis alumnos'}
              </h1>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                {isAdmin
                  ? 'Crea cuentas de alumnos, mentores o administradores y gestiona sus asignaciones y contraseñas.'
                  : 'Gestiona la matrícula de tus alumnos a cargo en tus roadmaps asignados.'}
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                aria-expanded={showCreateForm}
                onClick={() => {
                  setShowCreateForm(current => !current)
                  setError('')
                }}
                className={showCreateForm ? 'secondary-action self-start md:self-auto' : 'primary-action self-start md:self-auto'}
              >
                {showCreateForm ? 'Cancelar' : 'Crear usuario'}
              </button>
            )}
          </div>
        </section>

        <section className="container grid gap-6 py-8">
          {isAdmin && showCreateForm && (
            <form onSubmit={handleSubmit} className="panel p-5">
              <h2 className="text-lg font-semibold text-slate-950">Crear usuario</h2>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="email@empresa.com"
                  className="form-field"
                  required
                />
                <input
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="Nombre"
                  className="form-field"
                />
                <select
                  aria-label="Rol del nuevo usuario"
                  value={role}
                  onChange={e => setRole(e.target.value as UserRole)}
                  className="form-field"
                >
                  <option value="user">Alumno</option>
                  <option value="mentor">Mentor</option>
                  <option value="admin">Admin</option>
                </select>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="Contraseña de al menos 12 caracteres"
                  minLength={12}
                  autoComplete="new-password"
                  className="form-field"
                  required
                />
                {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-700 sm:col-span-2">{error}</p>}
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <button className="primary-action" disabled={saving}>
                    {saving ? 'Creando...' : 'Crear usuario'}
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-slate-950">
                {isAdmin ? 'Cuentas existentes' : 'Alumnos a cargo'}
              </h2>
              <span className="text-sm font-medium text-slate-600">
                {hasActiveFilters
                  ? `Mostrando ${filteredUsers.length} de ${users.length} ${users.length === 1 ? 'cuenta' : 'cuentas'}`
                  : `${users.length} ${users.length === 1 ? 'cuenta' : 'cuentas'}`}
              </span>
            </div>

            <div className="mt-4 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="search"
                  aria-label="Buscar usuarios"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  placeholder="Buscar por nombre o email..."
                  className="form-field min-w-0 flex-1 bg-white"
                />
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={clearFilters}
                    className="text-sm font-semibold text-sky-700 hover:text-sky-900"
                  >
                    Limpiar filtros
                  </button>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {isAdmin && (
                  <select
                    aria-label="Filtrar por rol"
                    value={roleFilter}
                    onChange={e => setRoleFilter(e.target.value as 'all' | UserRole)}
                    className="form-field bg-white"
                  >
                    <option value="all">Todos los roles</option>
                    <option value="admin">Admins</option>
                    <option value="mentor">Mentores</option>
                    <option value="user">Alumnos</option>
                  </select>
                )}
                {isMentor && (
                  <select
                    aria-label="Filtrar por roadmap"
                    value={roadmapFilter}
                    onChange={e => setRoadmapFilter(e.target.value)}
                    className="form-field bg-white"
                  >
                    <option value="all">Todos los roadmaps</option>
                    <option value="none">Sin roadmaps asignados</option>
                    {visibleRoadmaps.map(roadmap => (
                      <option key={roadmap.id} value={String(roadmap.id)}>{roadmap.title}</option>
                    ))}
                  </select>
                )}
                <select
                  aria-label="Filtrar por estado"
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
                  className="form-field bg-white"
                >
                  <option value="all">Todos los estados</option>
                  <option value="active">Activos</option>
                  <option value="inactive">Inactivos</option>
                </select>
              </div>
            </div>

            {actionError && <p className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-700">{actionError}</p>}
            <div className="mt-4 grid gap-3">
              {isMentor && users.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">
                  Todavía no tienes alumnos asignados.
                </p>
              ) : users.length > 0 && filteredUsers.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-300 bg-white p-5 text-sm text-slate-500">
                  No hay usuarios que coincidan con los filtros actuales.
                </p>
              ) : filteredUsers.map(account => {
                const isExpanded = Boolean(expandedUserIds[account.id])
                const roleBadge = getRoleBadge(account.role)
                const isOwnAccount = account.id === user?.id
                const isSavingAssignments = Boolean(accessSaving[account.id])
                const managedSet = new Set(account.managed_roadmap_ids || [])
                const inheritedRoadmapsById = toInheritedMap(
                  account.inherited_roadmap_access,
                  grant => grant.roadmap_id
                )
                const directAccessById: Record<number, DirectAccessMeta> = {}
                for (const entry of account.roadmap_access || []) {
                  directAccessById[entry.roadmap_id] = {
                    starts_at: entry.starts_at,
                    expires_at: entry.expires_at,
                    status: entry.status
                  }
                }
                const inheritedStatusById: Record<number, InheritedAccessMeta> = {}
                for (const grant of account.inherited_roadmap_access || []) {
                  inheritedStatusById[grant.roadmap_id] = {
                    effective_status: grant.effective_status,
                    active_expires_at: grant.active_expires_at,
                    next_starts_at: grant.next_starts_at,
                    latest_expired_at: grant.latest_expired_at
                  }
                }
                const inheritedStudentsById = toInheritedMap(
                  account.inherited_managed_students,
                  grant => grant.student_user_id
                )
                const accountGroups = account.groups || []
                const mentorStudentItems: AssignmentItem[] = account.role === 'mentor'
                  ? learnerCandidates
                    .filter(candidate => candidate.id !== account.id)
                    .map(candidate => {
                      const hints: string[] = []
                      if (candidate.role === 'mentor') hints.push('mentor')
                      if (!candidate.is_active) hints.push('inactivo')
                      return {
                        id: candidate.id,
                        label: candidate.name ? `${candidate.name} (${candidate.email})` : candidate.email,
                        hint: hints.length > 0 ? hints.join(' · ') : undefined
                      }
                    })
                  : []
                // Mentor viewers may only enroll in roadmaps authorized for this user (pair rule).
                const actionableSet = !isAdmin && account.actionable_roadmap_ids
                  ? new Set(account.actionable_roadmap_ids)
                  : null
                const accountRoadmapItems = actionableSet
                  ? roadmapItems.filter(item => actionableSet.has(item.id))
                  : roadmapItems
                const enrollmentRoadmapItems = account.role === 'mentor'
                  ? accountRoadmapItems.filter(item => !managedSet.has(item.id))
                  : accountRoadmapItems
                const emptyEnrollmentMessage = account.role === 'mentor' && accountRoadmapItems.length > 0
                  ? 'Este mentor ya gestiona todos los roadmaps disponibles.'
                  : isAdmin
                    ? 'No hay roadmaps disponibles.'
                    : 'No supervisas a este usuario en ningún roadmap: asígnaselo como alumno directo o a través de un grupo.'

                return (
                  <div key={account.id} className="rounded-lg border border-slate-200 bg-slate-50">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => toggleUserExpanded(account.id)}
                      className="flex w-full items-center justify-between gap-3 rounded-lg p-4 text-left transition hover:bg-slate-100/70 focus:outline-none focus:ring-2 focus:ring-sky-500"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-950">{account.name || 'Sin nombre'}</p>
                        <p className="truncate text-sm text-slate-600">{account.email}</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 text-sm">
                        <span className={`rounded-md px-2 py-1 font-medium shadow-sm ${roleBadge.className}`}>
                          {roleBadge.label}
                        </span>
                        <span className={`rounded-md px-2 py-1 ${account.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`}>
                          {account.is_active ? 'activo' : 'inactivo'}
                        </span>
                        <span aria-hidden="true" className="ml-1 text-xs text-slate-500">
                          {isExpanded ? '▲' : '▼'}
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="grid gap-4 border-t border-slate-200 px-4 pb-4 pt-4 text-sm">
                        {accountGroups.length > 0 && (
                          <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-950">Grupos</span>
                              <Link
                                href="/admin/groups"
                                className="text-xs font-semibold text-sky-700 hover:underline"
                              >
                                Gestionar grupos
                              </Link>
                            </div>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {accountGroups.map(group => (
                                <Link
                                  key={`${group.id}-${group.membership}`}
                                  href={groupHref(group.id)}
                                  title={`Abrir el grupo «${group.name}»`}
                                  className="inline-flex items-center rounded border border-sky-200 bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800 hover:border-sky-300 hover:bg-sky-100"
                                >
                                  {group.name}
                                  {group.membership === 'mentor' ? ' · mentor' : ''}
                                </Link>
                              ))}
                            </div>
                          </div>
                        )}

                        {isAdmin && (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <span className="font-semibold text-slate-950">Rol de la cuenta</span>
                                <p className="max-w-xl text-xs text-slate-500">
                                  {roleChangeHint(account.role)}
                                </p>
                              </div>
                              <select
                                aria-label={`Rol de ${account.email}`}
                                value={account.role || 'user'}
                                disabled={isOwnAccount || Boolean(roleSaving[account.id])}
                                onChange={e => void handleSetRole(account, e.target.value as UserRole)}
                                className="form-field bg-white py-1.5 sm:w-44"
                              >
                                <option value="user">Alumno</option>
                                <option value="mentor">Mentor</option>
                                <option value="admin">Admin</option>
                              </select>
                            </div>

                            {roleSaving[account.id] && (
                              <p className="text-xs font-medium text-slate-500">Actualizando rol...</p>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-950">Estado de la cuenta</span>
                              <button
                                type="button"
                                onClick={() => handleSetActive(account, !account.is_active)}
                                disabled={isOwnAccount && Boolean(account.is_active)}
                                className="secondary-action px-2 py-1"
                              >
                                {account.is_active ? 'Desactivar' : 'Reactivar'}
                              </button>
                            </div>

                            {account.role === 'mentor' && (
                              <div className="grid gap-3">
                                <SearchableAssignmentList
                                  title="Roadmaps gestionados"
                                  items={roadmapItems}
                                  selectedIds={account.managed_roadmap_ids || []}
                                  query={mentorRoadmapSearch[account.id] || ''}
                                  onQueryChange={value => setMentorRoadmapSearch(current => ({ ...current, [account.id]: value }))}
                                  onToggle={(roadmapId, enabled) => handleMentorRoadmapToggle(account, roadmapId, enabled)}
                                  disabled={isSavingAssignments}
                                  searchAriaLabel={`Buscar roadmaps gestionados para ${account.email}`}
                                  searchPlaceholder="Buscar roadmap..."
                                  emptyListMessage="No hay roadmaps disponibles."
                                  emptySearchMessage="No hay roadmaps que coincidan con la búsqueda."
                                />

                                <SearchableAssignmentList
                                  title="Alumnos a cargo"
                                  items={mentorStudentItems}
                                  selectedIds={account.managed_student_ids || []}
                                  inheritedById={inheritedStudentsById}
                                  query={mentorStudentSearch[account.id] || ''}
                                  onQueryChange={value => setMentorStudentSearch(current => ({ ...current, [account.id]: value }))}
                                  onToggle={(studentId, enabled) => handleMentorStudentToggle(account, studentId, enabled)}
                                  disabled={isSavingAssignments}
                                  searchAriaLabel={`Buscar alumnos para ${account.email}`}
                                  searchPlaceholder="Buscar alumno..."
                                  emptyListMessage="No hay alumnos ni mentores disponibles."
                                  emptySearchMessage="No hay alumnos que coincidan con la búsqueda."
                                />
                              </div>
                            )}
                          </>
                        )}

                        {account.role !== 'admin' && (
                          <div className="grid gap-2">
                            <SearchableAssignmentList
                              title={account.role === 'mentor' ? 'Roadmaps cursados como alumno' : 'Acceso a roadmaps'}
                              items={enrollmentRoadmapItems}
                              selectedIds={account.roadmap_access_ids || []}
                              inheritedById={inheritedRoadmapsById}
                              directAccessById={directAccessById}
                              inheritedStatusById={inheritedStatusById}
                              onSaveWindow={(roadmapId, win) => handleSaveRoadmapWindow(account, roadmapId, win)}
                              idPrefix={`user-${account.id}-roadmap`}
                              query={roadmapAccessSearch[account.id] || ''}
                              onQueryChange={value => setRoadmapAccessSearch(current => ({ ...current, [account.id]: value }))}
                              onToggle={(roadmapId, enabled) => handleRoadmapToggle(account, roadmapId, enabled)}
                              disabled={isSavingAssignments}
                              searchAriaLabel={
                                account.role === 'mentor'
                                  ? `Buscar roadmaps como alumno para ${account.email}`
                                  : `Buscar roadmaps para ${account.email}`
                              }
                              searchPlaceholder="Buscar roadmap..."
                              emptyListMessage={emptyEnrollmentMessage}
                              emptySearchMessage="No hay roadmaps que coincidan con la búsqueda."
                            />
                            {isSavingAssignments && (
                              <p className="text-xs font-medium text-slate-500">
                                {account.role === 'mentor' ? 'Guardando asignaciones...' : 'Guardando acceso...'}
                              </p>
                            )}
                          </div>
                        )}

                        {account.role === 'mentor' && (account.group_supervised_roadmaps || []).length > 0 && (
                          <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5">
                            <span className="font-semibold text-slate-950">Supervisa por grupo</span>
                            <p className="text-xs text-slate-500">
                              Roadmaps en los que supervisa a los miembros de los grupos donde es mentor.
                            </p>
                            <ul className="mt-2 grid gap-1">
                              {(account.group_supervised_roadmaps || []).map(entry => (
                                <li key={entry.roadmap_id} className="text-slate-700">
                                  {roadmapTitleById.get(entry.roadmap_id) || `Roadmap #${entry.roadmap_id}`}
                                  <span className="ml-1.5 inline-flex items-center rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">
                                    Por grupo:&nbsp;<GroupOriginLinks groups={entry.groups} />
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {account.role !== 'admin' && (account.course_access || []).length > 0 && (
                          <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-950">Cursos SCORM</span>
                              {isAdmin && (
                                <Link href="/admin/courses" className="text-xs font-semibold text-sky-700 hover:underline">
                                  Gestionar cursos
                                </Link>
                              )}
                            </div>
                            <ul className="mt-2 grid gap-1">
                              {(account.course_access || []).map(course => (
                                <li key={course.course_id} className="text-slate-700">
                                  {course.course_title}
                                  {course.direct && (
                                    <span className="ml-1.5 inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                      Asignación directa
                                    </span>
                                  )}
                                  {course.groups.length > 0 && (
                                    <span className="ml-1.5 inline-flex items-center rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">
                                      Heredado:&nbsp;<GroupOriginLinks groups={course.groups} />
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {isAdmin && (
                          <div className="border-t border-slate-200 pt-4">
                            <form
                              onSubmit={e => {
                                e.preventDefault()
                                void handleResetPassword(account)
                              }}
                              className="flex flex-col gap-2 sm:flex-row"
                            >
                              <input
                                type="password"
                                value={resetPasswords[account.id] || ''}
                                onChange={e => {
                                  setResetPasswords(current => ({ ...current, [account.id]: e.target.value }))
                                  if (resetFeedback[account.id]) {
                                    setResetFeedback(current => ({ ...current, [account.id]: undefined }))
                                  }
                                }}
                                placeholder="Nueva contraseña"
                                minLength={12}
                                autoComplete="new-password"
                                className="form-field min-w-0 flex-1"
                                required
                              />
                              <button
                                type="submit"
                                className="primary-action px-3"
                              >
                                Resetear
                              </button>
                            </form>
                            <p className="mt-1.5 text-xs text-slate-500">Mínimo 12 caracteres.</p>
                            {resetFeedback[account.id] && (
                              <p
                                role={resetFeedback[account.id]?.type === 'error' ? 'alert' : 'status'}
                                className={`mt-2 rounded-md p-2.5 text-xs font-medium ${
                                  resetFeedback[account.id]?.type === 'error'
                                    ? 'bg-red-50 text-red-700'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {resetFeedback[account.id]?.message}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </section>
      </main>
    </Layout>
  )
}

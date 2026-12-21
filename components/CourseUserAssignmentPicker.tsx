import React, { useMemo, useState } from 'react'

export type AssignableUserGroup = {
  id: number
  name: string
  scope: 'admin' | 'mentor'
  membership: 'member' | 'mentor'
}

export type AssignableUser = {
  id: number
  name: string | null
  email: string
  role: string
  is_active: boolean
  groups?: AssignableUserGroup[]
}

type Props = {
  users: AssignableUser[]
  selectedIds: number[]
  inheritedGroupsByUserId?: Record<number, string[]>
  onChange: (ids: number[]) => void
  idPrefix: string
}

function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  mentor: 'Mentor',
  user: 'Alumno'
}

export default function CourseUserAssignmentPicker({
  users,
  selectedIds,
  inheritedGroupsByUserId,
  onChange,
  idPrefix
}: Props) {
  const [search, setSearch] = useState('')
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])

  const filteredUsers = useMemo(() => {
    const query = normalizeSearch(search)
    if (!query) return users
    return users.filter((u) => {
      const nameMatch = normalizeSearch(u.name ?? '').includes(query)
      const emailMatch = normalizeSearch(u.email).includes(query)
      return nameMatch || emailMatch
    })
  }, [users, search])

  const selectableVisibleUsers = useMemo(
    () => filteredUsers.filter((u) => !(inheritedGroupsByUserId?.[u.id]?.length)),
    [filteredUsers, inheritedGroupsByUserId]
  )

  function toggleUser(userId: number) {
    if (selectedSet.has(userId)) {
      onChange(selectedIds.filter((id) => id !== userId))
    } else {
      onChange([...selectedIds, userId])
    }
  }

  function selectAllVisible() {
    const next = new Set(selectedIds)
    for (const user of selectableVisibleUsers) {
      next.add(user.id)
    }
    onChange(Array.from(next))
  }

  function clearSelection() {
    onChange([])
  }

  const count = selectedIds.length
  const inheritedCount = Object.keys(inheritedGroupsByUserId || {}).length

  return (
    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700">
          {inheritedCount > 0
            ? `${count === 1 ? '1 directo' : `${count} directos`} · ${inheritedCount} por grupo`
            : count === 1
              ? '1 usuario seleccionado'
              : `${count} usuarios seleccionados`}
        </span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={selectAllVisible}
            disabled={selectableVisibleUsers.length === 0}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
          >
            Seleccionar visibles
          </button>
          <button
            type="button"
            onClick={clearSelection}
            disabled={count === 0}
            className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
          >
            Limpiar selección
          </button>
        </div>
      </div>

      <input
        id={`${idPrefix}-search`}
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Buscar usuario por nombre o correo…"
        aria-label="Buscar usuarios para asignar"
        className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
      />

      <div className="max-h-48 overflow-y-auto rounded-md border border-slate-200 bg-white divide-y divide-slate-100">
        {filteredUsers.length === 0 ? (
          <p className="p-3 text-center text-xs text-slate-500">
            No hay usuarios que coincidan con la búsqueda.
          </p>
        ) : (
          filteredUsers.map((user) => {
            const checkboxId = `${idPrefix}-user-${user.id}`
            const isDirectlySelected = selectedSet.has(user.id)
            const inheritedGroups = inheritedGroupsByUserId?.[user.id] ?? []
            const isInherited = inheritedGroups.length > 0
            const isLockedByGroup = isInherited && !isDirectlySelected
            return (
              <label
                key={user.id}
                htmlFor={checkboxId}
                className={`flex items-center justify-between gap-3 px-3 py-2 text-sm ${
                  isLockedByGroup ? 'cursor-default bg-slate-50/70' : 'cursor-pointer hover:bg-slate-50'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <input
                    id={checkboxId}
                    type="checkbox"
                    checked={isDirectlySelected || isInherited}
                    disabled={isLockedByGroup}
                    title={
                      isLockedByGroup
                        ? `Acceso ya concedido vía ${inheritedGroups.join(', ')}`
                        : undefined
                    }
                    onChange={() => {
                      if (!isLockedByGroup) toggleUser(user.id)
                    }}
                    className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <span className="min-w-0">
                    <span className="block truncate font-medium text-slate-900">
                      {user.name?.trim() || user.email}
                    </span>
                    {user.name?.trim() && (
                      <span className="block truncate text-xs text-slate-500">{user.email}</span>
                    )}
                  </span>
                </span>
                <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                  {isInherited && (
                    <span className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700">
                      Heredado: {inheritedGroups.join(', ')}
                    </span>
                  )}
                  {isInherited && isDirectlySelected && (
                    <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                      También directo (puedes desmarcar)
                    </span>
                  )}
                  <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                    {ROLE_LABELS[user.role] ?? user.role}
                  </span>
                  {!user.is_active && (
                    <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[11px] font-medium text-rose-700">
                      Inactivo
                    </span>
                  )}
                </span>
              </label>
            )
          })
        )}
      </div>
    </div>
  )
}

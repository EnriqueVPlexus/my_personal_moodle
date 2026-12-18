import React, { useMemo, useState } from 'react'

export type GroupCandidateUser = {
  id: number
  name: string | null
  email: string
  role: string
  is_active: boolean
}

export type SourceGroupOption = {
  id: number
  name: string
  member_ids: number[]
}

type Props = {
  users: GroupCandidateUser[]
  selectedFallbackUsers?: GroupCandidateUser[]
  sourceGroups: SourceGroupOption[]
  selectedIds: number[]
  onChange: (ids: number[]) => void
  idPrefix: string
  emptyMessage?: string
}

function normalizeSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'Admin',
  mentor: 'Mentor',
  user: 'Alumno'
}

export default function GroupMemberPicker({
  users,
  selectedFallbackUsers = [],
  sourceGroups,
  selectedIds,
  onChange,
  idPrefix,
  emptyMessage = 'No hay alumnos disponibles para asignar a este grupo.'
}: Props) {
  const [search, setSearch] = useState('')
  const [sourceGroupFilter, setSourceGroupFilter] = useState<string>('all')

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])

  const { mergedUsers, outOfScopeUserIds } = useMemo(() => {
    const candidateIdSet = new Set(users.map((u) => u.id))
    const fallbackOutOfScope = selectedFallbackUsers.filter(
      (u) => selectedSet.has(u.id) && !candidateIdSet.has(u.id)
    )
    return {
      mergedUsers: [...fallbackOutOfScope, ...users],
      outOfScopeUserIds: new Set(fallbackOutOfScope.map((u) => u.id))
    }
  }, [users, selectedFallbackUsers, selectedSet])

  const groupNamesByUser = useMemo(() => {
    const map = new Map<number, string[]>()
    for (const group of sourceGroups) {
      for (const memberId of group.member_ids) {
        const list = map.get(memberId) ?? []
        list.push(group.name)
        map.set(memberId, list)
      }
    }
    return map
  }, [sourceGroups])

  const activeSourceGroupMemberSet = useMemo(() => {
    if (sourceGroupFilter === 'all') return null
    const groupId = Number(sourceGroupFilter)
    const found = sourceGroups.find((g) => g.id === groupId)
    return found ? new Set(found.member_ids) : null
  }, [sourceGroups, sourceGroupFilter])

  const filteredUsers = useMemo(() => {
    const query = normalizeSearch(search)
    return mergedUsers.filter((u) => {
      if (activeSourceGroupMemberSet && !activeSourceGroupMemberSet.has(u.id)) {
        return false
      }
      if (!query) return true
      const nameMatch = normalizeSearch(u.name ?? '').includes(query)
      const emailMatch = normalizeSearch(u.email).includes(query)
      return nameMatch || emailMatch
    })
  }, [mergedUsers, activeSourceGroupMemberSet, search])

  function toggleUser(userId: number) {
    if (selectedSet.has(userId)) {
      onChange(selectedIds.filter((id) => id !== userId))
    } else {
      onChange([...selectedIds, userId])
    }
  }

  function selectAllVisible() {
    const next = new Set(selectedIds)
    for (const user of filteredUsers) {
      next.add(user.id)
    }
    onChange(Array.from(next))
  }

  function clearSelection() {
    onChange([])
  }

  const count = selectedIds.length

  return (
    <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold text-slate-700">
          {count === 1 ? '1 alumno seleccionado' : `${count} alumnos seleccionados`}
        </span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={selectAllVisible}
            disabled={filteredUsers.length === 0}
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

      <div className={`grid gap-2 ${sourceGroups.length > 0 ? 'sm:grid-cols-2' : ''}`}>
        <input
          id={`${idPrefix}-search`}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar alumno por nombre o correo…"
          aria-label="Buscar alumnos para el grupo"
          className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder-slate-400 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
        />

        {sourceGroups.length > 0 && (
          <select
            id={`${idPrefix}-source-group`}
            aria-label="Filtrar alumnos por grupo origen"
            value={sourceGroupFilter}
            onChange={(e) => setSourceGroupFilter(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
          >
            <option value="all">Todos los alumnos disponibles</option>
            {sourceGroups.map((group) => (
              <option key={group.id} value={String(group.id)}>
                {group.name} ({group.member_ids.length})
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="max-h-52 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200 bg-white">
        {mergedUsers.length === 0 ? (
          <p className="p-3 text-center text-xs text-slate-500">{emptyMessage}</p>
        ) : filteredUsers.length === 0 ? (
          <p className="p-3 text-center text-xs text-slate-500">
            No hay alumnos que coincidan con el filtro aplicado.
          </p>
        ) : (
          filteredUsers.map((user) => {
            const checkboxId = `${idPrefix}-member-${user.id}`
            const checked = selectedSet.has(user.id)
            const originGroups = groupNamesByUser.get(user.id) ?? []
            const isOutOfScope = outOfScopeUserIds.has(user.id)

            return (
              <label
                key={user.id}
                htmlFor={checkboxId}
                className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-sm hover:bg-slate-50"
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <input
                    id={checkboxId}
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleUser(user.id)}
                    className="h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-sky-500"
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

                <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {isOutOfScope && (
                    <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                      Fuera de ámbito
                    </span>
                  )}
                  {originGroups.map((groupName) => (
                    <span
                      key={groupName}
                      className="rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-700"
                    >
                      {groupName}
                    </span>
                  ))}
                  {user.role !== 'user' && (
                    <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                      {ROLE_LABELS[user.role] ?? user.role}
                    </span>
                  )}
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

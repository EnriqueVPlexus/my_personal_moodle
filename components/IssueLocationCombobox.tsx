import React, { useEffect, useId, useMemo, useRef, useState } from 'react'

export const CUSTOM_LOCATION_KEY = '__other__'

export type IssueLocationGroup = 'section' | 'roadmap' | 'module'

export type IssueLocationOption = {
  key: string
  path: string
  label: string
  sublabel?: string
  group: IssueLocationGroup
  parentKey?: string
  storedValue: string
}

const GROUP_LABELS: Record<IssueLocationGroup, string> = {
  section: 'Sección',
  roadmap: 'Roadmap',
  module: 'Módulo'
}

const GROUP_BADGE_CLASSES: Record<IssueLocationGroup, string> = {
  section: 'bg-slate-100 text-slate-700',
  roadmap: 'bg-sky-50 text-sky-800',
  module: 'bg-indigo-50 text-indigo-800'
}

function normalizeSearchText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
}

function optionMatchesQuery(option: IssueLocationOption, normalizedQuery: string): boolean {
  if (!normalizedQuery) return true
  const haystack = [option.label, option.sublabel || '', option.path]
    .map(normalizeSearchText)
    .join(' ')
  return haystack.includes(normalizedQuery)
}

type IssueLocationComboboxProps = {
  id?: string
  options: IssueLocationOption[]
  selectedKey: string
  customValue: string
  onSelectKey: (key: string) => void
  onCustomValueChange: (value: string) => void
  maxLength?: number
}

export default function IssueLocationCombobox({
  id = 'issue-location',
  options,
  selectedKey,
  customValue,
  onSelectKey,
  onCustomValueChange,
  maxLength = 300
}: IssueLocationComboboxProps) {
  const [query, setQuery] = useState('')
  const [isOpen, setIsOpen] = useState(false)
  const [expandedRoadmapKeys, setExpandedRoadmapKeys] = useState<Record<string, boolean>>({})
  const containerRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()

  const selectedOption = useMemo(
    () => options.find(option => option.key === selectedKey) ?? null,
    [options, selectedKey]
  )

  const { sectionOptions, roadmapOptions, modulesByRoadmapKey, orphanModules } = useMemo(() => {
    const sections: IssueLocationOption[] = []
    const roadmaps: IssueLocationOption[] = []
    const groupedModules = new Map<string, IssueLocationOption[]>()
    const roadmapKeys = new Set<string>()

    options.forEach(option => {
      if (option.group === 'section') {
        sections.push(option)
      } else if (option.group === 'roadmap') {
        roadmaps.push(option)
        roadmapKeys.add(option.key)
      }
    })

    const orphans: IssueLocationOption[] = []
    options.forEach(option => {
      if (option.group !== 'module') return
      if (option.parentKey && roadmapKeys.has(option.parentKey)) {
        const list = groupedModules.get(option.parentKey) ?? []
        list.push(option)
        groupedModules.set(option.parentKey, list)
      } else {
        orphans.push(option)
      }
    })

    return {
      sectionOptions: sections,
      roadmapOptions: roadmaps,
      modulesByRoadmapKey: groupedModules,
      orphanModules: orphans
    }
  }, [options])

  const normalizedQuery = normalizeSearchText(query)
  const isSearching = normalizedQuery.length > 0

  const filteredSections = useMemo(
    () => (isSearching ? sectionOptions.filter(opt => optionMatchesQuery(opt, normalizedQuery)) : sectionOptions),
    [sectionOptions, isSearching, normalizedQuery]
  )

  const filteredRoadmapGroups = useMemo(() => {
    return roadmapOptions
      .map(roadmap => {
        const allModules = modulesByRoadmapKey.get(roadmap.key) ?? []
        if (!isSearching) {
          return {
            roadmap,
            allModules,
            matchingModules: [] as IssueLocationOption[],
            autoExpanded: false
          }
        }
        const roadmapMatches = optionMatchesQuery(roadmap, normalizedQuery)
        const matchingModules = allModules.filter(mod => optionMatchesQuery(mod, normalizedQuery))
        if (!roadmapMatches && matchingModules.length === 0) return null
        return {
          roadmap,
          allModules,
          matchingModules,
          autoExpanded: matchingModules.length > 0
        }
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
  }, [roadmapOptions, modulesByRoadmapKey, isSearching, normalizedQuery])

  const filteredOrphanModules = useMemo(
    () => (isSearching ? orphanModules.filter(opt => optionMatchesQuery(opt, normalizedQuery)) : orphanModules),
    [orphanModules, isSearching, normalizedQuery]
  )

  const hasAnyCatalogResults =
    filteredSections.length > 0 || filteredRoadmapGroups.length > 0 || filteredOrphanModules.length > 0

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false)
        setQuery('')
      }
    }
    document.addEventListener('mousedown', handleOutsideClick)
    return () => document.removeEventListener('mousedown', handleOutsideClick)
  }, [])

  function openDropdown() {
    setQuery('')
    if (selectedOption?.group === 'module' && selectedOption.parentKey) {
      const parentKey = selectedOption.parentKey
      setExpandedRoadmapKeys(current => ({ ...current, [parentKey]: true }))
    }
    setIsOpen(true)
  }

  function chooseCatalogOption(key: string) {
    onSelectKey(key)
    onCustomValueChange('')
    setQuery('')
    setIsOpen(false)
  }

  function chooseCustomOption() {
    const prefill = !customValue && query.trim() ? query.trim().slice(0, maxLength) : customValue
    onSelectKey(CUSTOM_LOCATION_KEY)
    if (prefill !== customValue) {
      onCustomValueChange(prefill)
    }
    setQuery('')
    setIsOpen(false)
  }

  function clearSelection() {
    onSelectKey('')
    onCustomValueChange('')
    setQuery('')
    setIsOpen(false)
  }

  function toggleRoadmapExpanded(roadmapKey: string) {
    setExpandedRoadmapKeys(current => ({ ...current, [roadmapKey]: !current[roadmapKey] }))
  }

  const closedLabel = selectedKey === CUSTOM_LOCATION_KEY
    ? 'Ninguno de los anteriores (especificar manualmente)'
    : selectedOption
      ? (selectedOption.sublabel ? `${selectedOption.label} · ${selectedOption.sublabel}` : selectedOption.label)
      : ''

  const displayValue = isOpen ? query : closedLabel

  return (
    <div className="space-y-3">
      <div ref={containerRef} className="relative">
        <label htmlFor={id} className="block text-sm font-medium text-slate-800">
          Lugar afectado (opcional)
        </label>
        <div className="relative mt-1 flex items-center">
          <input
            id={id}
            type="text"
            role="combobox"
            aria-controls={listboxId}
            aria-expanded={isOpen}
            aria-autocomplete="list"
            value={displayValue}
            placeholder={closedLabel || 'Busca un módulo, roadmap o sección...'}
            onFocus={openDropdown}
            onChange={e => {
              setQuery(e.target.value)
              if (!isOpen) setIsOpen(true)
            }}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                setIsOpen(false)
                setQuery('')
              } else if (e.key === 'Enter' && isOpen) {
                e.preventDefault()
                if (isSearching) {
                  const firstMatchingModule = filteredRoadmapGroups.find(g => g.matchingModules.length > 0)?.matchingModules[0]
                  if (firstMatchingModule) {
                    chooseCatalogOption(firstMatchingModule.key)
                    return
                  }
                }
                const firstFallback =
                  filteredSections[0] ??
                  filteredRoadmapGroups[0]?.roadmap ??
                  filteredOrphanModules[0]
                if (firstFallback) {
                  chooseCatalogOption(firstFallback.key)
                } else {
                  chooseCustomOption()
                }
              }
            }}
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 pr-8 text-sm text-slate-900 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
          />
          {selectedKey !== '' ? (
            <button
              type="button"
              aria-label="Limpiar lugar afectado"
              onClick={clearSelection}
              className="absolute right-2 rounded px-1 text-xs font-bold text-slate-400 hover:text-slate-700"
            >
              ✕
            </button>
          ) : (
            <span aria-hidden="true" className="pointer-events-none absolute right-2.5 text-xs text-slate-400">
              ▾
            </span>
          )}
        </div>

        {isOpen && (
          <ul
            id={listboxId}
            role="listbox"
            aria-label="Lugar afectado"
            className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg"
          >
            {!hasAnyCatalogResults ? (
              <li className="px-3 py-2 text-xs text-slate-500">
                Sin coincidencias en secciones, roadmaps o módulos.
              </li>
            ) : (
              <>
                {filteredSections.length > 0 && (
                  <>
                    <li
                      role="presentation"
                      className="px-3 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400"
                    >
                      Secciones generales
                    </li>
                    {filteredSections.map(option => (
                      <li key={option.key}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={selectedKey === option.key}
                          onMouseDown={e => e.preventDefault()}
                          onClick={() => chooseCatalogOption(option.key)}
                          className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-slate-50 ${
                            selectedKey === option.key ? 'bg-sky-50 font-semibold text-sky-800' : 'text-slate-700'
                          }`}
                        >
                          <span className="truncate">{option.label}</span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${GROUP_BADGE_CLASSES[option.group]}`}
                          >
                            {GROUP_LABELS[option.group]}
                          </span>
                        </button>
                      </li>
                    ))}
                  </>
                )}

                {filteredRoadmapGroups.length > 0 && (
                  <>
                    <li
                      role="presentation"
                      className="mt-1 border-t border-slate-100 px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400"
                    >
                      Roadmaps y módulos
                    </li>
                    {filteredRoadmapGroups.map(({ roadmap, allModules, matchingModules, autoExpanded }) => {
                      const isExpanded = autoExpanded || Boolean(expandedRoadmapKeys[roadmap.key])
                      const displayedModules = autoExpanded ? matchingModules : allModules
                      const hasModules = allModules.length > 0
                      const roadmapSelected = selectedKey === roadmap.key

                      return (
                        <li key={roadmap.key} className="px-1">
                          <div
                            className={`flex items-center justify-between gap-1 rounded-md transition ${
                              roadmapSelected ? 'bg-sky-50' : 'hover:bg-slate-50'
                            }`}
                          >
                            <button
                              type="button"
                              role="option"
                              aria-selected={roadmapSelected}
                              onMouseDown={e => e.preventDefault()}
                              onClick={() => chooseCatalogOption(roadmap.key)}
                              className={`flex min-w-0 flex-1 items-center justify-between gap-2 px-2 py-2 text-left ${
                                roadmapSelected ? 'font-semibold text-sky-800' : 'text-slate-800'
                              }`}
                            >
                              <span className="truncate">{roadmap.label}</span>
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${GROUP_BADGE_CLASSES.roadmap}`}
                              >
                                {GROUP_LABELS.roadmap}
                              </span>
                            </button>

                            {hasModules && !autoExpanded && (
                              <button
                                type="button"
                                aria-expanded={isExpanded}
                                aria-label={`Ver módulos de ${roadmap.label}`}
                                onMouseDown={e => e.preventDefault()}
                                onClick={() => toggleRoadmapExpanded(roadmap.key)}
                                className="mr-1 shrink-0 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900"
                              >
                                {isExpanded
                                  ? 'Ocultar ▾'
                                  : `${allModules.length} ${allModules.length === 1 ? 'módulo' : 'módulos'} ▸`}
                              </button>
                            )}
                          </div>

                          {isExpanded && displayedModules.length > 0 && (
                            <div className="ml-3 space-y-0.5 border-l-2 border-slate-200 py-1 pl-2">
                              {displayedModules.map(mod => {
                                const modSelected = selectedKey === mod.key
                                return (
                                  <button
                                    key={mod.key}
                                    type="button"
                                    role="option"
                                    aria-selected={modSelected}
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => chooseCatalogOption(mod.key)}
                                    className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition hover:bg-slate-50 ${
                                      modSelected ? 'bg-sky-50 font-semibold text-sky-800' : 'text-slate-700'
                                    }`}
                                  >
                                    <span className="truncate">{mod.label}</span>
                                    <span
                                      className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${GROUP_BADGE_CLASSES.module}`}
                                    >
                                      {GROUP_LABELS.module}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </>
                )}

                {filteredOrphanModules.map(option => (
                  <li key={option.key}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selectedKey === option.key}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => chooseCatalogOption(option.key)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-slate-50 ${
                        selectedKey === option.key ? 'bg-sky-50 font-semibold text-sky-800' : 'text-slate-700'
                      }`}
                    >
                      <span className="truncate">{option.label}</span>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${GROUP_BADGE_CLASSES[option.group]}`}
                      >
                        {GROUP_LABELS[option.group]}
                      </span>
                    </button>
                  </li>
                ))}
              </>
            )}

            <li className="mt-1 border-t border-slate-100 pt-1">
              <button
                type="button"
                role="option"
                aria-selected={selectedKey === CUSTOM_LOCATION_KEY}
                onMouseDown={e => e.preventDefault()}
                onClick={chooseCustomOption}
                className={`flex w-full items-center justify-between px-3 py-2 text-left transition hover:bg-slate-50 ${
                  selectedKey === CUSTOM_LOCATION_KEY ? 'bg-sky-50 font-semibold text-sky-800' : 'text-slate-700'
                }`}
              >
                <span>Ninguno de los anteriores (escribir manualmente)</span>
              </button>
            </li>
          </ul>
        )}
      </div>

      {selectedKey === CUSTOM_LOCATION_KEY && (
        <div>
          <label htmlFor={`${id}-custom`} className="block text-sm font-medium text-slate-800">
            Indica dónde ocurre el problema
          </label>
          <input
            id={`${id}-custom`}
            type="text"
            maxLength={maxLength}
            value={customValue}
            onChange={e => onCustomValueChange(e.target.value)}
            placeholder="Ej. En el quiz del módulo de IAM o al descargar el PDF"
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm focus:border-sky-600 focus:outline-none focus:ring-1 focus:ring-sky-600"
          />
        </div>
      )}
    </div>
  )
}

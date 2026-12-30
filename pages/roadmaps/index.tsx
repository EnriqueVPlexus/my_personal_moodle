import React, { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Head from 'next/head'
import { useRouter } from 'next/router'
import Layout from '../../components/Layout'
import RoadmapCard from '../../components/RoadmapCard'
import RoadmapForm from '../../components/RoadmapForm'
import Link from 'next/link'
import { useAuth } from '../../components/AuthProvider'
import { branding } from '../../lib/branding'
import type { CatalogMetadata, CatalogRoadmap } from '../../lib/contracts'
import {
  parseRoadmapCatalogFilters,
  ROADMAP_DURATION_FILTERS,
  ROADMAP_PROGRESS_STATUS_FILTERS,
  RoadmapCatalogFilters
} from '../../lib/domains/content/filters'


type Roadmap = CatalogRoadmap
type FilterOption = Pick<CatalogMetadata['categories'][number], 'key' | 'roadmap_count'> & { label?: string }

const SEARCH_DEBOUNCE_MS = 300
const ROADMAPS_PAGE_SIZE = 8

function queryValue(value: string | string[] | undefined) {
  const firstValue = Array.isArray(value) ? value[0] : value
  return String(firstValue ?? '').replace(/\s+/g, ' ').trim()
}

function levelLabel(key: string) {
  if (key === 'beginner') return 'Inicial'
  if (key === 'intermediate') return 'Intermedio'
  if (key === 'advanced') return 'Avanzado'
  if (key === 'capstone') return 'Proyecto final'
  return key
}

function canonicalCatalogQuery(search: string, filters: RoadmapCatalogFilters) {
  const query: Record<string, string | string[]> = {}
  if (search) query.q = search
  if (filters.categories.length) query.category = filters.categories
  if (filters.topics.length) query.topic = filters.topics
  if (filters.levels.length) query.level = filters.levels
  if (filters.durations.length) query.duration = filters.durations
  if (filters.progressStatuses.length) query.progress_status = filters.progressStatuses
  if (filters.sort !== 'relevance') query.sort = filters.sort
  return query
}

function managedCatalogQuery(query: Record<string, string | string[] | undefined>) {
  const managed: Record<string, string | string[]> = {}
  const search = queryValue(query.q)
  if (search) managed.q = search
  const arrayKeys = ['category', 'topic', 'level', 'duration', 'progress_status']
  arrayKeys.forEach(key => {
    const value = query[key]
    if (value !== undefined) {
      managed[key] = Array.isArray(value) ? value : [value]
    }
  })
  if (query.sort !== undefined) {
    managed.sort = query.sort
  }
  return managed
}

function isCatalogMetadata(data: unknown): data is CatalogMetadata {
  if (!data || typeof data !== 'object') return false
  const candidate = data as CatalogMetadata
  return Array.isArray(candidate.categories) && Array.isArray(candidate.topics) && Array.isArray(candidate.levels)
}

export default function RoadmapsPage() {
  const router = useRouter()
  const {
    isAdmin,
    isMentor = false,
    managedRoadmapIds = [],
    enrolledRoadmapIds = [],
    roadmapAccessWindows = [],
    user,
    loading: authLoading
  } = useAuth()
  const isAuthenticated = Boolean(user)
  const [roadmaps, setRoadmaps] = useState<Roadmap[]>([])
  const initialQuery = queryValue(router.query.q as string | string[] | undefined)
  const [searchInput, setSearchInput] = useState(initialQuery)
  const [appliedQuery, setAppliedQuery] = useState(initialQuery)
  const [loading, setLoading] = useState(true)
  const [hasLoaded, setHasLoaded] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const [catalogVersion, setCatalogVersion] = useState(0)
  const [baseMetadata, setBaseMetadata] = useState<CatalogMetadata | null>(null)
  const [filteredMetadata, setFilteredMetadata] = useState<CatalogMetadata | null>(null)
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [mentorTab, setMentorTab] = useState<'mine' | 'other'>('mine')
  const [currentPage, setCurrentPage] = useState(1)
  const requestId = useRef(0)
  const resultsTopRef = useRef<HTMLDivElement | null>(null)
  const routerRef = useRef(router)
  routerRef.current = router
  const categoryQuery = router.query.category
  const topicQuery = router.query.topic
  const levelQuery = router.query.level
  const durationQuery = router.query.duration
  const progressStatusQuery = router.query.progress_status ?? router.query.status
  const sortQuery = router.query.sort
  const filters = useMemo(() => parseRoadmapCatalogFilters({
    category: categoryQuery,
    topic: topicQuery,
    level: levelQuery,
    duration: durationQuery,
    progress_status: progressStatusQuery,
    sort: sortQuery
  }), [categoryQuery, topicQuery, levelQuery, durationQuery, progressStatusQuery, sortQuery])
  const effectiveProgressStatuses = isAuthenticated ? filters.progressStatuses : []
  const categoryKey = filters.categories.join(',')
  const topicKey = filters.topics.join(',')
  const levelKey = filters.levels.join(',')
  const durationKey = filters.durations.join(',')
  const progressStatusKey = effectiveProgressStatuses.join(',')
  const sortKey = filters.sort

  const metadataQueryString = useMemo(() => {
    const params = new URLSearchParams()
    if (appliedQuery) params.set('q', appliedQuery)
    categoryKey.split(',').filter(Boolean).forEach(value => params.append('category', value))
    topicKey.split(',').filter(Boolean).forEach(value => params.append('topic', value))
    levelKey.split(',').filter(Boolean).forEach(value => params.append('level', value))
    durationKey.split(',').filter(Boolean).forEach(value => params.append('duration', value))
    progressStatusKey.split(',').filter(Boolean).forEach(value => params.append('progress_status', value))
    return params.toString()
  }, [appliedQuery, categoryKey, topicKey, levelKey, durationKey, progressStatusKey])

  const syncQueryToUrl = useCallback((query: string) => {
    const nextQuery = { ...router.query }
    if (query) nextQuery.q = query
    else delete nextQuery.q

    void router.replace(
      { pathname: router.pathname, query: nextQuery },
      undefined,
      { shallow: true, scroll: false }
    )
  }, [router])

  useEffect(() => {
    const urlQuery = queryValue(router.query.q as string | string[] | undefined)
    setSearchInput(current => current === urlQuery ? current : urlQuery)
    setAppliedQuery(current => current === urlQuery ? current : urlQuery)
  }, [router.query.q])

  useEffect(() => {
    const nextQuery = queryValue(searchInput)
    if (nextQuery === appliedQuery) return

    const timer = window.setTimeout(() => {
      setAppliedQuery(nextQuery)
      syncQueryToUrl(nextQuery)
    }, SEARCH_DEBOUNCE_MS)

    return () => window.clearTimeout(timer)
  }, [appliedQuery, searchInput, syncQueryToUrl])

  useEffect(() => {
    if (!authLoading && !user) {
      void routerRef.current.push(`/login?next=${encodeURIComponent(routerRef.current.asPath)}`)
    }
  }, [authLoading, user])

  useEffect(() => {
    if (authLoading || !user) return
    const controller = new AbortController()
    async function loadBaseMetadata() {
      try {
        const res = await fetch('/api/roadmaps/metadata', { signal: controller.signal })
        if (!res.ok) return
        const data = await res.json()
        if (isCatalogMetadata(data)) {
          setBaseMetadata(data)
        }
      } catch (metadataError) {
        if (!(metadataError instanceof DOMException && metadataError.name === 'AbortError')) {
          setBaseMetadata(null)
        }
      }
    }
    void loadBaseMetadata()
    return () => controller.abort()
  }, [authLoading, catalogVersion, user])

  useEffect(() => {
    if (!baseMetadata || !router.isReady || authLoading || !isAuthenticated) return
    const validCategories = new Set(baseMetadata.categories.map(item => item.key))
    const validTopics = new Set(baseMetadata.topics.map(item => item.key))
    const validLevels = new Set(baseMetadata.levels.filter(item => item.roadmap_count > 0).map(item => item.key))
    const validProgressStatuses = isAuthenticated
      ? new Set((baseMetadata.progress_statuses ?? []).map(item => item.key))
      : new Set<string>()
    const canonicalFilters = {
      ...filters,
      categories: filters.categories.filter(value => validCategories.has(value)),
      topics: filters.topics.filter(value => validTopics.has(value)),
      levels: filters.levels.filter(value => validLevels.has(value)),
      progressStatuses: filters.progressStatuses.filter(value => validProgressStatuses.has(value))
    }
    const current = JSON.stringify(managedCatalogQuery(router.query))
    const canonical = canonicalCatalogQuery(queryValue(router.query.q), canonicalFilters)
    if (current !== JSON.stringify(canonical)) {
      void router.replace({ pathname: router.pathname, query: canonical }, undefined, { shallow: true, scroll: false })
    }
  }, [baseMetadata, router.isReady, authLoading, isAuthenticated, filters, router])

  const load = useCallback(async (signal?: AbortSignal) => {
    const currentRequest = ++requestId.current
    setLoading(true)
    setError(null)

    try {
      const params = new URLSearchParams(metadataQueryString)
      if (sortKey !== 'relevance') params.set('sort', sortKey)
      const url = params.size > 0 ? `/api/roadmaps?${params.toString()}` : '/api/roadmaps'
      const res = await fetch(url, { signal })
      if (res.status === 401) {
        await routerRef.current.push(`/login?next=${encodeURIComponent(routerRef.current.asPath)}`)
        return
      }
      if (!res.ok) throw new Error('No se pudo cargar el catálogo')

      const data = await res.json()
      if (currentRequest === requestId.current) setRoadmaps(data)
    } catch (loadError) {
      if (loadError instanceof DOMException && loadError.name === 'AbortError') return
      if (currentRequest === requestId.current) {
        setRoadmaps([])
        setError('No hemos podido cargar los roadmaps. Inténtalo de nuevo.')
      }
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false)
        setHasLoaded(true)
      }
    }
  }, [metadataQueryString, sortKey])

  useEffect(() => {
    if (authLoading || !user) return
    const controller = new AbortController()
    void load(controller.signal)
    return () => controller.abort()
  }, [authLoading, load, retryKey, user])

  useEffect(() => {
    if (authLoading || !user || !metadataQueryString) {
      setFilteredMetadata(null)
      return
    }
    const controller = new AbortController()
    async function loadFilteredMetadata() {
      try {
        const res = await fetch(`/api/roadmaps/metadata?${metadataQueryString}`, { signal: controller.signal })
        if (!res.ok) return
        const data = await res.json()
        if (isCatalogMetadata(data)) {
          setFilteredMetadata(data)
        }
      } catch (metadataError) {
        if (!(metadataError instanceof DOMException && metadataError.name === 'AbortError')) {
          setFilteredMetadata(null)
        }
      }
    }
    void loadFilteredMetadata()
    return () => controller.abort()
  }, [authLoading, catalogVersion, metadataQueryString, user])

  const submittedSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const nextQuery = queryValue(searchInput)
    setSearchInput(nextQuery)
    setAppliedQuery(nextQuery)
    syncQueryToUrl(nextQuery)
  }

  const clearSearch = () => {
    setSearchInput('')
    setAppliedQuery('')
    syncQueryToUrl('')
  }

  const updateFilters = (nextFilters: RoadmapCatalogFilters) => {
    const sanitizedFilters = isAuthenticated ? nextFilters : { ...nextFilters, progressStatuses: [] }
    setCurrentPage(1)
    void router.replace(
      { pathname: router.pathname, query: canonicalCatalogQuery(appliedQuery, sanitizedFilters) },
      undefined,
      { shallow: true, scroll: false }
    )
  }

  const toggleFilter = (
    family: 'categories' | 'topics' | 'levels' | 'durations' | 'progressStatuses',
    value: string
  ) => {
    const current = filters[family] as string[]
    const next = current.includes(value)
      ? current.filter(item => item !== value)
      : [...current, value]
    updateFilters({ ...filters, [family]: next } as RoadmapCatalogFilters)
  }

  const clearAll = () => {
    setSearchInput('')
    setAppliedQuery('')
    void router.replace({ pathname: router.pathname, query: {} }, undefined, { shallow: true, scroll: false })
  }

  const activeMetadata = metadataQueryString ? (filteredMetadata ?? baseMetadata) : baseMetadata
  const activeFilterCount = filters.categories.length + filters.topics.length +
    filters.levels.length + filters.durations.length + effectiveProgressStatuses.length
  const showProgressStatusFilter = isAuthenticated && Boolean(baseMetadata?.progress_statuses?.some(item => item.roadmap_count > 0))
  const hasActiveCriteria = activeFilterCount > 0 || Boolean(appliedQuery) || filters.sort !== 'relevance'

  const { managedRoadmaps, enrolledRoadmaps, otherRoadmaps } = useMemo(() => {
    if (!isMentor) {
      return { managedRoadmaps: [] as Roadmap[], enrolledRoadmaps: [] as Roadmap[], otherRoadmaps: roadmaps }
    }
    const managedSet = new Set(managedRoadmapIds)
    const enrolledSet = new Set(enrolledRoadmapIds)
    const managed: Roadmap[] = []
    const enrolled: Roadmap[] = []
    const other: Roadmap[] = []
    for (const roadmap of roadmaps) {
      if (managedSet.has(roadmap.id)) managed.push(roadmap)
      else if (enrolledSet.has(roadmap.id)) enrolled.push(roadmap)
      else other.push(roadmap)
    }
    return { managedRoadmaps: managed, enrolledRoadmaps: enrolled, otherRoadmaps: other }
  }, [enrolledRoadmapIds, isMentor, managedRoadmapIds, roadmaps])

  const activeExpiryByRoadmapId = useMemo(() => {
    const map = new Map<number, string>()
    for (const win of roadmapAccessWindows) {
      if (win.status === 'active' && win.active_expires_at) {
        map.set(win.roadmap_id, win.active_expires_at)
      }
    }
    return map
  }, [roadmapAccessWindows])

  const showMentorSections = isMentor
  const primaryMentorRoadmapsCount = managedRoadmaps.length + enrolledRoadmaps.length
  const hasPrimaryMentorRoadmaps = primaryMentorRoadmapsCount > 0
  const hasOtherRoadmaps = otherRoadmaps.length > 0
  const showMentorTabs = hasPrimaryMentorRoadmaps && hasOtherRoadmaps
  const effectiveMentorTab: 'mine' | 'other' = !hasPrimaryMentorRoadmaps && hasOtherRoadmaps
    ? 'other'
    : !hasOtherRoadmaps
      ? 'mine'
      : mentorTab

  useEffect(() => {
    setCurrentPage(1)
  }, [appliedQuery, categoryKey, topicKey, levelKey, durationKey, progressStatusKey, sortKey, effectiveMentorTab])

  const primaryMentorItems = useMemo(() => ([
    ...managedRoadmaps.map(roadmap => ({ roadmap, kind: 'managed' as const })),
    ...enrolledRoadmaps.map(roadmap => ({ roadmap, kind: 'enrolled' as const }))
  ]), [enrolledRoadmaps, managedRoadmaps])

  const activeTotalItems = !showMentorSections
    ? roadmaps.length
    : effectiveMentorTab === 'mine'
      ? primaryMentorItems.length
      : otherRoadmaps.length
  const totalPages = Math.max(1, Math.ceil(activeTotalItems / ROADMAPS_PAGE_SIZE))
  const safePage = Math.min(Math.max(1, currentPage), totalPages)
  const pageStart = (safePage - 1) * ROADMAPS_PAGE_SIZE
  const pageEnd = pageStart + ROADMAPS_PAGE_SIZE

  const pagedRoadmaps = useMemo(() => roadmaps.slice(pageStart, pageEnd), [pageEnd, pageStart, roadmaps])
  const pagedOtherRoadmaps = useMemo(() => otherRoadmaps.slice(pageStart, pageEnd), [otherRoadmaps, pageEnd, pageStart])
  const pagedPrimaryItems = useMemo(() => primaryMentorItems.slice(pageStart, pageEnd), [pageEnd, pageStart, primaryMentorItems])
  const pagedManagedRoadmaps = useMemo(
    () => pagedPrimaryItems.filter(item => item.kind === 'managed').map(item => item.roadmap),
    [pagedPrimaryItems]
  )
  const pagedEnrolledRoadmaps = useMemo(
    () => pagedPrimaryItems.filter(item => item.kind === 'enrolled').map(item => item.roadmap),
    [pagedPrimaryItems]
  )

  if (authLoading || !user) {
    return (
      <Layout>
        <Head><title>{`Roadmaps | ${branding.productName}`}</title></Head>
        <main className="container py-8 text-sm text-slate-600">
          {authLoading ? 'Comprobando sesión...' : 'Redirigiendo al inicio de sesión...'}
        </main>
      </Layout>
    )
  }

  const goToPage = (nextPage: number) => {
    setCurrentPage(nextPage)
    if (typeof resultsTopRef.current?.scrollIntoView === 'function') {
      resultsTopRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }
  const searchIsPending = queryValue(searchInput) !== appliedQuery
  const isRefreshing = loading || searchIsPending
  const showResults = hasLoaded && !error
  const resultLabel = appliedQuery
    ? `${roadmaps.length} ${roadmaps.length === 1 ? 'resultado' : 'resultados'}`
    : `${roadmaps.length} ${roadmaps.length === 1 ? 'ruta disponible' : 'rutas disponibles'}`

  const renderRoadmapCards = (items: Roadmap[], options: { isManaged?: boolean; isEnrolled?: boolean } = {}) => (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {items.map(r => (
        <Link key={r.id} href={`/roadmaps/${r.id}`} className="block">
          <RoadmapCard
            title={r.title}
            description={r.description ?? undefined}
            moduleCount={r.module_count}
            category={r.category?.label}
            topics={r.topics?.map(topic => topic.label)}
            isManagedByMentor={options.isManaged}
            isEnrolledAsLearner={options.isEnrolled}
            accessExpiresAt={options.isManaged ? null : (activeExpiryByRoadmapId.get(r.id) ?? null)}
          />
        </Link>
      ))}
    </div>
  )

  return (
    <Layout>
      <Head>
        <title>{`Roadmaps | ${branding.productName}`}</title>
      </Head>

      <main>
        <section className="app-band">
          <div className="container grid gap-5 py-8 md:grid-cols-[1fr_auto] md:items-end">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-sky-700">Cantera técnica</p>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-slate-950">Roadmaps formativos</h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600">
                Rutas prácticas con módulos, recursos y evidencias para acompañar el aprendizaje técnico.
              </p>
            </div>
            <div
              aria-live="polite"
              className="min-w-[168px] rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm tabular-nums text-slate-600"
            >
              <span className="block text-2xl font-bold text-slate-950">{hasLoaded && !error ? roadmaps.length : '—'}</span>
              {hasLoaded && !error ? resultLabel.replace(/^\d+ /, '') : 'cargando catálogo'}
            </div>
          </div>
        </section>

        <section className="container grid gap-4 py-8">
          <section className="panel overflow-hidden" aria-label="Búsqueda y filtros del catálogo">
            <form role="search" className="flex flex-col gap-2.5 p-4 lg:flex-row lg:items-center" onSubmit={submittedSearch}>
              <label htmlFor="roadmap-search" className="sr-only">
                Buscar roadmaps
              </label>
              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative min-w-0 flex-1">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  >
                    <path
                      fillRule="evenodd"
                      d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z"
                      clipRule="evenodd"
                    />
                  </svg>
                  <input
                    id="roadmap-search"
                    type="search"
                    value={searchInput}
                    maxLength={100}
                    autoComplete="off"
                    placeholder="Buscar roadmaps por título, tecnología o contenido..."
                    onChange={event => setSearchInput(event.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-950 shadow-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-200"
                  />
                </div>
                <button
                  type="submit"
                  className="shrink-0 rounded-md bg-sky-700 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-sky-800 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2"
                >
                  Buscar
                </button>
                {searchInput || appliedQuery ? (
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="shrink-0 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2"
                  >
                    Limpiar búsqueda
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                <span aria-hidden="true" className="hidden h-6 w-px bg-slate-200 lg:block" />
                <button
                  type="button"
                  aria-expanded={filtersOpen}
                  aria-controls="catalog-filters-panel"
                  onClick={() => setFiltersOpen(current => !current)}
                  className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-2 text-sm font-semibold shadow-sm transition focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2 ${
                    filtersOpen || activeFilterCount > 0
                      ? 'border-sky-300 bg-sky-50 text-sky-900 hover:bg-sky-100/70'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className="h-4 w-4 shrink-0"
                  >
                    <path d="M2.628 1.601C5.028 1.206 7.49 1 10 1s4.973.206 7.372.601a.75.75 0 0 1 .628.74v2.288a2.25 2.25 0 0 1-.659 1.59l-4.682 4.683a2.25 2.25 0 0 0-.659 1.59v3.037c0 .684-.31 1.33-.844 1.757l-1.937 1.55A.75.75 0 0 1 8 18.25v-5.757a2.25 2.25 0 0 0-.659-1.591L2.659 6.22A2.25 2.25 0 0 1 2 4.629V2.34a.75.75 0 0 1 .628-.74Z" />
                  </svg>
                  <span>Filtros</span>
                  {activeFilterCount > 0 && (
                    <span className="rounded-full bg-sky-700 px-1.5 py-0.5 text-[11px] leading-none text-white">
                      {activeFilterCount}
                    </span>
                  )}
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    className={`h-4 w-4 shrink-0 transition-transform ${filtersOpen ? 'rotate-180' : ''}`}
                  >
                    <path
                      fillRule="evenodd"
                      d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>

                <label htmlFor="roadmap-sort" className="sr-only">
                  Orden
                </label>
                <select
                  id="roadmap-sort"
                  value={filters.sort}
                  onChange={event => updateFilters({ ...filters, sort: event.target.value as RoadmapCatalogFilters['sort'] })}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm outline-none focus:border-sky-500 focus:ring-2 focus:ring-sky-200"
                >
                  <option value="relevance">Orden: Relevancia</option>
                  <option value="title">Orden: Título</option>
                  <option value="duration">Orden: Duración</option>
                </select>
              </div>
            </form>

            {filtersOpen && (
              <div id="catalog-filters-panel" className="border-t border-slate-200 bg-slate-50/70 p-4">
                <p className="text-xs text-slate-500">
                  Combina familias para acotar el catálogo; dentro de cada familia se acepta cualquier opción marcada.
                </p>

                <div className={`mt-3 grid gap-4 md:grid-cols-2 ${showProgressStatusFilter ? 'xl:grid-cols-4' : 'xl:grid-cols-3'}`}>
                  <FilterGroup
                    title="Categoría"
                    options={activeMetadata?.categories ?? []}
                    selected={filters.categories}
                    onToggle={value => toggleFilter('categories', value)}
                  />
                  <FilterGroup
                    title="Temas"
                    options={activeMetadata?.topics ?? []}
                    selected={filters.topics}
                    onToggle={value => toggleFilter('topics', value)}
                  />
                  <FilterGroup
                    title="Duración"
                    options={activeMetadata?.duration_ranges ?? ROADMAP_DURATION_FILTERS.map(item => ({ key: item.key, label: item.label, roadmap_count: 0 }))}
                    selected={filters.durations}
                    onToggle={value => toggleFilter('durations', value)}
                    hideCounts={!activeMetadata?.duration_ranges}
                  />
                  {showProgressStatusFilter && activeMetadata?.progress_statuses ? (
                    <FilterGroup
                      title="Estado mi progreso"
                      options={activeMetadata.progress_statuses}
                      selected={effectiveProgressStatuses}
                      onToggle={value => toggleFilter('progressStatuses', value)}
                    />
                  ) : null}
                </div>
              </div>
            )}

            {hasActiveCriteria && (
              <div aria-live="polite" className="flex flex-wrap items-center gap-2 border-t border-slate-100 bg-white px-4 py-2.5">
                {filters.categories.map(value => <FilterChip key={`category-${value}`} label={baseMetadata?.categories.find(item => item.key === value)?.label ?? value} onRemove={() => toggleFilter('categories', value)} />)}
                {filters.topics.map(value => <FilterChip key={`topic-${value}`} label={baseMetadata?.topics.find(item => item.key === value)?.label ?? value} onRemove={() => toggleFilter('topics', value)} />)}
                {filters.levels.map(value => <FilterChip key={`level-${value}`} label={levelLabel(value)} onRemove={() => toggleFilter('levels', value)} />)}
                {filters.durations.map(value => <FilterChip key={`duration-${value}`} label={ROADMAP_DURATION_FILTERS.find(item => item.key === value)?.label ?? value} onRemove={() => toggleFilter('durations', value)} />)}
                {effectiveProgressStatuses.map(value => <FilterChip key={`progress_status-${value}`} label={ROADMAP_PROGRESS_STATUS_FILTERS.find(item => item.key === value)?.label ?? value} onRemove={() => toggleFilter('progressStatuses', value)} />)}
                <button type="button" onClick={clearAll} className="ml-auto rounded-sm text-sm font-semibold text-sky-700 hover:text-sky-900 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2">
                  Limpiar todo
                </button>
              </div>
            )}
          </section>

          <div ref={resultsTopRef} aria-live="polite" aria-atomic="true" className="min-h-6 text-sm text-slate-600">
            {isRefreshing
              ? (hasLoaded ? 'Buscando roadmaps…' : 'Cargando catálogo…')
              : error
                ? error
                : resultLabel}
          </div>

          {error && !loading ? (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-800">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => setRetryKey(key => key + 1)}
                className="mt-3 rounded-md border border-red-300 bg-white px-3 py-2 font-semibold hover:bg-red-100 focus:outline-none focus:ring-2 focus:ring-red-500 focus:ring-offset-2"
              >
                Reintentar
              </button>
            </div>
          ) : null}

          <div className="min-h-[420px]">
            {showResults ? (
              roadmaps.length === 0 ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="rounded-lg border border-dashed border-slate-300 bg-white p-6 text-sm text-slate-500">
                    {appliedQuery
                      ? `No hay roadmaps que coincidan con “${appliedQuery}”. Prueba con otros términos.`
                      : 'Todavía no hay roadmaps publicados.'}
                  </div>
                </div>
              ) : showMentorSections ? (
                <div
                  aria-busy={isRefreshing}
                  className={`grid gap-6 transition-opacity ${isRefreshing ? 'pointer-events-none opacity-60' : ''}`}
                >
                  {showMentorTabs && (
                    <div className="border-b border-slate-200 pb-3">
                      <div
                        role="tablist"
                        aria-label="Secciones de roadmaps"
                        className="inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-1"
                      >
                        <button
                          type="button"
                          role="tab"
                          id="mentor-tab-mine"
                          aria-selected={effectiveMentorTab === 'mine'}
                          aria-controls="mentor-roadmaps-panel"
                          onClick={() => setMentorTab('mine')}
                          className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-1 ${
                            effectiveMentorTab === 'mine'
                              ? 'bg-white text-slate-950 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <span>Mis roadmaps</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              effectiveMentorTab === 'mine'
                                ? 'bg-sky-50 text-sky-700'
                                : 'bg-slate-200/80 text-slate-600'
                            }`}
                          >
                            {primaryMentorRoadmapsCount}
                          </span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          id="mentor-tab-other"
                          aria-selected={effectiveMentorTab === 'other'}
                          aria-controls="mentor-roadmaps-panel"
                          onClick={() => setMentorTab('other')}
                          className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-sm font-medium transition focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-1 ${
                            effectiveMentorTab === 'other'
                              ? 'bg-white text-slate-950 shadow-sm'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <span>Otros roadmaps</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              effectiveMentorTab === 'other'
                                ? 'bg-sky-50 text-sky-700'
                                : 'bg-slate-200/80 text-slate-600'
                            }`}
                          >
                            {otherRoadmaps.length}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  <div
                    id="mentor-roadmaps-panel"
                    role="tabpanel"
                    aria-labelledby={showMentorTabs ? (effectiveMentorTab === 'mine' ? 'mentor-tab-mine' : 'mentor-tab-other') : undefined}
                    className="grid gap-8"
                  >
                    {effectiveMentorTab === 'mine' ? (
                      <>
                        {pagedManagedRoadmaps.length > 0 && (
                          <section aria-labelledby="mentor-roadmaps-heading" className="grid gap-4">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <h2 id="mentor-roadmaps-heading" className="text-lg font-semibold text-slate-950">
                                Roadmaps a tu cargo
                              </h2>
                              <span className="text-xs font-medium text-slate-500">
                                {managedRoadmaps.length} {managedRoadmaps.length === 1 ? 'roadmap' : 'roadmaps'}
                              </span>
                            </div>
                            {renderRoadmapCards(pagedManagedRoadmaps, { isManaged: true })}
                          </section>
                        )}

                        {pagedEnrolledRoadmaps.length > 0 && (
                          <section
                            aria-labelledby="enrolled-roadmaps-heading"
                            className={`grid gap-4 ${pagedManagedRoadmaps.length > 0 ? 'border-t border-slate-200 pt-6' : ''}`}
                          >
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <h2 id="enrolled-roadmaps-heading" className="text-lg font-semibold text-slate-950">
                                Roadmaps que estás cursando
                              </h2>
                              <span className="text-xs font-medium text-slate-500">
                                {enrolledRoadmaps.length} {enrolledRoadmaps.length === 1 ? 'roadmap' : 'roadmaps'}
                              </span>
                            </div>
                            {renderRoadmapCards(pagedEnrolledRoadmaps, { isEnrolled: true })}
                          </section>
                        )}

                        <CatalogPagination
                          page={safePage}
                          pageSize={ROADMAPS_PAGE_SIZE}
                          totalItems={primaryMentorItems.length}
                          ariaLabel="Paginación de mis roadmaps"
                          onPageChange={goToPage}
                        />
                      </>
                    ) : (
                      <section aria-labelledby="other-roadmaps-heading" className="grid gap-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h2 id="other-roadmaps-heading" className="text-lg font-semibold text-slate-950">
                            Otros roadmaps del catálogo
                          </h2>
                          <span className="text-xs font-medium text-slate-500">
                            {otherRoadmaps.length} {otherRoadmaps.length === 1 ? 'roadmap' : 'roadmaps'}
                          </span>
                        </div>
                        {renderRoadmapCards(pagedOtherRoadmaps)}
                        <CatalogPagination
                          page={safePage}
                          pageSize={ROADMAPS_PAGE_SIZE}
                          totalItems={otherRoadmaps.length}
                          ariaLabel="Paginación de otros roadmaps"
                          onPageChange={goToPage}
                        />
                      </section>
                    )}
                  </div>
                </div>
              ) : (
                <div
                  aria-busy={isRefreshing}
                  className={`grid gap-4 transition-opacity ${isRefreshing ? 'pointer-events-none opacity-60' : ''}`}
                >
                  {renderRoadmapCards(pagedRoadmaps)}
                  <CatalogPagination
                    page={safePage}
                    pageSize={ROADMAPS_PAGE_SIZE}
                    totalItems={roadmaps.length}
                    ariaLabel="Paginación de roadmaps"
                    onPageChange={goToPage}
                  />
                </div>
              )
            ) : !hasLoaded && !error ? (
              <div aria-hidden="true" className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {[0, 1].map(item => (
                  <div key={item} className="h-52 animate-pulse rounded-lg border border-slate-200 bg-white p-5">
                    <div className="h-3 w-24 rounded bg-slate-200" />
                    <div className="mt-4 h-5 w-3/4 rounded bg-slate-200" />
                    <div className="mt-3 flex gap-2">
                      <div className="h-5 w-20 rounded bg-slate-100" />
                      <div className="h-5 w-16 rounded bg-slate-100" />
                    </div>
                    <div className="mt-4 h-3 w-full rounded bg-slate-100" />
                    <div className="mt-2 h-3 w-2/3 rounded bg-slate-100" />
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {isAdmin && (
            <div className="panel mt-6 p-5">
              <h2 className="text-lg font-semibold text-slate-950">Crear nuevo roadmap</h2>
              <p className="mt-1 text-sm text-slate-600">Añade rutas internas rápidas para seguir ampliando la cantera.</p>
              <div className="mt-4">
                <RoadmapForm onCreate={() => { setRetryKey(key => key + 1); setCatalogVersion(v => v + 1) }} />
              </div>
            </div>
          )}
        </section>
      </main>
    </Layout>
  )
}

function FilterGroup({
  title,
  options,
  selected,
  onToggle,
  hideCounts = false
}: {
  title: string
  options: FilterOption[]
  selected: string[]
  onToggle: (value: string) => void
  hideCounts?: boolean
}) {
  return (
    <fieldset>
      <legend className="text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</legend>
      <div className="mt-2 grid max-h-48 gap-2 overflow-y-auto pr-1">
        {options.length ? options.map(option => {
          const isMuted = option.roadmap_count === 0 && !selected.includes(option.key) && !hideCounts
          return (
            <label
              key={option.key}
              className={`flex cursor-pointer items-center gap-2 text-sm ${isMuted ? 'text-slate-400' : 'text-slate-700'}`}
            >
              <input
                type="checkbox"
                checked={selected.includes(option.key)}
                onChange={() => onToggle(option.key)}
                className="h-4 w-4 rounded border-slate-300 text-sky-700 focus:ring-sky-500"
              />
              <span className="min-w-0 break-words">{option.label ?? option.key}</span>
              {!hideCounts && <span className="text-xs text-slate-400">({option.roadmap_count})</span>}
            </label>
          )
        }) : <span className="text-sm text-slate-400">Sin opciones</span>}
      </div>
    </fieldset>
  )
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Quitar filtro ${label}`}
      className="rounded-full bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2"
    >
      {label} <span aria-hidden="true">×</span>
    </button>
  )
}

function buildPageNumbers(currentPage: number, totalPages: number): Array<number | 'ellipsis'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1)
  }
  const pages = new Set<number>([1, totalPages, currentPage])
  if (currentPage - 1 > 1) pages.add(currentPage - 1)
  if (currentPage + 1 < totalPages) pages.add(currentPage + 1)
  const sorted = Array.from(pages).sort((a, b) => a - b)
  const result: Array<number | 'ellipsis'> = []
  for (let i = 0; i < sorted.length; i++) {
    const value = sorted[i]
    if (i > 0 && value - sorted[i - 1] > 1) {
      result.push('ellipsis')
    }
    result.push(value)
  }
  return result
}

function CatalogPagination({
  page,
  pageSize,
  totalItems,
  ariaLabel,
  onPageChange
}: {
  page: number
  pageSize: number
  totalItems: number
  ariaLabel: string
  onPageChange: (page: number) => void
}) {
  if (totalItems <= pageSize) return null
  const totalPages = Math.ceil(totalItems / pageSize)
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = (safePage - 1) * pageSize + 1
  const end = Math.min(totalItems, safePage * pageSize)
  const items = buildPageNumbers(safePage, totalPages)

  return (
    <nav
      aria-label={ariaLabel}
      className="mt-2 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600"
    >
      <p className="text-xs tabular-nums text-slate-600 sm:text-sm">
        Mostrando <span className="font-semibold text-slate-900">{start}–{end}</span> de{' '}
        <span className="font-semibold text-slate-900">{totalItems}</span> · Página{' '}
        <span className="font-semibold text-slate-900">{safePage}</span> de{' '}
        <span className="font-semibold text-slate-900">{totalPages}</span>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
        >
          Anterior
        </button>
        {items.map((item, index) => (
          item === 'ellipsis' ? (
            <span key={`ellipsis-${index}`} aria-hidden="true" className="px-1.5 text-xs text-slate-400">
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              aria-current={item === safePage ? 'page' : undefined}
              onClick={() => onPageChange(item)}
              className={`min-w-[2rem] rounded-md border px-2.5 py-1.5 text-xs font-semibold tabular-nums focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-1 sm:text-sm ${
                item === safePage
                  ? 'border-sky-700 bg-sky-700 text-white'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {item}
            </button>
          )
        ))}
        <button
          type="button"
          disabled={safePage >= totalPages}
          onClick={() => onPageChange(safePage + 1)}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
        >
          Siguiente
        </button>
      </div>
    </nav>
  )
}

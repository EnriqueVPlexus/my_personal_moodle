import type { ReactNode } from 'react'
import { useState, useRef, useEffect } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/router'
import { useAuth } from './AuthProvider'
import { branding } from '../lib/branding'

function NavLink({ href, children, exact = false }: { href: string; children: ReactNode; exact?: boolean }) {
  const router = useRouter()
  const active = router.pathname === href || (!exact && router.pathname.startsWith(`${href}/`))

  return (
    <Link
      href={href}
      className={`rounded-md px-2 py-1 text-sm font-medium transition ${
        active
          ? 'bg-slate-900 text-white shadow-sm'
          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
      }`}
    >
      {children}
    </Link>
  )
}

function TrainingDropdown() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const isRoadmapsActive = router.pathname === '/roadmaps' || router.pathname.startsWith('/roadmaps/') || router.pathname.startsWith('/modules/')
  const isCoursesActive = router.pathname === '/courses' || router.pathname.startsWith('/courses/')
  const isActive = isRoadmapsActive || isCoursesActive

  return (
    <div ref={dropdownRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className={`rounded-md px-2 py-1 text-sm font-medium transition ${
          isActive
            ? 'bg-slate-900 text-white shadow-sm'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
        }`}
      >
        Formación ▼
      </button>
      {open && (
        <div className="absolute left-0 z-50 mt-1 flex w-56 flex-col gap-0.5 rounded-md border border-slate-200 bg-white p-1 shadow-lg">
          <Link
            href="/roadmaps"
            onClick={() => setOpen(false)}
            className={`rounded-md px-2 py-1.5 text-sm font-medium transition ${
              isRoadmapsActive
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
            }`}
          >
            Roadmaps
          </Link>
          <Link
            href="/courses"
            onClick={() => setOpen(false)}
            className={`rounded-md px-2 py-1.5 text-sm font-medium transition ${
              isCoursesActive
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
            }`}
          >
            Cursos de formación
          </Link>
        </div>
      )}
    </div>
  )
}

function AdminDropdown({ isAdmin, isMentor }: { isAdmin: boolean; isMentor: boolean }) {
  const [open, setOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    if (open) document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [open])

  if (!isAdmin && !isMentor) return null

  return (
    <div ref={dropdownRef} className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="rounded-md px-2 py-1 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-950 transition"
      >
        {isAdmin ? 'Admin ▼' : 'Mentor ▼'}
      </button>
      {open && (
        <div className="absolute right-0 mt-1 w-60 rounded-md bg-white border border-slate-200 shadow-lg z-50 flex flex-col">
          {isAdmin ? (
            <>
              <NavLink href="/admin">Dashboard</NavLink>
              <NavLink href="/admin/reports">Reportes</NavLink>
              <NavLink href="/admin/users">Usuarios</NavLink>
              <NavLink href="/admin/groups">Grupos</NavLink>
              <NavLink href="/admin/evidences">Evidencias</NavLink>
              <NavLink href="/admin/courses">Importar / Gestionar SCORM</NavLink>
              <NavLink href="/admin/import-roadmap">Importar JSON</NavLink>
              <NavLink href="/admin/audit">Auditoría</NavLink>
              <NavLink href="/admin/issues">Incidencias</NavLink>
            </>
          ) : (
            <>
              <NavLink href="/admin" exact>Dashboard</NavLink>
              <NavLink href="/admin/reports">Reportes</NavLink>
              <NavLink href="/admin/users">Mis alumnos</NavLink>
              <NavLink href="/admin/groups">Grupos</NavLink>
              <NavLink href="/admin/evidences">Evidencias</NavLink>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function UserDropdown({ username, onLogout }: { username: string; onLogout: () => Promise<void> }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const dropdownRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside)
      document.addEventListener('keydown', handleKeyDown)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const isProfileActive = router.pathname === '/profile'
  const isIssuesActive = router.pathname === '/issues'
  const isActive = isProfileActive || isIssuesActive
  const issuesHref =
    router.pathname !== '/' && router.pathname !== '/issues' && router.asPath
      ? `/issues?from=${encodeURIComponent(router.asPath)}`
      : '/issues'

  return (
    <div ref={dropdownRef} className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className={`rounded-md px-2 py-1 text-sm font-medium transition ${
          isActive
            ? 'bg-slate-900 text-white shadow-sm'
            : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
        }`}
      >
        {username} ▼
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-1 flex w-52 flex-col gap-0.5 rounded-md border border-slate-200 bg-white p-1 shadow-lg">
          <Link
            href="/profile"
            onClick={() => setOpen(false)}
            className={`rounded-md px-2 py-1.5 text-sm font-medium transition ${
              isProfileActive
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
            }`}
          >
            Mi perfil
          </Link>
          <Link
            href={issuesHref}
            onClick={() => setOpen(false)}
            className={`rounded-md px-2 py-1.5 text-sm font-medium transition ${
              isIssuesActive
                ? 'bg-slate-900 text-white shadow-sm'
                : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
            }`}
          >
            Avisos e incidencias
          </Link>
          <div className="my-1 border-t border-slate-100" />
          <button
            type="button"
            onClick={() => {
              setOpen(false)
              void onLogout()
            }}
            className="w-full rounded-md px-2 py-1.5 text-left text-sm font-medium text-red-700 transition hover:bg-red-50"
          >
            Cerrar sesión
          </button>
        </div>
      )}
    </div>
  )
}

export default function Header() {
  const router = useRouter()
  const { user, isAdmin, isMentor, logout } = useAuth()

  async function handleLogout() {
    await logout()
    router.push('/login')
  }

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="container flex flex-col gap-0 py-0 md:flex-row md:items-center md:justify-between">
        <Link href="/" className="flex min-w-0 items-center gap-3">
          <Image
            src={branding.logoSrc}
            alt={`${branding.companyName} logo`}
            width={200}
            height={50}
            className="h-12 w-32 shrink-0 object-cover object-center"
          />
          <span className="min-w-0">
            <span className="block truncate text-base font-bold text-slate-950">{branding.productName}</span>
          </span>
        </Link>

        <nav className="flex flex-wrap items-center gap-2">
          {user && (
            <>
              <TrainingDropdown />
              <NavLink href="/my-roadmaps">Mi progreso</NavLink>
              <NavLink href="/portfolio">Mi Portfolio</NavLink>
            </>
          )}
          <AdminDropdown isAdmin={isAdmin} isMentor={isMentor} />
          {user ? (
            <UserDropdown username={user.email.split('@')[0]} onLogout={handleLogout} />
          ) : (
            <Link href="/login" className="rounded-md bg-slate-900 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-700">Entrar</Link>
          )}
        </nav>
      </div>
    </header>
  )
}

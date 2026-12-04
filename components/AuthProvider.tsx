import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { AuthUserContract } from '../lib/contracts'
import { canUserManageRoadmap } from '../lib/domains/auth/roles'

export type ClientUser = AuthUserContract

type AuthContextValue = {
  user: ClientUser | null
  loading: boolean
  isAdmin: boolean
  isMentor: boolean
  managedRoadmapIds: number[]
  canManageRoadmap: (roadmapId: number | string | null | undefined) => boolean
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<ClientUser | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/auth/me')
      const data = await res.json()
      setUser(data.user)
    } finally {
      setLoading(false)
    }
  }, [])

  const logout = useCallback(async () => {
    await fetch('/api/auth/logout', { method: 'POST' })
    setUser(null)
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const value = useMemo(() => ({
    user,
    loading,
    isAdmin: user?.role === 'admin',
    isMentor: user?.role === 'mentor',
    managedRoadmapIds: user?.role === 'mentor' ? (user.managed_roadmap_ids ?? []) : [],
    canManageRoadmap: (roadmapId: number | string | null | undefined) =>
      canUserManageRoadmap(user, roadmapId),
    refresh,
    logout
  }), [loading, logout, refresh, user])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}

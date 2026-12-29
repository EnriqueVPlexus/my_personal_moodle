import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { AuthUserContract } from '../lib/contracts'
import { canUserManageRoadmap, canUserParticipateInRoadmap } from '../lib/domains/auth/roles'

export type ClientUser = AuthUserContract

type AuthContextValue = {
  user: ClientUser | null
  loading: boolean
  isAdmin: boolean
  isMentor: boolean
  managedRoadmapIds: number[]
  enrolledRoadmapIds: number[]
  roadmapAccessWindows: NonNullable<ClientUser['roadmap_access_windows']>
  canManageRoadmap: (roadmapId: number | string | null | undefined) => boolean
  canParticipateInRoadmap: (roadmapId: number | string | null | undefined) => boolean
  refresh: () => Promise<void>
  logout: () => Promise<void>
}

export const HEARTBEAT_INTERVAL_MS = 60_000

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

  useEffect(() => {
    if (!user?.id) return

    const sendHeartbeat = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      void fetch('/api/auth/heartbeat', { method: 'POST' }).catch(() => undefined)
    }

    let wasHidden = typeof document !== 'undefined' && document.visibilityState !== 'visible'
    const intervalId = window.setInterval(sendHeartbeat, HEARTBEAT_INTERVAL_MS)

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        wasHidden = true
        return
      }
      if (wasHidden && document.visibilityState === 'visible') {
        wasHidden = false
        sendHeartbeat()
      }
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange)
    }

    return () => {
      window.clearInterval(intervalId)
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
    }
  }, [user?.id])

  const value = useMemo(() => ({
    user,
    loading,
    isAdmin: user?.role === 'admin',
    isMentor: user?.role === 'mentor',
    managedRoadmapIds: user?.role === 'mentor' ? (user.managed_roadmap_ids ?? []) : [],
    enrolledRoadmapIds: user?.role === 'user' || user?.role === 'mentor' ? (user.enrolled_roadmap_ids ?? []) : [],
    roadmapAccessWindows: user?.roadmap_access_windows ?? [],
    canManageRoadmap: (roadmapId: number | string | null | undefined) =>
      canUserManageRoadmap(user, roadmapId),
    canParticipateInRoadmap: (roadmapId: number | string | null | undefined) =>
      canUserParticipateInRoadmap(user, roadmapId),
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

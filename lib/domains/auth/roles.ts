import type { AuthRole, AuthUser } from './types'

export type { AuthRole }
export type UserRole = AuthRole

export function isValidRole(role: unknown): role is AuthRole {
  return role === 'admin' || role === 'mentor' || role === 'user'
}

export function isAdminRole(role: unknown): role is 'admin' {
  return role === 'admin'
}

export function isMentorRole(role: unknown): role is 'mentor' {
  return role === 'mentor'
}

export function isStaffRole(role: unknown): role is 'admin' | 'mentor' {
  return role === 'admin' || role === 'mentor'
}

export function canUserManageRoadmap(
  user: Pick<AuthUser, 'role' | 'managed_roadmap_ids'> | null | undefined,
  roadmapId: unknown
): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  if (user.role !== 'mentor') return false
  const id = Number(Array.isArray(roadmapId) ? roadmapId[0] : roadmapId)
  return Number.isInteger(id) && (user.managed_roadmap_ids ?? []).includes(id)
}

export function canUserParticipateInRoadmap(
  user: Pick<AuthUser, 'role' | 'managed_roadmap_ids' | 'enrolled_roadmap_ids'> | null | undefined,
  roadmapId: unknown
): boolean {
  if (!user) return false
  if (user.role === 'admin') return true
  const id = Number(Array.isArray(roadmapId) ? roadmapId[0] : roadmapId)
  if (!Number.isInteger(id) || id <= 0) return false
  if (user.role === 'mentor' && (user.managed_roadmap_ids ?? []).includes(id)) {
    return false
  }
  return (user.enrolled_roadmap_ids ?? []).includes(id)
}

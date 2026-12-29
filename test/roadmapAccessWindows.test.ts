import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createAccountRepository } from '../lib/domains/auth/repositories/accountRepository'
import { resolveEffectiveAccessStatus } from '../lib/domains/access/windows'

const originalCwd = process.cwd()

async function withTempDb<T>(prefix: string, run: (db: any) => Promise<T>): Promise<T> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  process.chdir(tmp)
  vi.resetModules()
  const { openDb } = await import('../lib/persistence')
  const db = await openDb()
  try {
    return await run(db)
  } finally {
    await db.close()
    process.chdir(originalCwd)
    try {
      fs.rmSync(tmp, { recursive: true, force: true })
    } catch {
      // Windows SQLite WAL handle may stay locked briefly after db.close()
    }
  }
}

async function insertUser(db: any, email: string): Promise<number> {
  const res = await db.run(
    `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
     VALUES (?, 'Alumno Test', 'user', 'hash', 0, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [email]
  )
  return Number(res.lastID)
}

async function insertRoadmap(db: any, title: string): Promise<number> {
  const res = await db.run(
    `INSERT INTO roadmaps (title, description, version, published_at)
     VALUES (?, 'Desc', 'v1.0.0', '2026-01-01T00:00:00.000Z')`,
    [title]
  )
  return Number(res.lastID)
}

async function insertGroup(db: any, name: string): Promise<number> {
  const res = await db.run(
    `INSERT INTO user_groups (name, scope, created_at, updated_at)
     VALUES (?, 'admin', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    [name]
  )
  return Number(res.lastID)
}

describe('roadmap access windows persistence', () => {
  it('filters direct and group roadmap access by starts_at/expires_at using permissive union and preserves progress', async () => {
    await withTempDb('roadmap-windows-', async (db) => {
      const userId = await insertUser(db, 'windows@plexus.es')
      const rPermanentDirect = await insertRoadmap(db, 'Permanent Direct')
      const rPermanentGroup = await insertRoadmap(db, 'Permanent Group')
      const rScheduled = await insertRoadmap(db, 'Scheduled')
      const rExpired = await insertRoadmap(db, 'Expired')
      const rExpiredDirectActiveGroup = await insertRoadmap(db, 'Expired Direct Active Group')
      const rExpiredGroupPermanentDirect = await insertRoadmap(db, 'Expired Group Permanent Direct')
      const rTwoGroups = await insertRoadmap(db, 'Two Groups Mixed')
      const rBothExpired = await insertRoadmap(db, 'Both Expired')

      const groupA = await insertGroup(db, 'Grupo A')
      const groupB = await insertGroup(db, 'Grupo B')

      await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [groupA, userId])
      await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [groupB, userId])

      // Direct assignments
      await db.run(
        'INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, NULL, NULL)',
        [userId, rPermanentDirect]
      )
      await db.run(
        'INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [userId, rScheduled, '2026-07-01T00:00:00.000Z', '2026-09-30T23:59:59.999Z']
      )
      await db.run(
        'INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [userId, rExpired, '2026-01-01T00:00:00.000Z', '2026-05-31T23:59:59.999Z']
      )
      await db.run(
        'INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [userId, rExpiredDirectActiveGroup, '2026-01-01T00:00:00.000Z', '2026-05-01T23:59:59.999Z']
      )
      await db.run(
        'INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, NULL, NULL)',
        [userId, rExpiredGroupPermanentDirect]
      )
      await db.run(
        'INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [userId, rBothExpired, '2026-01-01T00:00:00.000Z', '2026-04-01T23:59:59.999Z']
      )

      // Group assignments
      await db.run(
        'INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, NULL, NULL)',
        [groupA, rPermanentGroup]
      )
      await db.run(
        'INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [groupA, rExpiredDirectActiveGroup, '2026-06-01T00:00:00.000Z', '2026-08-01T23:59:59.999Z']
      )
      await db.run(
        'INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [groupA, rExpiredGroupPermanentDirect, '2026-01-01T00:00:00.000Z', '2026-03-01T23:59:59.999Z']
      )
      await db.run(
        'INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [groupA, rTwoGroups, '2026-01-01T00:00:00.000Z', '2026-05-15T23:59:59.999Z']
      )
      await db.run(
        'INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [groupB, rTwoGroups, '2026-06-01T00:00:00.000Z', '2026-10-01T23:59:59.999Z']
      )
      await db.run(
        'INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [groupB, rBothExpired, '2026-02-01T00:00:00.000Z', '2026-05-20T23:59:59.999Z']
      )

      // Progress row on an expired roadmap must remain intact
      await db.run(
        `INSERT INTO user_roadmap_progress (user_id, roadmap_id, completed_lessons_count, time_spent_seconds)
         VALUES (?, ?, 5, 1800)`,
        [userId, rExpired]
      )

      const accounts = createAccountRepository(db)
      const nowJune = '2026-06-15T12:00:00.000Z'
      const juneIds = await accounts.listAccessibleRoadmapIds(userId, nowJune)

      expect(juneIds).toEqual([
        rPermanentDirect,
        rPermanentGroup,
        rExpiredDirectActiveGroup,
        rExpiredGroupPermanentDirect,
        rTwoGroups
      ].sort((a, b) => a - b))

      // Once July arrives, the scheduled roadmap becomes accessible automatically
      const nowJuly = '2026-07-01T00:00:00.000Z'
      const julyIds = await accounts.listAccessibleRoadmapIds(userId, nowJuly)
      expect(julyIds).toContain(rScheduled)
      expect(julyIds).not.toContain(rExpired)
      expect(julyIds).not.toContain(rBothExpired)

      // Full raw window inspection includes origins & metadata
      const windows = await accounts.listRoadmapAccessWindows!(userId)
      const bothExpiredWindows = windows.filter(w => w.roadmap_id === rBothExpired)
      expect(bothExpiredWindows).toHaveLength(2)
      expect(bothExpiredWindows.map(w => w.source).sort()).toEqual(['direct', 'group'])
      expect(resolveEffectiveAccessStatus(bothExpiredWindows, nowJune)).toEqual({
        status: 'expired',
        active_expires_at: null,
        next_starts_at: null,
        latest_expired_at: '2026-05-20T23:59:59.999Z'
      })

      const scheduledSummary = resolveEffectiveAccessStatus(
        windows.filter(w => w.roadmap_id === rScheduled),
        nowJune
      )
      expect(scheduledSummary.status).toBe('scheduled')
      expect(scheduledSummary.next_starts_at).toBe('2026-07-01T00:00:00.000Z')

      // Historical progress row is untouched even when access is expired
      const progressRow = await db.get(
        'SELECT completed_lessons_count, time_spent_seconds FROM user_roadmap_progress WHERE user_id = ? AND roadmap_id = ?',
        [userId, rExpired]
      )
      expect(Number(progressRow.completed_lessons_count)).toBe(5)
      expect(Number(progressRow.time_spent_seconds)).toBe(1800)
    })
  })

  it('preserves the wider active subgroup window when direct access already exists as expired', async () => {
    await withTempDb('roadmap-windows-preserve-', async (db) => {
      const { releaseStaleMentorSubgroupMembers } = await import('../lib/domains/groups/subgroupMaintenance')
      const mentorId = Number((await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('mentor@plexus.es', 'Mentor', 'mentor', 'hash', 1, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )).lastID)
      const studentId = await insertUser(db, 'student@plexus.es')
      const roadmapId = await insertRoadmap(db, 'AWS')

      const subgroupId = Number((await db.run(
        `INSERT INTO user_groups (name, scope, created_by_user_id, created_at, updated_at)
         VALUES ('Subgrupo Mentor', 'mentor', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
        [mentorId]
      )).lastID)
      await db.run('INSERT INTO user_group_members (group_id, user_id) VALUES (?, ?)', [subgroupId, studentId])
      await db.run(
        'INSERT INTO user_group_roadmaps (group_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [subgroupId, roadmapId, '2026-05-01T00:00:00.000Z', '2026-12-31T23:59:59.999Z']
      )
      // Existing direct grant is narrower/expired
      await db.run(
        'INSERT INTO user_roadmap_access (user_id, roadmap_id, starts_at, expires_at) VALUES (?, ?, ?, ?)',
        [studentId, roadmapId, '2026-02-01T00:00:00.000Z', '2026-04-01T23:59:59.999Z']
      )

      await releaseStaleMentorSubgroupMembers(db, {
        nowIso: '2026-06-15T12:00:00.000Z',
        preserveAccess: true,
        mentorUserId: mentorId
      })

      const row = await db.get(
        'SELECT starts_at, expires_at FROM user_roadmap_access WHERE user_id = ? AND roadmap_id = ?',
        [studentId, roadmapId]
      )
      expect(row).toEqual({
        starts_at: '2026-02-01T00:00:00.000Z',
        expires_at: '2026-12-31T23:59:59.999Z'
      })
    })
  })
})

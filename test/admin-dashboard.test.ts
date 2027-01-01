import sqlite3 from 'sqlite3'
import { open } from 'sqlite'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getAdminDashboard } from '../lib/domains/admin/repositories/dashboardRepository'
import { createRequest, createResponse } from './helpers/api'
import { mentorScopeFixture } from './helpers/mentorScope'

describe('admin dashboard metrics', () => {
  it('calculates current completion, adoption and stalled learners', async () => {
    const db = await open({ filename: ':memory:', driver: sqlite3.Database })
    await db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, email TEXT, name TEXT, role TEXT,
        is_active INTEGER
      );
      CREATE TABLE roadmaps (id INTEGER PRIMARY KEY, title TEXT);
      CREATE TABLE modules (
        id INTEGER PRIMARY KEY, roadmap_id INTEGER, title TEXT, position INTEGER
      );
      CREATE TABLE lessons (id INTEGER PRIMARY KEY, module_id INTEGER, title TEXT);
      CREATE TABLE user_roadmap_progress (
        user_id INTEGER, roadmap_id INTEGER, current_module_id INTEGER,
        last_activity_at TEXT
      );
      CREATE TABLE user_lesson_progress (
        user_id INTEGER, lesson_id INTEGER, completed_at TEXT
      );
      CREATE TABLE user_module_evidences (
        id INTEGER PRIMARY KEY, user_id INTEGER, module_id INTEGER
      );
      CREATE TABLE user_roadmap_access (
        user_id INTEGER, roadmap_id INTEGER, starts_at TEXT, expires_at TEXT
      );
      CREATE TABLE user_group_members (
        group_id INTEGER, user_id INTEGER
      );
      CREATE TABLE user_group_roadmaps (
        group_id INTEGER, roadmap_id INTEGER, starts_at TEXT, expires_at TEXT
      );

      INSERT INTO users VALUES
        (1, 'admin@example.com', 'Admin', 'admin', 1),
        (2, 'ada@example.com', 'Ada', 'user', 1),
        (3, 'linus@example.com', 'Linus', 'user', 1);
      INSERT INTO roadmaps VALUES (10, 'DevOps'), (20, 'AWS');
      INSERT INTO user_roadmap_access VALUES
        (2, 10, NULL, NULL),
        (2, 20, NULL, NULL),
        (3, 10, NULL, NULL);
      INSERT INTO modules VALUES
        (100, 10, 'CI/CD', 1),
        (200, 20, 'EC2', 1);
      INSERT INTO lessons VALUES
        (1000, 100, 'Pipeline'),
        (1001, 100, 'Despliegue'),
        (2000, 200, 'Instancia');
      INSERT INTO user_roadmap_progress VALUES
        (2, 10, 100, '2026-07-20T10:00:00.000Z'),
        (3, 10, 100, '2026-06-20T10:00:00.000Z'),
        (2, 20, 200, '2026-06-21T10:00:00.000Z');
      INSERT INTO user_lesson_progress VALUES
        (2, 1000, '2026-07-20T10:00:00.000Z'),
        (2, 1001, '2026-07-20T10:00:00.000Z'),
        (3, 1000, '2026-06-20T10:00:00.000Z'),
        (2, 2000, '2026-06-21T10:00:00.000Z');
      INSERT INTO user_module_evidences VALUES (1, 2, 100);
    `)

    const result = await getAdminDashboard(db as any, {
      now: new Date('2026-07-23T12:00:00.000Z')
    })

    expect(result.overview).toEqual({
      total_users: 2,
      active_users: 1,
      started_roadmaps: 3,
      completed_roadmaps: 2,
      submitted_evidences: 1,
      stalled_users: 1
    })
    expect(result.popular_roadmaps).toEqual([
      expect.objectContaining({
        roadmap_id: 10,
        learners_count: 2,
        active_learners_count: 1,
        completed_learners_count: 1
      }),
      expect.objectContaining({
        roadmap_id: 20,
        learners_count: 1,
        active_learners_count: 0,
        completed_learners_count: 1
      })
    ])
    expect(result.completed_modules[0]).toMatchObject({
      module_id: 100,
      learners_count: 2,
      completed_learners_count: 1
    })
    expect(result.stalled_learners).toEqual([
      expect.objectContaining({
        user_id: 3,
        roadmap_id: 10,
        progress_percentage: 50,
        inactivity_days: 33
      })
    ])

    await db.close()
  })

  it('scopes dashboard metrics to assigned students and roadmaps and handles empty mentor scopes', async () => {
    const db = await open({ filename: ':memory:', driver: sqlite3.Database })
    await db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY, email TEXT, name TEXT, role TEXT, is_active INTEGER
      );
      CREATE TABLE roadmaps (id INTEGER PRIMARY KEY, title TEXT);
      CREATE TABLE modules (id INTEGER PRIMARY KEY, roadmap_id INTEGER, title TEXT, position INTEGER);
      CREATE TABLE lessons (id INTEGER PRIMARY KEY, module_id INTEGER, title TEXT);
      CREATE TABLE user_roadmap_progress (
        user_id INTEGER, roadmap_id INTEGER, current_module_id INTEGER, last_activity_at TEXT
      );
      CREATE TABLE user_lesson_progress (user_id INTEGER, lesson_id INTEGER, completed_at TEXT);
      CREATE TABLE user_module_evidences (id INTEGER PRIMARY KEY, user_id INTEGER, module_id INTEGER);
      CREATE TABLE user_roadmap_access (user_id INTEGER, roadmap_id INTEGER, starts_at TEXT, expires_at TEXT);
      CREATE TABLE user_group_members (group_id INTEGER, user_id INTEGER);
      CREATE TABLE user_group_roadmaps (group_id INTEGER, roadmap_id INTEGER, starts_at TEXT, expires_at TEXT);

      INSERT INTO users VALUES
        (2, 'ada@example.com', 'Ada', 'user', 1),
        (3, 'linus@example.com', 'Linus', 'user', 1),
        (4, 'grace@example.com', 'Grace', 'mentor', 1);
      INSERT INTO roadmaps VALUES (10, 'DevOps'), (20, 'AWS');
      INSERT INTO user_roadmap_access VALUES (2, 10, NULL, NULL), (3, 10, NULL, NULL);
      INSERT INTO modules VALUES (100, 10, 'CI/CD', 1), (200, 20, 'EC2', 1);
      INSERT INTO lessons VALUES (1000, 100, 'Pipeline'), (2000, 200, 'Instancia');
      INSERT INTO user_roadmap_progress VALUES
        (2, 10, 100, '2026-07-20T10:00:00.000Z'),
        (2, 20, 200, '2026-06-21T10:00:00.000Z'),
        (3, 10, 100, '2026-06-20T10:00:00.000Z'),
        (4, 10, 100, '2026-07-22T10:00:00.000Z');
      INSERT INTO user_lesson_progress VALUES
        (2, 1000, '2026-07-20T10:00:00.000Z'),
        (2, 2000, '2026-06-21T10:00:00.000Z'),
        (3, 1000, NULL),
        (4, 1000, '2026-07-22T10:00:00.000Z');
      INSERT INTO user_module_evidences VALUES (1, 2, 100), (2, 2, 200), (3, 3, 100), (4, 4, 100);
    `)

    const now = new Date('2026-07-23T12:00:00.000Z')
    const scoped = await getAdminDashboard(db as any, {
      now,
      allowedUserIds: [2, 4],
      allowedRoadmapIds: [10]
    })
    expect(scoped.overview).toEqual({
      total_users: 2,
      active_users: 2,
      started_roadmaps: 2,
      completed_roadmaps: 2,
      submitted_evidences: 2,
      stalled_users: 0
    })
    expect(scoped.popular_roadmaps.map(r => r.roadmap_id)).toEqual([10])
    expect(scoped.completed_modules.map(m => m.module_id)).toEqual([100])
    expect(scoped.stalled_learners).toEqual([])

    const emptyStudents = await getAdminDashboard(db as any, {
      now,
      allowedUserIds: [],
      allowedRoadmapIds: [10]
    })
    expect(emptyStudents.overview).toEqual({
      total_users: 0,
      active_users: 0,
      started_roadmaps: 0,
      completed_roadmaps: 0,
      submitted_evidences: 0,
      stalled_users: 0
    })

    const emptyRoadmaps = await getAdminDashboard(db as any, {
      now,
      allowedUserIds: [2],
      allowedRoadmapIds: []
    })
    expect(emptyRoadmaps.overview).toEqual({
      total_users: 1,
      active_users: 0,
      started_roadmaps: 0,
      completed_roadmaps: 0,
      submitted_evidences: 0,
      stalled_users: 0
    })

    await db.close()
  })

  it('excludes learners whose roadmap access has expired from stalled metrics', async () => {
    const db = await open({ filename: ':memory:', driver: sqlite3.Database })
    await db.exec(`
      CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, name TEXT, role TEXT, is_active INTEGER);
      CREATE TABLE roadmaps (id INTEGER PRIMARY KEY, title TEXT);
      CREATE TABLE modules (id INTEGER PRIMARY KEY, roadmap_id INTEGER, title TEXT, position INTEGER);
      CREATE TABLE lessons (id INTEGER PRIMARY KEY, module_id INTEGER, title TEXT);
      CREATE TABLE user_roadmap_progress (user_id INTEGER, roadmap_id INTEGER, current_module_id INTEGER, last_activity_at TEXT);
      CREATE TABLE user_lesson_progress (user_id INTEGER, lesson_id INTEGER, completed_at TEXT);
      CREATE TABLE user_module_evidences (id INTEGER PRIMARY KEY, user_id INTEGER, module_id INTEGER);
      CREATE TABLE user_roadmap_access (user_id INTEGER, roadmap_id INTEGER, starts_at TEXT, expires_at TEXT);
      CREATE TABLE user_group_members (group_id INTEGER, user_id INTEGER);
      CREATE TABLE user_group_roadmaps (group_id INTEGER, roadmap_id INTEGER, starts_at TEXT, expires_at TEXT);

      INSERT INTO users VALUES (2, 'expired@example.com', 'Expired', 'user', 1);
      INSERT INTO roadmaps VALUES (10, 'DevOps');
      INSERT INTO modules VALUES (100, 10, 'CI/CD', 1);
      INSERT INTO lessons VALUES (1000, 100, 'Pipeline'), (1001, 100, 'Deploy');
      INSERT INTO user_roadmap_progress VALUES (2, 10, 100, '2026-06-01T10:00:00.000Z');
      INSERT INTO user_lesson_progress VALUES (2, 1000, '2026-06-01T10:00:00.000Z');
      INSERT INTO user_roadmap_access VALUES (2, 10, '2026-01-01T00:00:00.000Z', '2026-07-01T23:59:59.999Z');
    `)

    const result = await getAdminDashboard(db as any, {
      now: new Date('2026-07-23T12:00:00.000Z')
    })

    expect(result.overview.stalled_users).toBe(0)
    expect(result.stalled_learners).toEqual([])
    await db.close()
  })
})

describe('admin dashboard API', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('requires mentor or admin access and scopes dashboard queries for mentors', async () => {
    const db = {}
    const data = { overview: { total_users: 2 } }
    const get = vi.fn().mockResolvedValue(data)
    const getMentorScope = vi.fn().mockResolvedValue(mentorScopeFixture({ roadmapIds: [10], studentIds: [2, 3] }))
    const requireMentorOrAdmin = vi.fn()
      .mockResolvedValueOnce({ id: 1, role: 'admin' })
      .mockResolvedValueOnce({ id: 10, role: 'mentor' })
    vi.doMock('../lib/persistence', () => ({ openDb: vi.fn().mockResolvedValue(db) }))
    vi.doMock('../lib/http/auth', () => ({
      requireMentorOrAdmin,
      getMentorScope
    }))
    vi.doMock('../lib/domains/admin/repositories/dashboardRepository', () => ({
      createDashboardRepository: () => ({ get })
    }))
    const handler = (await import('../pages/api/admin/dashboard')).default

    const adminRes = createResponse()
    await handler(createRequest({ method: 'GET' }), adminRes)
    expect(adminRes.statusCode).toBe(200)
    expect(adminRes.body).toEqual(data)
    expect(get).toHaveBeenLastCalledWith({})
    expect(getMentorScope).not.toHaveBeenCalled()

    const mentorRes = createResponse()
    await handler(createRequest({ method: 'GET' }), mentorRes)
    expect(mentorRes.statusCode).toBe(200)
    expect(getMentorScope).toHaveBeenCalledWith(10, db)
    expect(get).toHaveBeenLastCalledWith({
      allowedUserIds: [2, 3],
      allowedRoadmapIds: [10],
      pairScopeMentorId: 10
    })

    const methodRes = createResponse()
    await handler(createRequest({ method: 'POST' }), methodRes)
    expect(methodRes.statusCode).toBe(405)
    expect(methodRes.headers.Allow).toBe('GET')
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PostgresDb } from '../lib/persistence/postgresDb'

type QueryHandler = (sql: string, params: unknown[]) => Promise<{ command?: string; rows: unknown[]; rowCount?: number }>

function createFakePool(handler: QueryHandler) {
  const client = {
    query: vi.fn((sql: string, params: unknown[]) => handler(sql, params)),
    release: vi.fn()
  }
  const pool = {
    connect: vi.fn().mockResolvedValue(client),
    end: vi.fn().mockResolvedValue(undefined),
    options: {}
  }
  return { pool, client }
}

function fakeDb(pool: unknown): PostgresDb {
  return { backend: 'postgres', getPool: () => pool } as unknown as PostgresDb
}

const sampleModule = {
  id: 1,
  roadmap_id: 10,
  position: 1,
  title: 'Module 1',
  duration: null,
  duration_weeks_min: null,
  duration_weeks_max: null,
  level: null,
  objective: null,
  contents: null,
  importance: null,
  official_resources: null,
  support_videos: null,
  practical_activity: null,
  deliverable_evidence: null,
  evaluation: null,
  quiz_bank: null,
  quiz_pass_percentage: null,
  quiz_max_attempts: null,
  quiz_cooldown_minutes: null
}

describe('moduleRepository (postgres backend)', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  it('findModulesByRoadmapId selects and orders modules for a single roadmap', async () => {
    const { findModulesByRoadmapId } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool } = createFakePool(async (sql) => {
      expect(sql).toContain('select')
      expect(sql.toLowerCase()).toContain('coalesce')
      return { command: 'SELECT', rowCount: 1, rows: [sampleModule] }
    })

    const result = await findModulesByRoadmapId(fakeDb(pool), 10)

    expect(result).toEqual([sampleModule])
  })

  it('findModulesByRoadmapIds returns an empty array without querying when given no ids', async () => {
    const { findModulesByRoadmapIds } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool } = createFakePool(async () => ({ command: 'SELECT', rowCount: 0, rows: [] }))

    const result = await findModulesByRoadmapIds(fakeDb(pool), [])

    expect(result).toEqual([])
    expect(pool.connect).not.toHaveBeenCalled()
  })

  it('findModulesByRoadmapIds selects modules for multiple roadmap ids', async () => {
    const { findModulesByRoadmapIds } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool } = createFakePool(async (sql, params) => {
      expect(sql).toContain('in')
      expect(params).toEqual([10, 20])
      return { command: 'SELECT', rowCount: 1, rows: [sampleModule] }
    })

    const result = await findModulesByRoadmapIds(fakeDb(pool), [10, 20])

    expect(result).toEqual([sampleModule])
  })

  it('findAllModules selects every module ordered by id desc', async () => {
    const { findAllModules } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool } = createFakePool(async () => ({ command: 'SELECT', rowCount: 1, rows: [sampleModule] }))

    const result = await findAllModules(fakeDb(pool))

    expect(result).toEqual([sampleModule])
  })

  it('findModuleById selects a single module by id', async () => {
    const { findModuleById } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool } = createFakePool(async () => ({ command: 'SELECT', rowCount: 1, rows: [sampleModule] }))

    const result = await findModuleById(fakeDb(pool), 1)

    expect(result).toEqual(sampleModule)
  })

  it('insertModule inserts a module and returns the new id', async () => {
    const { insertModule } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool, client } = createFakePool(async (sql) => {
      expect(sql).toContain('insert into')
      return { command: 'INSERT', rowCount: 1, rows: [{ id: 42 }] }
    })

    const id = await insertModule(fakeDb(pool), {
      roadmap_id: 10,
      title: 'New module',
      level: null,
      duration: null,
      duration_weeks_min: null,
      duration_weeks_max: null
    })

    expect(id).toBe(42)
    expect(client.query).toHaveBeenCalled()
  })

  describe('updateModuleCore', () => {
    it('updates all optional fields including learning content when provided', async () => {
      const { updateModuleCore } = await import('../lib/domains/content/repositories/moduleRepository')

      const { pool } = createFakePool(async (sql) => {
        expect(sql).toContain('update "modules"')
        expect(sql).toContain('"objective"')
        expect(sql).toContain('"official_resources"')
        return { command: 'UPDATE', rowCount: 1, rows: [] }
      })

      const changes = await updateModuleCore(fakeDb(pool), 1, {
        title: 'Updated',
        level: 'basic',
        duration: '2 weeks',
        durationWeeks: { min: 1, max: 2 },
        objective: 'Learn EC2',
        contents: '["AMIs"]',
        importance: 'Core compute',
        official_resources: '[{"label":"Docs","url":"https://docs.aws.amazon.com/"}]',
        support_videos: '[{"label":"Video"}]',
        practical_activity: '["Launch instance"]',
        deliverable_evidence: '["Screenshot"]',
        evaluation: 'Quiz'
      })

      expect(changes).toBe(1)
    })

    it('updates only the title when optional fields are omitted', async () => {
      const { updateModuleCore } = await import('../lib/domains/content/repositories/moduleRepository')

      const { pool } = createFakePool(async (sql) => {
        expect(sql).not.toContain('"level"')
        expect(sql).not.toContain('"duration"')
        expect(sql).not.toContain('"objective"')
        expect(sql).not.toContain('"contents"')
        return { command: 'UPDATE', rowCount: 0, rows: [] }
      })

      const changes = await updateModuleCore(fakeDb(pool), 1, { title: 'Only title' })

      expect(changes).toBe(0)
    })

    it('sets level, duration and durationWeeks to null when explicitly cleared', async () => {
      const { updateModuleCore } = await import('../lib/domains/content/repositories/moduleRepository')

      const { pool } = createFakePool(async () => ({ command: 'UPDATE', rowCount: 1, rows: [] }))

      const changes = await updateModuleCore(fakeDb(pool), 1, {
        title: 'Title',
        level: null,
        duration: null,
        durationWeeks: { min: null, max: null }
      })

      expect(changes).toBe(1)
    })
  })

  it('updateModuleQuiz updates quiz_bank and quiz config via Kysely', async () => {
    const { updateModuleQuiz } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool } = createFakePool(async (sql, params) => {
      expect(sql).toContain('update "modules" set')
      expect(sql).toContain('"quiz_bank"')
      expect(sql).toContain('"quiz_pass_percentage"')
      expect(sql).toContain('"quiz_max_attempts"')
      expect(sql).toContain('"quiz_cooldown_minutes"')
      expect(params).toContain('[{"question":"Q?"}]')
      return { command: 'UPDATE', rowCount: 1, rows: [] }
    })

    const changes = await updateModuleQuiz(fakeDb(pool), 1, {
      quiz_bank: '[{"question":"Q?"}]',
      quiz_pass_percentage: 80,
      quiz_max_attempts: 3,
      quiz_cooldown_minutes: 30
    })

    expect(changes).toBe(1)
  })

  it('deleteModule deletes a module by id', async () => {
    const { deleteModule } = await import('../lib/domains/content/repositories/moduleRepository')

    const { pool } = createFakePool(async (sql) => {
      expect(sql).toContain('delete from "modules"')
      return { command: 'DELETE', rowCount: 1, rows: [] }
    })

    const changes = await deleteModule(fakeDb(pool), 1)

    expect(changes).toBe(1)
  })
})

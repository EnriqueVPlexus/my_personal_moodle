import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const originalCwd = process.cwd()

afterEach(async () => {
  process.chdir(originalCwd)
  vi.resetModules()
})

async function setupTempDb(prefix: string) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  process.chdir(tmp)
  const { openDb } = await import('../lib/persistence')
  return openDb()
}

describe('module repository', () => {
  it('lists modules for a roadmap ordered by position, reads by id and inserts new modules', async () => {
    const db = await setupTempDb('moodle-module-repo-')
    const repo = await import('../lib/domains/content/repositories/moduleRepository')

    const roadmap = await db.get<{ id: number }>(
      'SELECT id FROM roadmaps WHERE title = ?',
      ['Roadmap AWS para cantera junior DevOps']
    )

    const modules = await repo.findModulesByRoadmapId(db, roadmap.id)
    expect(modules.length).toBe(12)
    expect(modules[0].roadmap_id).toBe(roadmap.id)

    const first = await repo.findModuleById(db, modules[0].id)
    expect(first?.title).toBe(modules[0].title)

    const newId = await repo.insertModule(db, {
      roadmap_id: roadmap.id,
      title: 'Nuevo modulo',
      level: 'beginner',
      duration: '2 semanas',
      duration_weeks_min: 2,
      duration_weeks_max: 2
    })
    const inserted = await repo.findModuleById(db, newId)
    expect(inserted).toMatchObject({
      roadmap_id: roadmap.id,
      title: 'Nuevo modulo',
      level: 'beginner',
      duration_weeks_min: 2,
      duration_weeks_max: 2
    })

    await db.close()
  })

  it('updates only the provided fields and reports zero changes for a missing module', async () => {
    const db = await setupTempDb('moodle-module-repo-update-')
    const repo = await import('../lib/domains/content/repositories/moduleRepository')

    const moduleRow = await db.get<{ id: number; level: string | null; objective: string | null }>(
      'SELECT id, level, objective FROM modules ORDER BY id LIMIT 1'
    )

    const changes = await repo.updateModuleCore(db, moduleRow.id, {
      title: 'Modulo actualizado',
      durationWeeks: { min: 3, max: 4 }
    })
    expect(changes).toBe(1)

    const updated = await repo.findModuleById(db, moduleRow.id)
    expect(updated).toMatchObject({
      title: 'Modulo actualizado',
      level: moduleRow.level,
      objective: moduleRow.objective,
      duration_weeks_min: 3,
      duration_weeks_max: 4
    })

    const contentChanges = await repo.updateModuleCore(db, moduleRow.id, {
      title: 'Modulo actualizado',
      objective: 'Nuevo objetivo',
      contents: '["Tema 1","Tema 2"]',
      importance: 'Alta prioridad',
      official_resources: '[{"label":"Docs","url":"https://docs.aws.amazon.com/"}]',
      support_videos: '[{"label":"Video"}]',
      practical_activity: '["Lab 1"]',
      deliverable_evidence: '["README.md"]',
      evaluation: 'Quiz técnico'
    })
    expect(contentChanges).toBe(1)

    const updatedWithContent = await repo.findModuleById(db, moduleRow.id)
    expect(updatedWithContent).toMatchObject({
      objective: 'Nuevo objetivo',
      contents: '["Tema 1","Tema 2"]',
      importance: 'Alta prioridad',
      official_resources: '[{"label":"Docs","url":"https://docs.aws.amazon.com/"}]',
      support_videos: '[{"label":"Video"}]',
      practical_activity: '["Lab 1"]',
      deliverable_evidence: '["README.md"]',
      evaluation: 'Quiz técnico'
    })

    const missing = await repo.updateModuleCore(db, 999999, { title: 'No existe' })
    expect(missing).toBe(0)

    await db.close()
  })

  it('updates quiz_bank and quiz settings and clears quiz_bank to null', async () => {
    const db = await setupTempDb('moodle-module-repo-quiz-')
    const repo = await import('../lib/domains/content/repositories/moduleRepository')

    const moduleRow = await db.get<{ id: number }>('SELECT id FROM modules ORDER BY id LIMIT 1')
    const bank = JSON.stringify([
      { type: 'multiple_choice', question: 'Q1?', options: ['A', 'B'], answer: 'A', explanation: 'Exp' }
    ])

    expect(await repo.updateModuleQuiz(db, moduleRow.id, {
      quiz_bank: bank,
      quiz_pass_percentage: 80,
      quiz_max_attempts: 4,
      quiz_cooldown_minutes: 20
    })).toBe(1)

    const loaded = await repo.findQuizSourceById(db, moduleRow.id)
    expect(loaded).toMatchObject({
      id: moduleRow.id,
      quiz_bank: bank,
      quiz_pass_percentage: 80,
      quiz_max_attempts: 4,
      quiz_cooldown_minutes: 20
    })
    expect(await repo.findModuleById(db, moduleRow.id)).not.toHaveProperty('quiz_bank')

    expect(await repo.updateModuleQuiz(db, moduleRow.id, {
      quiz_bank: null,
      quiz_pass_percentage: null,
      quiz_max_attempts: null,
      quiz_cooldown_minutes: null
    })).toBe(1)
    expect((await repo.findQuizSourceById(db, moduleRow.id))?.quiz_bank).toBeNull()
    expect(await repo.updateModuleQuiz(db, 999999, {
      quiz_bank: null,
      quiz_pass_percentage: null,
      quiz_max_attempts: null,
      quiz_cooldown_minutes: null
    })).toBe(0)

    await db.close()
  })

  it('deletes a module and reports zero changes for a missing module', async () => {
    const db = await setupTempDb('moodle-module-repo-delete-')
    const repo = await import('../lib/domains/content/repositories/moduleRepository')

    const moduleRow = await db.get<{ id: number }>('SELECT id FROM modules ORDER BY id LIMIT 1')

    const changes = await repo.deleteModule(db, moduleRow.id)
    expect(changes).toBe(1)
    expect(await repo.findModuleById(db, moduleRow.id)).toBeUndefined()
    expect(await repo.deleteModule(db, moduleRow.id)).toBe(0)

    await db.close()
  })
})

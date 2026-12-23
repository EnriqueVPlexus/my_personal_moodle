import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { RoadmapImportConflictError, validateRoadmapImport } from '../lib/domains/content/import'
import { persistRoadmapImport } from '../lib/domains/content/repositories/importRepository'
import { openSqliteDb } from '../lib/persistence'
import type { DatabaseClient } from '../lib/persistence/database'

const validInput = {
  title: '  Plataforma Cloud  ',
  description: ' Ruta práctica ',
  duration: '2 semanas',
  category: ' Cloud ',
  topics: ['AWS', ' aws ', 'Terraform'],
  objectives: ['Desplegar infraestructura'],
  methodology: ['Práctica guiada'],
  evaluation_weights: { Práctica: '100%' },
  modules: [{
    position: 0,
    title: ' Fundamentos ',
    level: 'beginner',
    duration_weeks: 2,
    objective: 'Comprender la plataforma',
    contents: ['IAM'],
    importance: 'Esencial',
    official_resources: [
      'Documentación',
      { label: 'AWS', url: 'https://aws.amazon.com/' }
    ],
    support_videos: [{ label: 'Curso' }],
    practical_activity: ['Crear una cuenta'],
    deliverable_evidence: ['Captura'],
    evaluation: 'Revisión',
    quiz: [{
      question: '¿Qué servicio gestiona identidades?',
      answer: 'IAM',
      options: ['IAM', 'S3', 'EC2'],
      explanation: 'IAM gestiona identidades y permisos.'
    }]
  }]
}

async function importDb(): Promise<DatabaseClient> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-roadmap-import-'))
  return openSqliteDb(path.join(tmp, 'test.db'))
}

describe('roadmap JSON import validation', () => {
  it('normalizes a complete valid roadmap', () => {
    const result = validateRoadmapImport(validInput)

    expect(result.valid).toBe(true)
    expect(result.roadmap).toMatchObject({
      title: 'Plataforma Cloud',
      version: 'v1.0.0',
      description: 'Ruta práctica',
      duration_weeks_min: 2,
      duration_weeks_max: 2,
      category: 'Cloud',
      topics: ['AWS', 'Terraform'],
      evaluation_weights: { Práctica: '100%' }
    })
    expect(result.roadmap?.modules[0]).toMatchObject({
      title: 'Fundamentos',
      level: 'beginner',
      duration_weeks_min: 2,
      quiz: [{
        question: '¿Qué servicio gestiona identidades?',
        answer: 'IAM',
        options: ['IAM', 'S3', 'EC2'],
        explanation: 'IAM gestiona identidades y permisos.',
        type: 'multiple_choice'
      }],
      official_resources: [
        { label: 'Documentación' },
        { label: 'AWS', url: 'https://aws.amazon.com/' }
      ]
    })
  })

  it('validates explicit quiz options and supported question types', () => {
    const result = validateRoadmapImport({
      title: 'Quiz inválido',
      modules: [{
        title: 'Módulo',
        quiz: [
          { question: 'Q1', answer: 'No está', options: ['A', 'B'] },
          { question: 'Q2', answer: 'Sí', options: ['Sí', 'No'], type: 'true_false' },
          { question: 'Q3', answer: 'run', options: ['run', 'build'], type: 'code_snippet' }
        ]
      }]
    })

    expect(result.valid).toBe(false)
    expect(result.issues).toContainEqual(expect.objectContaining({
      path: 'modules[0].quiz[0].answer'
    }))
    expect(result.roadmap).toBeNull()
  })

  it('reports malformed quiz banks without accepting partial questions', () => {
    const result = validateRoadmapImport({
      title: 'Quiz inválido 2',
      modules: [{
        title: 'Módulo',
        quiz: [
          { question: 'Q', answer: 'A', options: ['A'], type: 'multiple_choice' },
          { question: 'Q', answer: 'A', options: ['A', 'B', 'C'], type: 'other' },
          { question: 'Q', answer: 'A', options: ['A', 'B', 'C'], type: 'true_false' }
        ]
      }]
    })

    expect(result.valid).toBe(false)
    expect(result.issues.map(issue => issue.path)).toEqual(expect.arrayContaining([
      'modules[0].quiz[0].options',
      'modules[0].quiz[1].type',
      'modules[0].quiz[2].options'
    ]))
  })

  it('normalizes an explicit version and publication date', () => {
    const result = validateRoadmapImport({
      title: 'Versionada',
      version: 'v2.3.4',
      published_at: '2026-09-04T10:00:00.000Z',
      modules: [{ title: 'Módulo' }]
    })

    expect(result.roadmap).toMatchObject({
      version: 'v2.3.4',
      published_at: '2026-09-04T10:00:00.000Z'
    })
  })

  it('rejects a quiz bank that is not a list', () => {
    const result = validateRoadmapImport({
      title: 'Quiz inválido 3',
      modules: [{ title: 'Módulo', quiz: {} }]
    })

    expect(result.valid).toBe(false)
    expect(result.issues[0].path).toBe('modules[0].quiz')
  })

  it('derives total duration from modules and defaults positions', () => {
    const result = validateRoadmapImport({
      title: 'Ruta',
      modules: [
        { title: 'Uno', duration: '1 semana' },
        { title: 'Dos', duration_weeks_min: 2, duration_weeks_max: 3 }
      ]
    })

    expect(result.roadmap).toMatchObject({ duration_weeks_min: 3, duration_weeks_max: 4 })
    expect(result.roadmap?.modules.map(item => item.position)).toEqual([0, 1])
  })

  it('reports structural and field errors with their JSON paths', () => {
    expect(validateRoadmapImport(null)).toEqual({
      valid: false,
      issues: [{ path: '$', message: 'El JSON debe contener un objeto.' }],
      roadmap: null
    })

    const result = validateRoadmapImport({
      title: '',
      description: 4,
      duration_weeks_min: 4,
      duration_weeks_max: 2,
      category: {},
      topics: 'AWS',
      objectives: ['', 2],
      methodology: {},
      evaluation_weights: { '': '20%', Test: 3 },
      modules: [
        'bad module',
        {
          position: -1,
          title: '',
          level: 'expert',
          duration_weeks_min: 'no',
          contents: 'content',
          official_resources: [4, { label: '', url: 'ftp://example.com' }],
          support_videos: 'video',
          practical_activity: [null],
          deliverable_evidence: {},
          evaluation: 3
        },
        { position: -1, title: 'Duplicate' }
      ]
    })

    expect(result.valid).toBe(false)
    expect(result.roadmap).toBeNull()
    expect(result.issues.map(issue => issue.path)).toEqual(expect.arrayContaining([
      'title', 'description', 'duration_weeks', 'topics', 'objectives[0]', 'objectives[1]',
      'evaluation_weights.?', 'evaluation_weights.Test', 'modules[0]', 'modules[1].position',
      'modules[1].title', 'modules[1].level', 'modules[1].duration_weeks',
      'modules[1].official_resources[0]', 'modules[1].official_resources[1].url',
      'modules[2].position'
    ]))
  })

  it('requires modules and enforces collection and text limits', () => {
    expect(validateRoadmapImport({ title: 'Empty', modules: [] }).issues[0].path).toBe('modules')
    const tooManyModules = Array.from({ length: 101 }, (_, position) => ({ title: `M${position}`, position }))
    const tooManyTopics = Array.from({ length: 21 }, (_, index) => `T${index}`)
    const result = validateRoadmapImport({
      title: 'x'.repeat(201),
      topics: tooManyTopics,
      objectives: Array.from({ length: 101 }, () => 'x'),
      modules: tooManyModules
    })
    expect(result.issues.map(issue => issue.message)).toEqual(expect.arrayContaining([
      'No puede superar 200 caracteres.',
      'No puede contener más de 20 elementos.',
      'No puede contener más de 100 elementos.',
      'No puede incluir más de 100 módulos.'
    ]))
  })

  it('validates optional per-lesson title and description entries', () => {
    const valid = validateRoadmapImport({
      title: 'Con lecciones',
      modules: [{
        title: 'Módulo 1',
        lessons: [
          'Solo título',
          { title: 'Con directrices', description: 'Compara X e Y con un ejemplo real.' },
          { title: 'Descripción vacía', description: '   ' },
          { title: 'Con material', content: '  # Tema\n\nTexto  ' }
        ]
      }]
    })
    expect(valid.valid).toBe(true)
    expect(valid.roadmap?.modules[0].lessons).toEqual([
      { title: 'Solo título', description: null, content: null },
      { title: 'Con directrices', description: 'Compara X e Y con un ejemplo real.', content: null },
      { title: 'Descripción vacía', description: null, content: null },
      { title: 'Con material', description: null, content: '# Tema\n\nTexto' }
    ])

    const tooLong = validateRoadmapImport({
      title: 'Material largo',
      modules: [{ title: 'Módulo 1', lessons: [{ title: 'Larga', content: 'x'.repeat(50_001) }] }]
    })
    expect(tooLong.valid).toBe(false)

    const invalid = validateRoadmapImport({
      title: 'Lecciones inválidas',
      modules: [{
        title: 'Módulo 1',
        lessons: [{ title: '   ', description: 'd'.repeat(5001) }]
      }]
    })
    expect(invalid.valid).toBe(false)
    expect(invalid.issues.map(issue => issue.path)).toEqual(expect.arrayContaining([
      'modules[0].lessons[0].title',
      'modules[0].lessons[0].description'
    ]))
  })
})

describe('roadmap JSON import persistence', () => {
  it('creates a roadmap, metadata and modules atomically', async () => {
    const db = await importDb()
    const roadmap = validateRoadmapImport(validInput).roadmap!

    const result = await persistRoadmapImport(db, roadmap, 'create')

    expect(result).toMatchObject({ roadmap_id: 1, created_modules: 1, updated_modules: 0 })
    expect(await db.get('SELECT title, category_id FROM roadmaps WHERE id = 1')).toMatchObject({
      title: 'Plataforma Cloud', category_id: 1
    })
    expect(await db.get('SELECT title, contents FROM modules WHERE roadmap_id = 1')).toEqual({
      title: 'Fundamentos', contents: '["IAM"]'
    })
    expect(JSON.parse((await db.get('SELECT quiz_bank FROM modules WHERE roadmap_id = 1')).quiz_bank)).toHaveLength(1)
    expect((await db.all('SELECT label FROM topics ORDER BY label')).map((row: any) => row.label)).toEqual(['AWS', 'Terraform'])
    await db.close()
  })

  it('updates matching modules, adds new ones and preserves omitted modules', async () => {
    const db = await importDb()
    const original = validateRoadmapImport(validInput).roadmap!
    await persistRoadmapImport(db, original, 'create')
    await db.run('INSERT INTO modules (roadmap_id, position, title) VALUES (1, 9, ?)', ['Conservar'])

    const changed = validateRoadmapImport({
      ...validInput,
      description: 'Actualizada',
      modules: [
        { position: 0, title: 'Fundamentos nuevos' },
        { position: 1, title: 'Automatización' }
      ]
    }).roadmap!
    const result = await persistRoadmapImport(db, changed, 'update')

    expect(result).toMatchObject({ roadmap_id: 1, created_modules: 1, updated_modules: 1 })
    expect(await db.get('SELECT description FROM roadmaps WHERE id = 1')).toEqual({ description: 'Actualizada' })
    expect((await db.all('SELECT title FROM modules ORDER BY position')).map((row: any) => row.title)).toEqual([
      'Fundamentos nuevos', 'Automatización', 'Conservar'
    ])
    await db.close()
  })

  it('matches an existing module by title when its position changes', async () => {
    const db = await importDb()
    const original = validateRoadmapImport(validInput).roadmap!
    await persistRoadmapImport(db, original, 'create')
    const moved = validateRoadmapImport({ ...validInput, modules: [{ position: 3, title: 'Fundamentos' }] }).roadmap!

    const result = await persistRoadmapImport(db, moved, 'update')
    expect(result.updated_modules).toBe(1)
    expect(await db.get('SELECT COUNT(*) AS count, position FROM modules')).toEqual({ count: 1, position: 3 })
    await db.close()
  })

  it.each([
    ['create', 'already_exists'],
    ['update', 'not_found']
  ] as const)('rolls back %s conflicts', async (strategy, code) => {
    const db = await importDb()
    const roadmap = validateRoadmapImport(validInput).roadmap!
    if (strategy === 'create') await persistRoadmapImport(db, roadmap, 'create')

    await expect(persistRoadmapImport(db, roadmap, strategy)).rejects.toMatchObject({
      code
    } satisfies Partial<RoadmapImportConflictError>)
    expect(await db.get('SELECT COUNT(*) AS count FROM roadmaps')).toEqual({ count: strategy === 'create' ? 1 : 0 })
    await db.close()
  })

  it('persists explicit lessons with descriptions on create and updates matching lessons without deleting existing ones', async () => {
    const db = await importDb()
    const createdDoc = validateRoadmapImport({
      ...validInput,
      modules: [{
        position: 0,
        title: 'Fundamentos',
        contents: ['IAM', 'STS'],
        lessons: [
          { title: 'IAM', description: 'Investiga usuarios vs roles en IAM.' },
          { title: 'STS', description: null }
        ]
      }]
    }).roadmap!

    await persistRoadmapImport(db, createdDoc, 'create')
    const initialLessons = await db.all('SELECT id, title, description FROM lessons ORDER BY id')
    expect(initialLessons).toEqual([
      { id: 1, title: 'IAM', description: 'Investiga usuarios vs roles en IAM.' },
      { id: 2, title: 'STS', description: null }
    ])

    const updatedDoc = validateRoadmapImport({
      ...validInput,
      modules: [{
        position: 0,
        title: 'Fundamentos',
        contents: ['IAM', 'STS', 'SCP'],
        lessons: [
          { title: 'iam', description: 'Actualizada guía de IAM.' },
          { title: 'SCP', description: 'Analiza guardrails organizativos.' }
        ]
      }]
    }).roadmap!

    await persistRoadmapImport(db, updatedDoc, 'update')
    expect(await db.all('SELECT id, title, description FROM lessons ORDER BY id')).toEqual([
      { id: 1, title: 'iam', description: 'Actualizada guía de IAM.' },
      { id: 2, title: 'STS', description: null },
      { id: 3, title: 'SCP', description: 'Analiza guardrails organizativos.' }
    ])
    await db.close()
  })
})

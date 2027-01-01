import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MODULE_LEVELS, parseDurationWeeks } from '../lib/domains/content/metadata'
import { openSqliteDb } from '../lib/persistence'
import { bundledRoadmaps, buildSeedColumns, ensureBundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'
import { lessonContentSets } from '../lib/persistence/bootstrap/lessonContent'
import type { DatabaseClient } from '../lib/persistence/database'

/** Keeps the bundled seeds coherent: durations, required fields, levels, quizzes and taxonomy. */
const roadmaps = bundledRoadmaps.map(({ key, seed }) => ({ key, title: seed.title, built: buildSeedColumns(seed) }))

const isEmpty = (value: unknown) => value === null || value === undefined || ['', '[]', '{}'].includes(String(value).trim())
const MAX_OPTION_LENGTH = 140
const MAX_LONGEST_ANSWER_SHARE = 0.35
const OPTION_POSITION = /\b(?:(?:opci[oó]n|respuesta|alternativa) (?:[A-D]\b|[1-4]\b)|(?:primera|segunda|tercera|cuarta|[uú]ltima) (?:opci[oó]n|respuesta|alternativa)|(?:opci[oó]n|respuesta|alternativa) anterior)/

describe.each(roadmaps)('bundled seed $key', ({ built }) => {
  const { roadmap, modules } = built

  it('has no empty required field', () => {
    for (const column of ['description', 'duration', 'duration_weeks_min', 'duration_weeks_max', 'objectives', 'methodology'] as const) {
      expect(isEmpty(roadmap[column]), `roadmap ${column}`).toBe(false)
    }
    expect(modules.length).toBeGreaterThan(0)
    for (const item of modules) {
      for (const column of ['title', 'level', 'duration', 'duration_weeks_min', 'duration_weeks_max', 'objective', 'contents', 'deliverable_evidence', 'evaluation', 'quiz_bank'] as const) {
        expect(isEmpty(item[column]), `${item.title} ${column}`).toBe(false)
      }
    }
  })

  it('declares the duration its modules add up to', () => {
    const sum = (column: 'duration_weeks_min' | 'duration_weeks_max') =>
      modules.reduce((total, item) => total + Number(item[column]), 0)
    const expected = { min: sum('duration_weeks_min'), max: sum('duration_weeks_max') }

    // Several seeds publish wider week bounds (e.g. "13 semanas" with 12-14) for the
    // duration filter, so the bounds only have to contain the sum; the text must match it.
    expect(Number(roadmap.duration_weeks_min)).toBeLessThanOrEqual(expected.min)
    expect(Number(roadmap.duration_weeks_max)).toBeGreaterThanOrEqual(expected.max)
    expect(parseDurationWeeks(roadmap.duration), String(roadmap.duration)).toEqual(expected)
    for (const item of modules) {
      expect(parseDurationWeeks(item.duration), `${item.title}: ${item.duration}`)
        .toEqual({ min: item.duration_weeks_min, max: item.duration_weeks_max })
    }
  })

  it('uses valid levels', () => {
    for (const item of modules) expect(MODULE_LEVELS, item.title).toContain(item.level)
  })

  const quizzes = modules.map(item => ({
    title: item.title,
    entries: JSON.parse(String(item.quiz_bank)) as Array<{ question: string; answer: string; options: string[]; explanation: string }>
  }))

  it('has five questions per module with four unique, short options that include the answer', () => {
    for (const { title, entries } of quizzes) {
      expect(entries.length, title).toBe(5)
      for (const { question, answer, options, explanation } of entries) {
        const label = `${title}: ${question}`
        expect(question.trim(), label).not.toBe('')
        expect(explanation?.trim(), label).toBeTruthy()
        // Options are shuffled per attempt, so a position or letter means nothing.
        expect(explanation, label).not.toMatch(OPTION_POSITION)
        expect(options.length, label).toBe(4)
        expect(options, label).toContain(answer)
        expect(new Set(options.map(option => option.trim().toLowerCase())).size, label).toBe(options.length)
        for (const option of options) {
          expect(option.trim(), label).not.toBe('')
          expect(option.length, `${label} -> ${option}`).toBeLessThanOrEqual(MAX_OPTION_LENGTH)
        }
      }
    }
  })

  it('does not give the answer away by its length', () => {
    const entries = quizzes.flatMap(quiz => quiz.entries)
    const longest = entries.filter(({ answer, options }) =>
      options.every(option => option === answer || option.length < answer.length))

    expect(longest.length / entries.length).toBeLessThanOrEqual(MAX_LONGEST_ANSWER_SHARE)
  })
})

describe('bundled seed taxonomy', () => {
  let db: DatabaseClient
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-seed-coherence-'))

  beforeAll(async () => {
    db = await openSqliteDb(path.join(directory, 'test.db'))
    await ensureBundledRoadmaps(db)
  })

  afterAll(async () => {
    await db.close()
    fs.rmSync(directory, { recursive: true, force: true })
  })

  it.each(roadmaps)('stores a category and topics for $key', async ({ title }) => {
    const row = await db.get<{ id: number; category: string | null }>(
      'SELECT r.id, c.label AS category FROM roadmaps r LEFT JOIN roadmap_categories c ON c.id = r.category_id WHERE r.title = ?',
      [title]
    )
    expect(row?.category).toBeTruthy()
    const topics = await db.all('SELECT topic_id FROM roadmap_topics WHERE roadmap_id = ?', [row!.id])
    expect(topics.length).toBeGreaterThan(0)
  })
})

describe('bundled lesson text', () => {
  const lessons = lessonContentSets.flatMap(set => Object.values(set.modules).flatMap(module =>
    Object.entries(module).map(([title, text]) => ({ label: `${set.roadmapTitle} > ${title}`, text }))))

  it('requires a Terraform version wherever a block uses use_lockfile', () => {
    const missing = lessons.flatMap(({ label, text }) => (text.match(/```hcl\n[\s\S]*?```/g) ?? [])
      // .tfbackend fragments have no `terraform` block to hold the constraint
      .filter(block => /^terraform \{/m.test(block) && /use_lockfile\s*=\s*true/.test(block))
      .filter(block => !block.includes('required_version'))
      .map(() => label))
    expect(missing).toEqual([])
  })

  it('names other roadmaps by their title', () => {
    const short = lessons.filter(({ text }) => /roadmap (de )?Dev(Sec)?Ops\b/.test(text)).map(({ label }) => label)
    expect(short).toEqual([])
  })
})

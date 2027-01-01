import { describe, expect, it } from 'vitest'
import awsSeed from '../lib/persistence/bootstrap/seeds/awsRoadmapSeed.json'
import { buildSeedColumns, bundledRoadmaps } from '../lib/persistence/bootstrap/roadmapSeed'

describe('AWS roadmap seed quizzes', () => {
  it('stores the quiz of every AWS module as its quiz bank', () => {
    const { modules } = buildSeedColumns(bundledRoadmaps.find(({ key }) => key === 'aws')!.seed)
    expect(modules.map(module => JSON.parse(String(module.quiz_bank))))
      .toEqual(awsSeed.modules.map(module => module.quiz))
  })
})

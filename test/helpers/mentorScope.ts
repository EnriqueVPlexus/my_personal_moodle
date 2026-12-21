import type { MentorScope } from '../../lib/domains/auth'

/**
 * Builds a MentorScope for direct assignments only (rule (a) of the pair rule):
 * every listed student is authorized in every listed managed roadmap.
 * Pass `roadmapIdsByStudent` to model group-derived pairs explicitly.
 */
export function mentorScopeFixture(input: {
  roadmapIds: number[]
  studentIds: number[]
  roadmapIdsByStudent?: Record<number, number[]>
}): MentorScope {
  const roadmapIdsByStudent = input.roadmapIdsByStudent
    ?? Object.fromEntries(input.studentIds.map(studentId => [studentId, [...input.roadmapIds]]))
  const pairRoadmapIds = Array.from(new Set(Object.values(roadmapIdsByStudent).flat())).sort((a, b) => a - b)
  return {
    roadmapIds: input.roadmapIds,
    studentIds: input.studentIds,
    roadmapIdsByStudent,
    pairRoadmapIds
  }
}

import { describe, expect, it, vi } from 'vitest'
import {
  createScormRuntimeBridge,
  formatScorm12TotalTime,
  formatScorm2004TotalTime,
  parseScorm12TimeToSeconds,
  parseScorm2004TimeToSeconds
} from '../lib/scorm/runtimeBridge'

describe('SCORM time helpers & runtime bridge', () => {
  it('parses and formats SCORM 1.2 and SCORM 2004 durations', () => {
    expect(parseScorm12TimeToSeconds('0001:02:03.50')).toBe(3724)
    expect(parseScorm12TimeToSeconds('00:05:10')).toBe(310)
    expect(parseScorm12TimeToSeconds('invalid')).toBe(0)
    expect(formatScorm12TotalTime(3723)).toBe('0001:02:03.00')

    expect(parseScorm2004TimeToSeconds('PT1H2M30S')).toBe(3750)
    expect(parseScorm2004TimeToSeconds('P1DT30M')).toBe(88200)
    expect(parseScorm2004TimeToSeconds('PT')).toBe(0)
    expect(formatScorm2004TotalTime(3750)).toBe('PT1H2M30S')
  })

  it('handles full SCORM 1.2 lifecycle and resumes saved CMI state', () => {
    const commits: any[] = []
    let nowMs = 1_000_000

    const bridge = createScormRuntimeBridge({
      scormVersion: '1.2',
      learner: { id: 2, name: 'Ana García', email: 'ana@example.com' },
      initialProgress: {
        id: 1,
        user_id: 2,
        course_id: 5,
        status: 'incomplete',
        completion_percent: 40,
        score_raw: null,
        score_min: 0,
        score_max: 100,
        score_scaled: null,
        lesson_location: 'slide-4',
        suspend_data: 'saved-state',
        cmi_data: { 'cmi.core.lesson_location': 'slide-4' },
        total_time_seconds: 120,
        started_at: '2026-03-01T10:00:00.000Z',
        completed_at: null,
        last_accessed_at: '2026-03-01T10:02:00.000Z',
        updated_at: '2026-03-01T10:02:00.000Z'
      },
      onCommit: (payload, opts) => {
        commits.push({ payload, opts })
      },
      now: () => nowMs
    })

    // Cannot get/set before LMSInitialize
    expect(bridge.api12.LMSGetValue('cmi.core.student_name')).toBe('')
    expect(bridge.api12.LMSGetLastError()).toBe('301')

    expect(bridge.api12.LMSInitialize('')).toBe('true')
    expect(bridge.api12.LMSGetValue('cmi.core.student_name')).toBe('Ana García')
    expect(bridge.api12.LMSGetValue('cmi.core.entry')).toBe('resume')
    expect(bridge.api12.LMSGetValue('cmi.core.lesson_location')).toBe('slide-4')
    expect(bridge.api12.LMSGetValue('cmi.suspend_data')).toBe('saved-state')
    expect(bridge.api12.LMSGetValue('cmi.core.total_time')).toBe('0000:02:00.00')

    // Read-only protection
    expect(bridge.api12.LMSSetValue('cmi.core.student_id', '999')).toBe('false')
    expect(bridge.api12.LMSGetLastError()).toBe('403')

    nowMs += 45_000
    expect(bridge.api12.LMSSetValue('cmi.core.lesson_location', 'slide-10')).toBe('true')
    expect(bridge.api12.LMSSetValue('cmi.core.score.min', '0')).toBe('true')
    expect(bridge.api12.LMSSetValue('cmi.core.score.max', '100')).toBe('true')
    expect(bridge.api12.LMSSetValue('cmi.core.score.raw', '95')).toBe('true')
    expect(bridge.api12.LMSSetValue('cmi.core.lesson_status', 'passed')).toBe('true')
    expect(bridge.api12.LMSSetValue('cmi.core.session_time', '00:01:30')).toBe('true')
    expect(bridge.api12.LMSCommit('')).toBe('true')

    expect(commits).toHaveLength(1)
    expect(commits[0].payload).toMatchObject({
      status: 'passed',
      completion_percent: 100,
      score_raw: 95,
      score_scaled: 0.95,
      lesson_location: 'slide-10',
      session_time_seconds: 90,
      total_time_seconds: 210
    })

    expect(bridge.api12.LMSFinish('')).toBe('true')
    expect(commits).toHaveLength(2)
    expect(commits[1].opts.keepalive).toBe(true)
  })

  it('handles SCORM 2004 API_1484_11 lifecycle and wall-clock time fallback', () => {
    const onCommit = vi.fn()
    const onStateChange = vi.fn()
    let nowMs = 500_000

    const bridge = createScormRuntimeBridge({
      scormVersion: '2004',
      learner: { id: 4, name: null, email: 'luis@example.com' },
      initialProgress: null,
      onCommit,
      onStateChange,
      now: () => nowMs
    })

    expect(bridge.api2004.Initialize('')).toBe('true')
    expect(bridge.api2004.GetValue('cmi.learner_name')).toBe('luis@example.com')
    expect(bridge.api2004.GetValue('cmi.entry')).toBe('ab-initio')

    nowMs += 30_000
    expect(bridge.api2004.SetValue('cmi.progress_measure', '0.65')).toBe('true')
    expect(bridge.api2004.SetValue('cmi.completion_status', 'incomplete')).toBe('true')
    expect(bridge.api2004.SetValue('cmi.location', 'cap-3')).toBe('true')
    expect(bridge.api2004.Commit('')).toBe('true')

    expect(onCommit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        status: 'incomplete',
        completion_percent: 65,
        lesson_location: 'cap-3',
        session_time_seconds: 30,
        total_time_seconds: 30
      }),
      expect.any(Object)
    )

    expect(bridge.api2004.SetValue('cmi.session_time', 'PT1M10S')).toBe('true')
    expect(bridge.api2004.SetValue('cmi.completion_status', 'completed')).toBe('true')
    expect(bridge.api2004.SetValue('cmi.success_status', 'passed')).toBe('true')
    expect(bridge.api2004.SetValue('cmi.score.scaled', '0.88')).toBe('true')
    expect(bridge.api2004.Terminate('')).toBe('true')

    expect(bridge.getSnapshot()).toMatchObject({
      status: 'passed',
      completion_percent: 100,
      score_scaled: 0.88,
      terminated: true
    })
    expect(onStateChange).toHaveBeenCalled()
  })

  it('locks SCORM bridge in review read-only mode once completed with 100/100', () => {
    const onCommit = vi.fn()

    const activeBridge = createScormRuntimeBridge({
      scormVersion: '1.2',
      learner: { id: 2, name: 'Ana', email: 'ana@example.com' },
      initialProgress: null,
      onCommit
    })

    expect(activeBridge.api12.LMSInitialize('')).toBe('true')
    expect(activeBridge.api12.LMSSetValue('cmi.core.score.min', '0')).toBe('true')
    expect(activeBridge.api12.LMSSetValue('cmi.core.score.max', '100')).toBe('true')
    expect(activeBridge.api12.LMSSetValue('cmi.core.score.raw', '100')).toBe('true')
    expect(activeBridge.api12.LMSSetValue('cmi.core.lesson_status', 'passed')).toBe('true')
    expect(activeBridge.api12.LMSCommit('')).toBe('true')

    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(activeBridge.getSnapshot().locked).toBe(true)
    expect(activeBridge.api12.LMSGetValue('cmi.core.lesson_mode')).toBe('review')
    expect(activeBridge.api12.LMSSetValue('cmi.core.score.raw', '30')).toBe('false')
    expect(activeBridge.api12.LMSGetLastError()).toBe('403')
    expect(activeBridge.api12.LMSCommit('')).toBe('true')
    expect(onCommit).toHaveBeenCalledTimes(1)

    // Resuming an already 100/100 course starts immediately locked
    const resumedCommit = vi.fn()
    const resumedBridge = createScormRuntimeBridge({
      scormVersion: '1.2',
      learner: { id: 2, name: 'Ana', email: 'ana@example.com' },
      initialProgress: {
        id: 5,
        user_id: 2,
        course_id: 1,
        status: 'passed',
        completion_percent: 100,
        score_raw: 100,
        score_min: 0,
        score_max: 100,
        score_scaled: 1,
        lesson_location: '3',
        suspend_data: 'done',
        cmi_data: {},
        total_time_seconds: 240,
        started_at: '2026-03-01T10:00:00.000Z',
        completed_at: '2026-03-01T10:04:00.000Z',
        last_accessed_at: '2026-03-01T10:04:00.000Z',
        updated_at: '2026-03-01T10:04:00.000Z'
      },
      onCommit: resumedCommit
    })
    expect(resumedBridge.api12.LMSInitialize('')).toBe('true')
    expect(resumedBridge.api12.LMSGetValue('cmi.core.lesson_mode')).toBe('review')
    expect(resumedBridge.api12.LMSSetValue('cmi.core.lesson_status', 'failed')).toBe('false')
    expect(resumedBridge.api12.LMSFinish('')).toBe('true')
    expect(resumedCommit).not.toHaveBeenCalled()
  })

  it('computes dynamic _count collection values, enforces read-only _count/_children, and continues indices on resume', () => {
    const bridge = createScormRuntimeBridge({
      scormVersion: '1.2',
      learner: { id: 3, name: 'Carlos', email: 'carlos@example.com' },
      initialProgress: {
        id: 7,
        user_id: 3,
        course_id: 2,
        status: 'incomplete',
        completion_percent: 25,
        score_raw: null,
        score_min: null,
        score_max: null,
        score_scaled: null,
        lesson_location: null,
        suspend_data: null,
        cmi_data: {
          'cmi.interactions.0.id': 'q1',
          'cmi.interactions.0.correct_responses.0.pattern': 'a',
          'cmi.interactions.0.objectives.0.id': 'obj-1',
          'cmi.objectives.0.id': 'obj-1'
        },
        total_time_seconds: 15,
        started_at: '2026-03-01T10:00:00.000Z',
        completed_at: null,
        last_accessed_at: '2026-03-01T10:01:00.000Z',
        updated_at: '2026-03-01T10:01:00.000Z'
      },
      onCommit: vi.fn()
    })

    expect(bridge.api12.LMSInitialize('')).toBe('true')
    expect(bridge.api12.LMSGetValue('cmi.interactions._count')).toBe('1')
    expect(bridge.api12.LMSGetValue('cmi.objectives._count')).toBe('1')
    expect(bridge.api12.LMSGetValue('cmi.interactions.0.correct_responses._count')).toBe('1')
    expect(bridge.api12.LMSGetValue('cmi.interactions.0.objectives._count')).toBe('1')

    expect(bridge.api12.LMSSetValue('cmi.interactions.1.id', 'q2')).toBe('true')
    expect(bridge.api12.LMSGetValue('cmi.interactions._count')).toBe('2')

    expect(bridge.api12.LMSSetValue('cmi.interactions._count', '99')).toBe('false')
    expect(bridge.api12.LMSGetLastError()).toBe('403')
    expect(bridge.api12.LMSSetValue('cmi.interactions._children', 'id')).toBe('false')
    expect(bridge.api12.LMSGetLastError()).toBe('403')
  })

  it('exposes mastery_score and applies SCORM 1.2 mastery rules on commit/finish', () => {
    const midCommits: any[] = []
    const midQuizBridge = createScormRuntimeBridge({
      scormVersion: '1.2',
      masteryScore: 80,
      learner: { id: 8, name: 'Lucía', email: 'lucia@example.com' },
      initialProgress: null,
      onCommit: (payload) => {
        midCommits.push(payload)
      }
    })

    expect(midQuizBridge.api12.LMSInitialize('')).toBe('true')
    expect(midQuizBridge.api12.LMSGetValue('cmi.student_data.mastery_score')).toBe('80')
    expect(midQuizBridge.api12.LMSGetValue('cmi.scaled_passing_score')).toBe('0.8')
    expect(midQuizBridge.api12.LMSSetValue('cmi.student_data.mastery_score', '10')).toBe('false')
    expect(midQuizBridge.api12.LMSGetLastError()).toBe('403')

    // Mid-quiz suspend below mastery score remains incomplete
    expect(midQuizBridge.api12.LMSSetValue('cmi.core.score.min', '0')).toBe('true')
    expect(midQuizBridge.api12.LMSSetValue('cmi.core.score.max', '100')).toBe('true')
    expect(midQuizBridge.api12.LMSSetValue('cmi.core.score.raw', '50')).toBe('true')
    expect(midQuizBridge.api12.LMSSetValue('cmi.core.exit', 'suspend')).toBe('true')
    expect(midQuizBridge.api12.LMSFinish('')).toBe('true')
    expect(midCommits[0].status).toBe('incomplete')

    // Completed status with score < masteryScore resolves to failed
    const failCommits: any[] = []
    const failedBridge = createScormRuntimeBridge({
      scormVersion: '1.2',
      masteryScore: 80,
      learner: { id: 8, name: 'Lucía', email: 'lucia@example.com' },
      initialProgress: null,
      onCommit: (payload) => {
        failCommits.push(payload)
      }
    })
    expect(failedBridge.api12.LMSInitialize('')).toBe('true')
    expect(failedBridge.api12.LMSSetValue('cmi.core.score.raw', '60')).toBe('true')
    expect(failedBridge.api12.LMSSetValue('cmi.core.lesson_status', 'completed')).toBe('true')
    expect(failedBridge.api12.LMSCommit('')).toBe('true')
    expect(failCommits[0].status).toBe('failed')

    // Storyline-style incomplete + score >= masteryScore updates snapshot & promotes live to passed + locks on LMSCommit
    const passCommits: any[] = []
    const passBridge = createScormRuntimeBridge({
      scormVersion: '1.2',
      masteryScore: 80,
      learner: { id: 8, name: 'Lucía', email: 'lucia@example.com' },
      initialProgress: null,
      onCommit: (payload) => {
        passCommits.push(payload)
      }
    })
    expect(passBridge.api12.LMSInitialize('')).toBe('true')
    expect(passBridge.api12.LMSSetValue('cmi.core.score.min', '0')).toBe('true')
    expect(passBridge.api12.LMSSetValue('cmi.core.score.max', '100')).toBe('true')
    expect(passBridge.api12.LMSSetValue('cmi.core.score.raw', '100')).toBe('true')
    expect(passBridge.getSnapshot()).toMatchObject({
      status: 'passed',
      completion_percent: 100,
      score_raw: 100
    })

    expect(passBridge.api12.LMSCommit('')).toBe('true')
    expect(passCommits[0]).toMatchObject({
      status: 'passed',
      completion_percent: 100,
      score_raw: 100
    })
    expect(passBridge.getSnapshot().locked).toBe(true)
    expect(passBridge.api12.LMSFinish('')).toBe('true')
    expect(passBridge.getSnapshot().terminated).toBe(true)
  })
})

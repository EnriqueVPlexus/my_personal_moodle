import { describe, expect, it } from 'vitest'
import {
  buildReportFilename,
  csvCell,
  formatReportCsv,
  formatReportJson,
  formatReportXlsx,
  reportContentType
} from '../../lib/domains/reports/formatters'
import type { ReportResult } from '../../lib/domains/reports/types'
import {
  reportExportQuerySchema,
  reportPreviewQuerySchema,
  toReportFilters
} from '../../lib/validation/reports'

describe('report formatters', () => {
  it('handles csvCell edge cases (null, undefined, booleans, numbers, quoting, formulas)', () => {
    expect(csvCell(null)).toBe('')
    expect(csvCell(undefined)).toBe('')
    expect(csvCell(true)).toBe('Sí')
    expect(csvCell(false)).toBe('No')
    expect(csvCell(42)).toBe('42')
    expect(csvCell(Number.NaN)).toBe('')
    expect(csvCell('a, "b"\nc')).toBe('"a, ""b""\nc"')
    expect(csvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
  })

  it('builds filenames and content types for xlsx, csv and json with invalid date fallback', () => {
    const validDate = new Date('2026-12-30T10:00:00.000Z')
    expect(buildReportFilename('roadmap_progress', 'xlsx', validDate)).toBe('reporte-progreso-roadmaps-2026-12-30.xlsx')
    expect(buildReportFilename('group_summary', 'csv', new Date('invalid'))).toMatch(/^reporte-resumen-grupos-\d{4}-\d{2}-\d{2}\.csv$/)
    expect(reportContentType('xlsx')).toContain('spreadsheetml.sheet')
    expect(reportContentType('csv')).toBe('text/csv; charset=utf-8')
    expect(reportContentType('json')).toBe('application/json; charset=utf-8')
  })

  it('formats CSV, JSON and XLSX across mentor scope, active/empty filters and invalid dates', () => {
    const baseResult: ReportResult = {
      type: 'roadmap_progress',
      title: 'Progreso por roadmap',
      description: 'Resumen por alumno y roadmap',
      generated_at: 'not-a-date',
      scope: 'mentor',
      page: 1,
      page_size: 25,
      total_rows: 1,
      columns: [
        { key: 'user_name', label: 'Alumno', group: 'identity', type: 'text' },
        { key: 'is_active', label: 'Activo', group: 'identity', type: 'boolean' },
        { key: 'progress_percent', label: 'Progreso (%)', group: 'progress', type: 'percent' },
        { key: 'started_at', label: 'Inicio', group: 'dates', type: 'date' },
        { key: 'missing_num', label: 'Extra', group: 'progress', type: 'number' }
      ],
      selected_column_groups: ['identity', 'progress', 'dates'],
      available_column_groups: [],
      summary: [{ key: 'total', label: 'Total', value: 1 }],
      filters: {
        type: 'roadmap_progress',
        roadmapIds: [1, 2],
        statuses: ['completed', 'in_progress'],
        roles: ['user', 'mentor'],
        accountStatus: 'active',
        mandatoryOnly: true,
        evaluationKind: 'evidences',
        search: '',
        courseIds: [],
        customKey: 'custom'
      } as ReportResult['filters'],
      rows: [
        {
          user_name: 'Ana García',
          is_active: false,
          progress_percent: 75,
          started_at: 'bad-date',
          missing_num: 'nope'
        }
      ]
    }

    const csv = formatReportCsv(baseResult)
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('Ana García,No,75,bad-date,')

    const parsedJson = JSON.parse(formatReportJson(baseResult))
    expect(parsedJson.scope).toBe('mentor')

    const xlsxWithFilters = formatReportXlsx(baseResult)
    expect(Buffer.isBuffer(xlsxWithFilters)).toBe(true)
    expect(xlsxWithFilters.length).toBeGreaterThan(200)

    const xlsxInactiveAndQuizzes = formatReportXlsx({
      ...baseResult,
      scope: 'admin',
      generated_at: '2026-12-30T10:00:00.000Z',
      filters: {
        type: 'evaluations',
        accountStatus: 'inactive',
        mandatoryOnly: false,
        evaluationKind: 'quizzes',
        statuses: ['custom_status' as never],
        roles: ['custom_role']
      }
    })
    expect(xlsxInactiveAndQuizzes.length).toBeGreaterThan(200)

    const xlsxAllAndNoFilters = formatReportXlsx({
      ...baseResult,
      filters: {
        type: 'roadmap_progress',
        accountStatus: 'all',
        evaluationKind: 'all'
      }
    })
    expect(xlsxAllAndNoFilters.length).toBeGreaterThan(200)

    const xlsxEmptyFilters = formatReportXlsx({
      ...baseResult,
      filters: {} as ReportResult['filters']
    })
    expect(xlsxEmptyFilters.length).toBeGreaterThan(200)
  })
})

describe('report query validation', () => {
  it('flattens arrays, numbers, ignores non-primitive items, deduplicates IDs and enums', () => {
    const parsed = reportPreviewQuerySchema.parse({
      roadmapIds: ['1, 2', 2, { ignored: true }, ''],
      statuses: ['completed,completed', 'inactive'],
      roles: 'user,mentor,user',
      dateFrom: ['2026-01-10'],
      dateTo: '',
      mandatoryOnly: ['false'],
      inactivityDays: ['30'],
      minProgress: '10',
      maxProgress: '90',
      search: ['  Ana  '],
      page: '2',
      pageSize: '50'
    })

    expect(parsed.roadmapIds).toEqual([1, 2])
    expect(parsed.statuses).toEqual(['completed', 'inactive'])
    expect(parsed.roles).toEqual(['user', 'mentor'])
    expect(parsed.dateFrom).toBe('2026-01-10')
    expect(parsed.dateTo).toBeUndefined()
    expect(parsed.mandatoryOnly).toBe(false)
    expect(parsed.inactivityDays).toBe(30)
    expect(parsed.minProgress).toBe(10)
    expect(parsed.maxProgress).toBe(90)
    expect(parsed.search).toBe('Ana')
    expect(parsed.page).toBe(2)
    expect(parsed.pageSize).toBe(50)

    const filters = toReportFilters(parsed)
    expect(filters.roadmapIds).toEqual([1, 2])
    expect(filters.search).toBe('Ana')
  })

  it('handles blank/default params and rejects invalid IDs, enums, booleans, dates and bounds', () => {
    const defaults = reportExportQuerySchema.parse({
      roadmapIds: '',
      mandatoryOnly: ' ',
      inactivityDays: '',
      search: '   ',
      dateFrom: null,
      format: 'csv'
    })
    expect(defaults.roadmapIds).toBeUndefined()
    expect(defaults.mandatoryOnly).toBeUndefined()
    expect(defaults.inactivityDays).toBe(14)
    expect(defaults.search).toBeUndefined()
    expect(defaults.dateFrom).toBeUndefined()
    expect(defaults.format).toBe('csv')

    expect(reportPreviewQuerySchema.parse({ mandatoryOnly: '1' }).mandatoryOnly).toBe(true)
    expect(reportPreviewQuerySchema.parse({ mandatoryOnly: '0' }).mandatoryOnly).toBe(false)

    expect(reportPreviewQuerySchema.safeParse({ roadmapIds: '0' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ roadmapIds: 'abc' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ statuses: 'invalid' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ dateFrom: '2026/01/01' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ dateFrom: '2026-02-30' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ mandatoryOnly: 'maybe' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ inactivityDays: 'abc' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ inactivityDays: '999' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ dateFrom: '2026-05-01', dateTo: '2026-04-01' }).success).toBe(false)
    expect(reportPreviewQuerySchema.safeParse({ minProgress: '80', maxProgress: '20' }).success).toBe(false)
  })
})

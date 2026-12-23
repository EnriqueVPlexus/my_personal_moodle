import type { DatabaseClient } from '../../persistence/database'
import {
  buildReportFilename,
  formatReportCsv,
  formatReportJson,
  formatReportXlsx,
  reportContentType
} from './formatters'
import { createReportRepository } from './repositories/reportRepository'
import type {
  ExportedReportFile,
  ReportActorContext,
  ReportFilterOptions,
  ReportFormat,
  ReportQueryFilters,
  ReportResult
} from './types'

export type ReportService = {
  getFilterOptions(actor: ReportActorContext): Promise<ReportFilterOptions>
  generateReport(actor: ReportActorContext, filters: ReportQueryFilters, now?: Date): Promise<ReportResult>
  exportReport(
    actor: ReportActorContext,
    filters: ReportQueryFilters,
    format: ReportFormat,
    now?: Date
  ): Promise<ExportedReportFile>
}

export function createReportService(db: DatabaseClient): ReportService {
  const repository = createReportRepository(db)

  return {
    getFilterOptions(actor) {
      return repository.getFilterOptions(actor)
    },

    generateReport(actor, filters, now = new Date()) {
      return repository.buildReportDataset(actor, filters, now)
    },

    async exportReport(actor, filters, format, now = new Date()) {
      const result = await repository.buildReportDataset(actor, filters, now)
      const generatedAt = new Date(result.generated_at)
      const filename = buildReportFilename(result.type, format, generatedAt)
      const contentType = reportContentType(format)

      let body: Buffer | string
      if (format === 'xlsx') {
        body = formatReportXlsx(result)
      } else if (format === 'csv') {
        body = formatReportCsv(result)
      } else {
        body = formatReportJson(result)
      }

      return {
        filename,
        contentType,
        body,
        totalRows: result.total_rows,
        summary: result.summary,
        reportType: result.type
      }
    }
  }
}

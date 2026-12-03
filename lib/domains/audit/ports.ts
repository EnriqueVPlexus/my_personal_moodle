import type { AuditListQuery, AuditLogEntry, NewAuditLogEntry } from './types'

/** Persistence port the audit service depends on. */
export interface AuditLogRepository {
  insert(entry: NewAuditLogEntry): Promise<void>
  list(query?: number | AuditListQuery): Promise<AuditLogEntry[]>
}

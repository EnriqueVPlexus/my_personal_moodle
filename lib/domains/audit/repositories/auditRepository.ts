import { Insertable, Selectable } from 'kysely'
import type { DatabaseClient } from '../../../persistence/database'
import type { PostgresDb } from '../../../persistence/postgresDb'
import { getQueryDatabase, AuditLogsTable } from '../../../persistence/kyselyDatabase'
import type { AuditLogRepository } from '../ports'
import type { AuditListQuery } from '../types'

export type AuditLogRow = Selectable<AuditLogsTable>
export type AuditLogInsert = Omit<Insertable<AuditLogsTable>, 'id'>

const SQLITE_INSERT_AUDIT_LOG = `
  INSERT INTO audit_logs (
    actor_user_id, actor_email, action, entity_type, entity_id, details, ip_address, user_agent, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
`

export async function insertAuditLog(db: DatabaseClient, entry: AuditLogInsert): Promise<void> {
  if (db.backend !== 'postgres') {
    await db.run(SQLITE_INSERT_AUDIT_LOG, [
      entry.actor_user_id,
      entry.actor_email,
      entry.action,
      entry.entity_type,
      entry.entity_id,
      entry.details,
      entry.ip_address,
      entry.user_agent,
      entry.created_at
    ])
    return
  }

  const pool = (db as PostgresDb).getPool()
  await getQueryDatabase(pool)
    .insertInto('audit_logs')
    .values(entry)
    .execute()
}

function normalizeAuditListQuery(query: number | AuditListQuery = 200) {
  if (typeof query === 'number') {
    return { limit: query, offset: 0, from: undefined, to: undefined }
  }
  return {
    limit: query.limit ?? 200,
    offset: query.offset ?? 0,
    from: query.from,
    to: query.to
  }
}

export async function listAuditLogs(
  db: DatabaseClient,
  query: number | AuditListQuery = 200
): Promise<AuditLogRow[]> {
  const { limit, offset, from, to } = normalizeAuditListQuery(query)

  if (db.backend !== 'postgres') {
    const conditions: string[] = []
    const params: unknown[] = []
    if (from) {
      conditions.push('julianday(created_at) >= julianday(?)')
      params.push(from)
    }
    if (to) {
      conditions.push('julianday(created_at) <= julianday(?)')
      params.push(to)
    }
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : ''
    let sql = `
      SELECT id, actor_user_id, actor_email, action, entity_type, entity_id, details, ip_address, user_agent, created_at
      FROM audit_logs
      ${whereClause}
      ORDER BY datetime(created_at) DESC, id DESC
      LIMIT ?
    `
    params.push(limit)
    if (offset > 0) {
      sql += '\n      OFFSET ?'
      params.push(offset)
    }
    return db.all<AuditLogRow>(sql, params)
  }

  const pool = (db as PostgresDb).getPool()
  let builder = getQueryDatabase(pool)
    .selectFrom('audit_logs')
    .select([
      'id', 'actor_user_id', 'actor_email', 'action', 'entity_type',
      'entity_id', 'details', 'ip_address', 'user_agent', 'created_at'
    ])

  if (from) {
    builder = builder.where('created_at', '>=', from)
  }
  if (to) {
    builder = builder.where('created_at', '<=', to)
  }

  builder = builder
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(limit)

  if (offset > 0) {
    builder = builder.offset(offset)
  }

  return builder.execute()
}

/** Adapter: the single implementation of the audit log port. */
export function createAuditLogRepository(db: DatabaseClient): AuditLogRepository {
  return {
    insert: entry => insertAuditLog(db, entry),
    list: query => listAuditLogs(db, query)
  }
}

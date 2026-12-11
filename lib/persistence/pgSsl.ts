import fs from 'node:fs'

/**
 * Decides the `ssl` option for node-postgres, shared by the app pool
 * (`PostgresDb`) and the formal migration runner (`scripts/migrate.ts`).
 *
 * - `DATABASE_SSL` = `false` | `disable` | `0` | `off` | `no` -> SSL disabled
 *   (needed for a Postgres reached through a non-local hostname that does not
 *   speak SSL, e.g. the `db` service of docker-compose.yml).
 * - `DATABASE_SSL` = `no-verify` | `allow-invalid` | `insecure` -> SSL enabled
 *   without certificate verification (explicit opt-in only).
 * - `DATABASE_SSL` = `true` | `require` | `1` | `on` | `yes` -> SSL forced with
 *   CA verification (`rejectUnauthorized: true`).
 * - `DATABASE_SSL_CA` / `PGSSLROOTCERT` -> optional PEM certificate content or
 *   file path used as custom root CA when verifying TLS certificates.
 * - Unset/other -> SSL off only for localhost/127.0.0.1, required with
 *   certificate verification (`rejectUnauthorized: true`) otherwise.
 */
export type PgSslOption = false | { rejectUnauthorized: boolean; ca?: string }

const DISABLED_VALUES = new Set(['false', 'disable', '0', 'off', 'no'])
const ENABLED_VALUES = new Set(['true', 'require', '1', 'on', 'yes'])
const NO_VERIFY_VALUES = new Set(['no-verify', 'allow-invalid', 'insecure'])

function loadSslCa(rawCa: string | undefined): string | undefined {
  const trimmed = (rawCa ?? '').trim()
  if (!trimmed) return undefined
  if (trimmed.includes('-----BEGIN CERTIFICATE-----')) {
    return trimmed.replace(/\\n/g, '\n')
  }
  return fs.readFileSync(trimmed, 'utf8')
}

export function resolvePgSsl(
  connectionString: string,
  databaseSsl: string | undefined = process.env.DATABASE_SSL,
  databaseSslCa: string | undefined = process.env.DATABASE_SSL_CA ?? process.env.PGSSLROOTCERT
): PgSslOption {
  const flag = (databaseSsl ?? '').trim().toLowerCase()
  if (DISABLED_VALUES.has(flag)) return false
  if (NO_VERIFY_VALUES.has(flag)) return { rejectUnauthorized: false }

  const verifiedSsl = (): { rejectUnauthorized: true; ca?: string } => {
    const ca = loadSslCa(databaseSslCa)
    return ca ? { rejectUnauthorized: true, ca } : { rejectUnauthorized: true }
  }

  if (ENABLED_VALUES.has(flag)) return verifiedSsl()

  const isLocalHost = /^postgres(?:ql)?:\/\/[^/]*@?(localhost|127\.0\.0\.1)[:/]/.test(connectionString)
  return isLocalHost ? false : verifiedSsl()
}

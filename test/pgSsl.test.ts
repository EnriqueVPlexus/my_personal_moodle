import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolvePgSsl } from '../lib/persistence/pgSsl'

const REMOTE = 'postgresql://u:p@db.example.supabase.co:5432/postgres'
const LOCAL = 'postgresql://u:p@localhost:5432/app'
const SERVICE = 'postgresql://u:p@db:5432/app'

describe('resolvePgSsl', () => {
  it('verifies TLS certificates on remote hosts by default when DATABASE_SSL is unset', () => {
    expect(resolvePgSsl(LOCAL, undefined, undefined)).toBe(false)
    expect(resolvePgSsl('postgresql://u:p@127.0.0.1:5432/app', '', undefined)).toBe(false)
    expect(resolvePgSsl('postgres://u:p@localhost:5432/app', undefined, undefined)).toBe(false)
    expect(resolvePgSsl(REMOTE, undefined, undefined)).toEqual({ rejectUnauthorized: true })
    expect(resolvePgSsl(SERVICE, undefined, undefined)).toEqual({ rejectUnauthorized: true })
  })

  it('disables SSL explicitly for any host', () => {
    for (const value of ['false', 'disable', '0', 'off', 'no', ' FALSE ']) {
      expect(resolvePgSsl(SERVICE, value, undefined)).toBe(false)
    }
  })

  it('forces verified SSL explicitly, even for localhost', () => {
    for (const value of ['true', 'require', '1', 'on', 'yes']) {
      expect(resolvePgSsl(LOCAL, value, undefined)).toEqual({ rejectUnauthorized: true })
    }
  })

  it('allows explicit opt-out from certificate verification via no-verify values', () => {
    for (const value of ['no-verify', 'allow-invalid', 'insecure', ' NO-VERIFY ']) {
      expect(resolvePgSsl(REMOTE, value, undefined)).toEqual({ rejectUnauthorized: false })
    }
  })

  it('supports inline PEM and file-path CA certificates via DATABASE_SSL_CA / PGSSLROOTCERT', () => {
    const inlinePem = '-----BEGIN CERTIFICATE-----\\nABC123\\n-----END CERTIFICATE-----'
    expect(resolvePgSsl(REMOTE, 'true', inlinePem)).toEqual({
      rejectUnauthorized: true,
      ca: '-----BEGIN CERTIFICATE-----\nABC123\n-----END CERTIFICATE-----'
    })

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pgssl-ca-'))
    const caPath = path.join(tmpDir, 'ca.pem')
    const filePem = '-----BEGIN CERTIFICATE-----\nFILECERT\n-----END CERTIFICATE-----\n'
    fs.writeFileSync(caPath, filePem, 'utf8')

    const prevCa = process.env.DATABASE_SSL_CA
    const prevRootCert = process.env.PGSSLROOTCERT
    delete process.env.DATABASE_SSL_CA
    process.env.PGSSLROOTCERT = caPath
    try {
      expect(resolvePgSsl(REMOTE, undefined)).toEqual({
        rejectUnauthorized: true,
        ca: filePem
      })
    } finally {
      if (prevCa === undefined) delete process.env.DATABASE_SSL_CA
      else process.env.DATABASE_SSL_CA = prevCa
      if (prevRootCert === undefined) delete process.env.PGSSLROOTCERT
      else process.env.PGSSLROOTCERT = prevRootCert
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('ignores unknown values and falls back to host detection with verification', () => {
    expect(resolvePgSsl(LOCAL, 'maybe', undefined)).toBe(false)
    expect(resolvePgSsl(REMOTE, 'maybe', undefined)).toEqual({ rejectUnauthorized: true })
  })

  it('reads DATABASE_SSL from the environment by default', () => {
    const previous = process.env.DATABASE_SSL
    process.env.DATABASE_SSL = 'false'
    try {
      expect(resolvePgSsl(REMOTE)).toBe(false)
    } finally {
      if (previous === undefined) delete process.env.DATABASE_SSL
      else process.env.DATABASE_SSL = previous
    }
  })
})

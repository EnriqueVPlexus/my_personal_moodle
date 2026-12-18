import { PassThrough } from 'node:stream'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildZipBuffer } from '../lib/domains/courses'
import {
  MalformedMultipartError,
  parseMultipartFormData,
  PayloadTooLargeError,
  readRequestBuffer
} from '../lib/http/multipart'
import { createRequest, createResponse } from './helpers/api'

const originalCwd = process.cwd()

const SCORM_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="course-test"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata><schemaversion>1.2</schemaversion></metadata>
  <organizations default="ORG">
    <organization identifier="ORG">
      <title>Curso de Ciberseguridad</title>
      <item identifier="I1" identifierref="R1" />
    </organization>
  </organizations>
  <resources>
    <resource identifier="R1" type="webcontent" adlcp:scormtype="sco" href="index.html" />
  </resources>
</manifest>`

function buildMultipartBody(
  boundary: string,
  parts: Array<{ name: string; value: string | Buffer; filename?: string; contentType?: string }>
): Buffer {
  const chunks: Buffer[] = []
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`, 'utf8'))
    if (part.filename) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.filename}"\r\n` +
            `Content-Type: ${part.contentType ?? 'application/octet-stream'}\r\n\r\n`,
          'utf8'
        )
      )
    } else {
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${part.name}"\r\n\r\n`, 'utf8'))
    }
    chunks.push(typeof part.value === 'string' ? Buffer.from(part.value, 'utf8') : part.value)
    chunks.push(Buffer.from('\r\n', 'utf8'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'))
  return Buffer.concat(chunks)
}

function makeStreamingRequest(rawBody: Buffer, options: Record<string, any> = {}) {
  const stream = new PassThrough() as any
  stream.method = options.method ?? 'POST'
  stream.headers = options.headers ?? {}
  stream.query = options.query ?? {}
  stream.socket = { remoteAddress: '127.0.0.1' }
  const half = Math.floor(rawBody.length / 2)
  stream.write(rawBody.subarray(0, half))
  stream.end(rawBody.subarray(half))
  return stream
}

afterEach(() => {
  process.chdir(originalCwd)
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('multipart parser & SCORM HTTP API integration', () => {
  it('parses multipart fields + binary zip and enforces max byte limit', async () => {
    const zip = buildZipBuffer([{ path: 'a.txt', data: 'hola' }])
    const raw = buildMultipartBody('TestBoundary123', [
      { name: 'title', value: 'Mi Curso' },
      { name: 'file', filename: 'curso.zip', contentType: 'application/zip', value: zip }
    ])

    const parsed = parseMultipartFormData(raw, 'multipart/form-data; boundary=TestBoundary123')
    expect(parsed.fields.title).toBe('Mi Curso')
    expect(parsed.files.file.filename).toBe('curso.zip')
    expect(parsed.files.file.data.equals(zip)).toBe(true)

    expect(() => parseMultipartFormData(raw, 'application/json')).toThrow(MalformedMultipartError)

    const oversizedStream = makeStreamingRequest(Buffer.alloc(200, 65))
    await expect(readRequestBuffer(oversizedStream, 100)).rejects.toThrow(PayloadTooLargeError)
  })

  it('imports SCORM via multipart, restricts assigned courses, serves SAMEORIGIN HTML, saves progress & deletes files', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'scorm-api-e2e-'))
    const scormRoot = path.join(tmp, 'scorm-root')
    vi.stubEnv('SCORM_STORAGE_DIR', scormRoot)
    process.chdir(tmp)

    const { openDb } = await import('../lib/persistence')
    const { createSession } = await import('../lib/http/auth')

    const db = await openDb()
    try {
      const adminRes = await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('admin@corp.test', 'Admin', 'admin', 'hash', 1, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      const adminId = Number(adminRes.lastID)

      const userARes = await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('ana@corp.test', 'Ana', 'user', 'hash', 1, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      const userAId = Number(userARes.lastID)

      const userBRes = await db.run(
        `INSERT INTO users (email, name, role, password_hash, can_view_all_roadmaps, is_active, created_at, updated_at)
         VALUES ('luis@corp.test', 'Luis', 'user', 'hash', 1, 1, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`
      )
      const userBId = Number(userBRes.lastID)

      const getCookie = async (userId: number) => {
        const sessionRes = createResponse()
        await createSession(sessionRes, userId, db)
        return String(sessionRes.headers['Set-Cookie']).split(';')[0]
      }

      const adminCookie = await getCookie(adminId)
      const anaCookie = await getCookie(userAId)
      const luisCookie = await getCookie(userBId)

      const importHandler = (await import('../pages/api/courses/import')).default
      const zip = buildZipBuffer([
        { path: 'imsmanifest.xml', data: SCORM_MANIFEST },
        { path: 'index.html', data: '<!doctype html><html><body><h1>Hola</h1></body></html>' }
      ])

      const boundary = '----CanteraScormBoundary'
      const bodyBuffer = buildMultipartBody(boundary, [
        { name: 'category', value: 'ciberseguridad' },
        { name: 'is_mandatory', value: 'true' },
        { name: 'visibility', value: 'assigned' },
        { name: 'assigned_user_ids', value: JSON.stringify([userAId]) },
        { name: 'estimated_minutes', value: '25' },
        { name: 'file', filename: 'cyber.zip', contentType: 'application/zip', value: zip }
      ])

      const importRes = createResponse()
      await importHandler(
        makeStreamingRequest(bodyBuffer, {
          method: 'POST',
          headers: {
            host: 'localhost:3000',
            origin: 'http://localhost:3000',
            cookie: adminCookie,
            'content-type': `multipart/form-data; boundary=${boundary}`,
            'content-length': String(bodyBuffer.length)
          }
        }),
        importRes
      )

      expect(importRes.statusCode).toBe(201)
      expect(importRes.body.title).toBe('Curso de Ciberseguridad')
      expect(importRes.body.category).toBe('ciberseguridad')
      expect(importRes.body.is_mandatory).toBe(true)
      expect(importRes.body.assigned_user_ids).toEqual([userAId])

      const courseId = importRes.body.id
      const storageKey = importRes.body.storage_key

      // Assigned user Ana fetches HTML content -> 200 with SAMEORIGIN headers
      const contentHandler = (await import('../pages/api/courses/[id]/content/[...file]')).default
      const contentRes = createResponse()
      await contentHandler(
        createRequest({
          method: 'GET',
          headers: { host: 'localhost:3000', cookie: anaCookie },
          query: { id: String(courseId), file: ['index.html'] }
        }),
        contentRes
      )
      expect(contentRes.statusCode).toBe(200)
      expect(contentRes.headers['Content-Type']).toBe('text/html; charset=utf-8')
      expect(contentRes.headers['X-Frame-Options']).toBe('SAMEORIGIN')
      expect(contentRes.headers['Content-Security-Policy']).toContain("frame-ancestors 'self'")
      expect(Buffer.from(contentRes.body).toString('utf8')).toContain('<h1>Hola</h1>')

      // Unassigned user Luis cannot access content -> 404
      const deniedRes = createResponse()
      await contentHandler(
        createRequest({
          method: 'GET',
          headers: { host: 'localhost:3000', cookie: luisCookie },
          query: { id: String(courseId), file: ['index.html'] }
        }),
        deniedRes
      )
      expect(deniedRes.statusCode).toBe(404)

      // Path traversal attempt -> 400
      const traversalRes = createResponse()
      await contentHandler(
        createRequest({
          method: 'GET',
          headers: { host: 'localhost:3000', cookie: anaCookie },
          query: { id: String(courseId), file: ['..', 'secret.txt'] }
        }),
        traversalRes
      )
      expect(traversalRes.statusCode).toBe(400)

      // Progress PUT & GET
      const progressHandler = (await import('../pages/api/courses/[id]/progress')).default
      const saveRes = createResponse()
      await progressHandler(
        createRequest({
          method: 'PUT',
          headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: anaCookie },
          query: { id: String(courseId) },
          body: {
            status: 'completed',
            score_raw: 92,
            lesson_location: 'end',
            cmi_data: { 'cmi.core.lesson_status': 'completed' },
            session_time_seconds: 120
          }
        }),
        saveRes
      )
      expect(saveRes.statusCode).toBe(200)
      expect(saveRes.body.progress.status).toBe('completed')
      expect(saveRes.body.progress.completion_percent).toBe(100)

      // Delete removes DB record and disk folder
      const courseHandler = (await import('../pages/api/courses/[id]/index')).default
      const deleteRes = createResponse()
      await courseHandler(
        createRequest({
          method: 'DELETE',
          headers: { host: 'localhost:3000', origin: 'http://localhost:3000', cookie: adminCookie },
          query: { id: String(courseId) }
        }),
        deleteRes
      )
      expect(deleteRes.statusCode).toBe(204)
      expect(fs.existsSync(path.join(scormRoot, storageKey))).toBe(false)
    } finally {
      await db.close()
    }
  })
})

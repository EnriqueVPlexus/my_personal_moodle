import type { NextApiRequest, NextApiResponse } from 'next'
import { createServices } from '../../../lib/container'
import {
  CourseValidationError,
  MAX_ZIP_ARCHIVE_BYTES,
  ScormPackageError
} from '../../../lib/domains/courses'
import { writeAuditLog } from '../../../lib/http/audit'
import { requireAdmin } from '../../../lib/http/auth'
import { withApiErrors } from '../../../lib/http/errors'
import { getHeaderValue } from '../../../lib/http/headers'
import { methodNotAllowed } from '../../../lib/http/methods'
import {
  MalformedMultipartError,
  parseMultipartFormData,
  PayloadTooLargeError,
  readRequestBuffer
} from '../../../lib/http/multipart'
import { openDb } from '../../../lib/persistence'
import { importCourseBodySchema, importCourseMetadataSchema } from '../../../lib/validation/courses'
import { parseOrRespond } from '../../../lib/validation/http'

export const config = {
  api: {
    bodyParser: false
  }
}

const MAX_MULTIPART_BODY_BYTES = MAX_ZIP_ARCHIVE_BYTES + 2 * 1024 * 1024
const MAX_JSON_BODY_BYTES = Math.ceil((MAX_ZIP_ARCHIVE_BYTES * 4) / 3) + 1024 * 1024

function coerceOptionalBoolean(raw: string | undefined): unknown {
  if (raw === undefined || raw.trim() === '') return undefined
  const normalized = raw.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1') return true
  if (normalized === 'false' || normalized === '0') return false
  return raw
}

function coerceOptionalInt(raw: string | undefined): unknown {
  if (raw === undefined || raw.trim() === '') return undefined
  const trimmed = raw.trim()
  if (!/^-?\d+$/.test(trimmed)) return raw
  return Number(trimmed)
}

function coerceOptionalJson(raw: string | undefined): unknown {
  if (raw === undefined || raw.trim() === '') return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

function coerceAssignedUserIds(raw: string | undefined): unknown {
  if (raw === undefined || raw.trim() === '') return undefined
  const trimmed = raw.trim()
  if (trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return trimmed
    }
  }
  return trimmed
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
}

async function extractImportPayload(
  req: NextApiRequest,
  res: NextApiResponse
): Promise<{
  zipBuffer: Buffer
  metadata: ReturnType<typeof importCourseMetadataSchema.parse>
} | null> {
  const rawContentType = getHeaderValue(req.headers['content-type']) || ''
  const isMultipart = /^multipart\/form-data\b/i.test(rawContentType)
  const rawContentLength = Number(getHeaderValue(req.headers['content-length']) || '')

  if (isMultipart) {
    if (Number.isFinite(rawContentLength) && rawContentLength > MAX_MULTIPART_BODY_BYTES) {
      res.status(413).json({ error: 'El paquete ZIP supera el tamaño máximo permitido (100 MB).' })
      return null
    }
    const rawBuffer = await readRequestBuffer(req, MAX_MULTIPART_BODY_BYTES)
    const parsedForm = parseMultipartFormData(rawBuffer, rawContentType)
    const uploadedFile = parsedForm.files.file
    if (!uploadedFile || uploadedFile.data.length === 0) {
      res.status(400).json({ error: 'Falta el archivo ZIP del paquete SCORM.' })
      return null
    }

    const coerced = {
      title: parsedForm.fields.title,
      description: parsedForm.fields.description,
      category: parsedForm.fields.category?.trim() || undefined,
      estimated_minutes: coerceOptionalInt(parsedForm.fields.estimated_minutes),
      is_mandatory: coerceOptionalBoolean(parsedForm.fields.is_mandatory),
      is_published: coerceOptionalBoolean(parsedForm.fields.is_published),
      visibility: parsedForm.fields.visibility?.trim() || undefined,
      starts_at: parsedForm.fields.starts_at?.trim() || undefined,
      expires_at: parsedForm.fields.expires_at?.trim() || undefined,
      assigned_user_ids: coerceAssignedUserIds(parsedForm.fields.assigned_user_ids),
      assigned_user_access: coerceOptionalJson(parsedForm.fields.assigned_user_access)
    }
    const metadata = parseOrRespond(importCourseMetadataSchema, coerced, res)
    if (!metadata) return null

    return { zipBuffer: uploadedFile.data, metadata }
  }

  let jsonInput: unknown = req.body
  if (typeof (req as { on?: unknown }).on === 'function') {
    if (Number.isFinite(rawContentLength) && rawContentLength > MAX_JSON_BODY_BYTES) {
      res.status(413).json({ error: 'El paquete ZIP supera el tamaño máximo permitido.' })
      return null
    }
    const rawBuffer = await readRequestBuffer(req, MAX_JSON_BODY_BYTES)
    try {
      jsonInput = rawBuffer.length > 0 ? JSON.parse(rawBuffer.toString('utf8')) : {}
    } catch {
      res.status(400).json({ error: 'El cuerpo de la petición debe ser un objeto JSON válido.' })
      return null
    }
  }

  const parsedBody = parseOrRespond(importCourseBodySchema, jsonInput, res)
  if (!parsedBody) return null

  const { zip_base64, ...metadata } = parsedBody
  const zipBuffer = Buffer.from(zip_base64, 'base64')
  if (zipBuffer.length === 0) {
    res.status(400).json({ error: 'El paquete SCORM enviado está vacío.' })
    return null
  }

  return { zipBuffer, metadata }
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') {
    return methodNotAllowed(res, 'POST')
  }

  const db = await openDb()
  const actor = await requireAdmin(req, res, db)
  if (!actor) return

  let payload: Awaited<ReturnType<typeof extractImportPayload>>
  try {
    payload = await extractImportPayload(req, res)
  } catch (error) {
    if (error instanceof PayloadTooLargeError) {
      return res.status(413).json({ error: error.message })
    }
    if (error instanceof MalformedMultipartError) {
      return res.status(400).json({ error: error.message })
    }
    throw error
  }
  if (!payload) return

  const { courses } = createServices(db)
  let created
  try {
    created = await courses.importScormPackage({
      zipBuffer: payload.zipBuffer,
      title: payload.metadata.title,
      description: payload.metadata.description,
      category: payload.metadata.category,
      estimatedMinutes: payload.metadata.estimated_minutes,
      isMandatory: payload.metadata.is_mandatory,
      isPublished: payload.metadata.is_published,
      visibility: payload.metadata.visibility,
      startsAt: payload.metadata.starts_at,
      expiresAt: payload.metadata.expires_at,
      assignedUserIds: payload.metadata.assigned_user_ids,
      assignedUserAccess: payload.metadata.assigned_user_access,
      createdByUserId: actor.id
    })
  } catch (error) {
    if (error instanceof ScormPackageError || error instanceof CourseValidationError) {
      return res.status(400).json({ error: error.message })
    }
    throw error
  }

  const timedAssignedUsers = (created.assigned_user_access ?? []).filter((entry) => entry.starts_at || entry.expires_at)
  await writeAuditLog({
    db,
    req,
    user: actor,
    action: 'course.import',
    entityType: 'course',
    entityId: created.id,
    details: {
      title: created.title,
      category: created.category,
      scorm_version: created.scorm_version,
      visibility: created.visibility,
      is_mandatory: created.is_mandatory,
      is_published: created.is_published,
      ...(created.starts_at ? { starts_at: created.starts_at } : {}),
      ...(created.expires_at ? { expires_at: created.expires_at } : {}),
      ...(timedAssignedUsers.length > 0 ? { assigned_user_access: timedAssignedUsers } : {})
    }
  })

  return res.status(201).json(created)
}

export default withApiErrors(handler)

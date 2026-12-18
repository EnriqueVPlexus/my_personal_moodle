import type { IncomingMessage } from 'node:http'

/** Raised when a streamed request body exceeds the allowed byte limit. */
export class PayloadTooLargeError extends Error {
  constructor(message = 'El archivo enviado supera el tamaño máximo permitido.') {
    super(message)
    this.name = 'PayloadTooLargeError'
  }
}

/** Raised when a multipart/form-data request header or payload is malformed. */
export class MalformedMultipartError extends Error {
  constructor(message = 'La petición multipart/form-data no tiene un formato válido.') {
    super(message)
    this.name = 'MalformedMultipartError'
  }
}

export type ParsedMultipartFile = {
  filename: string
  contentType: string
  data: Buffer
}

export type ParsedMultipartForm = {
  fields: Record<string, string>
  files: Record<string, ParsedMultipartFile>
}

/** Reads a Node HTTP request stream up to `maxBytes`, aborting early if exceeded. */
export function readRequestBuffer(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let totalBytes = 0
    let settled = false

    const fail = (err: Error) => {
      if (settled) return
      settled = true
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('error', onError)
      reject(err)
    }

    const onData = (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      totalBytes += buf.length
      if (totalBytes > maxBytes) {
        if (typeof (req as { destroy?: () => void }).destroy === 'function') {
          req.destroy()
        }
        fail(new PayloadTooLargeError())
        return
      }
      chunks.push(buf)
    }

    const onEnd = () => {
      if (settled) return
      settled = true
      resolve(Buffer.concat(chunks))
    }

    const onError = (err: Error) => {
      fail(err)
    }

    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
  })
}

function extractBoundary(contentType: string): string | null {
  const match = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType)
  const boundary = match?.[1] ?? match?.[2] ?? ''
  return boundary.trim() || null
}

function parseContentDisposition(headerValue: string): { name: string | null; filename: string | null } {
  const nameMatch = /\bname\s*=\s*"([^"]*)"/i.exec(headerValue)
  const fileMatch = /\bfilename\s*=\s*"([^"]*)"/i.exec(headerValue)
  return {
    name: nameMatch ? nameMatch[1] : null,
    filename: fileMatch ? fileMatch[1] : null
  }
}

/**
 * Parses a raw `multipart/form-data` buffer without external dependencies.
 * Preserves binary file payloads untouched while decoding text fields as UTF-8.
 */
export function parseMultipartFormData(body: Buffer, contentType: string): ParsedMultipartForm {
  if (!/^multipart\/form-data\b/i.test(contentType)) {
    throw new MalformedMultipartError('La cabecera Content-Type debe ser multipart/form-data.')
  }

  const boundary = extractBoundary(contentType)
  if (!boundary) {
    throw new MalformedMultipartError('Falta el parámetro boundary en Content-Type.')
  }

  const delimiter = Buffer.from(`--${boundary}`, 'latin1')
  const headerSeparator = Buffer.from('\r\n\r\n', 'latin1')
  const fields: Record<string, string> = {}
  const files: Record<string, ParsedMultipartFile> = {}

  let cursor = body.indexOf(delimiter)
  if (cursor === -1) {
    throw new MalformedMultipartError('No se encontraron límites multipart válidos en el cuerpo.')
  }

  while (cursor !== -1) {
    const afterDelimiter = cursor + delimiter.length
    if (body.subarray(afterDelimiter, afterDelimiter + 2).toString('latin1') === '--') {
      break
    }

    const partStart =
      body.subarray(afterDelimiter, afterDelimiter + 2).toString('latin1') === '\r\n'
        ? afterDelimiter + 2
        : afterDelimiter

    const nextDelimiter = body.indexOf(delimiter, partStart)
    if (nextDelimiter === -1) {
      break
    }

    const rawPart = body.subarray(partStart, nextDelimiter)
    const trimmedPart =
      rawPart.length >= 2 && rawPart[rawPart.length - 2] === 13 && rawPart[rawPart.length - 1] === 10
        ? rawPart.subarray(0, rawPart.length - 2)
        : rawPart

    const sepIdx = trimmedPart.indexOf(headerSeparator)
    if (sepIdx === -1) {
      throw new MalformedMultipartError('Cabecera de parte multipart incompleta.')
    }

    const rawHeaders = trimmedPart.subarray(0, sepIdx).toString('utf8')
    const partPayload = trimmedPart.subarray(sepIdx + headerSeparator.length)

    let disposition = ''
    let partContentType = 'application/octet-stream'
    for (const line of rawHeaders.split(/\r?\n/)) {
      const colonIdx = line.indexOf(':')
      if (colonIdx <= 0) continue
      const headerName = line.slice(0, colonIdx).trim().toLowerCase()
      const headerVal = line.slice(colonIdx + 1).trim()
      if (headerName === 'content-disposition') {
        disposition = headerVal
      } else if (headerName === 'content-type') {
        partContentType = headerVal || partContentType
      }
    }

    const { name, filename } = parseContentDisposition(disposition)
    if (name) {
      if (filename !== null) {
        files[name] = {
          filename,
          contentType: partContentType,
          data: Buffer.from(partPayload)
        }
      } else {
        fields[name] = partPayload.toString('utf8')
      }
    }

    cursor = nextDelimiter
  }

  return { fields, files }
}

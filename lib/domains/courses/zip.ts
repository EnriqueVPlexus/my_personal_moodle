import { deflateRawSync, inflateRawSync } from 'node:zlib'
import { ScormPackageError } from './types'

export const MAX_ZIP_ARCHIVE_BYTES = 100 * 1024 * 1024
export const MAX_ZIP_ENTRIES = 5000
export const MAX_ZIP_UNCOMPRESSED_BYTES = 250 * 1024 * 1024
export const MAX_ZIP_SINGLE_FILE_BYTES = 50 * 1024 * 1024
export const MAX_ZIP_COMPRESSION_RATIO = 100

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIR_SIGNATURE = 0x02014b50
const LOCAL_FILE_SIGNATURE = 0x04034b50
const FLAG_ENCRYPTED = 0x0001
const FLAG_UTF8 = 0x0800
const METHOD_STORED = 0
const METHOD_DEFLATED = 8
const UNIX_HOST_SYSTEM = 3
const UNIX_FILE_TYPE_MASK = 0o170000
const UNIX_SYMLINK_MODE = 0o120000
const RATIO_CHECK_THRESHOLD_BYTES = 1024 * 1024

export type ZipLimits = {
  maxArchiveBytes?: number
  maxEntries?: number
  maxUncompressedBytes?: number
  maxSingleFileBytes?: number
  maxCompressionRatio?: number
}

export type ZipExtractedEntry = {
  path: string
  data: Buffer
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let j = 0; j < 8; j++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

/** Computes standard IEEE 802.3 CRC-32 checksum used by ZIP headers. */
export function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Normalizes and validates an archive-relative path against Zip Slip vectors
 * (absolute paths, Windows drive prefixes, null bytes, empty segments, `.` / `..`).
 */
export function sanitizeZipEntryPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || rawPath.includes('\0')) {
    throw new ScormPackageError('ZIP_SLIP', 'El paquete ZIP contiene una ruta de archivo no válida.')
  }

  const normalized = rawPath.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new ScormPackageError('ZIP_SLIP', `Ruta absoluta no permitida en el paquete ZIP: ${rawPath}`)
  }

  const trimmed = normalized.replace(/\/+$/, '')
  if (!trimmed) {
    throw new ScormPackageError('ZIP_SLIP', 'El paquete ZIP contiene una entrada con ruta vacía.')
  }

  const segments = trimmed.split('/')
  const cleanSegments: string[] = []
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new ScormPackageError('ZIP_SLIP', `Ruta insegura detectada en el paquete ZIP: ${rawPath}`)
    }
    cleanSegments.push(segment)
  }

  return cleanSegments.join('/')
}

function isIgnorableMacOsEntry(sanitizedPath: string): boolean {
  if (sanitizedPath === '__MACOSX' || sanitizedPath.startsWith('__MACOSX/')) {
    return true
  }
  const baseName = sanitizedPath.split('/').pop() ?? ''
  return baseName === '.DS_Store' || baseName.startsWith('._')
}

function decodeEntryName(rawBytes: Buffer, flags: number): string {
  if ((flags & FLAG_UTF8) !== 0) {
    return rawBytes.toString('utf8')
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(rawBytes)
  } catch {
    return rawBytes.toString('latin1')
  }
}

function findEocdOffset(buffer: Buffer): number {
  const minOffset = Math.max(0, buffer.length - 65557)
  for (let offset = buffer.length - 22; offset >= minOffset; offset--) {
    if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      const commentLen = buffer.readUInt16LE(offset + 20)
      if (offset + 22 + commentLen === buffer.length) {
        return offset
      }
    }
  }
  throw new ScormPackageError('INVALID_ZIP', 'El archivo no tiene una estructura ZIP válida (EOCD no encontrado).')
}

function resolveLimits(limits: ZipLimits = {}) {
  return {
    maxArchiveBytes: limits.maxArchiveBytes ?? MAX_ZIP_ARCHIVE_BYTES,
    maxEntries: limits.maxEntries ?? MAX_ZIP_ENTRIES,
    maxUncompressedBytes: limits.maxUncompressedBytes ?? MAX_ZIP_UNCOMPRESSED_BYTES,
    maxSingleFileBytes: limits.maxSingleFileBytes ?? MAX_ZIP_SINGLE_FILE_BYTES,
    maxCompressionRatio: limits.maxCompressionRatio ?? MAX_ZIP_COMPRESSION_RATIO
  }
}

function inflateEntryData(
  buffer: Buffer,
  localHeaderOffset: number,
  method: number,
  compressedSize: number,
  declaredUncompressedSize: number,
  expectedCrc: number,
  limits: ReturnType<typeof resolveLimits>
): Buffer {
  if (declaredUncompressedSize > limits.maxSingleFileBytes) {
    throw new ScormPackageError('ZIP_BOMB', 'Un archivo del paquete supera el tamaño máximo permitido.')
  }
  if (localHeaderOffset + 30 > buffer.length || buffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_SIGNATURE) {
    throw new ScormPackageError('INVALID_ZIP', 'Cabecera local ZIP corrupta o incompleta.')
  }

  const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26)
  const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28)
  const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
  const dataEnd = dataStart + compressedSize

  if (dataStart > buffer.length || dataEnd > buffer.length) {
    throw new ScormPackageError('INVALID_ZIP', 'Datos comprimidos fuera de los límites del paquete ZIP.')
  }

  const compressed = buffer.subarray(dataStart, dataEnd)
  let data: Buffer

  if (method === METHOD_STORED) {
    if (compressedSize !== declaredUncompressedSize) {
      throw new ScormPackageError('INVALID_ZIP', 'Entrada ZIP almacenada sin compresión con tamaño inconsistente.')
    }
    data = Buffer.from(compressed)
  } else if (method === METHOD_DEFLATED) {
    try {
      data = inflateRawSync(compressed, { maxOutputLength: limits.maxSingleFileBytes })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code
      if (code === 'ERR_BUFFER_TOO_LARGE' || /Cannot create a Buffer larger|maxOutputLength/i.test(String(error))) {
        throw new ScormPackageError('ZIP_BOMB', 'Un archivo comprimido supera el límite máximo al descomprimirse.')
      }
      throw new ScormPackageError('INVALID_ZIP', 'No se pudo descomprimir una entrada DEFLATE del paquete ZIP.')
    }
  } else {
    throw new ScormPackageError(
      'UNSUPPORTED_COMPRESSION',
      `Método de compresión ZIP no soportado (${method}). Usa compresión estándar STORED o DEFLATE.`
    )
  }

  if (data.length > limits.maxSingleFileBytes) {
    throw new ScormPackageError('ZIP_BOMB', 'Un archivo descomprimido supera el tamaño máximo permitido.')
  }
  if (compressedSize === 0 && data.length > 0) {
    throw new ScormPackageError('ZIP_BOMB', 'Ratio de compresión anómalo detectado en el paquete ZIP.')
  }
  if (data.length > RATIO_CHECK_THRESHOLD_BYTES && compressedSize > 0) {
    const ratio = data.length / compressedSize
    if (ratio > limits.maxCompressionRatio) {
      throw new ScormPackageError('ZIP_BOMB', 'El paquete ZIP excede el ratio de compresión permitido.')
    }
  }
  if (crc32(data) !== (expectedCrc >>> 0)) {
    throw new ScormPackageError('INVALID_ZIP', 'Error de integridad CRC-32 al verificar un archivo del paquete ZIP.')
  }

  return data
}

/**
 * Extracts a ZIP buffer in memory using Node's built-in zlib while enforcing
 * Zip Slip, symlink, entry-count, compression-ratio, and total-size safeguards.
 */
export function extractZipBuffer(buffer: Buffer, rawLimits: ZipLimits = {}): ZipExtractedEntry[] {
  const limits = resolveLimits(rawLimits)
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new ScormPackageError('INVALID_ZIP', 'El archivo subido no es un paquete ZIP válido.')
  }
  if (buffer.length > limits.maxArchiveBytes) {
    throw new ScormPackageError('ZIP_BOMB', 'El paquete ZIP supera el tamaño máximo permitido.')
  }

  const eocdOffset = findEocdOffset(buffer)
  const diskNumber = buffer.readUInt16LE(eocdOffset + 4)
  const cdStartDisk = buffer.readUInt16LE(eocdOffset + 6)
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8)
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  const cdSize = buffer.readUInt32LE(eocdOffset + 12)
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16)

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new ScormPackageError('INVALID_ZIP', 'Los paquetes ZIP multiparte no están soportados.')
  }
  if (totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ScormPackageError('ZIP_BOMB', 'Los paquetes ZIP64 o que superan el límite estándar no están soportados.')
  }
  if (totalEntries > limits.maxEntries) {
    throw new ScormPackageError('ZIP_BOMB', `El paquete supera el máximo de ${limits.maxEntries} entradas permitidas.`)
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new ScormPackageError('INVALID_ZIP', 'Directorio central ZIP corrupto o truncado.')
  }

  const entries: ZipExtractedEntry[] = []
  const seenPaths = new Set<string>()
  let totalUncompressed = 0
  let offset = cdOffset
  const cdEnd = cdOffset + cdSize

  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > cdEnd || buffer.readUInt32LE(offset) !== CENTRAL_DIR_SIGNATURE) {
      throw new ScormPackageError('INVALID_ZIP', 'Entrada del directorio central ZIP corrupta.')
    }

    const versionMadeBy = buffer.readUInt16LE(offset + 4)
    const flags = buffer.readUInt16LE(offset + 8)
    const method = buffer.readUInt16LE(offset + 10)
    const expectedCrc = buffer.readUInt32LE(offset + 16)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const uncompressedSize = buffer.readUInt32LE(offset + 24)
    const fileNameLen = buffer.readUInt16LE(offset + 28)
    const extraLen = buffer.readUInt16LE(offset + 30)
    const commentLen = buffer.readUInt16LE(offset + 32)
    const externalAttr = buffer.readUInt32LE(offset + 38)
    const localHeaderOffset = buffer.readUInt32LE(offset + 42)

    const nextOffset = offset + 46 + fileNameLen + extraLen + commentLen
    if (nextOffset > cdEnd) {
      throw new ScormPackageError('INVALID_ZIP', 'Longitud de entrada del directorio central ZIP inválida.')
    }
    if ((flags & FLAG_ENCRYPTED) !== 0) {
      throw new ScormPackageError('INVALID_ZIP', 'Los paquetes ZIP cifrados con contraseña no están soportados.')
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new ScormPackageError('ZIP_BOMB', 'Las entradas ZIP64 no están soportadas.')
    }

    const creatorSystem = (versionMadeBy >> 8) & 0xff
    const unixMode = (externalAttr >>> 16) & UNIX_FILE_TYPE_MASK
    if (creatorSystem === UNIX_HOST_SYSTEM && unixMode === UNIX_SYMLINK_MODE) {
      throw new ScormPackageError('ZIP_SLIP', 'No se permiten enlaces simbólicos dentro del paquete ZIP.')
    }

    const rawNameBytes = buffer.subarray(offset + 46, offset + 46 + fileNameLen)
    const rawName = decodeEntryName(rawNameBytes, flags)
    offset = nextOffset

    const isDirectory = rawName.endsWith('/') || rawName.endsWith('\\')
    if (isDirectory) {
      const strippedDir = rawName.replace(/[\\/]+$/, '')
      if (strippedDir) {
        sanitizeZipEntryPath(strippedDir)
      }
      continue
    }

    const safePath = sanitizeZipEntryPath(rawName)
    if (isIgnorableMacOsEntry(safePath)) {
      continue
    }

    const normalizedKey = safePath.toLowerCase()
    if (seenPaths.has(normalizedKey)) {
      throw new ScormPackageError('INVALID_ZIP', `Archivo duplicado en el paquete ZIP: ${safePath}`)
    }
    seenPaths.add(normalizedKey)

    const data = inflateEntryData(
      buffer,
      localHeaderOffset,
      method,
      compressedSize,
      uncompressedSize,
      expectedCrc,
      limits
    )

    totalUncompressed += data.length
    if (totalUncompressed > limits.maxUncompressedBytes) {
      throw new ScormPackageError('ZIP_BOMB', 'El contenido descomprimido supera el tamaño máximo permitido.')
    }

    entries.push({ path: safePath, data })
  }

  return entries
}

/** Builds a valid standard ZIP archive buffer (UTF-8 filenames, STORED or DEFLATE). */
export function buildZipBuffer(
  files: Array<{ path: string; data: Buffer | string; compress?: boolean }>
): Buffer {
  const localChunks: Buffer[] = []
  const centralChunks: Buffer[] = []
  let offset = 0

  for (const file of files) {
    const safePath = sanitizeZipEntryPath(file.path)
    const rawData = typeof file.data === 'string' ? Buffer.from(file.data, 'utf8') : file.data
    const fileNameBuf = Buffer.from(safePath, 'utf8')
    const crc = crc32(rawData)
    const useDeflate = file.compress !== false && rawData.length > 0
    const payload = useDeflate ? deflateRawSync(rawData) : rawData
    const method = useDeflate ? METHOD_DEFLATED : METHOD_STORED

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(LOCAL_FILE_SIGNATURE, 0)
    localHeader.writeUInt16LE(20, 4) // version needed to extract
    localHeader.writeUInt16LE(FLAG_UTF8, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(0, 10)
    localHeader.writeUInt16LE(0, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(payload.length, 18)
    localHeader.writeUInt32LE(rawData.length, 22)
    localHeader.writeUInt16LE(fileNameBuf.length, 26)
    localHeader.writeUInt16LE(0, 28)

    localChunks.push(localHeader, fileNameBuf, payload)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(CENTRAL_DIR_SIGNATURE, 0)
    centralHeader.writeUInt16LE(20, 4)
    centralHeader.writeUInt16LE(20, 6)
    centralHeader.writeUInt16LE(FLAG_UTF8, 8)
    centralHeader.writeUInt16LE(method, 10)
    centralHeader.writeUInt16LE(0, 12)
    centralHeader.writeUInt16LE(0, 14)
    centralHeader.writeUInt32LE(crc, 16)
    centralHeader.writeUInt32LE(payload.length, 20)
    centralHeader.writeUInt32LE(rawData.length, 24)
    centralHeader.writeUInt16LE(fileNameBuf.length, 28)
    centralHeader.writeUInt16LE(0, 30)
    centralHeader.writeUInt16LE(0, 32)
    centralHeader.writeUInt16LE(0, 34)
    centralHeader.writeUInt16LE(0, 36)
    centralHeader.writeUInt32LE(0, 38)
    centralHeader.writeUInt32LE(offset, 42)

    centralChunks.push(centralHeader, fileNameBuf)
    offset += localHeader.length + fileNameBuf.length + payload.length
  }

  const centralDirectory = Buffer.concat(centralChunks)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(files.length, 8)
  eocd.writeUInt16LE(files.length, 10)
  eocd.writeUInt32LE(centralDirectory.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localChunks, centralDirectory, eocd])
}

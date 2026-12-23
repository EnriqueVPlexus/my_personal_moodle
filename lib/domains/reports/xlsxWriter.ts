import { deflateRawSync } from 'node:zlib'

export type XlsxCellStyle = 'normal' | 'header' | 'title' | 'percent' | 'label'

export type XlsxCell = {
  value: string | number | boolean | null | undefined
  style?: XlsxCellStyle
}

export type XlsxSheetSpec = {
  name: string
  rows: XlsxCell[][]
  freezeFirstRow?: boolean
  autoFilter?: boolean
  columnWidths?: number[]
}

const STYLE_INDEX: Record<XlsxCellStyle, number> = {
  normal: 0,
  header: 1,
  title: 2,
  percent: 3,
  label: 4
}

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel): text starting with
 * `=`, `+`, `-`, `@`, tab or CR gets prefixed with a single quote.
 */
export function neutralizeSpreadsheetFormula(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
}

function sanitizeXmlText(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
}

function escapeXml(value: string): string {
  return sanitizeXmlText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function sanitizeSheetName(name: string, index: number): string {
  const cleaned = name.replace(/[\\/*?:\[\]]/g, ' ').replace(/\s+/g, ' ').trim()
  const truncated = cleaned.slice(0, 31)
  return truncated || `Hoja ${index + 1}`
}

export function excelColumnRef(zeroBasedIndex: number): string {
  let n = zeroBasedIndex + 1
  let ref = ''
  while (n > 0) {
    const remainder = (n - 1) % 26
    ref = String.fromCharCode(65 + remainder) + ref
    n = Math.floor((n - 1) / 26)
  }
  return ref
}

function computeColumnWidths(sheet: XlsxSheetSpec): number[] {
  if (sheet.columnWidths && sheet.columnWidths.length > 0) {
    return sheet.columnWidths
  }
  let maxCols = 0
  for (const row of sheet.rows) {
    if (row.length > maxCols) maxCols = row.length
  }
  const widths: number[] = []
  for (let col = 0; col < maxCols; col += 1) {
    let maxLen = 10
    for (let r = 0; r < sheet.rows.length; r += 1) {
      const cell = sheet.rows[r][col]
      if (!cell || cell.value === null || cell.value === undefined) continue
      const len = String(cell.value).length
      if (len > maxLen) maxLen = len
    }
    widths.push(Math.min(48, Math.max(12, maxLen + 3)))
  }
  return widths
}

function renderCellXml(cell: XlsxCell, ref: string): string {
  const styleIdx = STYLE_INDEX[cell.style ?? 'normal']
  const styleAttr = styleIdx > 0 ? ` s="${styleIdx}"` : ''

  if (cell.value === null || cell.value === undefined || cell.value === '') {
    return `<c r="${ref}"${styleAttr}/>`
  }

  if (typeof cell.value === 'number') {
    if (!Number.isFinite(cell.value)) {
      return `<c r="${ref}"${styleAttr}/>`
    }
    return `<c r="${ref}"${styleAttr}><v>${cell.value}</v></c>`
  }

  if (typeof cell.value === 'boolean') {
    const text = cell.value ? 'Sí' : 'No'
    return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t>${text}</t></is></c>`
  }

  const safeText = neutralizeSpreadsheetFormula(String(cell.value))
  return `<c r="${ref}" t="inlineStr"${styleAttr}><is><t xml:space="preserve">${escapeXml(safeText)}</t></is></c>`
}

function buildWorksheetXml(sheet: XlsxSheetSpec): string {
  const widths = computeColumnWidths(sheet)
  const maxCols = widths.length || 1
  const rowCount = sheet.rows.length

  const colsXml = widths.length
    ? `<cols>${widths
        .map((width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width.toFixed(1)}" customWidth="1"/>`)
        .join('')}</cols>`
    : ''

  const sheetViewsXml = sheet.freezeFirstRow
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'

  const rowsXml = sheet.rows
    .map((row, rowIndex) => {
      const rNum = rowIndex + 1
      const cellsXml = row
        .map((cell, colIndex) => renderCellXml(cell, `${excelColumnRef(colIndex)}${rNum}`))
        .join('')
      return `<row r="${rNum}">${cellsXml}</row>`
    })
    .join('')

  const autoFilterXml =
    sheet.autoFilter && rowCount > 0
      ? `<autoFilter ref="A1:${excelColumnRef(maxCols - 1)}${Math.max(1, rowCount)}"/>`
      : ''

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    sheetViewsXml,
    '<sheetFormatPr defaultRowHeight="18"/>',
    colsXml,
    `<sheetData>${rowsXml}</sheetData>`,
    autoFilterXml,
    '</worksheet>'
  ].join('')
}

function buildStylesXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
    '<numFmts count="1">',
    '<numFmt numFmtId="164" formatCode="0&quot;%&quot;"/>',
    '</numFmts>',
    '<fonts count="4">',
    '<font><sz val="11"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>',
    '<font><b/><sz val="14"/><color rgb="FF0F172A"/><name val="Calibri"/></font>',
    '<font><b/><sz val="11"/><color rgb="FF334155"/><name val="Calibri"/></font>',
    '</fonts>',
    '<fills count="3">',
    '<fill><patternFill patternType="none"/></fill>',
    '<fill><patternFill patternType="gray125"/></fill>',
    '<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>',
    '</fills>',
    '<borders count="2">',
    '<border><left/><right/><top/><bottom/><diagonal/></border>',
    '<border><left/><right/><top/><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>',
    '</borders>',
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>',
    '<cellXfs count="5">',
    // 0: normal
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
    // 1: header (bold white on slate-950)
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>',
    // 2: title (bold 14pt slate-950)
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>',
    // 3: percent (0"%")
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>',
    // 4: label (bold slate-700)
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>',
    '</cellXfs>',
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>',
    '</styleSheet>'
  ].join('')
}

function buildContentTypesXml(sheetCount: number): string {
  const overrides = Array.from({ length: sheetCount }, (_, i) => (
    `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
  )).join('')

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>',
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>',
    overrides,
    '</Types>'
  ].join('')
}

function buildRootRelsXml(): string {
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>',
    '</Relationships>'
  ].join('')
}

function buildWorkbookXml(sheetNames: string[]): string {
  const sheetsXml = sheetNames
    .map((name, idx) => `<sheet name="${escapeXml(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`)
    .join('')

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    `<sheets>${sheetsXml}</sheets>`,
    '</workbook>'
  ].join('')
}

function buildWorkbookRelsXml(sheetCount: number): string {
  const sheetRels = Array.from({ length: sheetCount }, (_, i) => (
    `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
  ))
  sheetRels.push(
    `<Relationship Id="rId${sheetCount + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
  )

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">',
    sheetRels.join(''),
    '</Relationships>'
  ].join('')
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let j = 0; j < 8; j += 1) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date): { time: number; dateVal: number } {
  const year = Math.max(1980, date.getFullYear())
  const month = date.getMonth() + 1
  const day = date.getDate()
  const hours = date.getHours()
  const minutes = date.getMinutes()
  const seconds = Math.floor(date.getSeconds() / 2)
  return {
    time: (hours << 11) | (minutes << 5) | seconds,
    dateVal: ((year - 1980) << 9) | (month << 5) | day
  }
}

type ZipEntryInput = {
  path: string
  data: Buffer
}

function createZipBuffer(entries: ZipEntryInput[], now: Date = new Date()): Buffer {
  const { time, dateVal } = dosDateTime(now)
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.path, 'utf8')
    const uncompressed = entry.data
    const compressed = deflateRawSync(uncompressed)
    const checksum = crc32(uncompressed)

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(0x04034b50, 0) // local file header signature
    localHeader.writeUInt16LE(20, 4) // version needed to extract
    localHeader.writeUInt16LE(0, 6) // general purpose bit flag
    localHeader.writeUInt16LE(8, 8) // compression method (DEFLATE)
    localHeader.writeUInt16LE(time, 10)
    localHeader.writeUInt16LE(dateVal, 12)
    localHeader.writeUInt32LE(checksum, 14)
    localHeader.writeUInt32LE(compressed.length, 18)
    localHeader.writeUInt32LE(uncompressed.length, 22)
    localHeader.writeUInt16LE(nameBuffer.length, 26)
    localHeader.writeUInt16LE(0, 28) // extra field length

    localParts.push(localHeader, nameBuffer, compressed)

    const centralHeader = Buffer.alloc(46)
    centralHeader.writeUInt32LE(0x02014b50, 0) // central file header signature
    centralHeader.writeUInt16LE(20, 4) // version made by
    centralHeader.writeUInt16LE(20, 6) // version needed to extract
    centralHeader.writeUInt16LE(0, 8) // general purpose bit flag
    centralHeader.writeUInt16LE(8, 10) // compression method (DEFLATE)
    centralHeader.writeUInt16LE(time, 12)
    centralHeader.writeUInt16LE(dateVal, 14)
    centralHeader.writeUInt32LE(checksum, 16)
    centralHeader.writeUInt32LE(compressed.length, 20)
    centralHeader.writeUInt32LE(uncompressed.length, 24)
    centralHeader.writeUInt16LE(nameBuffer.length, 28)
    centralHeader.writeUInt16LE(0, 30) // extra field length
    centralHeader.writeUInt16LE(0, 32) // file comment length
    centralHeader.writeUInt16LE(0, 34) // disk number start
    centralHeader.writeUInt16LE(0, 36) // internal file attributes
    centralHeader.writeUInt32LE(0, 38) // external file attributes
    centralHeader.writeUInt32LE(offset, 42) // relative offset of local header

    centralParts.push(centralHeader, nameBuffer)
    offset += localHeader.length + nameBuffer.length + compressed.length
  }

  const centralDirSize = centralParts.reduce((acc, part) => acc + part.length, 0)
  const endRecord = Buffer.alloc(22)
  endRecord.writeUInt32LE(0x06054b50, 0) // end of central dir signature
  endRecord.writeUInt16LE(0, 4) // disk number
  endRecord.writeUInt16LE(0, 6) // disk with central dir
  endRecord.writeUInt16LE(entries.length, 8)
  endRecord.writeUInt16LE(entries.length, 10)
  endRecord.writeUInt32LE(centralDirSize, 12)
  endRecord.writeUInt32LE(offset, 16)
  endRecord.writeUInt16LE(0, 20) // comment length

  return Buffer.concat([...localParts, ...centralParts, endRecord])
}

/**
 * Generates an OOXML `.xlsx` workbook Buffer using Node's built-in zlib
 * (no external dependencies). Supports multiple sheets, frozen headers,
 * auto-filters, basic styling, numeric/percent cells, and formula neutralization.
 */
export function buildXlsxBuffer(sheets: XlsxSheetSpec[], now: Date = new Date()): Buffer {
  const safeSheets = sheets.length > 0 ? sheets : [{ name: 'Datos', rows: [] }]
  const sheetNames = safeSheets.map((sheet, idx) => sanitizeSheetName(sheet.name, idx))

  const entries: ZipEntryInput[] = [
    { path: '[Content_Types].xml', data: Buffer.from(buildContentTypesXml(safeSheets.length), 'utf8') },
    { path: '_rels/.rels', data: Buffer.from(buildRootRelsXml(), 'utf8') },
    { path: 'xl/workbook.xml', data: Buffer.from(buildWorkbookXml(sheetNames), 'utf8') },
    { path: 'xl/_rels/workbook.xml.rels', data: Buffer.from(buildWorkbookRelsXml(safeSheets.length), 'utf8') },
    { path: 'xl/styles.xml', data: Buffer.from(buildStylesXml(), 'utf8') }
  ]

  safeSheets.forEach((sheet, idx) => {
    entries.push({
      path: `xl/worksheets/sheet${idx + 1}.xml`,
      data: Buffer.from(buildWorksheetXml(sheet), 'utf8')
    })
  })

  return createZipBuffer(entries, now)
}

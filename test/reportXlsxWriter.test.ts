import { inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  buildXlsxBuffer,
  excelColumnRef,
  neutralizeSpreadsheetFormula
} from '../lib/domains/reports/xlsxWriter'

function extractZipEntries(zip: Buffer): Map<string, string> {
  const entries = new Map<string, string>()
  let offset = 0

  while (offset + 30 <= zip.length) {
    const signature = zip.readUInt32LE(offset)
    if (signature !== 0x04034b50) break

    const method = zip.readUInt16LE(offset + 8)
    const compressedSize = zip.readUInt32LE(offset + 18)
    const nameLen = zip.readUInt16LE(offset + 26)
    const extraLen = zip.readUInt16LE(offset + 28)
    const nameStart = offset + 30
    const dataStart = nameStart + nameLen + extraLen
    const fileName = zip.subarray(nameStart, nameStart + nameLen).toString('utf8')
    const compressed = zip.subarray(dataStart, dataStart + compressedSize)

    const uncompressed = method === 8 ? inflateRawSync(compressed) : compressed
    entries.set(fileName, uncompressed.toString('utf8'))
    offset = dataStart + compressedSize
  }

  return entries
}

describe('report xlsxWriter', () => {
  it('computes Excel column references including beyond Z', () => {
    expect(excelColumnRef(0)).toBe('A')
    expect(excelColumnRef(25)).toBe('Z')
    expect(excelColumnRef(26)).toBe('AA')
    expect(excelColumnRef(27)).toBe('AB')
    expect(excelColumnRef(51)).toBe('AZ')
    expect(excelColumnRef(52)).toBe('BA')
  })

  it('neutralizes spreadsheet formula prefixes', () => {
    expect(neutralizeSpreadsheetFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
    expect(neutralizeSpreadsheetFormula('+cmd|calc')).toBe("'+cmd|calc")
    expect(neutralizeSpreadsheetFormula('-1+1')).toBe("'-1+1")
    expect(neutralizeSpreadsheetFormula('@mention')).toBe("'@mention")
    expect(neutralizeSpreadsheetFormula('Texto normal')).toBe('Texto normal')
  })

  it('builds a valid multi-sheet OOXML .xlsx zip with frozen headers, autoFilter and escaped cells', () => {
    const buffer = buildXlsxBuffer(
      [
        {
          name: 'Resumen: General',
          rows: [
            [{ value: 'Reporte de prueba', style: 'title' }],
            [{ value: 'Total filas', style: 'label' }, { value: 2 }]
          ]
        },
        {
          name: 'Datos',
          freezeFirstRow: true,
          autoFilter: true,
          rows: [
            [
              { value: 'Usuario', style: 'header' },
              { value: 'Nota (%)', style: 'header' },
              { value: 'Activo', style: 'header' },
              { value: 'Comentario', style: 'header' }
            ],
            [
              { value: 'Ana & Carlos <Dev>' },
              { value: 85, style: 'percent' },
              { value: true },
              { value: '=HYPERLINK("http://evil")' }
            ],
            [
              { value: 'Luis' },
              { value: 0, style: 'percent' },
              { value: false },
              { value: null }
            ]
          ]
        }
      ],
      new Date('2026-12-23T09:00:00.000Z')
    )

    expect(buffer.readUInt32LE(0)).toBe(0x04034b50)

    const entries = extractZipEntries(buffer)
    expect(entries.has('[Content_Types].xml')).toBe(true)
    expect(entries.has('_rels/.rels')).toBe(true)
    expect(entries.has('xl/workbook.xml')).toBe(true)
    expect(entries.has('xl/_rels/workbook.xml.rels')).toBe(true)
    expect(entries.has('xl/styles.xml')).toBe(true)
    expect(entries.has('xl/worksheets/sheet1.xml')).toBe(true)
    expect(entries.has('xl/worksheets/sheet2.xml')).toBe(true)

    const workbookXml = entries.get('xl/workbook.xml') ?? ''
    expect(workbookXml).toContain('name="Resumen General"')
    expect(workbookXml).toContain('name="Datos"')

    const sheet2 = entries.get('xl/worksheets/sheet2.xml') ?? ''
    expect(sheet2).toContain('state="frozen"')
    expect(sheet2).toContain('<autoFilter ref="A1:D3"/>')
    expect(sheet2).toContain('Ana &amp; Carlos &lt;Dev&gt;')
    expect(sheet2).toContain('<v>85</v>')
    expect(sheet2).toContain('>Sí<')
    expect(sheet2).toContain('>No<')
    expect(sheet2).toContain('&apos;=HYPERLINK(&quot;http://evil&quot;)')
  })
})

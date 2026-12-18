import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildZipBuffer,
  createLocalCourseStorage,
  extractZipBuffer,
  parseScormPackage,
  sanitizeZipEntryPath,
  ScormPackageError
} from '../lib/domains/courses'

function patchZipPath(buffer: Buffer, placeholderPath: string, maliciousPath: string): Buffer {
  if (placeholderPath.length !== maliciousPath.length) {
    throw new Error('Test helper requires equal length strings to patch headers cleanly.')
  }
  const clone = Buffer.from(buffer)
  const target = Buffer.from(placeholderPath, 'utf8')
  const replacement = Buffer.from(maliciousPath, 'utf8')
  let idx = clone.indexOf(target)
  while (idx !== -1) {
    replacement.copy(clone, idx)
    idx = clone.indexOf(target, idx + replacement.length)
  }
  return clone
}

const SCORM_12_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="course-igualdad-12" version="1.0"
  xmlns="http://www.imsproject.org/xsd/imscp_rootv1p1p2"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_rootv1p2">
  <metadata>
    <schema>ADL SCORM</schema>
    <schemaversion>1.2</schemaversion>
  </metadata>
  <organizations default="ORG-1">
    <organization identifier="ORG-1">
      <title>Igualdad y Prevención del Acoso</title>
      <item identifier="ITEM-1" identifierref="RES-1" parameters="?lang=es">
        <title>Módulo único</title>
      </item>
    </organization>
  </organizations>
  <resources>
    <resource identifier="RES-1" type="webcontent" adlcp:scormtype="sco" href="content/index.html?mode=player">
      <file href="content/index.html" />
    </resource>
  </resources>
</manifest>`

const SCORM_2004_MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<manifest identifier="course-cyber-2004" version="1.3"
  xmlns="http://www.imsglobal.org/xsd/imscp_v1p1"
  xmlns:adlcp="http://www.adlnet.org/xsd/adlcp_v1p3">
  <metadata>
    <schema>ADL SCORM</schema>
    <schemaversion>2004 4th Edition</schemaversion>
  </metadata>
  <organizations default="ORG-CYBER">
    <organization identifier="ORG-CYBER">
      <title>Ciberseguridad &amp; Phishing</title>
      <item identifier="ITEM-SCO" identifierref="RES-SCO">
        <title>Lección 1</title>
      </item>
    </organization>
  </organizations>
  <resources xml:base="scorm/">
    <resource identifier="RES-SCO" type="webcontent" adlcp:scormType="sco" href="launch.html#start">
      <file href="launch.html" />
    </resource>
  </resources>
</manifest>`

const createdTempDirs: string[] = []

afterEach(() => {
  while (createdTempDirs.length > 0) {
    const dir = createdTempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('SCORM ZIP extractor, manifest parser & storage', () => {
  it('roundtrips STORED and DEFLATED entries with UTF-8 filenames', () => {
    const zip = buildZipBuffer([
      { path: 'imsmanifest.xml', data: '<manifest />', compress: true },
      { path: 'lección/índice.html', data: '<h1>Hola Mundo</h1>', compress: true },
      { path: 'assets/empty.txt', data: Buffer.alloc(0), compress: false }
    ])

    const extracted = extractZipBuffer(zip)
    expect(extracted.map((e) => e.path)).toEqual([
      'imsmanifest.xml',
      'lección/índice.html',
      'assets/empty.txt'
    ])
    expect(extracted[1].data.toString('utf8')).toBe('<h1>Hola Mundo</h1>')
    expect(extracted[2].data.length).toBe(0)
  })

  it('rejects Zip Slip traversal, absolute paths, drive letters, null bytes and symlinks', () => {
    expect(() => sanitizeZipEntryPath('../escape.txt')).toThrowError(ScormPackageError)
    expect(() => sanitizeZipEntryPath('sub/../../escape.txt')).toThrowError(ScormPackageError)
    expect(() => sanitizeZipEntryPath('/etc/passwd')).toThrowError(ScormPackageError)
    expect(() => sanitizeZipEntryPath('C:\\evil.html')).toThrowError(ScormPackageError)
    expect(() => sanitizeZipEntryPath('bad\0file.html')).toThrowError(ScormPackageError)

    const cleanZip = buildZipBuffer([{ path: 'aa/bb/file.txt', data: 'bad' }])
    const evilZip = patchZipPath(cleanZip, 'aa/bb/file.txt', '../../file.txt')
    expect(() => extractZipBuffer(evilZip)).toThrowError(/Ruta insegura/)

    // Patch central directory header to simulate a Unix symlink entry (0o120000 << 16, system=3)
    const symlinkZip = buildZipBuffer([{ path: 'link.txt', data: '/etc/passwd' }])
    const cdSignatureIndex = symlinkZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    symlinkZip.writeUInt16LE((3 << 8) | 20, cdSignatureIndex + 4) // versionMadeBy = Unix
    symlinkZip.writeUInt32LE((0o120777 << 16) >>> 0, cdSignatureIndex + 38)
    expect(() => extractZipBuffer(symlinkZip)).toThrowError(/enlaces simbólicos/i)
  })

  it('rejects corrupted CRC-32, non-ZIP data, and Zip Bomb limits', () => {
    expect(() => extractZipBuffer(Buffer.from('not a zip at all'))).toThrowError(ScormPackageError)

    const zip = buildZipBuffer([{ path: 'index.html', data: 'hello world' }])
    const cdSig = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    zip[cdSig + 16] ^= 0xff // corrupt expected CRC32 in central directory
    expect(() => extractZipBuffer(zip)).toThrowError(/CRC-32/)

    // Ratio bomb: > 1 MB of repetitive zeroes compressed tightly
    const bombPayload = Buffer.alloc(1_500_000, 0)
    const bombZip = buildZipBuffer([{ path: 'bomb.bin', data: bombPayload, compress: true }])
    expect(() => extractZipBuffer(bombZip, { maxCompressionRatio: 50 })).toThrowError(/ratio de compresión/)

    // Too many entries
    const manyFiles = buildZipBuffer([
      { path: 'a.txt', data: '1' },
      { path: 'b.txt', data: '2' },
      { path: 'c.txt', data: '3' }
    ])
    expect(() => extractZipBuffer(manyFiles, { maxEntries: 2 })).toThrowError(/entradas permitidas/)

    // Exceeds total uncompressed limit
    expect(() =>
      extractZipBuffer(buildZipBuffer([{ path: 'big.txt', data: Buffer.alloc(2000, 65) }]), {
        maxUncompressedBytes: 1000
      })
    ).toThrowError(/tamaño máximo permitido/)
  })

  it('parses SCORM 1.2 and SCORM 2004 manifests including wrapper folders and xml:base', () => {
    const scorm12Zip = buildZipBuffer([
      { path: 'imsmanifest.xml', data: SCORM_12_MANIFEST },
      { path: 'content/index.html', data: '<html><body>SCORM 1.2</body></html>' }
    ])
    const parsed12 = parseScormPackage(scorm12Zip)
    expect(parsed12.manifest).toEqual({
      scormVersion: '1.2',
      identifier: 'course-igualdad-12',
      title: 'Igualdad y Prevención del Acoso',
      launchPath: 'content/index.html',
      launchParameters: '?mode=player&lang=es',
      masteryScore: null
    })

    // Wrapped inside a single top-level folder + SCORM 2004 + xml:base
    const scorm2004Zip = buildZipBuffer([
      { path: 'mi-curso-cyber/imsmanifest.xml', data: SCORM_2004_MANIFEST },
      { path: 'mi-curso-cyber/scorm/launch.html', data: '<html><body>SCORM 2004</body></html>' },
      { path: '__MACOSX/._imsmanifest.xml', data: 'ignored' }
    ])
    const parsed2004 = parseScormPackage(scorm2004Zip)
    expect(parsed2004.manifest).toEqual({
      scormVersion: '2004',
      identifier: 'course-cyber-2004',
      title: 'Ciberseguridad & Phishing',
      launchPath: 'scorm/launch.html',
      launchParameters: '#start',
      masteryScore: null
    })
    expect(parsed2004.entries.map((e) => e.path)).toEqual(['imsmanifest.xml', 'scorm/launch.html'])

    const scorm12MasteryXml = SCORM_12_MANIFEST.replace(
      '</item>',
      '<adlcp:masteryscore>80</adlcp:masteryscore></item>'
    )
    const parsedMastery12 = parseScormPackage(
      buildZipBuffer([
        { path: 'imsmanifest.xml', data: scorm12MasteryXml },
        { path: 'content/index.html', data: '<html></html>' }
      ])
    )
    expect(parsedMastery12.manifest.masteryScore).toBe(80)

    const scorm2004MasteryXml = SCORM_2004_MANIFEST.replace(
      '</item>',
      '<imsss:objectives><imsss:primaryObjective><imsss:minNormalizedMeasure>0.75</imsss:minNormalizedMeasure></imsss:primaryObjective></imsss:objectives></item>'
    )
    const parsedMastery2004 = parseScormPackage(
      buildZipBuffer([
        { path: 'imsmanifest.xml', data: scorm2004MasteryXml },
        { path: 'scorm/launch.html', data: '<html></html>' }
      ])
    )
    expect(parsedMastery2004.manifest.masteryScore).toBe(75)
  })

  it('throws INVALID_MANIFEST or MISSING_LAUNCH_FILE when manifest or launch HTML is missing', () => {
    const noManifest = buildZipBuffer([{ path: 'index.html', data: '<h1>hi</h1>' }])
    expect(() => parseScormPackage(noManifest)).toThrowError(/imsmanifest\.xml/)

    const missingLaunch = buildZipBuffer([{ path: 'imsmanifest.xml', data: SCORM_12_MANIFEST }])
    try {
      parseScormPackage(missingLaunch)
      expect.unreachable('Should fail because content/index.html is missing')
    } catch (error) {
      expect(error).toBeInstanceOf(ScormPackageError)
      expect((error as ScormPackageError).code).toBe('MISSING_LAUNCH_FILE')
    }
  })

  it('saves, resolves safely, and deletes SCORM packages on local storage', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scorm-storage-test-'))
    createdTempDirs.push(rootDir)
    const storage = createLocalCourseStorage(rootDir)

    await storage.savePackageFiles('scorm-demo-1234', [
      { path: 'imsmanifest.xml', data: Buffer.from('<manifest />') },
      { path: 'content/index.html', data: Buffer.from('<h1>Curso</h1>') }
    ])

    const resolved = storage.resolveFilePath('scorm-demo-1234', ['content', 'index.html'])
    expect(resolved).toBe(path.join(rootDir, 'scorm-demo-1234', 'content', 'index.html'))
    expect(fs.readFileSync(resolved!, 'utf8')).toBe('<h1>Curso</h1>')

    expect(storage.resolveFilePath('../outside', ['index.html'])).toBeNull()
    expect(storage.resolveFilePath('scorm-demo-1234', ['..', 'other'])).toBeNull()
    expect(storage.resolveFilePath('scorm-demo-1234', [])).toBeNull()

    await storage.deletePackageFiles('scorm-demo-1234')
    expect(fs.existsSync(path.join(rootDir, 'scorm-demo-1234'))).toBe(false)
  })
})

import { ScormPackageError, type ScormManifestInfo, type ScormVersion } from './types'
import { extractZipBuffer, sanitizeZipEntryPath, type ZipExtractedEntry, type ZipLimits } from './zip'

type XmlResource = {
  identifier: string
  href: string | null
  scormType: string | null
  xmlBase: string | null
}

type XmlItem = {
  identifierref: string | null
  parameters: string | null
  title: string | null
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : ''
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function parseAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const attrRegex = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let match: RegExpExecArray | null
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const key = match[1].toLowerCase()
    const rawValue = match[2] ?? match[3] ?? ''
    attrs[key] = decodeXmlEntities(rawValue).trim()
  }
  return attrs
}

function getAttr(attrs: Record<string, string>, names: string[]): string | null {
  for (const name of names) {
    const val = attrs[name.toLowerCase()]
    if (val !== undefined && val !== '') return val
  }
  return null
}

function stripXmlNoise(xml: string): string {
  return xml
    .replace(/^\uFEFF/, '')
    .replace(/<!--[\s\S]*?-->/g, '')
}

function extractFirstTagAttributes(xml: string, localTagName: string): Record<string, string> {
  const regex = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localTagName}\\b([^>]*)>`, 'i')
  const match = regex.exec(xml)
  return match ? parseAttributes(match[1]) : {}
}

function extractTagInnerText(xml: string, localTagName: string): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTagName}\\b[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTagName}>`,
    'i'
  )
  const match = regex.exec(xml)
  if (!match) return null
  const text = decodeXmlEntities(match[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
  return text || null
}

function detectScormVersion(cleanXml: string, manifestAttrs: Record<string, string>): ScormVersion {
  const schemaVersion = extractTagInnerText(cleanXml, 'schemaversion')?.toLowerCase() ?? ''
  if (schemaVersion.includes('2004') || schemaVersion.includes('1.3') || schemaVersion.includes('cam')) {
    return '2004'
  }
  if (schemaVersion.includes('1.2')) {
    return '1.2'
  }

  const manifestAttrText = Object.values(manifestAttrs).join(' ').toLowerCase()
  const manifestHeaderMatch = /<(?:[a-zA-Z0-9_-]+:)?manifest\b[^>]*>/i.exec(cleanXml)?.[0]?.toLowerCase() ?? ''
  if (
    manifestAttrText.includes('2004') ||
    manifestAttrText.includes('adlcp_v1p3') ||
    manifestAttrText.includes('imsss') ||
    manifestHeaderMatch.includes('adlcp_v1p3') ||
    manifestHeaderMatch.includes('adlseq') ||
    manifestHeaderMatch.includes('imsss')
  ) {
    return '2004'
  }
  return '1.2'
}

function findBlock(xml: string, localTagName: string, matcher?: (attrs: Record<string, string>) => boolean): string | null {
  const regex = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTagName}\\b([^>]*)>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTagName}>`,
    'gi'
  )
  let match: RegExpExecArray | null
  while ((match = regex.exec(xml)) !== null) {
    const attrs = parseAttributes(match[1])
    if (!matcher || matcher(attrs)) {
      return match[2]
    }
  }
  return null
}

function collectResources(xml: string): { resourcesXmlBase: string | null; resources: XmlResource[] } {
  const resourcesAttrs = extractFirstTagAttributes(xml, 'resources')
  const resourcesXmlBase = getAttr(resourcesAttrs, ['xml:base'])
  const resourcesBlock = findBlock(xml, 'resources') ?? xml
  const resourceRegex = /<(?:[a-zA-Z0-9_-]+:)?resource\b([^>]*)(?:\/>|>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?resource>)/gi

  const resources: XmlResource[] = []
  let match: RegExpExecArray | null
  while ((match = resourceRegex.exec(resourcesBlock)) !== null) {
    const attrs = parseAttributes(match[1])
    const identifier = getAttr(attrs, ['identifier'])
    if (!identifier) continue
    resources.push({
      identifier,
      href: getAttr(attrs, ['href']),
      scormType: getAttr(attrs, ['adlcp:scormtype', 'scormtype'])?.toLowerCase() ?? null,
      xmlBase: getAttr(attrs, ['xml:base'])
    })
  }
  return { resourcesXmlBase, resources }
}

function collectItems(orgXml: string): XmlItem[] {
  const itemRegex = /<(?:[a-zA-Z0-9_-]+:)?item\b([^>]*)(?:\/>|>)/gi
  const items: XmlItem[] = []
  let match: RegExpExecArray | null
  while ((match = itemRegex.exec(orgXml)) !== null) {
    const attrs = parseAttributes(match[1])
    items.push({
      identifierref: getAttr(attrs, ['identifierref']),
      parameters: getAttr(attrs, ['parameters']),
      title: null
    })
  }
  return items
}

function joinUrlBase(parts: Array<string | null | undefined>): string {
  const cleaned = parts
    .map((p) => (p ?? '').trim().replace(/\\/g, '/'))
    .filter(Boolean)
  if (cleaned.length === 0) return ''

  let acc = ''
  for (const part of cleaned) {
    if (!acc) {
      acc = part.replace(/^\/+/, '')
    } else {
      acc = `${acc.replace(/\/+$/, '')}/${part.replace(/^\/+/, '')}`
    }
  }
  return acc
}

function splitLaunchHrefAndParams(rawHref: string, itemParameters: string | null): { path: string; params: string | null } {
  const trimmedHref = rawHref.trim()
  const hashIndex = trimmedHref.indexOf('#')
  const queryIndex = trimmedHref.indexOf('?')
  let splitIndex = -1
  if (queryIndex >= 0 && hashIndex >= 0) {
    splitIndex = Math.min(queryIndex, hashIndex)
  } else {
    splitIndex = Math.max(queryIndex, hashIndex)
  }

  const rawPath = splitIndex >= 0 ? trimmedHref.slice(0, splitIndex) : trimmedHref
  const hrefSuffix = splitIndex >= 0 ? trimmedHref.slice(splitIndex) : ''

  const cleanItemParams = itemParameters
    ? itemParameters.replace(/[\r\n\0]/g, '').trim()
    : ''

  let combinedParams = ''
  if (hrefSuffix && cleanItemParams) {
    if (cleanItemParams.startsWith('?') && hrefSuffix.startsWith('?')) {
      combinedParams = `${hrefSuffix}&${cleanItemParams.slice(1)}`
    } else if (cleanItemParams.startsWith('#') || hrefSuffix.includes('#')) {
      combinedParams = `${hrefSuffix}${cleanItemParams}`
    } else {
      combinedParams = `${hrefSuffix}${hrefSuffix.includes('?') ? '&' : '?'}${cleanItemParams.replace(/^[?&]/, '')}`
    }
  } else {
    combinedParams = hrefSuffix || cleanItemParams
  }

  if (combinedParams && !combinedParams.startsWith('?') && !combinedParams.startsWith('#')) {
    combinedParams = `?${combinedParams}`
  }

  return {
    path: sanitizeZipEntryPath(decodeURIComponent(rawPath)),
    params: combinedParams || null
  }
}

function unwrapSingleRootDirectory(entries: ZipExtractedEntry[]): ZipExtractedEntry[] {
  const hasRootManifest = entries.some((entry) => entry.path.toLowerCase() === 'imsmanifest.xml')
  if (hasRootManifest || entries.length === 0) {
    return entries
  }

  const firstSlashIndex = entries[0].path.indexOf('/')
  if (firstSlashIndex <= 0) {
    return entries
  }

  const topDirPrefix = entries[0].path.slice(0, firstSlashIndex + 1)
  const allShareTopDir = entries.every((entry) => entry.path.startsWith(topDirPrefix))
  if (!allShareTopDir) {
    return entries
  }

  const hasNestedManifest = entries.some(
    (entry) => entry.path.slice(topDirPrefix.length).toLowerCase() === 'imsmanifest.xml'
  )
  if (!hasNestedManifest) {
    return entries
  }

  return entries.map((entry) => ({
    path: sanitizeZipEntryPath(entry.path.slice(topDirPrefix.length)),
    data: entry.data
  }))
}

/**
 * Extracts `<adlcp:masteryscore>` (SCORM 1.2) or `<imsss:minNormalizedMeasure>`
 * (SCORM 2004, normalized to 0-100) from an `imsmanifest.xml` document.
 */
export function extractMasteryScoreFromManifestXml(rawXml: string): number | null {
  const cleanXml = stripXmlNoise(rawXml)
  const rawMastery = extractTagInnerText(cleanXml, 'masteryscore')
  if (rawMastery !== null) {
    const parsed = Number(rawMastery)
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
      return parsed
    }
  }

  const rawMinNormalized = extractTagInnerText(cleanXml, 'minNormalizedMeasure')
  if (rawMinNormalized !== null) {
    const parsed = Number(rawMinNormalized)
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
      return Math.round(parsed * 10000) / 100
    }
  }

  return null
}

/**
 * Extracts and validates a SCORM 1.2 or SCORM 2004 `.zip` package, normalizing
 * optional wrapper directories and resolving its launch HTML + metadata.
 */
export function parseScormPackage(
  zipBuffer: Buffer,
  limits: ZipLimits = {}
): { manifest: ScormManifestInfo; entries: ZipExtractedEntry[] } {
  const rawEntries = extractZipBuffer(zipBuffer, limits)
  if (rawEntries.length === 0) {
    throw new ScormPackageError('INVALID_ZIP', 'El paquete ZIP está vacío.')
  }

  const entries = unwrapSingleRootDirectory(rawEntries)
  const manifestEntry = entries.find((entry) => entry.path.toLowerCase() === 'imsmanifest.xml')
  if (!manifestEntry) {
    throw new ScormPackageError(
      'INVALID_MANIFEST',
      'No se encontró el archivo imsmanifest.xml en la raíz del paquete SCORM.'
    )
  }

  const cleanXml = stripXmlNoise(manifestEntry.data.toString('utf8'))
  const manifestAttrs = extractFirstTagAttributes(cleanXml, 'manifest')
  if (!/<(?:[a-zA-Z0-9_-]+:)?manifest\b/i.test(cleanXml)) {
    throw new ScormPackageError('INVALID_MANIFEST', 'El archivo imsmanifest.xml no contiene una etiqueta <manifest> válida.')
  }

  const scormVersion = detectScormVersion(cleanXml, manifestAttrs)
  const identifier = getAttr(manifestAttrs, ['identifier'])
  const manifestXmlBase = getAttr(manifestAttrs, ['xml:base'])

  const organizationsAttrs = extractFirstTagAttributes(cleanXml, 'organizations')
  const defaultOrgId = getAttr(organizationsAttrs, ['default'])
  const organizationsBlock = findBlock(cleanXml, 'organizations') ?? ''
  const selectedOrgBlock =
    (defaultOrgId
      ? findBlock(organizationsBlock, 'organization', (attrs) => getAttr(attrs, ['identifier']) === defaultOrgId)
      : null) ?? findBlock(organizationsBlock, 'organization')

  const title =
    (selectedOrgBlock ? extractTagInnerText(selectedOrgBlock, 'title') : null) ??
    extractTagInnerText(cleanXml, 'title')

  const { resourcesXmlBase, resources } = collectResources(cleanXml)
  const resourceMap = new Map(resources.map((res) => [res.identifier, res]))
  const items = selectedOrgBlock ? collectItems(selectedOrgBlock) : collectItems(organizationsBlock)

  let chosenResource: XmlResource | undefined
  let chosenParameters: string | null = null

  for (const item of items) {
    if (!item.identifierref) continue
    const res = resourceMap.get(item.identifierref)
    if (res?.href && res.scormType === 'sco') {
      chosenResource = res
      chosenParameters = item.parameters
      break
    }
  }

  if (!chosenResource) {
    for (const item of items) {
      if (!item.identifierref) continue
      const res = resourceMap.get(item.identifierref)
      if (res?.href) {
        chosenResource = res
        chosenParameters = item.parameters
        break
      }
    }
  }

  if (!chosenResource) {
    chosenResource =
      resources.find((res) => res.href && res.scormType === 'sco') ??
      resources.find((res) => Boolean(res.href))
  }

  if (!chosenResource?.href) {
    throw new ScormPackageError(
      'INVALID_MANIFEST',
      'El archivo imsmanifest.xml no define ningún recurso de inicio (href).'
    )
  }

  const combinedRawHref = joinUrlBase([manifestXmlBase, resourcesXmlBase, chosenResource.xmlBase, chosenResource.href])
  if (/^[a-zA-Z]+:\/\//.test(combinedRawHref)) {
    throw new ScormPackageError(
      'INVALID_MANIFEST',
      'Las rutas de lanzamiento externas en imsmanifest.xml no están permitidas.'
    )
  }

  const { path: candidatePath, params } = splitLaunchHrefAndParams(combinedRawHref, chosenParameters)
  const exactEntry = entries.find((entry) => entry.path === candidatePath)
  const matchedEntry =
    exactEntry ?? entries.find((entry) => entry.path.toLowerCase() === candidatePath.toLowerCase())

  if (!matchedEntry) {
    throw new ScormPackageError(
      'MISSING_LAUNCH_FILE',
      `El archivo de inicio declarado en imsmanifest.xml no existe en el paquete: ${candidatePath}`
    )
  }

  return {
    manifest: {
      scormVersion,
      identifier,
      title,
      launchPath: matchedEntry.path,
      launchParameters: params,
      masteryScore: extractMasteryScoreFromManifestXml(cleanXml)
    },
    entries
  }
}

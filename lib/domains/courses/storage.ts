import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { CourseStoragePort } from './ports'
import type { ZipExtractedEntry } from './zip'

const STORAGE_KEY_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{3,80}$/

/** Resolves the base directory where extracted SCORM packages are stored on disk. */
export function getScormStorageRoot(): string {
  const configured = process.env.SCORM_STORAGE_DIR?.trim()
  return configured ? path.resolve(configured) : path.resolve(process.cwd(), 'data', 'scorm')
}

export function assertValidStorageKey(storageKey: string): void {
  if (!STORAGE_KEY_PATTERN.test(storageKey)) {
    throw new Error(`Clave de almacenamiento SCORM no válida: ${storageKey}`)
  }
}

function isContainedInside(baseDir: string, targetPath: string): boolean {
  const normalizedBase = path.resolve(baseDir)
  const normalizedTarget = path.resolve(targetPath)
  return normalizedTarget.startsWith(`${normalizedBase}${path.sep}`)
}

/** Local filesystem storage adapter for extracted SCORM content packages. */
export function createLocalCourseStorage(rootDir = getScormStorageRoot()): CourseStoragePort {
  const resolvedRoot = path.resolve(rootDir)

  return {
    async savePackageFiles(storageKey: string, entries: ZipExtractedEntry[]) {
      assertValidStorageKey(storageKey)
      const packageDir = path.resolve(resolvedRoot, storageKey)
      if (!isContainedInside(resolvedRoot, packageDir)) {
        throw new Error('Ruta de almacenamiento SCORM fuera del directorio base.')
      }

      await fs.mkdir(packageDir, { recursive: true })
      try {
        for (const entry of entries) {
          const targetPath = path.resolve(packageDir, ...entry.path.split('/'))
          if (!isContainedInside(packageDir, targetPath)) {
            throw new Error(`Ruta de archivo SCORM fuera de su carpeta de paquete: ${entry.path}`)
          }
          await fs.mkdir(path.dirname(targetPath), { recursive: true })
          await fs.writeFile(targetPath, entry.data)
        }
      } catch (error) {
        await fs.rm(packageDir, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
    },

    resolveFilePath(storageKey: string, relativeSegments: string[]): string | null {
      if (!STORAGE_KEY_PATTERN.test(storageKey) || relativeSegments.length === 0) {
        return null
      }

      const packageDir = path.resolve(resolvedRoot, storageKey)
      if (!isContainedInside(resolvedRoot, packageDir)) {
        return null
      }

      for (const segment of relativeSegments) {
        if (
          !segment ||
          segment === '.' ||
          segment === '..' ||
          segment.includes('\0') ||
          segment.includes('/') ||
          segment.includes('\\')
        ) {
          return null
        }
      }

      const targetPath = path.resolve(packageDir, ...relativeSegments)
      if (!isContainedInside(packageDir, targetPath)) {
        return null
      }
      return targetPath
    },

    async readPackageFile(storageKey: string, relativeSegments: string[]) {
      const targetPath = this.resolveFilePath(storageKey, relativeSegments)
      if (!targetPath) return null

      try {
        const stats = await fs.lstat(targetPath)
        if (!stats.isFile() || stats.isSymbolicLink()) {
          return null
        }
        const buffer = await fs.readFile(targetPath)
        return { buffer, resolvedPath: targetPath }
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if (code === 'ENOENT' || code === 'ENOTDIR') {
          return null
        }
        throw error
      }
    },

    async deletePackageFiles(storageKey: string) {
      assertValidStorageKey(storageKey)
      const packageDir = path.resolve(resolvedRoot, storageKey)
      if (!isContainedInside(resolvedRoot, packageDir)) {
        throw new Error('Ruta de almacenamiento SCORM fuera del directorio base.')
      }
      await fs.rm(packageDir, { recursive: true, force: true })
    }
  }
}

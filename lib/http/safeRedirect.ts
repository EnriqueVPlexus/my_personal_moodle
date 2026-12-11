function hasControlCharacters(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Validates a post-login redirect target so only same-origin relative paths
 * starting with a single `/` are accepted.
 */
export function resolveSafeNextPath(next: unknown, fallback = '/my-roadmaps'): string {
  if (typeof next !== 'string') return fallback
  const trimmed = next.trim()
  if (!trimmed || !trimmed.startsWith('/')) return fallback
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback
  if (hasControlCharacters(trimmed)) return fallback
  return trimmed
}

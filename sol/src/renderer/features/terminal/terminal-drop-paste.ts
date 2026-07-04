/**
 * Convert files dropped on a terminal into paste-able shell text, mirroring
 * how native terminal emulators insert dropped file paths at the prompt.
 */

const SHELL_SAFE_PATH_PATTERN = /^[A-Za-z0-9_\-./~+@%:,]+$/

export function quotePathForShellPaste(path: string): string {
  if (SHELL_SAFE_PATH_PATTERN.test(path)) return path
  return `'${path.replaceAll("'", "'\\''")}'`
}

/**
 * Resolve dropped Files to quoted absolute paths joined for a single paste.
 * Returns null when no file has a filesystem path (e.g. images dragged from
 * a web page) or the preload does not expose getPathForFile.
 */
export function buildDroppedFilesPasteText(files: readonly File[]): string | null {
  const getPathForFile = window.browserShell?.getPathForFile
  if (typeof getPathForFile !== 'function') return null
  const quoted: string[] = []
  for (const file of files) {
    let path = ''
    try {
      path = getPathForFile(file)
    } catch {
      continue
    }
    if (!path) continue
    quoted.push(quotePathForShellPaste(path))
  }
  if (quoted.length === 0) return null
  return `${quoted.join(' ')} `
}

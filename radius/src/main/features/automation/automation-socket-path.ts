import { join } from 'node:path'

// `sun_path` holds 104 bytes on macOS/BSD and 108 on Linux, NUL included. A
// path over the limit makes `listen` throw EINVAL; when that happened under a
// long TMPDIR the rejection stalled startup before any window opened.
export const UNIX_SOCKET_PATH_MAX_BYTES = process.platform === 'linux' ? 107 : 103

export interface AutomationSocketPathResolution {
  path: string
  /** True when a shorter fallback directory had to be used instead of the first candidate. */
  fallback: boolean
}

/**
 * Pick the first candidate directory whose socket path fits the platform limit.
 * Candidates are tried in order; the first (normally `os.tmpdir()`) is preferred.
 */
export function resolveAutomationSocketPath({
  fileName,
  candidateDirs,
  maxBytes = UNIX_SOCKET_PATH_MAX_BYTES,
}: {
  fileName: string
  candidateDirs: readonly string[]
  maxBytes?: number
}): AutomationSocketPathResolution {
  for (const [index, dir] of candidateDirs.entries()) {
    const candidate = join(dir, fileName)
    if (Buffer.byteLength(candidate) <= maxBytes) return { path: candidate, fallback: index > 0 }
  }
  throw new Error(`No socket directory keeps ${fileName} within ${maxBytes} bytes (tried ${candidateDirs.join(', ')})`)
}

import { appendFileSync, mkdirSync, renameSync, statSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'

/** Two bounded files survive relaunch/force-quit, even when Sentry is unavailable. */
export function createQuitLocalLog(path: () => string, maxBytes = 512 * 1024) {
  return (event: string, attributes: Record<string, string | number | boolean>, level: string): void => {
    try {
      const file = path()
      const line = JSON.stringify({ timestamp: new Date().toISOString(), event, level, ...attributes }) + '\n'
      if (Buffer.byteLength(line) > maxBytes) return
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
      let size = 0
      try { size = statSync(file).size } catch { /* First event. */ }
      if (size + Buffer.byteLength(line) > maxBytes) renameSync(file, `${file}.1`)
      appendFileSync(file, line, { mode: 0o600 })
      chmodSync(file, 0o600)
    } catch { /* An unavailable/full disk cannot affect shutdown or Sentry. */ }
  }
}

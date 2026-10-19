import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isFullSentryDiagnosticsUser } from '../../../shared/observability/sentry-diagnostics'

const STATE_FILE = 'sentry-diagnostic-user.json'

// Only the allowlisted account ID is persisted. This lets the next launch
// sample startup before the encrypted auth session becomes available.
export function readSentryDiagnosticUser(userData: string): { id: string } | null {
  try {
    const value: unknown = JSON.parse(readFileSync(join(userData, STATE_FILE), 'utf8'))
    if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string') return null
    return isFullSentryDiagnosticsUser({ id: value.id }) ? { id: value.id } : null
  } catch {
    return null
  }
}

export function writeSentryDiagnosticUser(userData: string, user: { id?: string } | null): void {
  const path = join(userData, STATE_FILE)
  if (!isFullSentryDiagnosticsUser(user)) {
    rmSync(path, { force: true })
    return
  }
  mkdirSync(userData, { recursive: true })
  const temporary = `${path}.tmp`
  writeFileSync(temporary, JSON.stringify({ id: user?.id }), { mode: 0o600 })
  renameSync(temporary, path)
}

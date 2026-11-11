import { readFileSync, unlinkSync } from 'node:fs'
import { startupReadinessAttributes } from './startup-readiness-state'

export function clearStartupUpdateDiagnostic(path: string): void {
  try { unlinkSync(path) } catch { /* Diagnostics must not change update behavior. */ }
}

/** A handoff belongs only to the first receiving launch, including stale or
 * malformed markers. Removal precedes attribution to avoid reusing a marker
 * when the filesystem prevents consumption. */
export function consumeStartupUpdateDiagnostic(path: string, now = Date.now()): Record<string, string | number | boolean> {
  try {
    const raw = readFileSync(path, 'utf8')
    unlinkSync(path)
    const value = JSON.parse(raw)
    if (typeof value?.createdAt !== 'number' || now < value.createdAt || now - value.createdAt >= 600_000) return {}
    return startupReadinessAttributes({ restartId: value.restartId, previousRunId: value.previousRunId, targetVersion: value.targetVersion })
  } catch { return {} }
}

import { app } from 'electron'
import { existsSync, readFileSync, unlinkSync } from 'fs'
import { join } from 'path'

import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'

import {
  normalizeBrowserShellTabSessionSnapshot,
  type BrowserShellTabSessionSnapshot,
} from '@shared/tabs/tab-session'

export type UpdateRestartRestoreWindow = {
  profileId: string
  tabSessionWindowId: string
  snapshot: BrowserShellTabSessionSnapshot
}

export type UpdateRestartRestoreIntent = {
  version: 4
  createdAt: number
  sourceVersion: string
  targetVersion: string
  activeSpaceId: string | null
  windows: UpdateRestartRestoreWindow[]
}

const RESTORE_INTENT_MAX_AGE_MS = 24 * 60 * 60 * 1000

function restoreIntentPath(): string {
  return join(app.getPath('userData'), 'browser-shell', 'update-restart-restore.json')
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function normalizeRestoreIntent(value: unknown): UpdateRestartRestoreIntent | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  // Older intents were written before install readiness was checked and have
  // no evidence that they belong to this launch. Use ordinary session restore.
  if (record.version !== 4) return null
  const sourceVersion = nonEmptyString(record.sourceVersion)
  const targetVersion = nonEmptyString(record.targetVersion)
  if (!sourceVersion || !targetVersion || sourceVersion === targetVersion) return null
  const createdAt = typeof record.createdAt === 'number' && Number.isFinite(record.createdAt)
    ? record.createdAt
    : 0
  if (createdAt <= 0 || Date.now() - createdAt > RESTORE_INTENT_MAX_AGE_MS) return null

  const seen = new Set<string>()
  const windows = (Array.isArray(record.windows) ? record.windows : [])
    .map((entry): UpdateRestartRestoreWindow | null => {
      if (!entry || typeof entry !== 'object') return null
      const entryRecord = entry as Record<string, unknown>
      const profileId = nonEmptyString(entryRecord.profileId)
      const tabSessionWindowId = nonEmptyString(entryRecord.tabSessionWindowId)
      const snapshot = normalizeBrowserShellTabSessionSnapshot(entryRecord.snapshot)
      if (!profileId || !tabSessionWindowId || !snapshot) return null
      const key = `${profileId}:${tabSessionWindowId}`
      if (seen.has(key)) return null
      seen.add(key)
      return { profileId, tabSessionWindowId, snapshot }
    })
    .filter((entry): entry is UpdateRestartRestoreWindow => Boolean(entry))

  if (windows.length === 0) return null
  return {
    version: 4,
    createdAt,
    sourceVersion,
    targetVersion,
    activeSpaceId: nonEmptyString(record.activeSpaceId),
    windows,
  }
}

export function writeUpdateRestartRestoreIntent(
  windows: readonly UpdateRestartRestoreWindow[],
  options: { targetVersion?: string; activeSpaceId?: string },
): boolean {
  clearUpdateRestartRestoreIntent()
  const intent = normalizeRestoreIntent({
    version: 4,
    createdAt: Date.now(),
    sourceVersion: app.getVersion(),
    targetVersion: options.targetVersion,
    activeSpaceId: options.activeSpaceId,
    windows,
  })
  if (!intent) return false

  const filePath = restoreIntentPath()
  writeJsonAtomic(filePath, intent)
  return true
}

export function clearUpdateRestartRestoreIntent(): void {
  try {
    unlinkSync(restoreIntentPath())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
  }
}

export function consumeUpdateRestartRestoreIntent(activeSpaceId?: string): UpdateRestartRestoreIntent | null {
  const filePath = restoreIntentPath()
  if (!existsSync(filePath)) return null
  try {
    const intent = normalizeRestoreIntent(JSON.parse(readFileSync(filePath, 'utf8')))
    unlinkSync(filePath)
    // A crashed/abandoned installer can bypass cancellation. Only the intended
    // new version may use this snapshot, and a later Space selection wins.
    if (intent?.targetVersion !== app.getVersion() || intent.activeSpaceId !== (activeSpaceId ?? null)) return null
    return intent
  } catch (error) {
    try {
      unlinkSync(filePath)
    } catch {
      // Best effort cleanup; this launch falls back to ordinary session restore.
    }
    console.warn('[browser-shell] failed to consume update restart restore intent', error)
    return null
  }
}

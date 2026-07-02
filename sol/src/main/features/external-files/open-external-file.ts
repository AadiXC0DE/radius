import { existsSync } from 'node:fs'
import { extname } from 'node:path'
import { pathToFileURL } from 'node:url'

import { app } from 'electron'

const OPENABLE_FILE_EXTENSIONS = new Set(['.pdf'])
const MAX_PENDING_EXTERNAL_FILE_PATHS = 32

type ExternalFileOpenHandlers = {
  openUrlInProfile: (profileId: string, url: string) => void
  resolveProfileId: () => string
}

let externalFileRoutingReady = false
const pendingExternalFilePaths: string[] = []

function recordExternalFileDebugEvent(event: string, detail: Record<string, unknown>): void {
  console.info('[browser-shell:external-file]', event, detail)
}

export function isOpenableExternalFilePath(filePath: string): boolean {
  const trimmed = filePath.trim()
  if (!trimmed || trimmed.startsWith('-')) return false
  const ext = extname(trimmed).toLowerCase()
  if (!OPENABLE_FILE_EXTENSIONS.has(ext)) return false
  try {
    return existsSync(trimmed)
  } catch {
    return false
  }
}

export function externalFilePathToTabUrl(filePath: string): string | null {
  if (!isOpenableExternalFilePath(filePath)) return null
  return pathToFileURL(filePath).href
}

function queueExternalFilePath(filePath: string): void {
  if (!pendingExternalFilePaths.includes(filePath)) {
    pendingExternalFilePaths.push(filePath)
    if (pendingExternalFilePaths.length > MAX_PENDING_EXTERNAL_FILE_PATHS) {
      pendingExternalFilePaths.shift()
    }
  }
  recordExternalFileDebugEvent('incoming-file-queued', { filePath })
}

export function openExternalFilePath(
  filePath: string,
  handlers: ExternalFileOpenHandlers,
): void {
  const url = externalFilePathToTabUrl(filePath)
  if (!url) {
    recordExternalFileDebugEvent('incoming-file-ignored', { filePath })
    return
  }

  if (!app.isReady() || !externalFileRoutingReady) {
    queueExternalFilePath(filePath)
    return
  }

  const profileId = handlers.resolveProfileId()
  recordExternalFileDebugEvent('incoming-file-opened', { filePath, url, profileId })
  handlers.openUrlInProfile(profileId, url)
}

export function handleExternalFileOpen(
  filePath: string,
  handlers: ExternalFileOpenHandlers,
): void {
  recordExternalFileDebugEvent('open-file', { filePath })
  openExternalFilePath(filePath, handlers)
}

function flushPendingExternalFilePaths(handlers: ExternalFileOpenHandlers): void {
  if (pendingExternalFilePaths.length === 0) return
  const filePaths = pendingExternalFilePaths.splice(0)
  for (const filePath of filePaths) {
    openExternalFilePath(filePath, handlers)
  }
}

export function markExternalFileRoutingReady(
  handlers: ExternalFileOpenHandlers,
): void {
  externalFileRoutingReady = true
  flushPendingExternalFilePaths(handlers)
}

export function extractExternalFilePathsFromArgv(argv: readonly string[]): string[] {
  // macOS delivers cold-start file opens through `open-file`; argv would duplicate them.
  if (process.platform === 'darwin') return []
  return argv.filter(isOpenableExternalFilePath)
}

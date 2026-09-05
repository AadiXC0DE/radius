import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

import { app, ipcMain } from 'electron'
import {
  CHAT_RESOLVE_APPLICATION_ICON_CHANNEL,
  type ChatApplicationIconRequest,
} from '@shared/chat/application-icons'
import { loadNativeModule } from '../native/load-native-module'

const execFileAsync = promisify(execFile)
const iconCache = new Map<string, Promise<string | null>>()

type NativeApplicationIconModule = {
  getApplicationIcon: (bundlePath: string) => Promise<Buffer | null>
}

function normalizedQuery(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 256) : ''
}

function applicationBundlePath(value: string): string | null {
  const appSuffixIndex = value.toLowerCase().indexOf('.app')
  if (appSuffixIndex < 0) return null
  const bundlePath = value.slice(0, appSuffixIndex + 4)
  return existsSync(bundlePath) ? bundlePath : null
}

function directApplicationCandidates(name: string): string[] {
  if (!name) return []
  if (isAbsolute(name)) return [name]
  const bundleName = name.toLowerCase().endsWith('.app') ? name : `${name}.app`
  return [
    join('/Applications', bundleName),
    join(homedir(), 'Applications', bundleName),
    join('/System/Applications', bundleName),
    join('/System/Applications/Utilities', bundleName),
    join('/System/Library/CoreServices', bundleName),
  ]
}

function spotlightLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

async function findApplicationBundle(request: ChatApplicationIconRequest): Promise<string | null> {
  const applicationId = normalizedQuery(request.applicationId)
  const applicationName = normalizedQuery(request.applicationName)

  for (const candidate of directApplicationCandidates(applicationName || applicationId)) {
    const bundlePath = applicationBundlePath(candidate)
    if (bundlePath) return bundlePath
  }
  if (process.platform !== 'darwin') return null

  const predicates: string[] = []
  if (applicationId) {
    predicates.push(`kMDItemCFBundleIdentifier == "${spotlightLiteral(applicationId)}"cd`)
  }
  if (applicationName) {
    const escapedName = spotlightLiteral(applicationName.replace(/\.app$/i, ''))
    predicates.push(`kMDItemDisplayName == "${escapedName}"cd`)
    predicates.push(`kMDItemFSName == "${escapedName}.app"cd`)
  }
  if (predicates.length === 0) return null

  try {
    const { stdout } = await execFileAsync('/usr/bin/mdfind', [
      `kMDItemContentType == "com.apple.application-bundle" && (${predicates.join(' || ')})`,
    ], {
      timeout: 1_500,
      maxBuffer: 256 * 1024,
    })
    for (const line of stdout.split('\n')) {
      const bundlePath = applicationBundlePath(line.trim())
      if (bundlePath) return bundlePath
    }
  } catch {
    return null
  }
  return null
}

async function resolveApplicationIcon(request: ChatApplicationIconRequest): Promise<string | null> {
  const applicationId = normalizedQuery(request.applicationId)
  const applicationName = normalizedQuery(request.applicationName)
  if (!applicationId && !applicationName) return null

  const bundlePath = await findApplicationBundle({ applicationId, applicationName })
  if (!bundlePath) return null
  try {
    if (process.platform === 'darwin') {
      // Electron's macOS getFileIcon groups by content type, so every .app
      // gets the same generic artwork. Use NSWorkspace.iconForFile instead.
      const native = loadNativeModule<NativeApplicationIconModule>(
        'macos-application-icon', 'application_icon_bridge.node',
      )
      const png = await native?.getApplicationIcon(bundlePath)
      return Buffer.isBuffer(png) && png.length > 0
        ? `data:image/png;base64,${png.toString('base64')}`
        : null
    }
    const icon = await app.getFileIcon(bundlePath, { size: 'small' })
    return icon.isEmpty() ? null : icon.toDataURL()
  } catch {
    return null
  }
}

export function registerChatApplicationIconHandlers(): void {
  ipcMain.handle(
    CHAT_RESOLVE_APPLICATION_ICON_CHANNEL,
    (_event, request: ChatApplicationIconRequest) => {
      const applicationId = normalizedQuery(request?.applicationId)
      const applicationName = normalizedQuery(request?.applicationName)
      const cacheKey = `${applicationId}\u0000${applicationName}`
      if (cacheKey === '\u0000') return Promise.resolve(null)
      let pending = iconCache.get(cacheKey)
      if (!pending) {
        pending = resolveApplicationIcon({ applicationId, applicationName })
        iconCache.set(cacheKey, pending)
      }
      return pending
    },
  )
}

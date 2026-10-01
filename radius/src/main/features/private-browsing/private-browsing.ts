import { BrowserWindow, ipcMain, session } from 'electron'
import { randomUUID } from 'node:crypto'

import { registerDownloadsForSession } from '@main/features/downloads/session'
import { registerDisplayMediaForSession } from '@main/features/profiles/session/display-media'
import { registerWebAuthnAccountSelectionForSession } from '@main/features/profiles/session/webauthn-accounts'
import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { PRIVATE_EXTENSION_ACCESS_POLICY } from '@shared/profiles/extension-access'
import {
  PRIVATE_BROWSING_CLOSE_WINDOWS_CHANNEL,
  PRIVATE_BROWSING_OPEN_WINDOW_CHANNEL,
  type BrowserShellClosePrivateWindowsResponse,
  type BrowserShellOpenPrivateWindowRequest,
  type BrowserShellOpenPrivateWindowResponse,
  type BrowserShellPrivateWindowSummary,
} from '@shared/private-browsing/contracts'

type BrowserProfileSession = Electron.Session & {
  setChromeHistoryEnabled?: (enabled: boolean) => void
  setChromeSettingsEnabled?: (enabled: boolean) => void
  setChromeWebUIEnabled?: (enabled: boolean) => void
}

type PrivateBrowsingHandlers = {
  openWindow: (
    request?: BrowserShellOpenPrivateWindowRequest,
  ) => BrowserShellOpenPrivateWindowResponse | Promise<BrowserShellOpenPrivateWindowResponse>
  closeWindows: () => BrowserShellClosePrivateWindowsResponse
}

const PRIVATE_PROFILE_PREFIX = 'private-'
const PRIVATE_PARTITION_PREFIX = 'private-profile-'

const privateProfilesById = new Map<string, BrowserShellProfileRecord>()
const privateProfileIdByWindowId = new Map<number, string>()

type CreatePrivateBrowsingProfileOptions = {
  privateAllowedExtensionIds?: string[]
}

function normalizeExtensionIds(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return [...new Set(value
    .map((entry) => String(entry || '').trim())
    .filter(Boolean))]
}

export function isPrivateBrowsingProfileId(profileId: string | null | undefined): boolean {
  return Boolean(profileId && privateProfilesById.has(profileId))
}

export function getPrivateBrowsingProfile(
  profileId: string | null | undefined,
): BrowserShellProfileRecord | null {
  if (!profileId) return null
  const profile = privateProfilesById.get(profileId)
  return profile ? { ...profile } : null
}

export function getPrivateBrowsingProfileForWindow(
  windowId: number | null | undefined,
): BrowserShellProfileRecord | null {
  if (typeof windowId !== 'number') return null
  return getPrivateBrowsingProfile(privateProfileIdByWindowId.get(windowId))
}

function enablePrivateBrowsingSession(profile: BrowserShellProfileRecord): void {
  const privateSession = session.fromPartition(profile.partition) as BrowserProfileSession
  privateSession.setChromeHistoryEnabled?.(false)
  privateSession.setChromeSettingsEnabled?.(true)
  privateSession.setChromeWebUIEnabled?.(true)
  registerDisplayMediaForSession(privateSession)
  registerWebAuthnAccountSelectionForSession(privateSession)
  registerDownloadsForSession(privateSession, profile.partition)
}

export function createPrivateBrowsingProfile(
  options: CreatePrivateBrowsingProfileOptions = {},
): BrowserShellProfileRecord {
  const token = randomUUID()
  const id = `${PRIVATE_PROFILE_PREFIX}${token}`
  const privateAllowedExtensionIds = normalizeExtensionIds(options.privateAllowedExtensionIds)
  const profile: BrowserShellProfileRecord = {
    id,
    name: 'Incognito',
    avatar: '',
    partition: `${PRIVATE_PARTITION_PREFIX}${token}`,
    createdAtMs: Date.now(),
    allowChromeHistory: false,
    allowChromeSettings: true,
    allowChromeWebUI: true,
    color: 'graphite',
    passwordSavePromptsEnabled: false,
    extensionAccess: {
      ...PRIVATE_EXTENSION_ACCESS_POLICY,
      privateAllowedExtensionIds,
    },
    offTheRecord: true,
  }
  privateProfilesById.set(id, profile)
  enablePrivateBrowsingSession(profile)
  return { ...profile }
}

export function registerPrivateBrowsingWindow(
  window: BrowserWindow,
  profile: BrowserShellProfileRecord,
): void {
  privateProfilesById.set(profile.id, { ...profile, offTheRecord: true })
  privateProfileIdByWindowId.set(window.id, profile.id)
}

export function unregisterPrivateBrowsingWindow(windowId: number): void {
  const profileId = privateProfileIdByWindowId.get(windowId)
  if (!profileId) return
  privateProfileIdByWindowId.delete(windowId)
  if (![...privateProfileIdByWindowId.values()].includes(profileId)) {
    privateProfilesById.delete(profileId)
  }
}

export function listPrivateBrowsingWindows(): BrowserShellPrivateWindowSummary[] {
  const summaries: BrowserShellPrivateWindowSummary[] = []
  for (const [windowId, profileId] of privateProfileIdByWindowId.entries()) {
    const window = BrowserWindow.fromId(windowId)
    const profile = privateProfilesById.get(profileId)
    if (!window || window.isDestroyed() || !profile) {
      unregisterPrivateBrowsingWindow(windowId)
      continue
    }
    summaries.push({
      windowId,
      profileId,
      partition: profile.partition,
    })
  }
  return summaries
}

export function closePrivateBrowsingWindows(): BrowserShellClosePrivateWindowsResponse {
  let closed = 0
  for (const summary of listPrivateBrowsingWindows()) {
    const window = BrowserWindow.fromId(summary.windowId)
    if (!window || window.isDestroyed()) continue
    window.close()
    closed += 1
  }
  return { closed }
}

export function registerPrivateBrowsingHandlers(handlers: PrivateBrowsingHandlers): void {
  ipcMain.handle(
    PRIVATE_BROWSING_OPEN_WINDOW_CHANNEL,
    (_event, request: BrowserShellOpenPrivateWindowRequest | undefined) => {
      return handlers.openWindow(request)
    },
  )
  ipcMain.handle(PRIVATE_BROWSING_CLOSE_WINDOWS_CHANNEL, () => {
    return handlers.closeWindows()
  })
}

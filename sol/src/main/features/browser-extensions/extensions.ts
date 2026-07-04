import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  type Extension,
  type Extensions,
  type IpcMainInvokeEvent,
  type Session,
} from 'electron'

import {
  EXTENSIONS_ACTION_UPDATED_EVENT,
  EXTENSIONS_CHANGED_EVENT,
  EXTENSIONS_COMMAND_SHORTCUT_SUSPENSION_CHANGED_EVENT,
  EXTENSIONS_COMMAND_UPDATED_EVENT,
  EXTENSIONS_EXECUTE_ACTION_CHANNEL,
  EXTENSIONS_EXECUTE_COMMAND_CHANNEL,
  EXTENSIONS_GET_ACTIONS_CHANNEL,
  EXTENSIONS_GET_COMMANDS_CHANNEL,
  EXTENSIONS_GET_INCOGNITO_ACCESS_CHANNEL,
  EXTENSIONS_LIST_CHANNEL,
  EXTENSIONS_LOAD_CHANNEL,
  EXTENSIONS_REMOVE_CHANNEL,
  EXTENSIONS_SET_INCOGNITO_ACCESS_CHANNEL,
  type BrowserShellExtensionExecuteActionRequest,
  type BrowserShellExtensionExecuteCommandRequest,
  type BrowserShellExtensionLoadRequest,
  type BrowserShellExtensionRecord,
  type BrowserShellExtensionRemoveRequest,
  type BrowserShellExtensionSetIncognitoAccessRequest,
  type BrowserShellExtensionTabScopedRequest,
} from '@shared/browser-extensions/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'
import { writeJsonAtomic } from '@main/lib/encoding/safe-utf8'
import { assertExtensionPathCanLoad } from './extension-load-preflight'

type ExtensionSession = Session & {
  extensions?: Extensions
}

type PersistedExtensionState = {
  version: 1
  profiles: Record<string, string[]>
}

const EXTENSIONS_STATE_FILE = 'extensions/extensions.json'
const installedSessionListeners = new WeakSet<Extensions>()

function getStatePath(): string {
  return resolve(app.getPath('userData'), EXTENSIONS_STATE_FILE)
}

function readState(): PersistedExtensionState {
  try {
    const path = getStatePath()
    if (!existsSync(path)) return { version: 1, profiles: {} }
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as Partial<PersistedExtensionState>
    const profiles: Record<string, string[]> = {}
    for (const [profileId, paths] of Object.entries(parsed.profiles ?? {})) {
      profiles[profileId] = Array.isArray(paths)
        ? paths.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
        : []
    }
    return { version: 1, profiles }
  } catch {
    return { version: 1, profiles: {} }
  }
}

function writeState(state: PersistedExtensionState): void {
  writeJsonAtomic(getStatePath(), state, { space: 2, trailingNewline: false })
}

function normalizeExtensionPath(path: string): string {
  return resolve(path)
}

export function persistExtensionPathForProfile(profileId: string, path: string): void {
  const extensionPath = normalizeExtensionPath(path)
  const state = readState()
  const paths = new Set(state.profiles[profileId] ?? [])
  paths.add(extensionPath)
  state.profiles[profileId] = [...paths]
  writeState(state)
}

function profileIdForWindow(window: BrowserWindow | null): string | null {
  return window ? getProfileWindowManager().getWindowProfileId(window.id) : null
}

function getSessionForWindow(window: BrowserWindow | null): { profileId: string | null; session: ExtensionSession } {
  const profileId = profileIdForWindow(window)
  const profile = profileId ? getProfileRegistry().getProfile(profileId) : null
  return {
    profileId,
    session: (profile?.partition ? session.fromPartition(profile.partition) : window?.webContents.session ?? session.defaultSession) as ExtensionSession,
  }
}

function getSessionForEvent(event: IpcMainInvokeEvent): { profileId: string | null; session: ExtensionSession; window: BrowserWindow | null } {
  const window = BrowserWindow.fromWebContents(event.sender)
  return { ...getSessionForWindow(window), window }
}

function serializeExtension(extension: Extension): BrowserShellExtensionRecord {
  return {
    id: extension.id,
    manifest: extension.manifest,
    name: extension.name,
    path: extension.path,
    url: extension.url,
    version: extension.version,
  }
}

function broadcastForSession(ses: ExtensionSession, channel: string, payload?: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    const { session: windowSession } = getSessionForWindow(window)
    if (windowSession === ses) {
      window.webContents.send(channel, payload)
    }
  }
}

function installSessionListeners(ses: ExtensionSession): void {
  const extensions = ses.extensions
  if (!extensions || installedSessionListeners.has(extensions)) return
  installedSessionListeners.add(extensions)
  extensions.on('extension-loaded', (_event, extension) => {
    broadcastForSession(ses, EXTENSIONS_CHANGED_EVENT, { type: 'loaded', extension: serializeExtension(extension) })
  })
  extensions.on('extension-ready', (_event, extension) => {
    broadcastForSession(ses, EXTENSIONS_CHANGED_EVENT, { type: 'ready', extension: serializeExtension(extension) })
  })
  extensions.on('extension-unloaded', (_event, extension) => {
    broadcastForSession(ses, EXTENSIONS_CHANGED_EVENT, { type: 'unloaded', extension: serializeExtension(extension) })
  })
  extensions.on('extension-action-updated', (_event, action) => {
    broadcastForSession(ses, EXTENSIONS_ACTION_UPDATED_EVENT, action)
  })
  extensions.on('extension-command-updated', (_event, extensionId, commandName) => {
    broadcastForSession(ses, EXTENSIONS_COMMAND_UPDATED_EVENT, { extensionId, commandName })
  })
  extensions.on('extension-command-shortcut-suspension-changed', (_event, suspended) => {
    broadcastForSession(ses, EXTENSIONS_COMMAND_SHORTCUT_SUSPENSION_CHANGED_EVENT, { suspended })
  })
}

export async function loadExtensionIntoSession(
  profileId: string | null,
  ses: ExtensionSession,
  request: BrowserShellExtensionLoadRequest,
): Promise<BrowserShellExtensionRecord> {
  if (!ses.extensions) {
    throw new Error('This Electron build does not expose session.extensions.')
  }
  installSessionListeners(ses)
  const extensionPath = normalizeExtensionPath(request.path)
  assertExtensionPathCanLoad(extensionPath)
  const extension = await ses.extensions.loadExtension(extensionPath, {
    allowFileAccess: Boolean(request.allowFileAccess),
    allowTemporarySession: Boolean(request.allowTemporarySession),
  })
  if (request.persist !== false && profileId) {
    persistExtensionPathForProfile(profileId, extensionPath)
  }
  return serializeExtension(extension)
}

async function loadPersistedExtensionsForProfile(profileId: string, ses: ExtensionSession): Promise<void> {
  const paths = readState().profiles[profileId] ?? []
  for (const path of paths) {
    try {
      await loadExtensionIntoSession(profileId, ses, { path, persist: false })
    } catch (error) {
      console.warn('[browser-shell:extensions] failed to load persisted extension', { path, error })
    }
  }
}

export async function loadPersistedExtensionsForAllProfiles(): Promise<void> {
  const pendingLoads: Array<Promise<void>> = []
  for (const profile of getProfileRegistry().listProfiles()) {
    if (!profileAllowsExtensionAccess(profile)) continue
    const ses = session.fromPartition(profile.partition) as ExtensionSession
    installSessionListeners(ses)
    pendingLoads.push(loadPersistedExtensionsForProfile(profile.id, ses))
  }
  await Promise.all(pendingLoads)
}

export function registerExtensionsHandlers(): void {
  ipcMain.handle(EXTENSIONS_LIST_CHANNEL, (event) => {
    const { session: ses } = getSessionForEvent(event)
    installSessionListeners(ses)
    return ses.extensions?.getAllExtensions().map(serializeExtension) ?? []
  })
  ipcMain.handle(EXTENSIONS_LOAD_CHANNEL, (event, request: BrowserShellExtensionLoadRequest) => {
    const { profileId, session: ses } = getSessionForEvent(event)
    return loadExtensionIntoSession(profileId, ses, request)
  })
  ipcMain.handle(EXTENSIONS_REMOVE_CHANNEL, (event, request: BrowserShellExtensionRemoveRequest) => {
    const { profileId, session: ses } = getSessionForEvent(event)
    const extension = ses.extensions?.getExtension(request.extensionId)
    ses.extensions?.removeExtension(request.extensionId)
    if (profileId) {
      const state = readState()
      const paths = state.profiles[profileId] ?? []
      state.profiles[profileId] = extension
        ? paths.filter((path) => normalizeExtensionPath(path) !== normalizeExtensionPath(extension.path))
        : paths
      writeState(state)
    }
    return true
  })
  ipcMain.handle(EXTENSIONS_GET_ACTIONS_CHANNEL, (event, request: BrowserShellExtensionTabScopedRequest = {}) => {
    const { session: ses } = getSessionForEvent(event)
    return ses.extensions?.getAllActions({ tabId: request.tabId }) ?? []
  })
  ipcMain.handle(EXTENSIONS_EXECUTE_ACTION_CHANNEL, (event, request: BrowserShellExtensionExecuteActionRequest) => {
    const { session: ses } = getSessionForEvent(event)
    return ses.extensions?.executeAction(request.extensionId, { tabId: request.tabId }) ?? null
  })
  ipcMain.handle(EXTENSIONS_GET_COMMANDS_CHANNEL, (event, request: BrowserShellExtensionTabScopedRequest = {}) => {
    const { session: ses } = getSessionForEvent(event)
    return ses.extensions?.getAllCommands({ tabId: request.tabId }) ?? []
  })
  ipcMain.handle(EXTENSIONS_EXECUTE_COMMAND_CHANNEL, (event, request: BrowserShellExtensionExecuteCommandRequest) => {
    const { session: ses } = getSessionForEvent(event)
    return ses.extensions?.executeCommand(request.extensionId, request.commandName, { tabId: request.tabId }) ?? null
  })
  ipcMain.handle(EXTENSIONS_GET_INCOGNITO_ACCESS_CHANNEL, (event) => {
    const { session: ses } = getSessionForEvent(event)
    return ses.extensions?.getAllIncognitoAccess() ?? []
  })
  ipcMain.handle(EXTENSIONS_SET_INCOGNITO_ACCESS_CHANNEL, (event, request: BrowserShellExtensionSetIncognitoAccessRequest) => {
    const { session: ses } = getSessionForEvent(event)
    return ses.extensions?.setIncognitoAccess(request.extensionId, Boolean(request.enabled)) ?? false
  })
}

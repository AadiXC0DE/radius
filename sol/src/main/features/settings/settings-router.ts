import { BrowserWindow, dialog, nativeTheme, session, shell, type Session } from 'electron'

import type { NativeSettingsAction, SettingsWindowShowOptions, SettingsWindowPresenter } from '@shared/settings/contracts'
import { applyTrafficLightPositionForLayout } from '@main/windows/browser-window-options'
import { createMacNativeSettingsBridge } from './native-settings-bridge'

import { MacNativeSettingsPresenter } from './settings-presenter'
import { getNativeSettingsPreferences, updateNativeSettingsPreferences } from './settings-preferences-store'
import { setNativeChatAgentConnectState } from './native-chat-agent-ui-state'
import {
  connectAgentAuth,
  disconnectAgentAuth,
} from '@main/lib/agent-auth/agent-auth-service'
import {
  getPiInferenceProviderDefinition,
  parsePiInferenceProviderId,
} from '@shared/pi/inference-providers'
import {
  checkForBrowserShellUpdatesManually,
  setBrowserShellUpdateChannel,
} from '@main/lib/updates/update-controller'
import {
  resetAllKeybindings,
  resetKeybinding,
  setKeybindingConflictPolicy,
  setKeybindingOverride,
} from '@main/lib/keybindings/keybindings-store'
import { setNativeSettingsUpdatePhase } from './settings-ui-state'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'

type ElectronContentBlockingPrefsPatch = {
  enabled?: boolean
  blockAds?: boolean
  blockTrackers?: boolean
  blockCookieBanners?: boolean
}

type ElectronContentBlockingSession = Session & {
  setContentBlockingPrefs?: (prefs: ElectronContentBlockingPrefsPatch) => boolean
}

type ContentBlockingReloadWindow = BrowserWindow & {
  getBrowserTabs?: () => Array<{ id?: number; active?: boolean }>
  reloadBrowserTab?: (tabId: number, options?: Record<string, unknown>) => unknown
}

let macPresenter: SettingsWindowPresenter | null = null
let latestMacOptions: SettingsWindowShowOptions | undefined
let macRefreshTimer: NodeJS.Timeout | null = null
let profileSettingsHandlers: {
  getFocusedProfileId: () => string | null
  openProfileWindow: (profileId: string) => void
  openUrlInProfile: (profileId: string, url: string) => Promise<void> | void
  createProfile: (name: string) => Promise<string | null> | string | null
  renameProfile: (profileId: string, name: string) => Promise<string | null> | string | null
  deleteProfile: (profileId: string) => Promise<string | null> | string | null
  setDefaultProfile: (profileId: string) => Promise<string | null> | string | null
  setProfileColor: (profileId: string, color: string) => Promise<string | null> | string | null
  importChromeProfile: () => Promise<void> | void
} | null = null

const AGENT_LABEL_BY_NATIVE_ID = {
  'openai-codex': 'Codex account',
  openai: 'OpenAI API',
  'azure-openai': 'Azure OpenAI',
  anthropic: 'Claude account',
  'github-copilot': 'GitHub Copilot',
} as const
const SETTINGS_UPDATE_MIN_LOADING_MS = 650
const SETTINGS_UPDATE_CHECKMARK_MS = 1200

let settingsUpdateRunId = 0

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function getSettingsProfileSession(): ElectronContentBlockingSession {
  const profileId = latestMacOptions?.profileId ?? profileSettingsHandlers?.getFocusedProfileId()
  const profile = profileId ? getProfileRegistry().getProfile(profileId) : null
  return (profile ? session.fromPartition(profile.partition) : session.defaultSession) as ElectronContentBlockingSession
}

function getSettingsProfileId(): string | null {
  return latestMacOptions?.profileId ?? profileSettingsHandlers?.getFocusedProfileId() ?? null
}

function setContentBlockingPreference(
  key: keyof ElectronContentBlockingPrefsPatch,
  value: boolean,
): void {
  getSettingsProfileSession().setContentBlockingPrefs?.({ [key]: value })
}

function reloadActiveTabsForContentBlockingProfile(): void {
  const targetProfileId = getSettingsProfileId()
  for (const window of BrowserWindow.getAllWindows() as ContentBlockingReloadWindow[]) {
    if (window.isDestroyed()) continue
    if (targetProfileId && getProfileWindowManager().getWindowProfileId(window.id) !== targetProfileId) {
      continue
    }
    for (const tab of window.getBrowserTabs?.() ?? []) {
      if (!tab.active || !Number.isFinite(tab.id)) continue
      window.reloadBrowserTab?.(Number(tab.id), { ignoreCache: true })
    }
  }
}

function notifyNoElectronSettingsWindow(): void {
  const focused = BrowserWindow.getFocusedWindow()
  void dialog
    .showMessageBox(focused ?? undefined, {
      type: 'info',
      message: 'Settings',
      detail:
        process.platform === 'darwin'
          ? 'Use the Settings panel (from the menu or toolbar).'
          : 'Settings are available on macOS in the native Settings panel.',
    })
    .catch(() => {})
}

function getMacPresenter(): SettingsWindowPresenter {
  if (macPresenter) {
    return macPresenter
  }

  const bridge = createMacNativeSettingsBridge()
  macPresenter = new MacNativeSettingsPresenter({
    bridge,
    onBridgeUnavailable: () => {
      macPresenter = null
      notifyNoElectronSettingsWindow()
    },
    onAction: (action) => {
      void handleMacNativeAction(action).catch((error) => {
        void handleMacNativeActionFailure(action, error)
      })
    },
    onClose: () => {
      latestMacOptions = undefined
    },
  })

  return macPresenter
}

function scheduleMacPresenterRefresh(): void {
  if (!macPresenter) {
    return
  }

  if (macRefreshTimer) {
    clearTimeout(macRefreshTimer)
  }

  macRefreshTimer = setTimeout(() => {
    macRefreshTimer = null
    macPresenter?.refresh(latestMacOptions)
  }, 0)
}

async function runQuietSettingsUpdate(action: () => Promise<unknown>): Promise<void> {
  const runId = ++settingsUpdateRunId
  const startedAt = Date.now()
  setNativeSettingsUpdatePhase('checking')
  scheduleMacPresenterRefresh()
  try {
    await action()
  } catch (error) {
    console.warn('[settings-router] Settings update check failed', error)
  } finally {
    const remainingLoadingMs = SETTINGS_UPDATE_MIN_LOADING_MS - (Date.now() - startedAt)
    if (remainingLoadingMs > 0) {
      await wait(remainingLoadingMs)
    }
    if (runId === settingsUpdateRunId) {
      setNativeSettingsUpdatePhase('checked')
      scheduleMacPresenterRefresh()
      setTimeout(() => {
        if (runId !== settingsUpdateRunId) {
          return
        }
        setNativeSettingsUpdatePhase('idle')
        scheduleMacPresenterRefresh()
      }, SETTINGS_UPDATE_CHECKMARK_MS)
    }
  }
}

async function handleMacNativeActionFailure(action: NativeSettingsAction, error: unknown): Promise<void> {
  console.error('[settings-router] Native settings action failed', { action, error })

  const focusedWindow = BrowserWindow.getFocusedWindow()
  await dialog.showMessageBox(focusedWindow ?? undefined, {
    type: 'warning',
    message: 'Unable to complete settings action',
    detail: error instanceof Error ? error.message : 'Please try again.',
  })

  if (macPresenter) {
    macPresenter.refresh(latestMacOptions)
  }
}

async function handleMacNativeAction(action: NativeSettingsAction): Promise<void> {
  switch (action.type) {
    case 'open-account-portal':
      // Stubbed: would open billing portal
      await shell.openExternal('https://app.tryinspector.com/account')
      return
    case 'check-for-updates':
      await runQuietSettingsUpdate(() => checkForBrowserShellUpdatesManually({ showNativePrompt: false }))
      return
    case 'set-update-channel':
      await runQuietSettingsUpdate(() => setBrowserShellUpdateChannel(action.channel, { showNativePrompt: false }))
      return
    case 'open-url':
      await shell.openExternal(action.url)
      return
    case 'update-content-blocking-preference':
      setContentBlockingPreference(action.key, action.value)
      reloadActiveTabsForContentBlockingProfile()
      scheduleMacPresenterRefresh()
      return
    case 'update-preference':
      updateNativeSettingsPreferences({ [action.key]: action.value })
      if (action.key === 'themePreference' && typeof action.value === 'string') {
        nativeTheme.themeSource = action.value as 'system' | 'light' | 'dark'
      }
      // The macOS traffic-light position is owned by AppKit, so the
      // renderer can't move it via CSS. The IPC handler in `main/
      // index.ts` re-applies the position when the renderer fires
      // `update-preferences`, but the *native* settings panel
      // (NSPreferencesPanel) goes through `handleMacNativeAction`
      // here and bypasses that handler. Re-apply on this path too
      // whenever the user toggles `tabLayout` so the lights reflow
      // immediately, in lockstep with the renderer's chrome change.
      if (action.key === 'tabLayout') {
        const next = getNativeSettingsPreferences().tabLayout
        for (const window of BrowserWindow.getAllWindows()) {
          if (window.isDestroyed()) continue
          applyTrafficLightPositionForLayout(window, next)
        }
      }
      broadcastSettingsPreferences()
      scheduleMacPresenterRefresh()
      return
    case 'connect-agent': {
      const providerId = parsePiInferenceProviderId(action.agent)
      const provider = getPiInferenceProviderDefinition(providerId)
      setNativeChatAgentConnectState(providerId, 'running')
      scheduleMacPresenterRefresh()
      void connectAgentAuth(providerId)
        .then((result) => {
          setNativeChatAgentConnectState(providerId, result.ok ? 'success' : 'idle')
          scheduleMacPresenterRefresh()
          const focusedWindow = BrowserWindow.getFocusedWindow()
          void dialog.showMessageBox(focusedWindow ?? undefined, {
            type: result.ok ? 'info' : 'error',
            message: result.ok ? `${provider.label} connected` : `${provider.label} login failed`,
            detail: result.message ?? `Complete the ${provider.label} login in your browser.`,
          }).catch(() => {})
          setTimeout(() => {
            setNativeChatAgentConnectState(providerId, 'idle')
            scheduleMacPresenterRefresh()
          }, 1500)
        })
        .catch((error) => {
          setNativeChatAgentConnectState(providerId, 'idle')
          scheduleMacPresenterRefresh()
          const focusedWindow = BrowserWindow.getFocusedWindow()
          void dialog
            .showMessageBox(focusedWindow ?? undefined, {
              type: 'error',
              message: `${AGENT_LABEL_BY_NATIVE_ID[providerId]} login failed`,
              detail: error instanceof Error ? error.message : String(error),
            })
            .catch(() => {})
        })
      return
    }
    case 'disconnect-agent': {
      void disconnectAgentAuth(parsePiInferenceProviderId(action.agent))
        .catch(() => {})
        .finally(() => {
          scheduleMacPresenterRefresh()
        })
      return
    }
    case 'connect-github': {
      // Stubbed: would perform GitHub OAuth via gh CLI
      const focusedWindow = BrowserWindow.getFocusedWindow()
      void dialog.showMessageBox(focusedWindow ?? undefined, {
        type: 'info',
        message: 'Connect GitHub',
        detail: 'GitHub connection is not yet implemented in the browser shell.',
      }).catch(() => {})
      scheduleMacPresenterRefresh()
      return
    }
    case 'disconnect-github': {
      // Stubbed: would perform GitHub logout
      const focusedWindow = BrowserWindow.getFocusedWindow()
      void dialog.showMessageBox(focusedWindow ?? undefined, {
        type: 'info',
        message: 'Disconnect GitHub',
        detail: 'GitHub disconnection is not yet implemented in the browser shell.',
      }).catch(() => {})
      scheduleMacPresenterRefresh()
      return
    }
    case 'reset-preference': {
      const defaults: Record<string, string | number | boolean | null | string[]> = {
        defaultCloneDirectory: '',
        devServerPort: null,
        enabledCursorModels: [],
      }
      updateNativeSettingsPreferences({ [action.key]: defaults[action.key] })
      broadcastSettingsPreferences()
      scheduleMacPresenterRefresh()
      return
    }
    case 'select-directory': {
      const activeWindow = BrowserWindow.getFocusedWindow()
      const result = activeWindow
        ? await dialog.showOpenDialog(activeWindow, {
            title: 'Choose Directory',
            buttonLabel: 'Select',
            properties: ['openDirectory', 'createDirectory'],
          })
        : await dialog.showOpenDialog({
            title: 'Choose Directory',
            buttonLabel: 'Select',
            properties: ['openDirectory', 'createDirectory'],
          })
      if (!result.canceled && result.filePaths[0]) {
        updateNativeSettingsPreferences({ [action.key]: result.filePaths[0] })
        broadcastSettingsPreferences()
        scheduleMacPresenterRefresh()
      }
      return
    }
    case 'select-section':
      latestMacOptions = { ...latestMacOptions, section: action.section }
      return
    case 'open-electron-section': {
      latestMacOptions = { ...latestMacOptions, section: action.section }
      scheduleMacPresenterRefresh()
      return
    }
    case 'open-profile-window':
      profileSettingsHandlers?.openProfileWindow(action.profileId)
      latestMacOptions = { ...latestMacOptions, profileId: action.profileId, section: 'profiles' }
      scheduleMacPresenterRefresh()
      return
    case 'open-profile-url': {
      const targetProfileId = action.profileId
        ?? latestMacOptions?.profileId
        ?? profileSettingsHandlers?.getFocusedProfileId()
        ?? undefined
      if (!targetProfileId) {
        return
      }
      await profileSettingsHandlers?.openUrlInProfile?.(targetProfileId, action.url)
      latestMacOptions = { ...latestMacOptions, profileId: targetProfileId, section: 'profiles' }
      return
    }
    case 'set-keybinding':
      setKeybindingOverride(action.commandId, action.accelerator)
      latestMacOptions = { ...latestMacOptions, section: 'shortcuts' }
      scheduleMacPresenterRefresh()
      return
    case 'reset-keybinding':
      resetKeybinding(action.commandId)
      latestMacOptions = { ...latestMacOptions, section: 'shortcuts' }
      scheduleMacPresenterRefresh()
      return
    case 'reset-all-keybindings':
      resetAllKeybindings()
      latestMacOptions = { ...latestMacOptions, section: 'shortcuts' }
      scheduleMacPresenterRefresh()
      return
    case 'set-keybinding-conflict-policy':
      setKeybindingConflictPolicy(action.commandId, action.policy)
      latestMacOptions = { ...latestMacOptions, section: 'shortcuts' }
      scheduleMacPresenterRefresh()
      return
    case 'create-profile':
      latestMacOptions = {
        ...latestMacOptions,
        profileId: await profileSettingsHandlers?.createProfile?.(action.name)
          ?? profileSettingsHandlers?.getFocusedProfileId()
          ?? latestMacOptions?.profileId,
        section: 'profiles',
      }
      scheduleMacPresenterRefresh()
      return
    case 'rename-profile':
      latestMacOptions = {
        ...latestMacOptions,
        profileId: await profileSettingsHandlers?.renameProfile?.(action.profileId, action.name)
          ?? action.profileId,
        section: 'profiles',
      }
      scheduleMacPresenterRefresh()
      return
    case 'delete-profile':
      latestMacOptions = {
        ...latestMacOptions,
        profileId: await profileSettingsHandlers?.deleteProfile?.(action.profileId)
          ?? profileSettingsHandlers?.getFocusedProfileId()
          ?? undefined,
        section: 'profiles',
      }
      scheduleMacPresenterRefresh()
      return
    case 'set-default-profile':
      latestMacOptions = {
        ...latestMacOptions,
        profileId: await profileSettingsHandlers?.setDefaultProfile?.(action.profileId)
          ?? action.profileId,
        section: 'profiles',
      }
      scheduleMacPresenterRefresh()
      return
    case 'set-profile-color':
      latestMacOptions = {
        ...latestMacOptions,
        profileId: await profileSettingsHandlers?.setProfileColor?.(action.profileId, action.color)
          ?? action.profileId,
        section: 'profiles',
      }
      scheduleMacPresenterRefresh()
      return
    case 'import-chrome-profile':
      await profileSettingsHandlers?.importChromeProfile?.()
      latestMacOptions = {
        ...latestMacOptions,
        profileId: profileSettingsHandlers?.getFocusedProfileId() ?? latestMacOptions?.profileId,
        section: 'profiles',
      }
      scheduleMacPresenterRefresh()
      return
    case 'noop':
    default:
      return
  }
}

function broadcastSettingsPreferences(): void {
  const preferences = getNativeSettingsPreferences()
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send('settings-preferences-updated', preferences)
  }
}

export function openSettingsWindow(options?: SettingsWindowShowOptions): unknown {
  if (process.platform !== 'darwin') {
    notifyNoElectronSettingsWindow()
    return undefined
  }

  latestMacOptions = {
    ...options,
    profileId: options?.profileId ?? profileSettingsHandlers?.getFocusedProfileId() ?? undefined,
  }

  const bridge = createMacNativeSettingsBridge()
  if (!bridge.isAvailable()) {
    notifyNoElectronSettingsWindow()
    return undefined
  }

  return getMacPresenter().show(latestMacOptions)
}

export function refreshSettingsWindow(options?: SettingsWindowShowOptions): unknown {
  if (process.platform !== 'darwin') {
    return undefined
  }

  latestMacOptions = options ? { ...latestMacOptions, ...options } : latestMacOptions

  const bridge = createMacNativeSettingsBridge()
  if (!bridge.isAvailable()) {
    return undefined
  }

  return getMacPresenter().refresh(latestMacOptions)
}

export function focusSettingsWindow(): void {
  if (process.platform !== 'darwin') {
    return
  }

  const bridge = createMacNativeSettingsBridge()
  if (!bridge.isAvailable()) {
    return
  }

  getMacPresenter().focus()
}

export function closeSettingsWindow(): void {
  if (process.platform !== 'darwin') {
    return
  }

  const bridge = createMacNativeSettingsBridge()
  if (!bridge.isAvailable()) {
    return
  }

  getMacPresenter().close()
}

export function configureProfileSettingsActions(handlers: {
  getFocusedProfileId: () => string | null
  openProfileWindow: (profileId: string) => void
  openUrlInProfile: (profileId: string, url: string) => Promise<void> | void
  createProfile: (name: string) => Promise<string | null> | string | null
  renameProfile: (profileId: string, name: string) => Promise<string | null> | string | null
  deleteProfile: (profileId: string) => Promise<string | null> | string | null
  setDefaultProfile: (profileId: string) => Promise<string | null> | string | null
  setProfileColor: (profileId: string, color: string) => Promise<string | null> | string | null
  importChromeProfile: () => Promise<void> | void
}): void {
  profileSettingsHandlers = handlers
}

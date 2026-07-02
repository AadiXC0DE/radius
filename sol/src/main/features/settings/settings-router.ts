import { existsSync } from 'node:fs'
import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

import { app, BrowserWindow, dialog, nativeImage, nativeTheme, session, shell, type NativeImage, type Session } from 'electron'
import chokidar from 'chokidar'

import type { NativeSettingsAction, SettingsWindowShowOptions, SettingsWindowPresenter } from '@shared/settings/contracts'
import { applyTrafficLightPositionForLayout } from '@main/windows/browser-window-options'
import { createMacNativeSettingsBridge } from './native-settings-bridge'

import { MacNativeSettingsPresenter } from './settings-presenter'
import { getNativeSettingsPreferences, updateNativeSettingsPreferences } from './settings-preferences-store'
import { getSettingsPreferencesPayload } from './settings-preferences-payload'
import { writeSolDeclaredChatDefaults } from './sol-settings-toml'
import { setNativeChatAgentConnectState } from './native-chat-agent-ui-state'
import {
  cancelAgentAuth,
  connectAgentAuth,
  disconnectAgentAuth,
  emitAgentAuthChanged,
  type AgentAuthConnectOptions,
} from '@main/lib/agent-auth/agent-auth-service'
import {
  signInToWorkOSAuth,
  signOutOfWorkOSAuth,
} from '@main/lib/workos-auth'
import {
  ensurePiAuthFile,
  ensurePiAgentDir,
  ensurePiModelsConfigFile,
  ensurePiProviderAuthConfig,
  ensurePiProviderModelsConfig,
  getPiAuthPath,
  getPiModelsPath,
  savePiProviderApiKey,
} from '@main/lib/pi/pi-auth'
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
import {
  ensureUserCodexAuthFile,
  ensureUserCodexConfigFile,
  ensureUserCodexHome,
  getUserCodexHome,
  getUserCodexAuthPath,
  getUserCodexConfigPath,
  saveUserCodexApiKey,
} from '@main/lib/codex/user-config'
import {
  clearUserCursorApiKey,
  fetchCursorAgentModelCatalog,
  saveUserCursorApiKey,
} from '@main/lib/cursor/user-config.ts'
import { CURSOR_AGENT_PROVIDER_ID } from '@shared/cursor/cursor-agent-runtime'
import { resolveBundledCodexPath } from '@main/lib/codex/binary'
import {
  ensureUserClaudeCodeHome,
  ensureUserClaudeCodeSettingsFile,
  getUserClaudeCodeHome,
  saveUserClaudeCodeApiKey,
} from '@main/lib/claude-code/user-config'
import { resolveBundledClaudeCodePath } from '@main/lib/claude-code/binary'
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

type ElectronProcess = NodeJS.Process & {
  resourcesPath?: string
}

type MacPresenterRefreshOptions = {
  preserveFocus?: boolean
}

let macPresenter: SettingsWindowPresenter | null = null
let latestMacOptions: SettingsWindowShowOptions | undefined
let macRefreshTimer: NodeJS.Timeout | null = null
let macRefreshPreserveFocus = false
let activeNativeActionPreservesSettingsFocus = false
let piConfigRefreshTimer: NodeJS.Timeout | null = null
let piConfigWatcher: chokidar.FSWatcher | null = null
let solDialogIcon: NativeImage | null | undefined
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
  onPreferencesChanged?: (updates: Record<string, unknown>) => void
} | null = null

const SETTINGS_UPDATE_MIN_LOADING_MS = 650
const SETTINGS_UPDATE_CHECKMARK_MS = 1200
const PI_CONFIG_REFRESH_DEBOUNCE_MS = 150

let settingsUpdateRunId = 0

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function getSolDialogIcon(): NativeImage | undefined {
  if (solDialogIcon !== undefined) {
    return solDialogIcon ?? undefined
  }

  const resourcesPath = (process as ElectronProcess).resourcesPath
  const candidatePaths = [
    join(app.getAppPath(), 'resources', 'build', 'icons', 'sol-prod.png'),
    resourcesPath ? join(resourcesPath, 'icon.icns') : undefined,
    resourcesPath ? join(resourcesPath, 'sol-prod.png') : undefined,
  ].filter((value): value is string => Boolean(value))

  for (const iconPath of candidatePaths) {
    if (!existsSync(iconPath)) continue
    const icon = nativeImage.createFromPath(iconPath)
    if (!icon.isEmpty()) {
      solDialogIcon = icon.resize({ width: 64, height: 64 })
      return solDialogIcon
    }
  }

  solDialogIcon = null
  return undefined
}

function getProviderSetupDialog(providerId: string): { detail: string; message: string } {
  const provider = getPiInferenceProviderDefinition(parsePiInferenceProviderId(providerId))

  if (provider.id === 'amazon-bedrock') {
    return {
      message: 'Set up Amazon Bedrock',
      detail: [
        'Pi uses the AWS SDK credential chain for Bedrock. Configure one of:',
        '',
        'AWS_PROFILE=your-profile',
        'AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY',
        'AWS_BEARER_TOKEN_BEDROCK',
        'ECS task role environment variables',
        'AWS_WEB_IDENTITY_TOKEN_FILE for IRSA',
        '',
        'Set AWS_REGION or AWS_DEFAULT_REGION when needed, then return to Sol and choose a Bedrock model.',
      ].join('\n'),
    }
  }

  if (provider.id === 'google-vertex') {
    return {
      message: 'Use Google ADC for Vertex AI',
      detail: [
        'Google Application Default Credentials do not write Pi auth.json.',
        '',
        'Run:',
        'gcloud auth application-default login',
        '',
        'That creates Google credentials at:',
        '~/.config/gcloud/application_default_credentials.json',
        '',
        'Then set GOOGLE_CLOUD_PROJECT (or GCLOUD_PROJECT) and GOOGLE_CLOUD_LOCATION before starting Sol.',
        '',
        'For a service account, set GOOGLE_APPLICATION_CREDENTIALS to the JSON key path.',
        'Service accounts also need GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION.',
        '',
        `For an API key instead, use Configure API key to edit ${getPiAuthPath()}, or set GOOGLE_CLOUD_API_KEY with GOOGLE_CLOUD_PROJECT and GOOGLE_CLOUD_LOCATION.`,
      ].join('\n'),
    }
  }

  return {
    message: `Set up ${provider.label}`,
    detail: provider.overview,
  }
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`
}

async function runCodexLoginInTerminal(): Promise<void> {
  const codexPath = resolveBundledCodexPath()
  if (!codexPath) {
    throw new Error('Bundled Codex was not found. In dev, run `pnpm stage:codex-runtime` from sol/.')
  }

  const scriptDir = await mkdtemp(join(tmpdir(), 'sol-codex-login-'))
  const scriptPath = join(scriptDir, 'Run Codex Login.command')
  const script = [
    '#!/bin/zsh',
    'set -e',
    `export CODEX_HOME=${shellSingleQuote(getUserCodexHome())}`,
    `${shellSingleQuote(codexPath)} login`,
    'echo',
    'echo "Codex login finished. You can close this window."',
    'read -k 1 "?Press any key to close..." || true',
    '',
  ].join('\n')
  await writeFile(scriptPath, script, { mode: 0o700 })
  await chmod(scriptPath, 0o700)
  const openError = await shell.openPath(scriptPath)
  if (openError) {
    throw new Error(openError)
  }
}

async function runClaudeCodeLoginInTerminal(): Promise<void> {
  const claudePath = resolveBundledClaudeCodePath()
  if (!claudePath) {
    throw new Error('Bundled Claude Code was not found. In dev, run `pnpm stage:claude-code-runtime` from sol/.')
  }

  const scriptDir = await mkdtemp(join(tmpdir(), 'sol-claude-login-'))
  const scriptPath = join(scriptDir, 'Run Claude Login.command')
  const script = [
    '#!/bin/zsh',
    'set -e',
    `export CLAUDE_CONFIG_DIR=${shellSingleQuote(getUserClaudeCodeHome())}`,
    `${shellSingleQuote(claudePath)} auth login`,
    'echo',
    'echo "Claude login finished. You can close this window."',
    'read -k 1 "?Press any key to close..." || true',
    '',
  ].join('\n')
  await writeFile(scriptPath, script, { mode: 0o700 })
  await chmod(scriptPath, 0o700)
  const openError = await shell.openPath(scriptPath)
  if (openError) {
    throw new Error(openError)
  }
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
      void stopPiConfigRefreshWatcher()
      notifyNoElectronSettingsWindow()
    },
    onAction: (action) => {
      void handleMacNativeAction(action).catch((error) => {
        void handleMacNativeActionFailure(action, error)
      })
    },
    onClose: () => {
      latestMacOptions = undefined
      void stopPiConfigRefreshWatcher()
    },
  })

  return macPresenter
}

function isPiConfigFile(filePath: string): boolean {
  const fileName = basename(filePath)
  return fileName === 'auth.json' || fileName === 'models.json' || fileName === 'config.toml'
}

function schedulePiConfigRefresh(): void {
  if (piConfigRefreshTimer) {
    clearTimeout(piConfigRefreshTimer)
  }

  piConfigRefreshTimer = setTimeout(() => {
    piConfigRefreshTimer = null
    scheduleMacPresenterRefresh()
    broadcastSettingsPreferences()
  }, PI_CONFIG_REFRESH_DEBOUNCE_MS)
}

function startPiConfigRefreshWatcher(): void {
  if (piConfigWatcher) {
    return
  }

  piConfigWatcher = chokidar.watch([
    getPiAuthPath(),
    getPiModelsPath(),
    getUserCodexAuthPath(),
    getUserCodexConfigPath(),
  ], {
    awaitWriteFinish: {
      pollInterval: 50,
      stabilityThreshold: PI_CONFIG_REFRESH_DEBOUNCE_MS,
    },
    disableGlobbing: true,
    ignoreInitial: true,
    persistent: false,
  })

  const onConfigChange = (filePath: string): void => {
    if (isPiConfigFile(filePath)) {
      schedulePiConfigRefresh()
    }
  }

  piConfigWatcher
    .on('add', onConfigChange)
    .on('change', onConfigChange)
    .on('unlink', onConfigChange)
    .on('error', (error) => {
      console.warn('[settings-router] Pi config watcher failed', error)
    })
}

async function stopPiConfigRefreshWatcher(): Promise<void> {
  if (piConfigRefreshTimer) {
    clearTimeout(piConfigRefreshTimer)
    piConfigRefreshTimer = null
  }

  const watcher = piConfigWatcher
  piConfigWatcher = null
  if (!watcher) return
  try {
    await watcher.close()
  } catch (error) {
    console.warn('[settings-router] failed to close Pi config watcher', error)
  }
}

function scheduleMacPresenterRefresh(options: MacPresenterRefreshOptions = {}): void {
  if (!macPresenter) {
    return
  }

  macRefreshPreserveFocus ||= options.preserveFocus === true || activeNativeActionPreservesSettingsFocus

  if (macRefreshTimer) {
    clearTimeout(macRefreshTimer)
  }

  macRefreshTimer = setTimeout(() => {
    const preserveFocus = macRefreshPreserveFocus
    macRefreshTimer = null
    macRefreshPreserveFocus = false
    macPresenter?.refresh(latestMacOptions, { preserveFocus })
  }, 0)
}

function closeMacPresenterAfterAccountSignOut(): void {
  if (macRefreshTimer) {
    clearTimeout(macRefreshTimer)
    macRefreshTimer = null
  }
  macRefreshPreserveFocus = false
  macPresenter?.close()
}

function focusMacPresenter(): void {
  if (!macPresenter) {
    return
  }
  try {
    macPresenter.focus()
  } catch (error) {
    console.warn('[settings-router] failed to refocus native settings window', error)
  }
}

function shouldPreserveSettingsFocusAfterAction(action: NativeSettingsAction): boolean {
  switch (action.type) {
    case 'open-url':
    case 'connect-workos-auth':
    case 'disconnect-workos-auth':
    case 'connect-agent':
    case 'open-provider-config':
    case 'open-codex-config':
    case 'run-codex-login':
    case 'open-claude-code-config':
    case 'run-claude-code-login':
    case 'open-profile-window':
    case 'open-profile-url':
    case 'import-chrome-profile':
      return false
    default:
      return true
  }
}

function redactNativeSettingsActionForLog(action: NativeSettingsAction): NativeSettingsAction {
  if (
    action.type !== 'save-agent-api-key' &&
    action.type !== 'save-codex-api-key' &&
    action.type !== 'save-cursor-api-key'
  ) {
    return action
  }
  return { ...action, apiKey: '[redacted]' }
}

async function refreshCursorAgentModelCatalog(apiKey: string): Promise<void> {
  try {
    const catalog = await fetchCursorAgentModelCatalog(apiKey)
    updateNativeSettingsPreferences({
      agentHarnessModelCatalogs: {
        ...getNativeSettingsPreferences().agentHarnessModelCatalogs,
        [CURSOR_AGENT_PROVIDER_ID]: catalog,
      },
    })
    broadcastSettingsPreferences()
  } catch (error) {
    console.warn('[settings-router] failed to refresh Cursor model catalog:', error instanceof Error ? error.message : String(error))
  }
}

function clearCachedCursorAgentModelCatalog(): void {
  const catalogs = { ...getNativeSettingsPreferences().agentHarnessModelCatalogs }
  delete catalogs[CURSOR_AGENT_PROVIDER_ID]
  updateNativeSettingsPreferences({ agentHarnessModelCatalogs: catalogs })
  broadcastSettingsPreferences()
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
  console.error('[settings-router] Native settings action failed', {
    action: redactNativeSettingsActionForLog(action),
    error,
  })

  const focusedWindow = BrowserWindow.getFocusedWindow()
  await dialog.showMessageBox(focusedWindow ?? undefined, {
    type: 'warning',
    message: 'Unable to complete settings action',
    detail: error instanceof Error ? error.message : 'Please try again.',
  })

  if (macPresenter) {
    macPresenter.refresh(latestMacOptions, { preserveFocus: shouldPreserveSettingsFocusAfterAction(action) })
  }
}

type NativeSettingsAgentConnectionResult = Awaited<ReturnType<typeof connectAgentAuth>>

export function connectNativeSettingsAgent(
  agent: unknown,
  options: AgentAuthConnectOptions = {},
): Promise<NativeSettingsAgentConnectionResult> {
  const providerId = parsePiInferenceProviderId(agent)
  const provider = getPiInferenceProviderDefinition(providerId)
  setNativeChatAgentConnectState(providerId, 'running')
  scheduleMacPresenterRefresh()
  const handled = connectAgentAuth(providerId, options)
    .then((result) => {
      setNativeChatAgentConnectState(providerId, result.ok ? 'success' : 'idle')
      scheduleMacPresenterRefresh()
      if (result.canceled) return result
      if (!options.suppressResultDialog) {
        const focusedWindow = BrowserWindow.getFocusedWindow()
        void dialog.showMessageBox(focusedWindow ?? undefined, {
          type: result.ok ? 'info' : 'error',
          icon: getSolDialogIcon(),
          message: result.ok ? `${provider.label} connected` : `${provider.label} login failed`,
          detail: result.message ?? `Complete the ${provider.label} login in your browser.`,
        }).catch(() => {})
      }
      setTimeout(() => {
        setNativeChatAgentConnectState(providerId, 'idle')
        scheduleMacPresenterRefresh()
      }, 1500)
      return result
    })
    .catch((error) => {
      setNativeChatAgentConnectState(providerId, 'idle')
      scheduleMacPresenterRefresh()
      const message = error instanceof Error ? error.message : String(error)
      if (!options.suppressResultDialog) {
        const focusedWindow = BrowserWindow.getFocusedWindow()
        void dialog
          .showMessageBox(focusedWindow ?? undefined, {
            type: 'error',
            icon: getSolDialogIcon(),
            message: `${provider.label} login failed`,
            detail: message,
          })
          .catch(() => {})
      }
      return {
        ok: false,
        message,
      }
    })
  void handled
  return handled
}

async function handleMacNativeAction(action: NativeSettingsAction): Promise<void> {
  const preserveSettingsFocus = shouldPreserveSettingsFocusAfterAction(action)
  const previousPreserveSettingsFocus = activeNativeActionPreservesSettingsFocus
  activeNativeActionPreservesSettingsFocus = previousPreserveSettingsFocus || preserveSettingsFocus

  try {
    await handleMacNativeActionImpl(action)
  } finally {
    activeNativeActionPreservesSettingsFocus = previousPreserveSettingsFocus
    if (preserveSettingsFocus) {
      focusMacPresenter()
    }
  }
}

async function handleMacNativeActionImpl(action: NativeSettingsAction): Promise<void> {
  switch (action.type) {
    case 'check-for-updates':
      await runQuietSettingsUpdate(() => checkForBrowserShellUpdatesManually({ showNativePrompt: false }))
      return
    case 'set-update-channel':
      await runQuietSettingsUpdate(() => setBrowserShellUpdateChannel(action.channel, { showNativePrompt: false }))
      return
    case 'open-url':
      await shell.openExternal(action.url)
      return
    case 'connect-workos-auth': {
      const result = await signInToWorkOSAuth({ screenHint: action.screenHint })
      if (!result.success) {
        throw new Error(result.error ?? 'Unable to start WorkOS sign-in')
      }
      scheduleMacPresenterRefresh()
      return
    }
    case 'disconnect-workos-auth': {
      const result = await signOutOfWorkOSAuth()
      if (!result.success) {
        throw new Error(result.error ?? 'Unable to sign out')
      }
      closeMacPresenterAfterAccountSignOut()
      return
    }
    case 'open-provider-setup': {
      const setup = getProviderSetupDialog(action.agent)
      const focusedWindow = BrowserWindow.getFocusedWindow()
      await dialog.showMessageBox(focusedWindow ?? undefined, {
        type: 'info',
        icon: getSolDialogIcon(),
        message: setup.message,
        detail: setup.detail,
        buttons: ['OK'],
      })
      return
    }
    case 'open-provider-config': {
      const targetPath = action.target === 'models-file'
        ? action.agent
          ? await ensurePiProviderModelsConfig(action.agent)
          : await ensurePiModelsConfigFile()
        : action.target === 'auth-file'
          ? action.agent
            ? await ensurePiProviderAuthConfig(action.agent)
            : await ensurePiAuthFile()
          : await ensurePiAgentDir()
      const openError = await shell.openPath(targetPath)
      if (openError) {
        throw new Error(openError)
      }
      return
    }
    case 'open-codex-config': {
      const targetPath = action.target === 'config-file'
        ? await ensureUserCodexConfigFile()
        : action.target === 'auth-file'
          ? await ensureUserCodexAuthFile()
          : await ensureUserCodexHome()
      const openError = await shell.openPath(targetPath)
      if (openError) {
        throw new Error(openError)
      }
      return
    }
    case 'update-content-blocking-preference':
      setContentBlockingPreference(action.key, action.value)
      reloadActiveTabsForContentBlockingProfile()
      scheduleMacPresenterRefresh()
      return
    case 'set-default-chat-model':
      // Writes ~/.sol/settings.toml [chat] default_model. The file watcher
      // fans the change back through the settings payload; broadcast now so
      // open surfaces and this native pane update without waiting on the
      // watcher's debounce.
      writeSolDeclaredChatDefaults({ model: action.model })
      broadcastSettingsPreferences()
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
      profileSettingsHandlers?.onPreferencesChanged?.({ [action.key]: action.value })
      broadcastSettingsPreferences()
      scheduleMacPresenterRefresh()
      return
    case 'connect-agent': {
      void connectNativeSettingsAgent(action.agent)
      return
    }
    case 'cancel-agent': {
      const providerId = parsePiInferenceProviderId(action.agent)
      cancelAgentAuth(providerId)
      setNativeChatAgentConnectState(providerId, 'idle')
      scheduleMacPresenterRefresh()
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
    case 'save-agent-api-key': {
      await savePiProviderApiKey(parsePiInferenceProviderId(action.agent), action.apiKey)
      scheduleMacPresenterRefresh()
      return
    }
    case 'save-codex-api-key': {
      await saveUserCodexApiKey(action.apiKey)
      scheduleMacPresenterRefresh()
      return
    }
    case 'save-cursor-api-key': {
      await saveUserCursorApiKey(action.apiKey)
      await refreshCursorAgentModelCatalog(action.apiKey.trim())
      emitAgentAuthChanged()
      scheduleMacPresenterRefresh()
      return
    }
    case 'clear-cursor-api-key': {
      await clearUserCursorApiKey()
      clearCachedCursorAgentModelCatalog()
      emitAgentAuthChanged()
      scheduleMacPresenterRefresh()
      return
    }
    case 'run-codex-login': {
      await runCodexLoginInTerminal()
      scheduleMacPresenterRefresh()
      return
    }
    case 'open-claude-code-config': {
      const targetPath = action.target === 'settings-file'
        ? await ensureUserClaudeCodeSettingsFile()
        : await ensureUserClaudeCodeHome()
      const openError = await shell.openPath(targetPath)
      if (openError) {
        throw new Error(openError)
      }
      return
    }
    case 'save-claude-code-api-key': {
      await saveUserClaudeCodeApiKey(action.apiKey)
      scheduleMacPresenterRefresh()
      return
    }
    case 'run-claude-code-login': {
      await runClaudeCodeLoginInTerminal()
      scheduleMacPresenterRefresh()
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
  const preferences = getSettingsPreferencesPayload()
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

  startPiConfigRefreshWatcher()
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

  startPiConfigRefreshWatcher()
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
  void stopPiConfigRefreshWatcher()
}

export async function shutdownSettingsRouter(): Promise<void> {
  if (macRefreshTimer) {
    clearTimeout(macRefreshTimer)
    macRefreshTimer = null
  }

  latestMacOptions = undefined
  const presenter = macPresenter
  macPresenter = null

  try {
    presenter?.close()
  } catch (error) {
    console.warn('[settings-router] Native settings presenter failed to close', error)
  }

  await stopPiConfigRefreshWatcher()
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
  onPreferencesChanged?: (updates: Record<string, unknown>) => void
}): void {
  profileSettingsHandlers = handlers
}

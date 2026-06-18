// Must be the first import: installs `error` listeners on stdout/stderr
// before anything else can log, so a Ctrl+C teardown that closes the
// parent pipe doesn't surface as an EPIPE uncaught exception popup.
import '@main/lib/swallow-stdio-epipe'
// Strips and blocks JS listeners for synchronous fatal signals (SIGTRAP &
// co.) that would turn native traps into event-loop livelocks instead of
// crashes — install before any dependency can register one.
import '@main/lib/observability/fatal-signal-guard-install'
import '@main/lib/internal-pages/register-browser-shell-scheme'

import { createServer, type Server } from 'node:http'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeImage, nativeTheme, session, type IpcMainEvent, type Rectangle, type SaveDialogOptions } from 'electron'
import { writeUtf8File } from '@main/lib/encoding/safe-utf8'

const browserShellUserDataDir = process.env.BROWSER_SHELL_USER_DATA_DIR?.trim()
if (browserShellUserDataDir) {
  const resolvedUserDataDir = resolve(browserShellUserDataDir)
  mkdirSync(resolvedUserDataDir, { recursive: true })
  app.setPath('userData', resolvedUserDataDir)
}

const LOCAL_ELECTRON_DISABLED_BLINK_FEATURES = ['ExtendedShapeCache'] as const

function appendUniqueCommaSeparatedSwitch(name: string, values: readonly string[]): void {
  const current = app.commandLine.getSwitchValue(name)
  const nextValues = new Set(
    current
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean),
  )
  for (const value of values) nextValues.add(value)
  app.commandLine.appendSwitch(name, [...nextValues].join(','))
}

function configureLocalElectronBlinkWorkarounds(): void {
  if (app.isPackaged) return
  if (!process.env.SOL_ELECTRON_EXEC_PATH?.trim()) return
  if (process.env.SOL_DISABLE_LOCAL_ELECTRON_BLINK_WORKAROUNDS === '1') return

  // Local debug Electron builds can enable expensive Blink DCHECKs; this avoids
  // a renderer-fatal ExtendedShapeCache consistency assert in ng_shape_cache.h.
  appendUniqueCommaSeparatedSwitch(
    'disable-blink-features',
    LOCAL_ELECTRON_DISABLED_BLINK_FEATURES,
  )
}

configureLocalElectronBlinkWorkarounds()

const SOL_WEBAUTHN_KEYCHAIN_ACCESS_GROUP = 'B4BHNQSDZ5.com.inspector.solbrowser.webauthn'

function startupDebug(event: string, detail: Record<string, unknown> = {}): void {
  const payload = {
    event,
    at: new Date().toISOString(),
    uptimeMs: Math.round(process.uptime() * 1000),
    pid: process.pid,
    appReady: app.isReady(),
    ...detail,
  }
  try {
    console.info('[browser-shell:startup]', JSON.stringify(payload))
  } catch {
    console.info('[browser-shell:startup]', event, detail)
  }
}

function isSolTouchIdWebAuthnEnabled(): boolean {
  return (
    import.meta.env.MAIN_VITE_ENABLE_TOUCH_ID_WEBAUTHN === '1' ||
    process.env.SOL_ENABLE_TOUCH_ID_WEBAUTHN === '1' ||
    process.env.CV_WEBAUTHN_PASSKEYS === '1'
  )
}

function configureSolWebAuthn(): void {
  if (process.platform !== 'darwin' || !app.isPackaged) return
  // Touch ID WebAuthn uses restricted macOS entitlements. Ordinary Developer ID
  // builds must not enter this path unless a matching provisioning profile is embedded.
  if (!isSolTouchIdWebAuthnEnabled()) return

  const appWithWebAuthn = app as typeof app & {
    configureWebAuthn?: (options: {
      touchID: {
        keychainAccessGroup: string
        promptReason?: string
      }
    }) => void
  }

  appWithWebAuthn.configureWebAuthn?.({
    touchID: {
      keychainAccessGroup: SOL_WEBAUTHN_KEYCHAIN_ACCESS_GROUP,
      promptReason: 'verify your identity on $1',
    },
  })
}

configureSolWebAuthn()
startupDebug('main:module-loaded', {
  isPackaged: app.isPackaged,
  platform: process.platform,
  argvCount: process.argv.length,
  hasRendererUrl: Boolean(process.env.ELECTRON_RENDERER_URL),
  hasCustomUserDataDir: Boolean(browserShellUserDataDir),
})

import type { OpenProfileWindowResult } from '@shared/profiles/contracts'
import { PROFILES_UPDATED_EVENT } from '@shared/profiles/channels'
import {
  DEBUG_LOG_RECORD_CHANNEL,
  type BrowserShellDebugLogPayload,
} from '@shared/debug-log/contracts'
import { profileAllowsExtensionAccess } from '@shared/profiles/extension-access'
import {
  TAB_SESSION_FLUSH_COMPLETE_CHANNEL,
  TAB_SESSION_FLUSH_REQUEST_EVENT,
  tabSessionSnapshotForProfileWindow,
  type BrowserShellProfileWindowSession,
  type BrowserShellTabSessionSnapshot,
} from '@shared/tabs/tab-session'
import type { BrowserShellRecentlyClosedWindowEntry } from '@shared/tabs/recently-closed'
import {
  OPEN_URL_IN_TAB_EVENT,
  type OpenUrlInTabRequest,
} from '@shared/tabs/open-url-in-tab'
import {
  PWA_CONFIRM_INSTALL_CHANNEL,
  PWA_CONFIRM_OPEN_APP_WINDOW_CHANNEL,
  PWA_GET_WINDOW_CONTEXT_CHANNEL,
  PWA_OPEN_APP_WINDOW_CHANNEL,
  type PwaConfirmInstallRequest,
  type PwaConfirmInstallResponse,
  type PwaConfirmOpenAppWindowRequest,
  type PwaConfirmOpenAppWindowResponse,
  type PwaOpenAppWindowRequest,
  type PwaOpenAppWindowResponse,
  type PwaWindowContext,
} from '@shared/pwa/contracts'
import { NEWTAB_URL } from '@shared/internal-pages/urls'
import {
  EXTENSION_CONFIRM_INSTALL_CHANNEL,
  EXTENSION_GET_BROWSER_DISPLAY_NAME_CHANNEL,
  type BrowserShellExtensionBrowserDisplayNameResponse,
  type BrowserShellExtensionInstallConfirmRequest,
  type BrowserShellExtensionInstallConfirmResponse,
} from '@shared/browser-extensions/install-contracts'
import {
  DEFAULT_BROWSER_GET_STATUS_CHANNEL,
  DEFAULT_BROWSER_SET_CHANNEL,
  type DefaultBrowserStatus,
  type SetDefaultBrowserResponse,
} from '@shared/default-browser/contracts'
import { installApplicationMenu } from '@main/lib/application-menu'
import {
  DEFAULT_BROWSER_SCHEMES,
  createDefaultBrowserStatus,
  selectDefaultBrowserRegistrationSchemes,
  type DefaultBrowserScheme,
  type DefaultBrowserProtocolStatus,
} from '@main/lib/default-browser'
import { setIsBrowserShellWindow } from '@main/lib/browser-shell-windows'
import {
  registerBrowserShortcuts,
  setChatPanelEscapeShortcutActive,
} from '@main/lib/browser-shortcuts'
import {
  WINDOW_CONTROLS_SET_CONTENTVIEW_HTML_FULLSCREEN_CHANNEL,
  WINDOW_CONTROLS_SET_TRAFFIC_LIGHTS_VISIBLE_CHANNEL,
  type BrowserShellContentViewHtmlFullscreenRequest,
} from '@shared/window-controls/contracts'
import {
  createDevelopmentDockIconPath,
} from '@main/lib/dev-dock-icon'
import { registerBookmarkHandlers } from '@main/features/bookmarks/bookmarks'
import { registerDownloadsHandlers } from '@main/features/downloads/downloads'
import { registerDownloadsForAllProfiles } from '@main/features/downloads/session'
import {
  closeDevNativeDownloadsPreview,
  isDevNativeDownloadsPreviewVisible,
  showDevNativeDownloadsPreview,
} from '@main/features/downloads/dev-native-downloads-preview'
import {
  registerContentBlockingHandlers,
} from '@main/features/content-blocking/content-blocking'
import { registerAuthDialogHandlers } from '@main/features/auth/auth-dialogs'
import { registerJavaScriptDialogHandlers } from '@main/features/dialogs/javascript-dialogs'
import { registerChatHistoryHandlers } from '@main/lib/chat/chat-history'
import { createChatImageAttachmentsFromPaths } from '@main/lib/chat/image-attachments'
import { registerChatTitleHandlers } from '@main/lib/chat/chat-title'
import { registerProjectGitHandlers } from '@main/lib/project-git/project-git-ipc'
import { closeAllProjectGitChangeWatches } from '@main/lib/project-git/project-git-change-service'
import { registerTerminalHandlers } from '@main/lib/terminal/terminal-ipc'
import { browserShellTerminalService } from '@main/lib/terminal/terminal-service'
import { registerWorktreeHandlers } from '@main/features/worktrees/worktree-ipc'
import { registerRecentWorkspaceHandlers } from '@main/features/workspaces/recent-workspaces-ipc'
import {
  applyReplayEnvAtStartup,
  getReplayController,
  installReplayRuntimeBindings,
  registerReplayIpc,
} from '@main/lib/replay'
import { registerSkillsHandlers } from '@main/lib/skills/skills-ipc'
import { installContentFetchIpcBridge } from '@main/lib/content-fetch/ipc-bridge'
import { setTelemetrySink } from '@main/lib/content-fetch/telemetry'
// Side-effect imports — registering extractors / integrations / PDF
// extractor with the content-fetch controller. Order doesn't matter:
// the controller resolves by URL match priority.
import '@main/lib/content-fetch/extractors/index'
import '@main/lib/content-fetch/integrations/index'
import '@main/lib/content-fetch/fetchers/index'
import '@main/lib/content-fetch/pdf/pdf-extractor'
import { installPDFJSBackend } from '@main/lib/content-fetch/pdf/pdfjs-backend'
import { installTesseractOCRBackend } from '@main/lib/content-fetch/pdf/tesseract-ocr-backend'
import { installContentFetchCachePersistence } from '@main/lib/content-fetch/cache-bootstrap'
import {
  emitAgentAuthChanged,
  onAgentAuthChanged,
  registerAgentAuthIpcHandlers,
} from '@main/lib/agent-auth/agent-auth-service'
import {
  handleWorkOSAuthCallbackUrl,
  isWorkOSAuthCallbackUrl,
  registerWorkOSAuthIpcHandlers,
  registerWorkOSAuthProtocol,
  shouldHandleWorkOSAuthOpenUrlCallback,
} from '@main/lib/workos-auth'
import {
  BROWSER_SHELL_CLIPBOARD_WRITE_TEXT_CHANNEL,
  BROWSER_SHELL_SAVE_TEXT_FILE_CHANNEL,
  CHAT_PERMISSION_REPLY_CHANNEL,
  CHAT_PICK_FILES_CHANNEL,
  CHAT_PICK_PROJECT_DIRECTORY_CHANNEL,
  CHAT_PREWARM_CHANNEL,
  CHAT_TURN_CANCEL_CHANNEL,
  CHAT_TURN_CONTINUE_CHANNEL,
  CHAT_TURN_HYDRATE_CHANNEL,
  CHAT_TURN_RESUME_CHANNEL,
  CHAT_TURN_START_CHANNEL,
  CHAT_TURN_STEER_CHANNEL,
  type BrowserShellPermissionReplyPayload,
  type BrowserShellSaveTextFileRequest,
  type BrowserShellSaveTextFileResponse,
  type BrowserShellPickProjectDirectoryResponse,
  type BrowserShellPickFilesResponse,
  type BrowserShellChatPrewarmRequest,
  type BrowserShellChatPrewarmResponse,
  type BrowserShellChatTurnCancelRequest,
  type BrowserShellChatTurnContinueRequest,
  type BrowserShellChatTurnContinueResponse,
  type BrowserShellChatTurnHydrateRequest,
  type BrowserShellChatTurnHydrateResponse,
  type BrowserShellChatTurnResumeRequest,
  type BrowserShellChatTurnResumeResponse,
  type BrowserShellChatTurnStartRequest,
  type BrowserShellChatTurnStartResponse,
  type BrowserShellChatTurnSteerRequest,
  type BrowserShellChatTurnSteerResponse,
} from '@shared/chat/contracts'
import { resolvePermissionReply } from '@main/lib/agent-runtime/permission-router'
import { chatTurnService } from '@main/lib/chat/chat-turn-service'
import { prewarmPi } from '@main/lib/pi/pi-runner'
import { registerDisplayMediaForAllProfiles } from '@main/features/profiles/session/display-media'
import { registerDevToolsHandlers } from '@main/features/devtools/devtools'
import { registerExtensionsHandlers, loadPersistedExtensionsForAllProfiles } from '@main/features/browser-extensions/extensions'
import {
  registerExtensionActionHandlers,
  type RefreshExtensionActionSessionListeners,
} from '@main/features/browser-extensions/extension-actions'
import { showExtensionInstallDialog } from '@main/features/browser-extensions/install-dialog'
import {
  createWindowForExtensionRequest,
  type ExtensionWindowCreateApi,
} from '@main/features/browser-extensions/window-create'
import { loadSolCoreExtensionForProfiles } from '@main/features/sol-core-surfaces/loader'
import { loadStartupExtensionsForProfiles } from '@main/features/browser-extensions/startup-extension-loader'
import {
  registerNewtabOverrideProfileRefreshHandlers,
  withProfileNewtabOverride,
} from '@main/features/browser-extensions/newtab-overrides'
import { waitForRestoredExtensionTabsReady } from '@main/features/browser-extensions/restored-extension-tabs'
import { registerFindInPageHandlers } from '@main/features/find-in-page/find-in-page'
import { registerNativeBrowserTabsHandlers } from '@main/features/native-browser/native-browser-tabs'
import { registerExternalProtocolDialogHandlers } from '@main/features/navigation/external-protocol-dialog'
import { registerNavigationHistoryMenuHandlers } from '@main/features/navigation/navigation-history-menu'
import { registerOmnibarOverlayHandlers } from '@main/features/navigation/omnibar-overlay'
import { registerProtocolHandlerPickerDialogHandlers } from '@main/features/navigation/protocol-handler-picker-dialog'
import { registerRepostFormDialogHandlers } from '@main/features/navigation/repost-form-dialog'
import { registerChooserHandlers } from '@main/features/permissions/choosers'
import { registerFileDialogHandlers } from '@main/features/permissions/file-dialogs'
import { registerPermissionsHandlers } from '@main/features/permissions/permissions'
import { registerPasswordSavePromptHandlers } from '@main/features/passwords/password-save-prompt'
import { configurePictureInPictureExperience } from '@main/lib/picture-in-picture'
import { registerPrintHandlers } from '@main/features/print/print'
import { registerPrintPreviewSurfaceHandlers } from '@main/features/print/print-preview-surface'
import {
  closePrivateBrowsingWindows,
  createPrivateBrowsingProfile,
  getPrivateBrowsingProfile,
  isPrivateBrowsingProfileId,
  registerPrivateBrowsingHandlers,
  registerPrivateBrowsingWindow,
  unregisterPrivateBrowsingWindow,
} from '@main/features/private-browsing/private-browsing'
import type { BrowserShellOpenPrivateWindowRequest, BrowserShellOpenPrivateWindowResponse } from '@shared/private-browsing/contracts'
import { registerSecurityInterstitialHandlers } from '@main/features/security/security-interstitials'
import { installTextContextMenu } from '@main/lib/text-context-menu'
import { registerSiteMenuHandlers } from '@main/features/site-menu/site-menu'
import { registerSidebarOverlayHandlers } from '@main/features/sidebar/sidebar-overlay'
import { registerSplitWithTabHandlers } from '@main/features/tabs/split-with-tab'
import { registerTabHoverCardHandlers } from '@main/features/tabs/tab-hover-card'
import { registerTabContextMenuHandlers } from '@main/features/tabs/tab-context-menu'
import { registerTabSearchHandlers } from '@main/features/tabs/tab-search'
import {
  recordRecentlyClosedWindow,
  registerRecentlyClosedTabHandlers,
} from '@main/features/tabs/recently-closed-store'
import { registerSavedTabGroupHandlers } from '@main/features/tabs/saved-tab-groups-store'
import {
  getTabSessionWindowId,
  readTabSessionSnapshot,
  readTabSessionWindows,
  registerTabSessionHandlers,
  removeTabSessionWindow,
} from '@main/features/tabs/tab-session-store'
import {
  consumeUpdateRestartRestoreIntent,
  writeUpdateRestartRestoreIntent,
} from '@main/features/tabs/update-restart-restore'
import { registerTooltipHandlers } from '@main/features/tooltip/tooltip'
import { registerTranslationHandlers } from '@main/features/translation/translation-offers'
import { registerBrowserHarnessFeature } from '@main/features/browser-harness/register-browser-harness-feature'
import { browserSessions } from '@main/features/browser-harness/session/index'
import { cleanupTabSwitcherSessionsForWindow, registerTabSwitcherHandlers } from '@main/features/tabs/tab-switcher'
import { cleanupTabTearOutState, queuePendingTabAdoption, registerTabTearOutHandlers } from '@main/features/tabs/tab-tearout'
import { registerWindowDragHandlers } from '@main/features/window/window-drag'
import { createBrowserWindow } from '@main/windows/create-browser-window'
import {
  applyTrafficLightPositionForLayout,
  setContentViewHtmlFullscreen,
  setTrafficLightVisibility,
} from '@main/windows/browser-window-options'
import { buildBrowserUserAgent } from '@main/lib/browser-user-agent'
import {
  configureProfileSettingsActions,
  openSettingsWindow,
  refreshSettingsWindow,
  shutdownSettingsRouter,
} from '@main/features/settings/settings-router'
import {
  getNativeSettingsPreferences,
  type NativeSettingsPreferences,
  updateNativeSettingsPreferences,
} from '@main/features/settings/settings-preferences-store'
import { getSettingsPreferencesPayload } from '@main/features/settings/settings-preferences-payload'
import {
  BROWSER_CHAT_ESCAPE_SHORTCUT_SET_CHANNEL,
  BROWSER_KEYBINDINGS_GET_SNAPSHOT_CHANNEL,
  BROWSER_KEYBINDINGS_GET_CONTENTVIEW_PRELOAD_PATH_CHANNEL,
  BROWSER_KEYBINDINGS_RESET_ALL_CHANNEL,
  BROWSER_KEYBINDINGS_RESET_SHORTCUT_CHANNEL,
  BROWSER_KEYBINDINGS_SET_CONFLICT_POLICY_CHANNEL,
  BROWSER_KEYBINDINGS_SET_SHORTCUT_CHANNEL,
  BROWSER_KEYBINDINGS_UPDATED_CHANNEL,
} from '@shared/shortcuts/contracts'
import {
  getBrowserKeybindingsSnapshot,
  onKeybindingsChanged,
  resetAllKeybindings,
  resetKeybinding,
  setKeybindingConflictPolicy,
  setKeybindingOverride,
} from '@main/lib/keybindings/keybindings-store'
import { ensureDefaultProfile } from '@main/features/profiles/bootstrap/ensure-default-profile'
import {
  createProfile,
  enableChromeInternalPagesForAllProfiles,
} from '@main/features/profiles/import/create-or-import-profile'
import { runChromeBrowserImportWizard } from '@main/features/profiles/import/browser-import-dialog'
import {
  runBrowserImportLaunch,
  type BrowserImportLaunchMode,
} from '@main/features/profiles/import/browser-import-launch'
import { closeBrowserImportSourceWindow } from '@main/features/profiles/import/browser-import-source-window'
import { registerProfileIpc } from '@main/features/profiles/ipc/register-profile-ipc'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'
import { registerInternalPagesForAllProfiles } from '@main/lib/internal-pages/register-internal-pages'
import {
  getBrowserShellDevUpdateButtonOverride,
  setBrowserShellUpdateChannel,
  setBrowserShellDevUpdateButtonOverride,
  showBrowserShellDevUpdateProgressWindowPreview,
  setupBrowserShellAutoUpdater,
} from '@main/lib/updates/update-controller'
import { initSentryMain } from '@main/lib/observability/sentry-runtime'
import { installFatalSignalGuardSentryReporter } from '@main/lib/observability/process-health-sentry-adapter'
import { syncSentryUser } from '@main/lib/observability/sentry-user'
import { createSentryContentFetchTelemetrySink } from '@main/lib/content-fetch/content-fetch-sentry-adapter'

const BROWSER_SHELL_APP_NAME = 'Sol'
app.setName(BROWSER_SHELL_APP_NAME)

type CreateManagedWindowOptions = {
  bounds?: Rectangle
  browserTabSessionWindow?: BrowserShellTabSessionSnapshot
  profileId?: string
  show?: boolean
  tabSessionWindowId?: string
  beforeLoad?: (window: BrowserWindow) => void
}

type ExtensionPermissionRequest = {
  extensionId?: string
  extensionName?: string
  permissions?: unknown
  origins?: unknown
  warnings?: unknown
  sourceUrl?: string
  tabId?: number
  windowId?: number
}

type ExtensionPermissionRequestApi = {
  setPermissionRequestHandler?: (
    handler: ((request: ExtensionPermissionRequest, callback: (allowed: boolean) => void) => void) | null,
  ) => void
}

type ExtensionIncognitoAccessEntry = {
  extensionId?: string
  enabled?: boolean
}

type IncognitoOptInExtensionApi = {
  getAllExtensions?: () => Array<{ id?: string; name?: string; path?: string }>
  getAllIncognitoAccess?: () => ExtensionIncognitoAccessEntry[]
  loadExtension?: (
    extensionPath: string,
    options?: { allowFileAccess?: boolean; allowTemporarySession?: boolean },
  ) => Promise<{ id?: string; name?: string } | undefined>
}

const profileRegistry = getProfileRegistry()
const profileWindowManager = getProfileWindowManager()
const pwaWindowContexts = new Map<number, Extract<PwaWindowContext, { mode: 'pwa' }>>()
let refreshExtensionActionSessionListeners: RefreshExtensionActionSessionListeners = () => {}
let refreshNewtabOverrideSessionListeners: () => void = () => {}
let appQuitRequested = false
let appQuitCleanupStarted = false
let appQuitCleanupCompleted = false
let updateRestartWindowCloseGuarded = false

const APP_QUIT_CLEANUP_TIMEOUT_MS = 2_500

initSentryMain()
// Flushes fatal-signal-listener registrations the guard blocked during
// startup (see the fatal-signal-guard-install import at the top of this
// file) and reports any blocked after this point.
installFatalSignalGuardSentryReporter()

// Browser-shell should present as a browser, not as an Electron embedder.
// Some sign-in risk systems reject the Electron product token after submit.
app.userAgentFallback = buildBrowserUserAgent(app.userAgentFallback)
configurePictureInPictureExperience()

function resolveProfileId(profileId?: string): string {
  const explicitProfileId = profileId && !isPrivateBrowsingProfileId(profileId)
    ? profileId
    : null
  const focusedProfileId = profileWindowManager.getFocusedWindowProfileId()
  const focusedNormalProfileId = focusedProfileId && !isPrivateBrowsingProfileId(focusedProfileId)
    ? focusedProfileId
    : null
  return explicitProfileId
    ?? focusedNormalProfileId
    ?? profileRegistry.getDefaultProfileId()
    ?? ensureDefaultProfile(profileRegistry).id
}

function profileIdShouldPersistBrowserState(profileId: string | null): boolean {
  return !profileId || !isPrivateBrowsingProfileId(profileId)
}

function resolveProfileForWindow(window: BrowserWindow | null): string {
  const profileId = window ? profileWindowManager.getWindowProfileId(window.id) : null
  return resolveProfileId(profileId ?? undefined)
}

function resolveBrowserShellProfileForWindow(
  window: BrowserWindow | null,
): OpenProfileWindowResult['profile'] | null {
  if (!window || window.isDestroyed()) return null
  const profileId = profileWindowManager.getWindowProfileId(window.id)
  return getPrivateBrowsingProfile(profileId) ?? (profileId ? profileRegistry.getProfile(profileId) : null)
}

function resolveDownloadScopeForWindow(window: BrowserWindow | null): string | null {
  return resolveBrowserShellProfileForWindow(window)?.partition ?? null
}

function extensionAccessAllowedForWindow(window: BrowserWindow | null): boolean {
  const profile = resolveBrowserShellProfileForWindow(window)
    ?? profileRegistry.getProfile(resolveProfileForWindow(window))
  return profileAllowsExtensionAccess(profile)
}

function readIncognitoOptInExtensionIds(profile: OpenProfileWindowResult['profile'] | null): string[] {
  if (!profile || isPrivateBrowsingProfileId(profile.id)) return []
  const extensions = (session.fromPartition(profile.partition).extensions ?? {}) as IncognitoOptInExtensionApi
  if (!extensions.getAllIncognitoAccess) return []
  try {
    return [...new Set(extensions.getAllIncognitoAccess()
      .filter((entry) => entry?.enabled === true && typeof entry.extensionId === 'string')
      .map((entry) => String(entry.extensionId || '').trim())
      .filter(Boolean))]
  } catch (error) {
    console.warn('[browser-shell:private-browsing] failed to read incognito extension access', {
      profileId: profile.id,
      error: error instanceof Error ? error.message : String(error),
    })
    return []
  }
}

async function loadIncognitoOptInExtensionsForPrivateProfile(
  sourceProfile: OpenProfileWindowResult['profile'] | null,
  privateProfile: OpenProfileWindowResult['profile'],
  allowedExtensionIds: string[],
): Promise<void> {
  if (!sourceProfile || allowedExtensionIds.length === 0) return

  const sourceExtensions = (session.fromPartition(sourceProfile.partition).extensions ?? {}) as IncognitoOptInExtensionApi
  const privateExtensions = (session.fromPartition(privateProfile.partition).extensions ?? {}) as IncognitoOptInExtensionApi
  if (!sourceExtensions.getAllExtensions || !privateExtensions.loadExtension) return

  const installed = new Map(sourceExtensions.getAllExtensions()
    .map((extension) => [String(extension.id || '').trim(), extension] as const)
    .filter(([extensionId, extension]) => Boolean(extensionId && extension?.path)))
  for (const extensionId of allowedExtensionIds) {
    const extension = installed.get(extensionId)
    const extensionPath = typeof extension?.path === 'string' ? extension.path : ''
    if (!extensionPath) continue
    try {
      await privateExtensions.loadExtension(extensionPath, {
        allowFileAccess: true,
        allowTemporarySession: true,
      })
      console.info('[browser-shell:private-browsing] loaded incognito extension opt-in', {
        sourceProfileId: sourceProfile.id,
        privateProfileId: privateProfile.id,
        extensionId,
      })
    } catch (error) {
      console.warn('[browser-shell:private-browsing] incognito extension opt-in failed', {
        sourceProfileId: sourceProfile.id,
        privateProfileId: privateProfile.id,
        extensionId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

function broadcastProfilesUpdated(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(PROFILES_UPDATED_EVENT)
  }
}

function refreshNewtabOverrideSessionRefreshListeners(): void {
  refreshNewtabOverrideSessionListeners()
  refreshNewtabOverrideSessionListeners = registerNewtabOverrideProfileRefreshHandlers({
    listProfiles: () => profileRegistry.listProfiles(),
    onChanged: () => {
      registerExtensionWindowCreateHandlers()
      broadcastProfilesUpdated()
    },
  })
}

function handleSettingsPreferenceSideEffects(updates: Partial<NativeSettingsPreferences>): void {
  if ('disableExtensionNewtabOverrides' in updates) {
    registerExtensionWindowCreateHandlers()
    broadcastProfilesUpdated()
  }
}

function broadcastKeybindingsUpdated(): void {
  const snapshot = getBrowserKeybindingsSnapshot()
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue
    window.webContents.send(BROWSER_KEYBINDINGS_UPDATED_CHANNEL, snapshot)
  }
}

function refreshApplicationMenu(): void {
  installApplicationMenu({
    createWindow: (profileId) => createAndRegisterManagedWindow({ profileId }),
    createPrivateWindow: () => {
      void openPrivateBrowsingWindow()
    },
    openSettings: (options) => {
      openSettingsWindow(options)
    },
    openProfileWindow: (profileId) => {
      openProfileWindow(profileId)
    },
    importFromAnotherBrowser: () => {
      void importFromAnotherBrowser({ mode: 'in-app' })
    },
    setDefaultBrowser: () => {
      setDefaultBrowser()
      refreshApplicationMenu()
    },
    isDefaultBrowser: () => getDefaultBrowserStatus().isDefault,
    listProfiles: () => profileRegistry.listProfiles(),
    getFocusedProfileId: () => profileWindowManager.getFocusedWindowProfileId(),
    dev: {
      showDevMenu: !app.isPackaged,
      forceUpdateButtonVisible: getBrowserShellDevUpdateButtonOverride(),
      setForceUpdateButtonVisible: (enabled) => {
        setBrowserShellDevUpdateButtonOverride(enabled)
        refreshApplicationMenu()
      },
      showUpdateProgressWindowPreview: () => {
        showBrowserShellDevUpdateProgressWindowPreview()
      },
      downloadsPreviewVisible: isDevNativeDownloadsPreviewVisible(),
      setDownloadsPreviewVisible: (enabled) => {
        if (enabled) {
          showDevNativeDownloadsPreview()
        } else {
          closeDevNativeDownloadsPreview()
        }
        refreshApplicationMenu()
      },
    },
  })
}

function createManagedWindow(options: CreateManagedWindowOptions = {}): BrowserWindow {
  const profileId = resolveProfileId(options.profileId)
  const profile = profileRegistry.getProfile(profileId)
  startupDebug('main:create-managed-window:start', {
    profileId,
    requestedProfileId: options.profileId ?? null,
    hasProfile: Boolean(profile),
    show: options.show ?? true,
    hasBounds: Boolean(options.bounds),
    hasBrowserTabSessionWindow: Boolean(options.browserTabSessionWindow),
    tabSessionWindowId: options.tabSessionWindowId ?? null,
  })
  return createBrowserWindow({
    bounds: options.bounds,
    browserTabSessionWindow: options.browserTabSessionWindow,
    partition: profile?.partition,
    profileId,
    show: options.show,
    tabSessionWindowId: options.tabSessionWindowId,
    beforeLoad: options.beforeLoad,
    onClosed: (windowId, details) => {
      const closedProfileId = profileWindowManager.getWindowProfileId(windowId) ?? profileId
      if (!appQuitRequested && !updateRestartWindowCloseGuarded && details.tabSessionWindowId) {
        const closedWindow = removeTabSessionWindow(closedProfileId, details.tabSessionWindowId)
        if (closedWindow) {
          recordRecentlyClosedWindow(closedProfileId, { window: closedWindow })
        }
      }
      cleanupTabTearOutState(windowId)
      cleanupTabSwitcherSessionsForWindow(windowId)
      profileWindowManager.unregisterWindow(windowId)
      refreshApplicationMenu()
    },
  })
}

function createAndRegisterManagedWindow(options: CreateManagedWindowOptions = {}): BrowserWindow {
  const profileId = resolveProfileId(options.profileId)
  let registered = false
  startupDebug('main:create-and-register-window:start', {
    profileId,
    requestedProfileId: options.profileId ?? null,
    show: options.show ?? true,
    hasBrowserTabSessionWindow: Boolean(options.browserTabSessionWindow),
    tabSessionWindowId: options.tabSessionWindowId ?? null,
  })
  const window = createManagedWindow({
    ...options,
    profileId,
    beforeLoad: (createdWindow) => {
      options.beforeLoad?.(createdWindow)
      profileWindowManager.registerWindow(profileId, createdWindow)
      profileRegistry.markOpened(profileId)
      registered = true
      startupDebug('main:create-and-register-window:registered-before-load', {
        profileId,
        windowId: createdWindow.id,
      })
    },
  })
  if (!registered) {
    profileWindowManager.registerWindow(profileId, window)
    profileRegistry.markOpened(profileId)
    startupDebug('main:create-and-register-window:registered-after-create', {
      profileId,
      windowId: window.id,
    })
  }
  refreshApplicationMenu()
  startupDebug('main:create-and-register-window:end', {
    profileId,
    windowId: window.id,
    registered,
    isVisible: window.isVisible(),
    currentUrl: window.webContents.getURL(),
  })
  return window
}

function registerExtensionWindowCreateHandlers(): void {
  for (const profile of profileRegistry.listProfiles()) {
    const extensions = session.fromPartition(profile.partition).extensions as ExtensionWindowCreateApi | undefined
    if (!profileAllowsExtensionAccess(profile)) {
      extensions?.setWindowCreateHandler?.(null)
      continue
    }
    const decoratedProfile = withProfileNewtabOverride(profile)
    const defaultUrl = decoratedProfile?.newtabOverride?.url ?? NEWTAB_URL
    extensions?.setWindowCreateHandler?.((request) => createWindowForExtensionRequest(profile.id, request ?? {}, {
      createWindow: createAndRegisterManagedWindow,
      defaultUrl,
      getWindowsForProfile: (profileId) => profileWindowManager.getWindowsForProfile(profileId),
      queuePendingAdoption: (window, pending) => {
        queuePendingTabAdoption(window as BrowserWindow, pending)
      },
    }))
  }
}

function stringArrayFromUnknown(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((entry) => String(entry || '').trim()).filter(Boolean)
    : []
}

function findExtensionPermissionRequestWindow(profileId: string, request: ExtensionPermissionRequest): BrowserWindow | null {
  const requestWindowId = Number(request.windowId)
  if (Number.isFinite(requestWindowId) && requestWindowId > 0) {
    const requestWindow = BrowserWindow.fromId(requestWindowId)
    if (
      requestWindow &&
      !requestWindow.isDestroyed() &&
      profileWindowManager.getWindowProfileId(requestWindow.id) === profileId
    ) {
      return requestWindow
    }
  }

  const focusedWindow = BrowserWindow.getFocusedWindow()
  if (
    focusedWindow &&
    !focusedWindow.isDestroyed() &&
    profileWindowManager.getWindowProfileId(focusedWindow.id) === profileId
  ) {
    return focusedWindow
  }

  return profileWindowManager.getWindowForProfile(profileId) ?? null
}

async function confirmExtensionPermissionRequest(
  sourceWindow: BrowserWindow | null,
  request: ExtensionPermissionRequest,
): Promise<boolean> {
  const autoConfirm = process.env.BROWSER_SHELL_AUTO_CONFIRM_EXTENSION_PERMISSION?.trim()
  if (autoConfirm === '1') return true
  if (autoConfirm === '0') return false

  const extensionName = String(request.extensionName || '').trim() || 'This extension'
  const appName = getBrowserDisplayName()
  const warnings = stringArrayFromUnknown(request.warnings)
  const permissions = stringArrayFromUnknown(request.permissions)
  const origins = stringArrayFromUnknown(request.origins)
  const requestedItems = [
    ...warnings,
    ...permissions.map((permission) => `Use ${permission}`),
    ...origins.map((origin) => `Read and change site data for ${origin}`),
  ].filter(Boolean)
  const detail = requestedItems.length > 0
    ? `${extensionName} wants to:\n${requestedItems.map((item) => `- ${item}`).join('\n')}`
    : `${extensionName} is requesting additional access.`

  const result = await dialog.showMessageBox(sourceWindow ?? undefined, {
    type: 'question',
    message: `Allow "${extensionName}" in ${appName}?`,
    detail,
    buttons: ['Allow', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  })
  return result.response === 0
}

function registerExtensionPermissionRequestHandlers(): void {
  for (const profile of profileRegistry.listProfiles()) {
    const extensions = session.fromPartition(profile.partition).extensions as ExtensionPermissionRequestApi | undefined
    if (!profileAllowsExtensionAccess(profile)) {
      extensions?.setPermissionRequestHandler?.(null)
      continue
    }
    extensions?.setPermissionRequestHandler?.((request, callback) => {
      const normalizedRequest = request ?? {}
      const sourceWindow = findExtensionPermissionRequestWindow(profile.id, normalizedRequest)
      confirmExtensionPermissionRequest(sourceWindow, normalizedRequest)
        .then((allowed) => callback(allowed === true))
        .catch(() => callback(false))
    })
  }
}

function getWindowContext(window: BrowserWindow | null): PwaWindowContext {
  if (!window || window.isDestroyed()) return { mode: 'browser' }
  return pwaWindowContexts.get(window.id) ?? { mode: 'browser' }
}

function openProfileWindow(profileId: string): OpenProfileWindowResult {
  const profile = profileRegistry.getProfile(profileId)
  if (!profile) {
    throw new Error(`Unknown profile: ${profileId}`)
  }

  const { window, created } = profileWindowManager.focusOrCreateProfileWindow(profileId, (nextProfileId) =>
    createAndRegisterManagedWindow({ profileId: nextProfileId }),
  )
  const openedProfile = profileRegistry.markOpened(profileId) ?? profile
  refreshApplicationMenu()
  return {
    windowId: window.id,
    created,
    profile: openedProfile,
  }
}

function sendOpenUrlInTab(window: BrowserWindow, request: OpenUrlInTabRequest): void {
  if (window.isDestroyed()) return
  if (window.webContents.isLoading()) {
    window.webContents.once('did-finish-load', () => {
      if (window.isDestroyed()) return
      window.webContents.send(OPEN_URL_IN_TAB_EVENT, request)
    })
    return
  }
  window.webContents.send(OPEN_URL_IN_TAB_EVENT, request)
}

function openUrlInProfile(profileId: string, url: string): void {
  const result = openProfileWindow(profileId)
  const window = BrowserWindow.fromId(result.windowId)
  if (!window) return
  sendOpenUrlInTab(window, { url })
}

async function openPrivateBrowsingWindow(
  request: BrowserShellOpenPrivateWindowRequest = {},
): Promise<BrowserShellOpenPrivateWindowResponse> {
  try {
    const sourceProfileId = resolveProfileId()
    const sourceProfile = profileRegistry.getProfile(sourceProfileId)
    const privateAllowedExtensionIds = readIncognitoOptInExtensionIds(sourceProfile)
    const profile = createPrivateBrowsingProfile({ privateAllowedExtensionIds })
    await loadIncognitoOptInExtensionsForPrivateProfile(
      sourceProfile,
      profile,
      privateAllowedExtensionIds,
    )
    let registered = false
    const window = createBrowserWindow({
      partition: profile.partition,
      profileId: profile.id,
      show: request.show !== false,
      beforeLoad: (createdWindow) => {
        profileWindowManager.registerWindow(profile.id, createdWindow)
        registerPrivateBrowsingWindow(createdWindow, profile)
        registered = true
      },
      onClosed: (windowId) => {
        unregisterPrivateBrowsingWindow(windowId)
        cleanupTabTearOutState(windowId)
        cleanupTabSwitcherSessionsForWindow(windowId)
        profileWindowManager.unregisterWindow(windowId)
        refreshApplicationMenu()
      },
    })
    if (!registered) {
      profileWindowManager.registerWindow(profile.id, window)
      registerPrivateBrowsingWindow(window, profile)
    }
    const targetUrl = typeof request.url === 'string' && request.url.trim()
      ? request.url.trim()
      : ''
    if (targetUrl) {
      sendOpenUrlInTab(window, { url: targetUrl })
    }
    refreshApplicationMenu()
    return {
      opened: true,
      windowId: window.id,
      profile,
    }
  } catch (error) {
    return {
      opened: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

function openPwaAppWindow(request: PwaOpenAppWindowRequest): PwaOpenAppWindowResponse {
  const url = String(request?.url || '').trim()
  if (!url) return { opened: false }
  const profileId = resolveProfileId(request.profileId)
  const window = createAndRegisterManagedWindow({
    profileId,
    beforeLoad: (createdWindow) => {
      pwaWindowContexts.set(createdWindow.id, {
        appId: String(request.appId || ''),
        backgroundColor: request.backgroundColor,
        manifestId: request.manifestId,
        mode: 'pwa',
        name: request.name,
        scope: request.scope,
        themeColor: request.themeColor,
        url,
      })
      createdWindow.once('closed', () => {
        pwaWindowContexts.delete(createdWindow.id)
      })
    },
  })
  sendOpenUrlInTab(window, { url })
  return { opened: true, windowId: window.id }
}

async function waitForRestoredBrowserWindowExtensions(
  profileId: string,
  restoredWindows: BrowserShellProfileWindowSession[],
): Promise<void> {
  const profile = profileRegistry.getProfile(profileId)
  if (profile?.partition) {
    try {
      const waitResult = await waitForRestoredExtensionTabsReady(
        session.fromPartition(profile.partition),
        restoredWindows,
      )
      if (waitResult.extensionIds.length > 0) {
        const logPayload = {
          profileId,
          partition: profile.partition,
          extensionIds: waitResult.extensionIds,
          loadedExtensionIds: waitResult.loadedExtensionIds,
          missingExtensionIds: waitResult.missingExtensionIds,
          ready: waitResult.ready,
          timedOut: waitResult.timedOut,
          waitedMs: waitResult.waitedMs,
          ...(waitResult.error ? { error: waitResult.error } : {}),
        }
        if (waitResult.ready) {
          console.info('[browser-shell:extensions] restored extension tabs ready before native restore', logPayload)
        } else {
          console.warn('[browser-shell:extensions] restored extension tabs not ready before native restore', logPayload)
        }
      }
    } catch (error) {
      console.warn('[browser-shell:extensions] restored extension tab readiness check failed', {
        profileId,
        partition: profile.partition,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

async function restoreProfileBrowserWindows(
  profileId: string,
  restoredWindows: BrowserShellProfileWindowSession[],
): Promise<number> {
  startupDebug('main:restore-profile-windows:start', {
    profileId,
    restoredWindowCount: restoredWindows.length,
    restoredWindowIds: restoredWindows.map((window) => window.id),
  })
  await waitForRestoredBrowserWindowExtensions(profileId, restoredWindows)
  for (const [index, restoredWindow] of restoredWindows.entries()) {
    startupDebug('main:restore-profile-windows:create-window', {
      profileId,
      index,
      restoredWindowId: restoredWindow.id,
      tabCount: restoredWindow.tabs.length,
      activeTabIndex: restoredWindow.activeTabIndex,
      hasWindowState: Boolean(restoredWindow.window),
    })
    createAndRegisterManagedWindow({
      browserTabSessionWindow: {
        version: 1,
        tabs: restoredWindow.tabs,
        groups: restoredWindow.groups,
        activeTabIndex: restoredWindow.activeTabIndex,
        ...(restoredWindow.window ? { window: restoredWindow.window } : {}),
      },
      profileId,
      tabSessionWindowId: restoredWindow.id,
    })
  }
  startupDebug('main:restore-profile-windows:end', {
    profileId,
    restoredWindowCount: restoredWindows.length,
  })
  return restoredWindows.length
}

async function restoreUpdateRestartBrowserWindows(): Promise<boolean> {
  startupDebug('main:restore-update-restart:start')
  const intent = consumeUpdateRestartRestoreIntent()
  if (!intent) {
    startupDebug('main:restore-update-restart:no-intent')
    return false
  }

  let restoredCount = 0
  const windowsByProfileId = new Map<string, BrowserShellProfileWindowSession[]>()
  startupDebug('main:restore-update-restart:intent', {
    windowIntentCount: intent.windows.length,
    createdAt: intent.createdAt,
  })
  for (const windowIntent of intent.windows) {
    if (!profileIdShouldPersistBrowserState(windowIntent.profileId)) continue
    if (!profileRegistry.getProfile(windowIntent.profileId)) continue
    const restoredWindow: BrowserShellProfileWindowSession = {
      id: windowIntent.tabSessionWindowId,
      updatedAt: intent.createdAt,
      tabs: windowIntent.snapshot.tabs,
      groups: windowIntent.snapshot.groups,
      activeTabIndex: windowIntent.snapshot.activeTabIndex,
      ...(windowIntent.snapshot.window ? { window: windowIntent.snapshot.window } : {}),
    }
    windowsByProfileId.set(windowIntent.profileId, [
      ...(windowsByProfileId.get(windowIntent.profileId) ?? []),
      restoredWindow,
    ])
  }

  for (const [profileId, restoredWindows] of windowsByProfileId) {
    restoredCount += await restoreProfileBrowserWindows(profileId, restoredWindows)
  }
  startupDebug('main:restore-update-restart:end', {
    restoredCount,
    profileCount: windowsByProfileId.size,
  })
  return restoredCount > 0
}

async function restoreInitialBrowserWindows(): Promise<void> {
  startupDebug('main:restore-initial-windows:start')
  if (await restoreUpdateRestartBrowserWindows()) {
    startupDebug('main:restore-initial-windows:used-update-restart')
    return
  }

  const profileId = resolveProfileId()
  const restoredWindows = readTabSessionWindows(profileId)
  startupDebug('main:restore-initial-windows:profile-state', {
    profileId,
    restoredWindowCount: restoredWindows.length,
    restoredWindowIds: restoredWindows.map((window) => window.id),
  })
  if (restoredWindows.length === 0) {
    startupDebug('main:restore-initial-windows:create-default-window', {
      profileId,
    })
    createAndRegisterManagedWindow({ profileId })
    startupDebug('main:restore-initial-windows:end-default-window', {
      profileId,
    })
    return
  }

  await restoreProfileBrowserWindows(profileId, restoredWindows)
  startupDebug('main:restore-initial-windows:end-restored-windows', {
    profileId,
    restoredWindowCount: restoredWindows.length,
  })
}

async function flushTabSessionForWindow(window: BrowserWindow): Promise<boolean> {
  if (window.isDestroyed() || window.webContents.isDestroyed()) return false
  const requestId = `update-restart-${window.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`

  return new Promise((resolve) => {
    let settled = false
    const finish = (ok: boolean): void => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      ipcMain.removeListener(TAB_SESSION_FLUSH_COMPLETE_CHANNEL, onFlushComplete)
      resolve(ok)
    }
    const onFlushComplete = (event: IpcMainEvent, payload: unknown): void => {
      if (event.sender !== window.webContents) return
      if (!payload || typeof payload !== 'object') return
      const record = payload as { requestId?: unknown; ok?: unknown }
      if (record.requestId !== requestId) return
      finish(record.ok === true)
    }
    const timeout = setTimeout(() => finish(false), 1_000)
    ipcMain.on(TAB_SESSION_FLUSH_COMPLETE_CHANNEL, onFlushComplete)
    try {
      window.webContents.send(TAB_SESSION_FLUSH_REQUEST_EVENT, requestId)
    } catch {
      finish(false)
    }
  })
}

async function prepareUpdateRestartBrowserRestore(): Promise<void> {
  const windows = BrowserWindow.getAllWindows()
    .filter((window) => !window.isDestroyed())
    .map((window) => ({
      window,
      profileId: profileWindowManager.getWindowProfileId(window.id),
    }))
    .filter((entry): entry is { window: BrowserWindow; profileId: string } =>
      Boolean(entry.profileId && profileIdShouldPersistBrowserState(entry.profileId)))

  if (windows.length === 0) return

  await Promise.all(windows.map(({ window }) => flushTabSessionForWindow(window)))

  const restoreWindows = windows
    .map(({ window, profileId }) => {
      const tabSessionWindowId = getTabSessionWindowId(window.id)
      if (!tabSessionWindowId) return null
      const snapshot = readTabSessionSnapshot(profileId, tabSessionWindowId)
      if (!snapshot) return null
      return { profileId, tabSessionWindowId, snapshot }
    })
    .filter((entry): entry is {
      profileId: string
      tabSessionWindowId: string
      snapshot: BrowserShellTabSessionSnapshot
    } => Boolean(entry))

  writeUpdateRestartRestoreIntent(restoreWindows)
}

function armUpdateRestartWindowCloseGuard(): () => void {
  updateRestartWindowCloseGuarded = true
  return () => {
    updateRestartWindowCloseGuarded = false
  }
}

function restoreRecentlyClosedWindowEntry(
  profileId: string | null,
  entry: BrowserShellRecentlyClosedWindowEntry,
): { windowId: number } | null {
  const snapshot = tabSessionSnapshotForProfileWindow({
    version: 1,
    windows: [entry.window],
    lastActiveWindowId: entry.window.id,
  }, entry.window.id)
  if (!snapshot) return null

  const window = createAndRegisterManagedWindow({
    browserTabSessionWindow: snapshot,
    profileId: profileId ?? undefined,
    tabSessionWindowId: entry.window.id,
  })
  return { windowId: window.id }
}

async function confirmOpenPwaAppWindow(
  sourceWindow: BrowserWindow | null,
  request: PwaConfirmOpenAppWindowRequest,
): Promise<PwaConfirmOpenAppWindowResponse> {
  const appName = String(request?.name || '').trim() || 'this app'
  const result = await dialog.showMessageBox(sourceWindow ?? undefined, {
    type: 'question',
    message: `Open ${appName} in its app window?`,
    detail: 'You can keep this link in the current tab or open the installed app in a separate app window.',
    buttons: ['Open App Window', 'Stay in Tab'],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  })
  return { openIn: result.response === 0 ? 'pwa' : 'tab' }
}

async function confirmInstallPwa(
  sourceWindow: BrowserWindow | null,
  request: PwaConfirmInstallRequest,
): Promise<PwaConfirmInstallResponse> {
  const appName = String(request?.name || '').trim() || 'this app'
  const serviceWorkerDetail = (() => {
    if (!request?.serviceWorker) return 'Service worker status is unknown.'
    if (request.serviceWorker.fetchHandler) {
      return 'This app has a service worker with a fetch handler.'
    }
    if (request.serviceWorker.registered) {
      return 'This app has a service worker, but no fetch handler was detected.'
    }
    return 'No service worker was detected for this app.'
  })()
  const result = await dialog.showMessageBox(sourceWindow ?? undefined, {
    type: 'question',
    message: `Install ${appName}?`,
    detail: `The app will be saved to this browser profile and can open in a separate app window.\n\n${serviceWorkerDetail}`,
    buttons: ['Install', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    checkboxLabel: 'Open in app window after installing',
    checkboxChecked: true,
    noLink: true,
  })
  return {
    install: result.response === 0,
    openAfterInstall: result.checkboxChecked === true,
  }
}

function getBrowserDisplayName(): string {
  const configuredName = String(process.env.BROWSER_SHELL_BROWSER_NAME || '').trim()
  if (configuredName && configuredName !== 'Dia') return configuredName

  const appName = String(app.getName() || app.name || '').trim()
  if (appName === BROWSER_SHELL_APP_NAME) return appName
  if (appName && appName !== 'Electron' && appName !== 'browser-shell' && appName !== 'solbrowser' && appName !== 'Dia') {
    return appName
  }
  return BROWSER_SHELL_APP_NAME
}

async function confirmInstallExtension(
  sourceWindow: BrowserWindow | null,
  request: BrowserShellExtensionInstallConfirmRequest,
): Promise<BrowserShellExtensionInstallConfirmResponse> {
  const autoConfirm = process.env.BROWSER_SHELL_AUTO_CONFIRM_EXTENSION_INSTALL?.trim()
  if (autoConfirm === '1') return { install: true }
  if (autoConfirm === '0') return { install: false }

  const appName = getBrowserDisplayName()
  return showExtensionInstallDialog(sourceWindow, request, appName)
}

async function importFromAnotherBrowser(options: { mode: BrowserImportLaunchMode }): Promise<void> {
  const focusedWindow = BrowserWindow.getFocusedWindow()
  try {
    await runBrowserImportLaunch(options, {
      runBrowserImportWizard: runChromeBrowserImportWizard,
      setDefaultProfile: (profileId) => {
        profileRegistry.setDefaultProfile(profileId)
      },
      openProfileWindow,
      closeSourceWindow: ({ importedWindowId }) => {
        closeBrowserImportSourceWindow({
          sourceWindow: focusedWindow,
          importedWindowId,
          getWindowProfileId: (windowId) => profileWindowManager.getWindowProfileId(windowId),
        })
      },
      refreshApplicationMenu,
      refreshSettingsWindow,
    })
  } catch (error) {
    await dialog.showMessageBox(focusedWindow ?? undefined, {
      type: 'warning',
      message: 'Unable to import from another browser',
      detail: error instanceof Error ? error.message : 'Please try again.',
    })
  }
}

async function createProfileFromPrompt(name: string): Promise<string> {
  const profile = createProfile({
    name,
  })
  openProfileWindow(profile.id)
  refreshApplicationMenu()
  refreshSettingsWindow({ profileId: profile.id, section: 'profiles' })
  broadcastProfilesUpdated()
  return profile.id
}

async function renameProfileFromSettings(profileId: string, name: string): Promise<string> {
  const profile = profileRegistry.renameProfile(profileId, name)
  if (!profile) {
    throw new Error('Unable to rename profile.')
  }

  refreshApplicationMenu()
  refreshSettingsWindow({ profileId: profile.id, section: 'profiles' })
  broadcastProfilesUpdated()
  return profile.id
}

async function setDefaultProfileFromSettings(profileId: string): Promise<string> {
  const profile = profileRegistry.setDefaultProfile(profileId)
  if (!profile) {
    throw new Error('Unable to make this the default profile.')
  }

  refreshApplicationMenu()
  refreshSettingsWindow({ profileId: profile.id, section: 'profiles' })
  broadcastProfilesUpdated()
  return profile.id
}

async function setProfileColorFromSettings(profileId: string, color: string): Promise<string> {
  const profile = profileRegistry.setProfileColor(profileId, color)
  if (!profile) {
    throw new Error('Unable to update profile color.')
  }

  refreshSettingsWindow({ profileId: profile.id, section: 'profiles' })
  broadcastProfilesUpdated()
  return profile.id
}

async function deleteProfileFromSettings(profileId: string): Promise<string | null> {
  const profiles = profileRegistry.listProfiles()
  if (profiles.length <= 1) {
    throw new Error('At least one profile must remain.')
  }

  const existing = profileRegistry.getProfile(profileId)
  if (!existing) {
    throw new Error('Unable to find that profile.')
  }

  const fallbackProfileId = profiles.find((profile) => profile.id !== profileId)?.id
    ?? profileRegistry.getDefaultProfileId()
  if (!fallbackProfileId) {
    throw new Error('Unable to choose a remaining profile.')
  }

  const deletedWindow = profileWindowManager.getWindowForProfile(profileId)
  const shouldFocusFallback = deletedWindow?.isFocused()
    || !profiles.some((profile) => profile.id !== profileId && profileWindowManager.getWindowForProfile(profile.id))

  const removed = profileRegistry.removeProfile(profileId)
  if (!removed) {
    throw new Error('Unable to delete that profile.')
  }

  if (shouldFocusFallback) {
    openProfileWindow(fallbackProfileId)
  }

  deletedWindow?.close()
  refreshApplicationMenu()
  refreshSettingsWindow({ profileId: fallbackProfileId, section: 'profiles' })
  broadcastProfilesUpdated()
  return fallbackProfileId
}

function splitSettingsPreferenceUpdates(
  updates: unknown,
): {
  plainPreferences: Partial<NativeSettingsPreferences>
  updateChannel?: string
} {
  if (!updates || typeof updates !== 'object') {
    return { plainPreferences: {} }
  }

  const { updateChannel, ...plainPreferences } = updates as Partial<NativeSettingsPreferences>
  return {
    plainPreferences,
    updateChannel: typeof updateChannel === 'string' ? updateChannel : undefined,
  }
}

async function applySettingsPreferenceUpdates(updates: unknown): Promise<NativeSettingsPreferences> {
  const { plainPreferences, updateChannel } = splitSettingsPreferenceUpdates(updates)

  if (Object.keys(plainPreferences).length > 0) {
    updateNativeSettingsPreferences(plainPreferences)
    if ('themePreference' in plainPreferences) {
      nativeTheme.themeSource = getNativeSettingsPreferences().themePreference
    }
    handleSettingsPreferenceSideEffects(plainPreferences)
  }
  if (updateChannel) {
    await setBrowserShellUpdateChannel(updateChannel, { showNativePrompt: false })
  }

  return getNativeSettingsPreferences()
}

function registerSettingsHandlers(): void {
  ipcMain.handle('browser-shell:settings:open', (_event, options) => {
    return openSettingsWindow(options)
  })

  ipcMain.handle('browser-shell:settings:get-preferences', () => {
    return getSettingsPreferencesPayload()
  })

  ipcMain.handle('browser-shell:settings:update-preferences', async (_event, updates) => {
    const result = await applySettingsPreferenceUpdates(updates)
    const payload = getSettingsPreferencesPayload()
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send('settings-preferences-updated', payload)
        // The macOS traffic-light position is owned by AppKit, so we
        // can't move it from the renderer. Push the new layout's
        // origin into every live window here so toggling Settings →
        // Tabs → Sidebar reflows the lights immediately, in lockstep
        // with the renderer's chrome change.
        applyTrafficLightPositionForLayout(window, result.tabLayout)
      }
    }
    return payload
  })

  ipcMain.handle(BROWSER_KEYBINDINGS_GET_SNAPSHOT_CHANNEL, () => {
    return getBrowserKeybindingsSnapshot()
  })

  ipcMain.handle(BROWSER_KEYBINDINGS_SET_SHORTCUT_CHANNEL, (_event, request) => {
    const commandId = typeof request?.commandId === 'string' ? request.commandId : ''
    const accelerator = request?.accelerator === null
      ? null
      : typeof request?.accelerator === 'string'
        ? request.accelerator
        : undefined
    if (accelerator === undefined) {
      throw new Error('Missing keybinding accelerator.')
    }
    return setKeybindingOverride(commandId, accelerator)
  })

  ipcMain.handle(BROWSER_KEYBINDINGS_RESET_SHORTCUT_CHANNEL, (_event, commandId) => {
    return resetKeybinding(commandId)
  })

  ipcMain.handle(BROWSER_KEYBINDINGS_RESET_ALL_CHANNEL, () => {
    return resetAllKeybindings()
  })

  ipcMain.handle(BROWSER_KEYBINDINGS_SET_CONFLICT_POLICY_CHANNEL, (_event, request) => {
    const commandId = typeof request?.commandId === 'string' ? request.commandId : ''
    return setKeybindingConflictPolicy(commandId, request?.policy)
  })

  ipcMain.on(BROWSER_KEYBINDINGS_GET_CONTENTVIEW_PRELOAD_PATH_CHANNEL, (event) => {
    event.returnValue = join(__dirname, '../preload/contentview-keybindings.js')
  })

  ipcMain.on(BROWSER_CHAT_ESCAPE_SHORTCUT_SET_CHANNEL, (_event, active) => {
    setChatPanelEscapeShortcutActive(active === true)
  })

  onKeybindingsChanged(() => {
    refreshApplicationMenu()
    refreshSettingsWindow({
      profileId: profileWindowManager.getFocusedWindowProfileId() ?? undefined,
    })
    broadcastKeybindingsUpdated()
  })
}

const DEFAULT_BROWSER_DEBUG_PORT = Number(process.env.SOL_DEFAULT_BROWSER_DEBUG_PORT || 0)
const BROWSER_SHELL_DEBUG_LOG_PORT = Number(process.env.SOL_DEBUG_LOG_PORT || 0)

let defaultBrowserDebugServer: Server | null = null
const pendingDefaultBrowserUrls: string[] = []
const MAX_PENDING_DEFAULT_BROWSER_URLS = 32
let defaultBrowserSetRequestId = 0
let defaultBrowserUrlRoutingReady = false
let workOSAuthRoutingReady = false
const pendingWorkOSAuthCallbackUrls: string[] = []
let browserShellDebugLogServer: Server | null = null
const defaultBrowserDebugEvents: Array<{
  timestamp: string
  event: string
  detail: Record<string, unknown>
}> = []
const browserShellDebugLogEvents: Array<{
  timestamp: string
  payload: BrowserShellDebugLogPayload
}> = []

function recordDefaultBrowserDebugEvent(event: string, detail: Record<string, unknown>): void {
  const entry = {
    timestamp: new Date().toISOString(),
    event,
    detail,
  }
  defaultBrowserDebugEvents.push(entry)
  if (defaultBrowserDebugEvents.length > 80) defaultBrowserDebugEvents.shift()
  console.info('[browser-shell:default-browser]', event, detail)
}

function describeDefaultBrowserRuntime(): Record<string, unknown> {
  return {
    platform: process.platform,
    isPackaged: app.isPackaged,
    appName: app.getName(),
    appPath: app.getAppPath(),
    exePath: app.getPath('exe'),
    processExecPath: process.execPath,
  }
}

function recordChatSendDebugEvent(event: string, detail: Record<string, unknown> = {}): void {
  console.info('[browser-shell:chat-send-debug]', event, detail)
}

function summarizeChatTurnStartRequest(request: BrowserShellChatTurnStartRequest): Record<string, unknown> {
  const messages = request.request.messages ?? []
  const lastMessage = messages[messages.length - 1]
  const lastTextLength = (lastMessage?.parts ?? []).reduce((total, part) => {
    if (!part || typeof part !== 'object') return total
    const typed = part as { type?: unknown; text?: unknown }
    return total + (typed.type === 'text' && typeof typed.text === 'string' ? typed.text.length : 0)
  }, 0)
  return {
    requestId: request.requestId,
    conversationId: request.conversationId,
    sessionId: request.sessionId,
    scopeId: request.context.identity.scopeId,
    cwdPath: request.context.identity.cwdPath ?? null,
    projectPath: request.context.identity.projectPath ?? null,
    provider: request.context.runtime.provider,
    model: request.context.runtime.model,
    intelligenceLevel: request.context.runtime.intelligenceLevel,
    speed: request.context.runtime.speed,
    agentExecutionMode: request.context.runtime.agentExecutionMode,
    messageCount: messages.length,
    lastRole: lastMessage?.role ?? null,
    lastTextLength,
  }
}

function readDefaultBrowserProtocolStatus(): DefaultBrowserProtocolStatus {
  return Object.fromEntries(
    DEFAULT_BROWSER_SCHEMES.map((scheme) => [scheme, app.isDefaultProtocolClient(scheme)]),
  ) as DefaultBrowserProtocolStatus
}

function getDefaultBrowserStatus(): DefaultBrowserStatus {
  const protocols = readDefaultBrowserProtocolStatus()
  const status = createDefaultBrowserStatus(protocols)
  recordDefaultBrowserDebugEvent('status', {
    ...status,
    protocols,
    appName: app.getName(),
  })
  return status
}

function isDefaultBrowserNavigationUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return DEFAULT_BROWSER_SCHEMES.includes(url.protocol.replace(':', '') as (typeof DEFAULT_BROWSER_SCHEMES)[number])
  } catch {
    return false
  }
}

function describeDefaultBrowserNavigationUrl(value: string): Record<string, unknown> {
  try {
    const url = new URL(value)
    return {
      origin: url.origin,
      pathname: url.pathname,
      queryKeys: Array.from(new Set(url.searchParams.keys())).sort(),
      urlLength: value.length,
    }
  } catch {
    return {
      invalidUrl: true,
      urlLength: value.length,
    }
  }
}

function openDefaultBrowserUrl(url: string): void {
  if (!isDefaultBrowserNavigationUrl(url)) {
    recordDefaultBrowserDebugEvent('incoming-url-ignored', describeDefaultBrowserNavigationUrl(url))
    return
  }

  if (!app.isReady() || !defaultBrowserUrlRoutingReady) {
    // Bound the queue and drop duplicates so a slow or failed startup can't grow it
    // without limit; if the cap is exceeded, keep the most recent URLs.
    if (!pendingDefaultBrowserUrls.includes(url)) {
      pendingDefaultBrowserUrls.push(url)
      if (pendingDefaultBrowserUrls.length > MAX_PENDING_DEFAULT_BROWSER_URLS) {
        pendingDefaultBrowserUrls.shift()
      }
    }
    recordDefaultBrowserDebugEvent('incoming-url-queued', describeDefaultBrowserNavigationUrl(url))
    return
  }

  const profileId = resolveProfileId()
  recordDefaultBrowserDebugEvent('incoming-url-opened', {
    ...describeDefaultBrowserNavigationUrl(url),
    profileId,
  })
  openUrlInProfile(profileId, url)
}

function flushPendingDefaultBrowserUrls(): void {
  if (pendingDefaultBrowserUrls.length === 0) return
  const urls = pendingDefaultBrowserUrls.splice(0)
  for (const url of urls) {
    openDefaultBrowserUrl(url)
  }
}

function extractDefaultBrowserUrlsFromArgv(argv: readonly string[]): string[] {
  return argv.filter(isDefaultBrowserNavigationUrl)
}

function registerDefaultBrowserHandlers(): void {
  ipcMain.handle(DEFAULT_BROWSER_GET_STATUS_CHANNEL, () => getDefaultBrowserStatus())
  ipcMain.handle(DEFAULT_BROWSER_SET_CHANNEL, (): SetDefaultBrowserResponse => {
    recordDefaultBrowserDebugEvent('set-ipc-received', describeDefaultBrowserRuntime())
    return setDefaultBrowser()
  })
}

function setDefaultBrowser(): SetDefaultBrowserResponse {
  const requestId = ++defaultBrowserSetRequestId
  const protocols = readDefaultBrowserProtocolStatus()
  const requestedSchemes = selectDefaultBrowserRegistrationSchemes(protocols)
  recordDefaultBrowserDebugEvent('set-request-start', {
    requestId,
    protocolsBefore: protocols,
    requestedSchemes,
    ...describeDefaultBrowserRuntime(),
  })

  const requested: Partial<Record<DefaultBrowserScheme, boolean>> = {}
  for (const scheme of requestedSchemes) {
    recordDefaultBrowserDebugEvent('set-protocol-attempt', {
      requestId,
      scheme,
      wasDefaultBefore: protocols[scheme],
    })
    try {
      const result = app.setAsDefaultProtocolClient(scheme)
      requested[scheme] = result
      recordDefaultBrowserDebugEvent('set-protocol-result', {
        requestId,
        scheme,
        result,
        isDefaultAfterCall: app.isDefaultProtocolClient(scheme),
      })
    } catch (error: unknown) {
      requested[scheme] = false
      recordDefaultBrowserDebugEvent('set-protocol-error', {
        requestId,
        scheme,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const status = getDefaultBrowserStatus()
  const response = {
    ...status,
    success: status.isDefault || Object.values(requested).some(Boolean),
  }
  recordDefaultBrowserDebugEvent('set-request', {
    requestId,
    requested,
    requestedSchemes,
    protocolsBefore: protocols,
    protocolsAfter: readDefaultBrowserProtocolStatus(),
    ...response,
  })
  return response
}

app.on('open-url', (event, url) => {
  event.preventDefault()
  if (isWorkOSAuthCallbackUrl(url)) {
    openWorkOSAuthCallbackUrl(url)
    return
  }
  recordDefaultBrowserDebugEvent('open-url', describeDefaultBrowserNavigationUrl(url))
  openDefaultBrowserUrl(url)
})

function openWorkOSAuthCallbackUrl(url: string): void {
  if (!isWorkOSAuthCallbackUrl(url)) return
  if (!shouldHandleWorkOSAuthOpenUrlCallback(url)) return
  if (!app.isReady() || !workOSAuthRoutingReady) {
    if (!pendingWorkOSAuthCallbackUrls.includes(url)) {
      pendingWorkOSAuthCallbackUrls.push(url)
    }
    return
  }

  void handleWorkOSAuthCallbackUrl(url)
    .then((result) => {
      if (!result.success) {
        console.warn('[browser-shell:workos-auth] callback failed:', result.error)
      }
      refreshSettingsWindow({
        profileId: profileWindowManager.getFocusedWindowProfileId() ?? undefined,
      })
    })
    .catch((error) => {
      console.warn('[browser-shell:workos-auth] failed to handle callback:', error)
    })
}

function flushPendingWorkOSAuthCallbackUrls(): void {
  if (pendingWorkOSAuthCallbackUrls.length === 0) return
  const urls = pendingWorkOSAuthCallbackUrls.splice(0)
  for (const url of urls) {
    openWorkOSAuthCallbackUrl(url)
  }
}

function extractWorkOSAuthCallbackUrlsFromArgv(argv: readonly string[]): string[] {
  return argv.filter(isWorkOSAuthCallbackUrl)
}

function registerBrowserShellDebugLogHandlers(): void {
  ipcMain.handle(DEBUG_LOG_RECORD_CHANNEL, (_event, payload: BrowserShellDebugLogPayload): boolean => {
    const entry = {
      timestamp: new Date().toISOString(),
      payload,
    }
    browserShellDebugLogEvents.push(entry)
    if (browserShellDebugLogEvents.length > 1000) browserShellDebugLogEvents.shift()
    console.info('[browser-shell:debug-log]', payload.runId, payload.location, payload.data)
    return true
  })
}

function startBrowserShellDebugLogServer(): void {
  if (!BROWSER_SHELL_DEBUG_LOG_PORT || browserShellDebugLogServer) return
  browserShellDebugLogServer = createServer((request, response) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? '127.0.0.1'}`)
    if (url.pathname === '/clear') {
      browserShellDebugLogEvents.splice(0, browserShellDebugLogEvents.length)
      response.writeHead(204, {
        'cache-control': 'no-store',
      })
      response.end()
      return
    }
    const runId = url.searchParams.get('runId')
    const events = runId
      ? browserShellDebugLogEvents.filter((entry) => entry.payload.runId === runId)
      : browserShellDebugLogEvents
    const payload = JSON.stringify({
      events,
    }, null, 2)
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    response.end(payload)
  })
  browserShellDebugLogServer.listen(BROWSER_SHELL_DEBUG_LOG_PORT, '127.0.0.1', () => {
    console.info('[browser-shell:debug-log] debug server listening', {
      url: `http://127.0.0.1:${BROWSER_SHELL_DEBUG_LOG_PORT}`,
    })
  })
  browserShellDebugLogServer.on('error', (error) => {
    console.warn('[browser-shell:debug-log] debug server failed', error)
  })
}

function startDefaultBrowserDebugServer(): void {
  if (!DEFAULT_BROWSER_DEBUG_PORT || defaultBrowserDebugServer) return
  defaultBrowserDebugServer = createServer((_request, response) => {
    const status = getDefaultBrowserStatus()
    const payload = JSON.stringify({
      status,
      events: defaultBrowserDebugEvents,
    }, null, 2)
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    })
    response.end(payload)
  })
  defaultBrowserDebugServer.listen(DEFAULT_BROWSER_DEBUG_PORT, '127.0.0.1', () => {
    recordDefaultBrowserDebugEvent('debug-server-listening', {
      url: `http://127.0.0.1:${DEFAULT_BROWSER_DEBUG_PORT}`,
    })
  })
  defaultBrowserDebugServer.on('error', (error) => {
    console.warn('[browser-shell:default-browser] debug server failed', error)
  })
}

function registerPwaHandlers(): void {
  ipcMain.handle(PWA_GET_WINDOW_CONTEXT_CHANNEL, (event) => {
    return getWindowContext(BrowserWindow.fromWebContents(event.sender))
  })
  ipcMain.handle(PWA_CONFIRM_INSTALL_CHANNEL, (event, request: PwaConfirmInstallRequest) => {
    return confirmInstallPwa(BrowserWindow.fromWebContents(event.sender), request)
  })
  ipcMain.handle(PWA_CONFIRM_OPEN_APP_WINDOW_CHANNEL, (event, request: PwaConfirmOpenAppWindowRequest) => {
    return confirmOpenPwaAppWindow(BrowserWindow.fromWebContents(event.sender), request)
  })
  ipcMain.handle(PWA_OPEN_APP_WINDOW_CHANNEL, (_event, request: PwaOpenAppWindowRequest) => {
    return openPwaAppWindow(request)
  })
}

function registerExtensionInstallHandlers(): void {
  ipcMain.handle(
    EXTENSION_GET_BROWSER_DISPLAY_NAME_CHANNEL,
    (): BrowserShellExtensionBrowserDisplayNameResponse => ({
      browserName: getBrowserDisplayName(),
    }),
  )
  ipcMain.handle(
    EXTENSION_CONFIRM_INSTALL_CHANNEL,
    (event, request: BrowserShellExtensionInstallConfirmRequest) => {
      return confirmInstallExtension(BrowserWindow.fromWebContents(event.sender), request)
    },
  )
}

function registerWindowControlHandlers(): void {
  ipcMain.handle(WINDOW_CONTROLS_SET_TRAFFIC_LIGHTS_VISIBLE_CHANNEL, (event, visible) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return false
    setTrafficLightVisibility(window, visible !== false)
    return true
  })

  ipcMain.handle(
    WINDOW_CONTROLS_SET_CONTENTVIEW_HTML_FULLSCREEN_CHANNEL,
    (event, request: BrowserShellContentViewHtmlFullscreenRequest) => {
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) return false
      return setContentViewHtmlFullscreen(window, request)
    },
  )
}

installTextContextMenu()
registerWorkOSAuthProtocol()

function setDevelopmentDockIcon(): void {
  if (app.isPackaged || process.platform !== 'darwin' || !app.dock) return

  setDevelopmentDockIconFrame(createDevelopmentDockIconPath(app.getAppPath(), app.getPath('temp')))
}

function setDevelopmentDockIconFrame(iconPath: string): void {
  const icon = nativeImage.createFromPath(iconPath)
  if (!icon.isEmpty()) {
    app.dock.setIcon(icon.resize({ width: 512, height: 512 }))
  }
}

app.whenReady().then(async () => {
  startupDebug('main:when-ready:start', {
    windowCount: BrowserWindow.getAllWindows().length,
  })
  nativeTheme.themeSource = getNativeSettingsPreferences().themePreference
  startupDebug('main:theme-configured', {
    themeSource: nativeTheme.themeSource,
  })
  setDevelopmentDockIcon()
  setTelemetrySink(createSentryContentFetchTelemetrySink())
  ensureDefaultProfile(profileRegistry)
  enableChromeInternalPagesForAllProfiles(profileRegistry)
  startupDebug('main:profiles-and-internal-pages-prep', {
    profileCount: profileRegistry.listProfiles().length,
  })
  await registerDownloadsForAllProfiles(profileRegistry)
  startupDebug('main:downloads-registered')
  await registerDisplayMediaForAllProfiles(profileRegistry)
  startupDebug('main:display-media-registered')
  // Mount sol:// for any profile sessions that already existed
  // before this launch. New profiles created after startup get registered
  // through `enableChromeInternalPages` in create-or-import-profile.ts.
  await registerInternalPagesForAllProfiles(profileRegistry)
  startupDebug('main:internal-pages-registered')
  await loadSolCoreExtensionForProfiles(profileRegistry.listProfiles())
  registerExtensionWindowCreateHandlers()
  registerExtensionPermissionRequestHandlers()
  refreshExtensionActionSessionListeners = registerExtensionActionHandlers({
    allowExtensionsForWindow: extensionAccessAllowedForWindow,
    resolvePartitionForWindow: (window) => {
      const profile = resolveBrowserShellProfileForWindow(window)
        ?? profileRegistry.getProfile(resolveProfileForWindow(window))
      return profile?.partition
    },
    listProfilePartitions: () => profileRegistry.listProfiles().map((profile) => ({
      profileId: profile.id,
      partition: profile.partition,
    })),
    getWindowsForProfile: (profileId) => profileWindowManager.getWindowsForProfile(profileId),
  })
  refreshNewtabOverrideSessionRefreshListeners()
  await loadPersistedExtensionsForAllProfiles()
  startupDebug('main:persisted-extensions-loaded')
  await loadStartupExtensionsForProfiles(profileRegistry.listProfiles())
  startupDebug('main:startup-extensions-loaded')

  syncSentryUser()
  emitAgentAuthChanged()
  setupBrowserShellAutoUpdater({
    beforeInstall: prepareUpdateRestartBrowserRestore,
    armRestartWindowCloseGuard: armUpdateRestartWindowCloseGuard,
  })
  onAgentAuthChanged(() => {
    refreshSettingsWindow({
      profileId: profileWindowManager.getFocusedWindowProfileId() ?? undefined,
    })
  })
  configureProfileSettingsActions({
    getFocusedProfileId: () => profileWindowManager.getFocusedWindowProfileId(),
    openProfileWindow,
    openUrlInProfile,
    createProfile: createProfileFromPrompt,
    renameProfile: renameProfileFromSettings,
    deleteProfile: deleteProfileFromSettings,
    setDefaultProfile: setDefaultProfileFromSettings,
    setProfileColor: setProfileColorFromSettings,
    importChromeProfile: () => importFromAnotherBrowser({ mode: 'in-app' }),
    onPreferencesChanged: (updates) => {
      handleSettingsPreferenceSideEffects(updates as Partial<NativeSettingsPreferences>)
    },
  })
  registerSettingsHandlers()
  registerBrowserShellDebugLogHandlers()
  startBrowserShellDebugLogServer()
  registerDefaultBrowserHandlers()
  registerWorkOSAuthIpcHandlers({
    onChanged: () => {
      refreshSettingsWindow({
        profileId: profileWindowManager.getFocusedWindowProfileId() ?? undefined,
      })
    },
  })
  startupDebug('main:workos-auth-ipc-registered')
  workOSAuthRoutingReady = true
  for (const url of extractWorkOSAuthCallbackUrlsFromArgv(process.argv)) {
    openWorkOSAuthCallbackUrl(url)
  }
  flushPendingWorkOSAuthCallbackUrls()
  for (const url of extractDefaultBrowserUrlsFromArgv(process.argv)) {
    openDefaultBrowserUrl(url)
  }
  startDefaultBrowserDebugServer()
  registerContentBlockingHandlers({
    resolveSessionForWindow: (window) => {
      const profile = resolveBrowserShellProfileForWindow(window)
        ?? profileRegistry.getProfile(resolveProfileForWindow(window))
      return profile ? session.fromPartition(profile.partition) : session.defaultSession
    },
  })
  startupDebug('main:early-ipc-registered')
  registerPwaHandlers()
  registerExtensionInstallHandlers()
  registerDevToolsHandlers()
  registerNativeBrowserTabsHandlers()
  registerExtensionsHandlers()
  registerPrintHandlers()
  registerPrintPreviewSurfaceHandlers()
  registerPrivateBrowsingHandlers({
    openWindow: openPrivateBrowsingWindow,
    closeWindows: closePrivateBrowsingWindows,
  })
  registerWindowControlHandlers()
  registerProfileIpc({
    openProfileWindow,
    decorateProfile: withProfileNewtabOverride,
    setProfileColor: (profileId, color) => profileRegistry.setProfileColor(profileId, color),
    onProfilesChanged: () => {
      registerExtensionWindowCreateHandlers()
      registerExtensionPermissionRequestHandlers()
      refreshExtensionActionSessionListeners()
      refreshNewtabOverrideSessionRefreshListeners()
      refreshApplicationMenu()
      refreshSettingsWindow({
        profileId: profileWindowManager.getFocusedWindowProfileId() ?? undefined,
      })
      broadcastProfilesUpdated()
    },
  })
  refreshApplicationMenu()
  registerTabTearOutHandlers(
    createAndRegisterManagedWindow,
    (windowId) => profileWindowManager.getWindowProfileId(windowId),
    (profileId) => profileWindowManager.getWindowsForProfile(profileId),
  )
  setIsBrowserShellWindow((windowId) => profileWindowManager.getWindowProfileId(windowId) !== null)
  registerDownloadsHandlers({
    resolveScopeForWindow: resolveDownloadScopeForWindow,
  })
  registerTabSwitcherHandlers()
  registerTabSessionHandlers(
    (windowId) => profileWindowManager.getWindowProfileId(windowId),
    { shouldPersistProfile: profileIdShouldPersistBrowserState },
  )
  registerRecentlyClosedTabHandlers(
    (windowId) => profileWindowManager.getWindowProfileId(windowId),
    {
      onChanged: () => {
        refreshApplicationMenu()
      },
      restoreWindow: restoreRecentlyClosedWindowEntry,
    },
  )
  registerSavedTabGroupHandlers(
    (windowId) => profileWindowManager.getWindowProfileId(windowId),
  )
  registerPermissionsHandlers()
  registerPasswordSavePromptHandlers()
  registerJavaScriptDialogHandlers()
  registerExternalProtocolDialogHandlers()
  registerProtocolHandlerPickerDialogHandlers()
  registerRepostFormDialogHandlers()
  registerAuthDialogHandlers()
  registerChooserHandlers()
  registerFileDialogHandlers()
  registerSecurityInterstitialHandlers()
  registerTranslationHandlers()
  registerNavigationHistoryMenuHandlers()
  registerSiteMenuHandlers()
  registerSidebarOverlayHandlers()
  registerBookmarkHandlers()
  registerChatHistoryHandlers()
  registerChatTitleHandlers()
  registerSkillsHandlers()
  registerAgentAuthIpcHandlers()
  registerProjectGitHandlers()
  registerWorktreeHandlers()
  registerRecentWorkspaceHandlers()
  registerTerminalHandlers()
  registerBrowserHarnessFeature()
  startupDebug('main:feature-ipc-registered')
  installContentFetchIpcBridge()
  installPDFJSBackend()
  installTesseractOCRBackend()
  installContentFetchCachePersistence()
  installReplayRuntimeBindings()
  registerReplayIpc()
  // Rebuild the application menu whenever the replay state changes so
  // the Replay submenu reflects the current scenario / mode without
  // requiring a manual refresh.
  getReplayController().onStateChanged(() => refreshApplicationMenu())
  await applyReplayEnvAtStartup()
  ipcMain.handle('browser-shell:clipboard:read-text', () => clipboard.readText())
  ipcMain.handle(BROWSER_SHELL_CLIPBOARD_WRITE_TEXT_CHANNEL, (_event, text: string) => {
    clipboard.writeText(String(text ?? ''))
    return true
  })
  ipcMain.handle(
    BROWSER_SHELL_SAVE_TEXT_FILE_CHANNEL,
    async (event, request: BrowserShellSaveTextFileRequest): Promise<BrowserShellSaveTextFileResponse> => {
      const content = String(request?.content ?? '')
      const window = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow()
      const options = {
        title: 'Save Plan',
        defaultPath: request?.defaultPath?.trim() || 'plan.md',
        buttonLabel: 'Save',
        properties: ['createDirectory', 'showOverwriteConfirmation'],
      } satisfies SaveDialogOptions
      const result = window
        ? await dialog.showSaveDialog(window, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) {
        return { success: false, canceled: true }
      }
      try {
        await writeUtf8File(result.filePath, content)
        return { success: true, path: result.filePath }
      } catch (error) {
        return {
          success: false,
          error: error instanceof Error ? error.message : String(error),
        }
      }
    },
  )
  ipcMain.handle(
    CHAT_PICK_PROJECT_DIRECTORY_CHANNEL,
    async (event): Promise<BrowserShellPickProjectDirectoryResponse> => {
      const window = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showOpenDialog(window, {
            title: 'Choose Project for Chat',
            buttonLabel: 'Open',
            properties: ['openDirectory'],
          })
        : await dialog.showOpenDialog({
            title: 'Choose Project for Chat',
            buttonLabel: 'Open',
            properties: ['openDirectory'],
          })

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, path: null }
      }

      return { success: true, path: result.filePaths[0] }
    },
  )
  ipcMain.handle(
    CHAT_PICK_FILES_CHANNEL,
    async (event): Promise<BrowserShellPickFilesResponse> => {
      const window = BrowserWindow.fromWebContents(event.sender) ?? BrowserWindow.getFocusedWindow()
      const result = window
        ? await dialog.showOpenDialog(window, {
            title: 'Attach Files to Chat',
            buttonLabel: 'Attach',
            properties: ['openFile', 'multiSelections'],
          })
        : await dialog.showOpenDialog({
            title: 'Attach Files to Chat',
            buttonLabel: 'Attach',
            properties: ['openFile', 'multiSelections'],
          })

      if (result.canceled || result.filePaths.length === 0) {
        return { success: false, paths: [] }
      }

      const imageAttachments = await createChatImageAttachmentsFromPaths(result.filePaths)

      return {
        success: true,
        paths: result.filePaths,
        ...(imageAttachments.length ? { imageAttachments } : {}),
      }
    },
  )
  ipcMain.handle(
    CHAT_TURN_START_CHANNEL,
    async (event, request: BrowserShellChatTurnStartRequest): Promise<BrowserShellChatTurnStartResponse> => {
      const startedAt = Date.now()
      recordChatSendDebugEvent('main-ipc:chat-turn-start-received', {
        senderId: event.sender.id,
        ...summarizeChatTurnStartRequest(request),
      })
      try {
        const response = await chatTurnService.startTurn(request, event.sender)
        recordChatSendDebugEvent('main-ipc:chat-turn-start-response', {
          requestId: request.requestId,
          ok: response.ok,
          turnId: response.turnId ?? null,
          eventCount: response.events?.length ?? 0,
          error: response.error ?? null,
          elapsedMs: Date.now() - startedAt,
        })
        return response
      } catch (err) {
        recordChatSendDebugEvent('main-ipc:chat-turn-start-threw', {
          requestId: request.requestId,
          message: err instanceof Error ? err.message : String(err),
          elapsedMs: Date.now() - startedAt,
        })
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )
  ipcMain.handle(
    CHAT_TURN_CONTINUE_CHANNEL,
    (_event, request: BrowserShellChatTurnContinueRequest): BrowserShellChatTurnContinueResponse => {
      const startedAt = Date.now()
      recordChatSendDebugEvent('main-ipc:chat-turn-continue-received', {
        turnId: request.turnId,
      })
      try {
        const response = chatTurnService.continueTurn(request)
        recordChatSendDebugEvent('main-ipc:chat-turn-continue-response', {
          turnId: request.turnId,
          ok: response.ok,
          error: response.error ?? null,
          elapsedMs: Date.now() - startedAt,
        })
        return response
      } catch (err) {
        recordChatSendDebugEvent('main-ipc:chat-turn-continue-threw', {
          turnId: request.turnId,
          message: err instanceof Error ? err.message : String(err),
          elapsedMs: Date.now() - startedAt,
        })
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )
  ipcMain.handle(
    CHAT_TURN_RESUME_CHANNEL,
    (_event, request: BrowserShellChatTurnResumeRequest): BrowserShellChatTurnResumeResponse => {
      try {
        const response = chatTurnService.resumeTurn(request)
        if (!response.ok || response.events.length > 0 || response.end) {
          recordChatSendDebugEvent('main-ipc:chat-turn-resume-response', {
            turnId: request.turnId,
            afterSeq: request.afterSeq,
            ok: response.ok,
            eventCount: response.events.length,
            hasEnd: Boolean(response.end),
            error: response.error ?? null,
          })
        }
        return response
      } catch (err) {
        recordChatSendDebugEvent('main-ipc:chat-turn-resume-threw', {
          turnId: request.turnId,
          afterSeq: request.afterSeq,
          message: err instanceof Error ? err.message : String(err),
        })
        return {
          ok: false,
          events: [],
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
  )
  ipcMain.handle(
    CHAT_TURN_HYDRATE_CHANNEL,
    (_event, request: BrowserShellChatTurnHydrateRequest): BrowserShellChatTurnHydrateResponse => {
      try {
        return chatTurnService.hydrateConversation(request)
      } catch (err) {
        return {
          ok: false,
          turns: [],
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
  )
  ipcMain.on(CHAT_TURN_CANCEL_CHANNEL, (_event, request: BrowserShellChatTurnCancelRequest) => {
    recordChatSendDebugEvent('main-ipc:chat-turn-cancel-received', {
      turnId: request.turnId ?? null,
      requestId: request.requestId ?? null,
    })
    chatTurnService.cancelTurn(request)
  })
  ipcMain.handle(
    CHAT_TURN_STEER_CHANNEL,
    async (_event, request: BrowserShellChatTurnSteerRequest): Promise<BrowserShellChatTurnSteerResponse> => {
      const startedAt = Date.now()
      recordChatSendDebugEvent('main-ipc:chat-turn-steer-received', {
        turnId: request.turnId,
        requestId: request.requestId,
        messageLength: request.message.length,
        imageCount: request.images?.length ?? 0,
      })
      try {
        const response = await chatTurnService.steerTurn(request)
        recordChatSendDebugEvent('main-ipc:chat-turn-steer-response', {
          turnId: request.turnId,
          requestId: request.requestId,
          ok: response.ok,
          error: response.error ?? null,
          elapsedMs: Date.now() - startedAt,
        })
        return response
      } catch (err) {
        recordChatSendDebugEvent('main-ipc:chat-turn-steer-threw', {
          turnId: request.turnId,
          requestId: request.requestId,
          message: err instanceof Error ? err.message : String(err),
          elapsedMs: Date.now() - startedAt,
        })
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
  )
  ipcMain.handle(
    CHAT_PREWARM_CHANNEL,
    async (_event, request: BrowserShellChatPrewarmRequest): Promise<BrowserShellChatPrewarmResponse> => {
      try {
        return await prewarmPi(request)
      } catch (err) {
        return {
          success: false,
          alreadyWarmed: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    },
  )
  ipcMain.on(
    CHAT_PERMISSION_REPLY_CHANNEL,
    (_event, payload: BrowserShellPermissionReplyPayload) => {
      chatTurnService.recordPermissionResolved(payload)
      resolvePermissionReply(payload)
    },
  )
  registerFindInPageHandlers()
  registerOmnibarOverlayHandlers()
  registerWindowDragHandlers()
  registerTabSearchHandlers()
  registerSplitWithTabHandlers()
  registerTabHoverCardHandlers()
  registerTabContextMenuHandlers()
  registerTooltipHandlers()
  registerBrowserShortcuts({
    mainHandlers: {
      'app.open-settings': () => {
        openSettingsWindow({ profileId: profileWindowManager.getFocusedWindowProfileId() ?? undefined })
      },
      'app.new-window': () => {
        createAndRegisterManagedWindow({
          profileId: profileWindowManager.getFocusedWindowProfileId() ?? undefined,
        })
      },
      'app.new-incognito-window': () => {
        void openPrivateBrowsingWindow()
      },
      'app.close-window': () => {
        const focused = BrowserWindow.getFocusedWindow()
        if (focused && !focused.isDestroyed()) focused.close()
      },
    },
  })
  startupDebug('main:before-restore-initial-windows', {
    windowCount: BrowserWindow.getAllWindows().length,
  })
  try {
    await restoreInitialBrowserWindows()
  } finally {
    // Even if restoring prior windows fails, mark routing ready and drain any queued
    // default-browser URLs so the handoff never stalls silently for the whole session.
    defaultBrowserUrlRoutingReady = true
    flushPendingDefaultBrowserUrls()
    startupDebug('main:after-restore-initial-windows', {
      windowCount: BrowserWindow.getAllWindows().length,
    })
  }

  app.on('activate', () => {
    startupDebug('main:app-activate', {
      windowCount: BrowserWindow.getAllWindows().length,
    })
    if (BrowserWindow.getAllWindows().length === 0) {
      createAndRegisterManagedWindow()
    }
  })
  startupDebug('main:when-ready:end', {
    windowCount: BrowserWindow.getAllWindows().length,
  })
})

app.on('window-all-closed', () => {
  startupDebug('main:window-all-closed')
  app.quit()
})

async function runAppQuitCleanup(): Promise<void> {
  const cleanup = Promise.allSettled([
    shutdownSettingsRouter(),
    closeAllProjectGitChangeWatches(),
    // Detach the browser harness's CDP sessions; Electron tears down the pages.
    browserSessions.disposeAll('quit'),
  ]).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') {
        console.warn('[browser-shell] quit cleanup failed', result.reason)
      }
    }
  })

  let timeout: ReturnType<typeof setTimeout> | null = null
  try {
    await Promise.race([
      cleanup,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(`Quit cleanup timed out after ${APP_QUIT_CLEANUP_TIMEOUT_MS}ms`))
        }, APP_QUIT_CLEANUP_TIMEOUT_MS)
      }),
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

app.on('before-quit', (event) => {
  appQuitRequested = true
  browserShellTerminalService.stopAll()

  if (appQuitCleanupCompleted) return
  event.preventDefault()
  if (appQuitCleanupStarted) return
  appQuitCleanupStarted = true

  void runAppQuitCleanup()
    .then(() => {
      appQuitCleanupCompleted = true
      app.quit()
    })
    .catch((error) => {
      console.error('[browser-shell] quit cleanup timed out; forcing exit', error)
      app.exit(0)
    })
})

import type {
  NativeSettingsAction,
  NativeSettingsSnapshot,
} from '@shared/settings/contracts'
import type { AppearanceSnapshot } from '@shared/appearance/contracts'
import type { BrowserShellAgentCredentialType } from '@shared/agent-auth/contracts'
import { loadNativeModule, parseNativeAction } from '@main/lib/native/load-native-module'

type NativeBridgeModule = {
  showSettingsWindow: (
    snapshotJson: string,
    callbacks?: { onAction?: (actionJson: string) => void; onClose?: () => void },
  ) => boolean
  updateSettingsWindow: (snapshotJson: string) => boolean
  updateSettingsAppearance: (appearanceJson: string) => boolean
  focusSettingsWindow: () => boolean
  closeSettingsWindow: () => boolean
  showProfileMenu: (
    dataJson: string,
  ) => { action: string | null; profileId: string | null }
  showExtensionActionsMenu: (
    dataJson: string,
  ) => { action: string | null; extensionId: string | null }
  showSiteMenu: (dataJson: string) => { action: string | null }
  showCertificatePanel: (certificateChainDer: Buffer[]) => boolean
  showDeviceCodeDialog: (code: string, url: string) => boolean
  showBrowserImportDialog: (
    dataJson: string,
  ) => {
    confirmed: boolean
    importPasswords: boolean
    selectedBrowsers?: string[]
    selectedProfileIds?: string[]
    safariArchivePath?: string
  }
  showBrowserImportProgress: (dataJson: string) => boolean
  showBrowserImportOverwriteConfirmation?: (dataJson: string) => boolean
  closeBrowserImportDialog: () => boolean
  showNuxWindow?: (
    dataJson: string,
    callbacks?: { onAction?: (actionJson: string) => void; onClose?: () => void },
  ) => boolean
  updateNuxWindow?: (dataJson: string) => boolean
  focusNuxWindow?: () => boolean
  closeNuxWindow?: () => boolean
}

export type BrowserImportDialogProfile = {
  id: string
  name: string
  detail?: string
  previewItems?: {
    url: string
    title?: string
    domain?: string
    faviconDataUrl?: string
    pinned?: boolean
  }[]
  folderNames?: string[]
}

export type BrowserImportDialogItem = {
  id: string
  label: string
  symbolName?: string
  requiresPasswordImport?: boolean
}

export type BrowserImportDialogCard = {
  browser: string
  browserName: string
  profileCount: number
  profileNames: string[]
  profiles?: BrowserImportDialogProfile[]
  importItems?: BrowserImportDialogItem[]
  iconImagePath?: string
  iconSize?: number
  colorHex?: number
}

export type BrowserImportDialogPresentationMode = 'standalone' | 'nux'

export type NativeNuxPhase =
  | 'splash'
  | 'intro'
  | 'auth'
  | 'welcome'
  | 'postcard'
  | 'import'
  | 'subscription'
  | 'privacy'
  | 'default-browser'
  | 'stamp'

export type NativeNuxSubscriptionProvider =
  | 'codex-cli'
  | 'claude-oauth'
  | 'openai-codex'
  | 'anthropic'
  | 'github-copilot'
export type NativeNuxApiKeyProvider =
  | 'codex-api-key'
  | 'claude-api-key'
  | 'cursor-api-key'
  | 'anthropic'
  | 'openai'
  | 'deepseek'
  | 'google'
  | 'mistral'
  | 'xai'
  | 'openrouter'
  | 'vercel-ai-gateway'
  | 'zai'
  | 'kimi-coding'
  | 'moonshotai'
  | 'minimax'

export type NativeNuxAction =
  | { type: 'start-auth' }
  | { type: 'startup-animation-complete' }
  | { type: 'auth-password'; mode: 'signup' | 'signin'; email: string; password: string }
  | { type: 'auth-verify-email'; code: string }
  | { type: 'auth-verification-back' }
  | { type: 'auth-oauth'; mode: 'signup' | 'signin'; provider: 'GoogleOAuth' | 'GitHubOAuth'; email?: string }
  | { type: 'start-import' }
  | { type: 'connect-subscription'; provider: NativeNuxSubscriptionProvider }
  | { type: 'cancel-subscription-connect'; provider: NativeNuxSubscriptionProvider }
  | { type: 'connect-api-key'; provider: NativeNuxApiKeyProvider; apiKey: string }
  | { type: 'open-device-code-url'; url: string }
  | { type: 'set-content-blocking'; enabled: boolean }
  | { type: 'set-default-browser' }
  | { type: 'show-stamp' }
  | { type: 'reroll-stamp'; stampId?: string }
  | { type: 'close' }

export type NativeNuxAuthMode = 'signup' | 'signin'
export type NativeNuxAuthStep = 'credentials' | 'verify-email'
export type NativeNuxHarnessAgentId = 'cursor' | 'codex' | 'claude'
export type NativeNuxHarnessAuthOption = {
  credentialType: BrowserShellAgentCredentialType
}

export type NativeNuxWindowData = {
  phase?: NativeNuxPhase
  firstName?: string
  lastName?: string
  agentAuthOptions?: Partial<Record<NativeNuxHarnessAgentId, NativeNuxHarnessAuthOption[]>>
  authenticatedHarnesses?: NativeNuxHarnessAgentId[]
  assets?: {
    sansRegularFontPath?: string
    sansMediumFontPath?: string
    accentFontPath?: string
    monoRegularFontPath?: string
    monoMediumFontPath?: string
    splashLogoImagePath?: string
    cardOpeningFramePaths?: string[]
    subscriptionHeroImagePath?: string
    privacyHeroImagePath?: string
    defaultBrowserHeroImagePath?: string
    stampPageBackgroundImagePath?: string
    launchAudioPath?: string
    pixelTransitionAudioPath?: string
    headlineTransitionAudioPath?: string
    envelopeOpeningAudioPath?: string
    stampId?: string
    stampDisplayName?: string
    stampRarity?: string
    stampDropRatePercent?: number
    stampOwnerTag?: string
    stampImagePath?: string
    stampGrayImagePath?: string
    stampColorImagePath?: string
  }
}

export type NativeNuxWindowUpdate = {
  phase?: NativeNuxPhase
  firstName?: string
  lastName?: string
  agentAuthOptions?: NativeNuxWindowData['agentAuthOptions']
  authenticatedHarnesses?: NativeNuxWindowData['authenticatedHarnesses']
  message?: string
  authMode?: NativeNuxAuthMode
  authStep?: NativeNuxAuthStep
  email?: string
  busy?: boolean
  error?: string
  subscriptionDeviceCode?: string
  subscriptionDeviceCodeUrl?: string
  subscriptionDeviceCodeProvider?: NativeNuxSubscriptionProvider
  assets?: NativeNuxWindowData['assets']
}

export type ProfileMenuData = {
  profiles: { id: string; name: string; isActive: boolean; colorHex?: string }[]
  screenX: number
  screenY: number
}

export type ProfileMenuResult = {
  action: string | null
  profileId: string | null
}

export type ExtensionActionsMenuAction = 'execute' | 'pin' | 'unpin'

export type ExtensionActionsMenuData = {
  kind?: 'actions' | 'pinning'
  actions: {
    extensionId: string
    extensionName: string
    title: string
    enabled: boolean
    pinned: boolean
  }[]
  screenX: number
  screenY: number
}

export type ExtensionActionsMenuResult = {
  action: ExtensionActionsMenuAction | null
  extensionId: string | null
}

export type SiteMenuAction =
  | 'share'
  | 'copy-link'
  | 'toggle-ads'
  | 'toggle-auto-pip'
  | 'clear-cache'
  | 'clear-cookies'
  | 'open-advanced-settings'
  | 'open-threat-protection-settings'
  | 'prune-expired-threat-rules'
  | 'show-certificate'

export type SiteMenuData = {
  url: string
  host: string
  secure: boolean
  adsBlocked: boolean
  autoPip: boolean
  threatProtection?: {
    enabled: boolean
    threatRuleCount: number
    allowRuleCount: number
    lookalikeTargetCount: number
    visitedLookalikeTargetCount: number
  }
  screenX: number
  screenY: number
}

export type SiteMenuResult = {
  action: SiteMenuAction | null
}

export type MacNativeSettingsBridge = {
  showWindow: (
    snapshot: NativeSettingsSnapshot,
    callbacks?: { onAction?: (action: NativeSettingsAction) => void; onClose?: () => void },
  ) => boolean
  updateWindow: (snapshot: NativeSettingsSnapshot) => boolean
  updateAppearance: (appearance: AppearanceSnapshot) => boolean
  focusWindow: () => boolean
  closeWindow: () => boolean
  isAvailable: () => boolean
  showProfileMenu: (data: ProfileMenuData) => ProfileMenuResult
  showExtensionActionsMenu: (data: ExtensionActionsMenuData) => ExtensionActionsMenuResult
  showSiteMenu: (data: SiteMenuData) => SiteMenuResult
  showCertificatePanel: (certificateChainDer: Buffer[]) => boolean
  showDeviceCodeDialog: (code: string, url: string) => boolean
  showBrowserImportDialog: (data: {
    profileCount?: number
    browserCount?: number
    browserCards?: BrowserImportDialogCard[]
    chromeProfileCount?: number
    passwordPromptCount: number
    chromeLogoImagePath?: string
    passwordPromptImagePath: string
    safariExportImagePath?: string
    targetAppName?: string
    presentationMode?: BrowserImportDialogPresentationMode
  }) => {
    confirmed: boolean
    importPasswords: boolean
    selectedBrowsers?: string[]
    selectedProfileIds?: string[]
    safariArchivePath?: string
  }
  showBrowserImportProgress: (data: {
    includeSecrets?: boolean
    importItemIds?: string[]
  }) => boolean
  showBrowserImportOverwriteConfirmation: (data: {
    profileNames: string[]
    targetAppName?: string
  }) => boolean
  closeBrowserImportDialog: () => boolean
  showNuxWindow: (
    data: NativeNuxWindowData,
    callbacks?: { onAction?: (action: NativeNuxAction) => void; onClose?: () => void },
  ) => boolean
  updateNuxWindow: (data: NativeNuxWindowUpdate) => boolean
  focusNuxWindow: () => boolean
  closeNuxWindow: () => boolean
}

const NOOP_ACTION: NativeSettingsAction = { type: 'noop', reason: 'invalid-native-action' }

function logNativeSettingsApiKeyAction(action: NativeSettingsAction): void {
  if (action.type === 'save-agent-api-key') {
    console.info('[native-settings-bridge:api-key] received native action', {
      type: action.type,
      agent: action.agent,
      hasApiKey: action.apiKey.trim().length > 0,
      apiKeyLength: action.apiKey.trim().length,
      rawLength: action.apiKey.length,
    })
    return
  }
  if (action.type !== 'submit-harness-settings') return
  const apiKey = typeof action.values?.apiKey === 'string'
    ? action.values.apiKey
    : typeof action.apiKey === 'string'
      ? action.apiKey
      : undefined
  console.info('[native-settings-bridge:api-key] received native action', {
    type: action.type,
    provider: action.provider,
    harnessId: action.harnessId,
    setupLaneId: action.setupLaneId,
    hasValues: Boolean(action.values),
    hasApiKey: typeof apiKey === 'string' && apiKey.trim().length > 0,
    apiKeyLength: typeof apiKey === 'string' ? apiKey.trim().length : 0,
    rawLength: typeof apiKey === 'string' ? apiKey.length : 0,
  })
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function requiredString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function nativeNuxAuthMode(value: unknown): NativeNuxAuthMode {
  return value === 'signin' ? 'signin' : 'signup'
}

function nativeNuxSubscriptionProvider(value: unknown): NativeNuxSubscriptionProvider | null {
  if (
    value === 'codex-cli'
    || value === 'claude-oauth'
    || value === 'openai-codex'
    || value === 'anthropic'
    || value === 'github-copilot'
  ) {
    return value
  }
  return null
}

function nativeNuxApiKeyProvider(value: unknown): NativeNuxApiKeyProvider | null {
  if (
    value === 'codex-api-key'
    || value === 'claude-api-key'
    || value === 'cursor-api-key'
    || value === 'anthropic'
    || value === 'openai'
    || value === 'deepseek'
    || value === 'google'
    || value === 'mistral'
    || value === 'xai'
    || value === 'openrouter'
    || value === 'vercel-ai-gateway'
    || value === 'zai'
    || value === 'kimi-coding'
    || value === 'moonshotai'
    || value === 'minimax'
  ) {
    return value
  }
  return null
}

function parseNativeNuxAction(actionJson: string): NativeNuxAction {
  try {
    const parsed = JSON.parse(actionJson) as Partial<NativeNuxAction>
    if (
      parsed.type === 'start-auth'
      || parsed.type === 'startup-animation-complete'
      || parsed.type === 'auth-verification-back'
      || parsed.type === 'start-import'
      || parsed.type === 'set-default-browser'
      || parsed.type === 'show-stamp'
      || parsed.type === 'close'
    ) {
      return { type: parsed.type }
    }

    if (parsed.type === 'set-content-blocking') {
      return {
        type: 'set-content-blocking',
        enabled: parsed.enabled === true,
      }
    }

    if (parsed.type === 'reroll-stamp') {
      return {
        type: 'reroll-stamp',
        stampId: optionalString(parsed.stampId),
      }
    }

    if (parsed.type === 'auth-password') {
      const email = requiredString(parsed.email)
      const password = requiredString(parsed.password)
      if (!email || !password) return { type: 'close' }
      return {
        type: 'auth-password',
        mode: nativeNuxAuthMode(parsed.mode),
        email,
        password,
      }
    }

    if (parsed.type === 'auth-verify-email') {
      const code = requiredString(parsed.code)
      if (!code) return { type: 'close' }
      return {
        type: 'auth-verify-email',
        code,
      }
    }

    if (parsed.type === 'auth-oauth') {
      const provider = parsed.provider === 'GitHubOAuth' ? 'GitHubOAuth' : parsed.provider === 'GoogleOAuth' ? 'GoogleOAuth' : null
      if (!provider) return { type: 'close' }
      return {
        type: 'auth-oauth',
        mode: nativeNuxAuthMode(parsed.mode),
        provider,
        email: optionalString(parsed.email),
      }
    }

    if (parsed.type === 'connect-subscription') {
      const provider = nativeNuxSubscriptionProvider(parsed.provider)
      if (!provider) return { type: 'close' }
      return {
        type: 'connect-subscription',
        provider,
      }
    }

    if (parsed.type === 'cancel-subscription-connect') {
      const provider = nativeNuxSubscriptionProvider(parsed.provider)
      if (!provider) return { type: 'close' }
      return {
        type: 'cancel-subscription-connect',
        provider,
      }
    }

    if (parsed.type === 'connect-api-key') {
      const provider = nativeNuxApiKeyProvider(parsed.provider)
      const apiKey = requiredString(parsed.apiKey)
      if (!provider || !apiKey) return { type: 'close' }
      return {
        type: 'connect-api-key',
        provider,
        apiKey,
      }
    }

    if (parsed.type === 'open-device-code-url') {
      const url = requiredString(parsed.url)
      if (!url) return { type: 'close' }
      return {
        type: 'open-device-code-url',
        url,
      }
    }
  } catch {
    // fall through to close, which is the least surprising no-op action.
  }
  return { type: 'close' }
}

function load(): NativeBridgeModule | null {
  return loadNativeModule<NativeBridgeModule>('macos-settings', 'macos_settings_bridge.node')
}

export function createMacNativeSettingsBridge(): MacNativeSettingsBridge {
  return {
    showWindow(snapshot, callbacks) {
      const mod = load()
      if (!mod) return false

      return mod.showSettingsWindow(JSON.stringify(snapshot), {
        onAction: callbacks?.onAction
          ? (actionJson) => {
              const action = parseNativeAction(actionJson, NOOP_ACTION)
              logNativeSettingsApiKeyAction(action)
              callbacks.onAction?.(action)
            }
          : undefined,
        onClose: callbacks?.onClose,
      })
    },
    updateWindow(snapshot) {
      const mod = load()
      if (!mod) return false
      return mod.updateSettingsWindow(JSON.stringify(snapshot))
    },
    updateAppearance(appearance) {
      const mod = load()
      if (!mod) return false
      return mod.updateSettingsAppearance(JSON.stringify(appearance))
    },
    focusWindow() {
      return load()?.focusSettingsWindow() ?? false
    },
    closeWindow() {
      return load()?.closeSettingsWindow() ?? false
    },
    isAvailable() {
      return load() !== null
    },
    showProfileMenu(data) {
      const mod = load()
      if (!mod) return { action: null, profileId: null }
      return mod.showProfileMenu(JSON.stringify(data))
    },
    showExtensionActionsMenu(data) {
      const mod = load()
      if (!mod || typeof mod.showExtensionActionsMenu !== 'function') {
        return { action: null, extensionId: null }
      }
      const raw = mod.showExtensionActionsMenu(JSON.stringify(data))
      const action = raw?.action ?? null
      const extensionId = typeof raw?.extensionId === 'string' && raw.extensionId
        ? raw.extensionId
        : null
      const allowed: ExtensionActionsMenuAction[] = ['execute', 'pin', 'unpin']
      const safeAction = allowed.includes(action as ExtensionActionsMenuAction)
        ? (action as ExtensionActionsMenuAction)
        : null
      return {
        action: safeAction,
        extensionId: safeAction ? extensionId : null,
      }
    },
    showSiteMenu(data) {
      const mod = load()
      if (!mod) return { action: null }
      const raw = mod.showSiteMenu(JSON.stringify(data))
      const action = raw?.action ?? null
      const allowed: SiteMenuAction[] = [
        'share',
        'copy-link',
        'toggle-ads',
        'toggle-auto-pip',
        'clear-cache',
        'clear-cookies',
        'open-advanced-settings',
        'open-threat-protection-settings',
        'prune-expired-threat-rules',
        'show-certificate',
      ]
      const safeAction = allowed.includes(action as SiteMenuAction)
        ? (action as SiteMenuAction)
        : null
      return { action: safeAction }
    },
    showCertificatePanel(certificateChainDer) {
      const mod = load()
      if (!mod) return false
      return mod.showCertificatePanel(certificateChainDer)
    },
    showDeviceCodeDialog(code, url) {
      const mod = load()
      if (!mod) return false
      return mod.showDeviceCodeDialog(code, url)
    },
    showBrowserImportDialog(data) {
      const mod = load()
      if (!mod) {
        return { confirmed: false, importPasswords: false }
      }
      return mod.showBrowserImportDialog(JSON.stringify(data))
    },
    showBrowserImportProgress(data) {
      const mod = load()
      if (!mod) return false
      return mod.showBrowserImportProgress(JSON.stringify(data))
    },
    showBrowserImportOverwriteConfirmation(data) {
      const mod = load()
      if (!mod || typeof mod.showBrowserImportOverwriteConfirmation !== 'function') return false
      return mod.showBrowserImportOverwriteConfirmation(JSON.stringify(data))
    },
    closeBrowserImportDialog() {
      const mod = load()
      if (!mod) return false
      return mod.closeBrowserImportDialog()
    },
    showNuxWindow(data, callbacks) {
      const mod = load()
      if (!mod || typeof mod.showNuxWindow !== 'function') return false
      return mod.showNuxWindow(JSON.stringify(data), {
        onAction: callbacks?.onAction
          ? (actionJson) => callbacks.onAction?.(parseNativeNuxAction(actionJson))
          : undefined,
        onClose: callbacks?.onClose,
      })
    },
    updateNuxWindow(data) {
      const mod = load()
      if (!mod || typeof mod.updateNuxWindow !== 'function') return false
      return mod.updateNuxWindow(JSON.stringify(data))
    },
    focusNuxWindow() {
      const mod = load()
      if (!mod || typeof mod.focusNuxWindow !== 'function') return false
      return mod.focusNuxWindow()
    },
    closeNuxWindow() {
      const mod = load()
      if (!mod || typeof mod.closeNuxWindow !== 'function') return false
      return mod.closeNuxWindow()
    },
  }
}

import type {
  NativeSettingsAction,
  NativeSettingsSnapshot,
} from '@shared/settings/contracts'
import { loadNativeModule, parseNativeAction } from '@main/lib/native/load-native-module'

type NativeBridgeModule = {
  showSettingsWindow: (
    snapshotJson: string,
    callbacks?: { onAction?: (actionJson: string) => void; onClose?: () => void },
  ) => boolean
  updateSettingsWindow: (snapshotJson: string) => boolean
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
}

const NOOP_ACTION: NativeSettingsAction = { type: 'noop', reason: 'invalid-native-action' }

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
          ? (actionJson) => callbacks.onAction?.(parseNativeAction(actionJson, NOOP_ACTION))
          : undefined,
        onClose: callbacks?.onClose,
      })
    },
    updateWindow(snapshot) {
      const mod = load()
      if (!mod) return false
      return mod.updateSettingsWindow(JSON.stringify(snapshot))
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
  }
}

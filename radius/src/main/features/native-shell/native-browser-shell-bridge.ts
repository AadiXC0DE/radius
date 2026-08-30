import { loadNativeModule } from '@main/lib/native/load-native-module'
import type {
  NativeBrowserShellIntent,
  NativeBrowserShellState,
} from '@shared/native-shell/contracts'

interface NativeBrowserShellModule {
  showNativeBrowserShell: (
    shellId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onIntent: (intentJson: string) => void,
  ) => boolean
  updateNativeBrowserShell: (shellId: string, payloadJson: string) => boolean
  hideNativeBrowserShell: (shellId: string) => boolean
  focusNativeBrowserShellAddress: (shellId: string) => boolean
}

export interface NativeBrowserShellBridge {
  isAvailable: () => boolean
  show: (
    shellId: string,
    sourceWindowHandle: Buffer,
    state: NativeBrowserShellState,
    onIntent: (intent: NativeBrowserShellIntent) => void,
  ) => boolean
  update: (shellId: string, state: NativeBrowserShellState) => boolean
  hide: (shellId: string) => boolean
  focusAddress: (shellId: string) => boolean
}

function load(): NativeBrowserShellModule | null {
  return loadNativeModule<NativeBrowserShellModule>(
    'macos-native-browser-shell',
    'native_browser_shell_bridge.node',
  )
}

function parseIntent(raw: string): NativeBrowserShellIntent | null {
  try {
    const value = JSON.parse(raw) as Partial<NativeBrowserShellIntent>
    const shellId = typeof value.shellId === 'string' ? value.shellId.slice(0, 256) : ''
    if (!shellId) return null
    if (
      value.action === 'activate-tab' ||
      value.action === 'close-tab'
    ) {
      const tabId = Number(value.tabId)
      return Number.isInteger(tabId) && tabId > 0
        ? { shellId, action: value.action, tabId }
        : null
    }
    if (
      value.action === 'new-tab' ||
      value.action === 'go-back' ||
      value.action === 'go-forward' ||
      value.action === 'reload' ||
      value.action === 'stop'
    ) {
      return { shellId, action: value.action }
    }
    if (value.action === 'navigate') {
      return {
        shellId,
        action: 'navigate',
        value: typeof value.value === 'string' ? value.value.slice(0, 16_384) : '',
      }
    }
  } catch {
    // Malformed native callbacks are ignored at the bridge boundary.
  }
  return null
}

export function getNativeBrowserShellBridge(): NativeBrowserShellBridge {
  const moduleRef = load()
  return {
    isAvailable: () => moduleRef !== null,
    show: (shellId, sourceWindowHandle, state, onIntent) => {
      if (!moduleRef) return false
      return moduleRef.showNativeBrowserShell(
        shellId,
        sourceWindowHandle,
        JSON.stringify(state),
        (intentJson) => {
          const intent = parseIntent(intentJson)
          if (intent) onIntent(intent)
        },
      )
    },
    update: (shellId, state) => {
      return moduleRef?.updateNativeBrowserShell(shellId, JSON.stringify(state)) ?? false
    },
    hide: (shellId) => moduleRef?.hideNativeBrowserShell(shellId) ?? false,
    focusAddress: (shellId) => moduleRef?.focusNativeBrowserShellAddress(shellId) ?? false,
  }
}

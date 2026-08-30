import { loadNativeModule } from '@main/lib/native/load-native-module'
import type { NativeBrowserShellIntent, NativeBrowserShellState } from '@shared/native-shell/contracts'
import { parseNativeBrowserShellIntent } from '@shared/native-shell/intents'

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
          const intent = parseNativeBrowserShellIntent(intentJson)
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

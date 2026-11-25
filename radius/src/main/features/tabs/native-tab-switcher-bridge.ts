import { loadNativeModule } from '@main/lib/native/load-native-module'

interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

export type NativeTabSwitcherPreviewLayout =
  | {
      kind: 'leaf'
      tabId: number
      preview?: string
    }
  | {
      kind: 'split'
      axis: 'horizontal' | 'vertical'
      children: NativeTabSwitcherPreviewLayout[]
      sizes?: number[]
    }

export interface NativeTabSwitcherLabelItem {
  tabId: number
  title: string
  favicon?: string
}

export interface NativeTabSwitcherTab {
  tabId: number
  webContentsId?: number
  slotId?: string
  tabIds?: number[]
  title: string
  groupName?: string
  url: string
  favicon?: string
  /** Small source thumbnail/icon, analogous to Chromium DesktopMediaList::Source.thumbnail. */
  thumbnail?: string
  /** Large source preview, analogous to Chromium DesktopMediaList::Source.preview. */
  preview?: string
  /** Nested preview panes for split/grid slots. */
  previewLayout?: NativeTabSwitcherPreviewLayout
  /** Per-pane label chunks for split/grid slots. */
  labelItems?: NativeTabSwitcherLabelItem[]
}

export interface NativeTabSwitcherStartPayload {
  bounds: ScreenRect
  tabs: NativeTabSwitcherTab[]
  selectedIndex: number
}

export interface NativeTabSwitcherUpdatePayload {
  bounds?: ScreenRect
  tabs: NativeTabSwitcherTab[]
  selectedIndex: number
}

interface NativeTabSwitcherModule {
  consumeCancellation: (sessionId: string) => boolean
  consumeControlModifierRelease?: (sessionId: string) => boolean
  endSession: (sessionId: string) => boolean
  isControlModifierPressed?: () => boolean
  setSelectedIndex: (sessionId: string, index: number) => boolean
  startSession: (
    sessionId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
  ) => boolean
  updateSession: (sessionId: string, payloadJson: string) => boolean
}

export interface NativeTabSwitcherBridge {
  consumeCancellation: (sessionId: string) => boolean
  consumeControlModifierRelease: (sessionId: string) => boolean
  endSession: (sessionId: string) => boolean
  isAvailable: () => boolean
  isControlModifierPressed: () => boolean
  setSelectedIndex: (sessionId: string, index: number) => boolean
  startSession: (
    sessionId: string,
    sourceWindowHandle: Buffer,
    payload: NativeTabSwitcherStartPayload,
  ) => boolean
  updateSession: (sessionId: string, payload: NativeTabSwitcherUpdatePayload) => boolean
}

function load(): NativeTabSwitcherModule | null {
  return loadNativeModule<NativeTabSwitcherModule>(
    'macos-tab-switcher',
    'macos_tab_switcher_bridge.node',
  )
}

export function createNativeTabSwitcherBridge(): NativeTabSwitcherBridge {
  return {
    consumeCancellation(sessionId) {
      return load()?.consumeCancellation(sessionId) ?? false
    },
    consumeControlModifierRelease(sessionId) {
      return load()?.consumeControlModifierRelease?.(sessionId) ?? false
    },
    endSession(sessionId) {
      return load()?.endSession(sessionId) ?? false
    },
    isAvailable() {
      return load() !== null
    },
    isControlModifierPressed() {
      return load()?.isControlModifierPressed?.() ?? false
    },
    setSelectedIndex(sessionId, index) {
      return load()?.setSelectedIndex(sessionId, index) ?? false
    },
    startSession(sessionId, sourceWindowHandle, payload) {
      const mod = load()
      if (!mod) return false
      return mod.startSession(sessionId, sourceWindowHandle, JSON.stringify(payload))
    },
    updateSession(sessionId, payload) {
      const mod = load()
      if (!mod) return false
      return mod.updateSession(sessionId, JSON.stringify(payload))
    },
  }
}

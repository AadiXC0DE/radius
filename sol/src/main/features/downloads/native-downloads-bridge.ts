import type {
  NativeDownloadsAction,
  NativeDownloadsSnapshot,
} from '@shared/downloads/types'
import { loadNativeModule, parseNativeAction } from '@main/lib/native/load-native-module'

type NativeBridgeModule = {
  showDownloadsPopover: (
    snapshotJson: string,
    anchorX: number,
    anchorY: number,
    callbacks?: { onAction?: (actionJson: string) => void },
  ) => boolean
  updateDownloadsPopover: (snapshotJson: string) => boolean
  closeDownloadsPopover: () => boolean
  isDownloadsPopoverVisible: () => boolean
  showDownloadsPreviewWindow?: (snapshotJson: string) => boolean
  closeDownloadsPreviewWindow?: () => boolean
  isDownloadsPreviewWindowVisible?: () => boolean
}

export type MacNativeDownloadsBridge = {
  showPopover: (
    snapshot: NativeDownloadsSnapshot,
    anchorX: number,
    anchorY: number,
    callbacks?: { onAction?: (action: NativeDownloadsAction) => void },
  ) => boolean
  updatePopover: (snapshot: NativeDownloadsSnapshot) => boolean
  closePopover: () => boolean
  isVisible: () => boolean
  isAvailable: () => boolean
  showPreviewWindow: (snapshot: NativeDownloadsSnapshot) => boolean
  closePreviewWindow: () => boolean
  isPreviewWindowVisible: () => boolean
}

const NOOP_ACTION: NativeDownloadsAction = { type: 'noop', reason: 'invalid-native-action' }

function load(): NativeBridgeModule | null {
  return loadNativeModule<NativeBridgeModule>('macos-downloads', 'macos_downloads_bridge.node')
}

export function createMacNativeDownloadsBridge(): MacNativeDownloadsBridge {
  return {
    showPopover(snapshot, anchorX, anchorY, callbacks) {
      const mod = load()
      if (!mod) return false

      return mod.showDownloadsPopover(JSON.stringify(snapshot), anchorX, anchorY, {
        onAction: callbacks?.onAction
          ? (actionJson) => {
              setImmediate(() => {
                callbacks.onAction?.(parseNativeAction(actionJson, NOOP_ACTION))
              })
            }
          : undefined,
      })
    },
    updatePopover(snapshot) {
      const mod = load()
      if (!mod) return false
      return mod.updateDownloadsPopover(JSON.stringify(snapshot))
    },
    closePopover() {
      return load()?.closeDownloadsPopover() ?? false
    },
    isVisible() {
      return load()?.isDownloadsPopoverVisible() ?? false
    },
    isAvailable() {
      return load() !== null
    },
    showPreviewWindow(snapshot) {
      return load()?.showDownloadsPreviewWindow?.(JSON.stringify(snapshot)) ?? false
    },
    closePreviewWindow() {
      return load()?.closeDownloadsPreviewWindow?.() ?? false
    },
    isPreviewWindowVisible() {
      return load()?.isDownloadsPreviewWindowVisible?.() ?? false
    },
  }
}

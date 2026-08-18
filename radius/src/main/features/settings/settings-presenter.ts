import type {
  NativeSettingsAction,
  NativeSettingsSnapshot,
  SettingsWindowPresenter,
  SettingsWindowShowOptions,
} from '@shared/settings/contracts'

import type { MacNativeSettingsBridge } from './native-settings-bridge'
import { buildNativeSettingsSnapshot } from './settings-snapshot-builder'

export class MacNativeSettingsPresenter implements SettingsWindowPresenter {
  private latestOptions: SettingsWindowShowOptions | undefined

  constructor(
    private readonly deps: {
      bridge: MacNativeSettingsBridge
      onBridgeUnavailable?: () => void
      onAction?: (action: NativeSettingsAction) => void
      onClose?: () => void
    },
  ) {}

  show(options?: SettingsWindowShowOptions): null {
    void this.showAsync(options).catch(() => {
      this.deps.onBridgeUnavailable?.()
    })
    return null
  }

  focus(): void {
    if (!this.deps.bridge.focusWindow()) {
      this.deps.onBridgeUnavailable?.()
    }
  }

  close(): void {
    this.deps.bridge.closeWindow()
  }

  refresh(options?: SettingsWindowShowOptions, behavior?: { preserveFocus?: boolean }): null {
    void this.refreshAsync(options, behavior).catch(() => {
      this.deps.onBridgeUnavailable?.()
    })
    return null
  }

  private async showAsync(options?: SettingsWindowShowOptions): Promise<void> {
    this.latestOptions = options
    const snapshot = await this.buildSnapshot(this.latestOptions)
    const opened = this.deps.bridge.showWindow(snapshot, {
      onAction: this.deps.onAction,
      onClose: this.deps.onClose,
    })
    if (!opened) {
      this.deps.onBridgeUnavailable?.()
      throw new Error('Native settings bridge was unable to open the macOS settings window')
    }
  }

  private async refreshAsync(
    options?: SettingsWindowShowOptions,
    behavior?: { preserveFocus?: boolean },
  ): Promise<void> {
    this.latestOptions = options ? { ...this.latestOptions, ...options } : this.latestOptions
    const snapshot = await this.buildSnapshot(this.latestOptions)
    const didUpdateWindow = this.deps.bridge.updateWindow(snapshot)
    if (!didUpdateWindow) {
      this.deps.onBridgeUnavailable?.()
      throw new Error('Native settings bridge was unable to refresh the macOS settings window')
    }
    if (behavior?.preserveFocus && !this.deps.bridge.focusWindow()) {
      this.deps.onBridgeUnavailable?.()
      throw new Error('Native settings bridge was unable to refocus the macOS settings window')
    }
  }

  private async buildSnapshot(
    options?: SettingsWindowShowOptions,
  ): Promise<NativeSettingsSnapshot> {
    return await buildNativeSettingsSnapshot(options)
  }
}

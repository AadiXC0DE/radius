import type {
  NativeSettingsAction,
  NativeSettingsSnapshot,
  SettingsWindowRefreshBehavior,
  SettingsWindowPresenter,
  SettingsWindowShowOptions,
} from '@shared/settings/contracts'

import type { MacNativeSettingsBridge } from './native-settings-bridge'
import { buildNativeSettingsSnapshot } from './settings-snapshot-builder'

export class MacNativeSettingsPresenter implements SettingsWindowPresenter {
  private latestOptions: SettingsWindowShowOptions | undefined
  private snapshotGeneration = 0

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

  refresh(options?: SettingsWindowShowOptions, behavior?: SettingsWindowRefreshBehavior): null {
    void this.refreshAsync(options, behavior).catch(() => {
      this.deps.onBridgeUnavailable?.()
    })
    return null
  }

  private async showAsync(options?: SettingsWindowShowOptions): Promise<void> {
    this.latestOptions = options
    const generation = ++this.snapshotGeneration
    const snapshot = await this.buildSnapshot(this.latestOptions, { harnessAuthMode: 'cached' })
    const opened = this.deps.bridge.showWindow(snapshot, {
      onAction: this.deps.onAction,
      onClose: this.deps.onClose,
    })
    if (!opened) {
      this.deps.onBridgeUnavailable?.()
      throw new Error('Native settings bridge was unable to open the macOS settings window')
    }
    void this.refreshHarnessAuthAfterUpdate(this.latestOptions, generation)
  }

  private async refreshAsync(
    options?: SettingsWindowShowOptions,
    behavior?: SettingsWindowRefreshBehavior,
  ): Promise<void> {
    this.latestOptions = options ? { ...this.latestOptions, ...options } : this.latestOptions
    const generation = ++this.snapshotGeneration
    const snapshot = await this.buildSnapshot(
      this.latestOptions,
      behavior?.harnessAuthMode ? { harnessAuthMode: behavior.harnessAuthMode } : undefined,
    )
    if (generation !== this.snapshotGeneration) return
    const didUpdateWindow = this.deps.bridge.updateWindow(snapshot)
    if (!didUpdateWindow) {
      this.deps.onBridgeUnavailable?.()
      throw new Error('Native settings bridge was unable to refresh the macOS settings window')
    }
    if (behavior?.preserveFocus && !this.deps.bridge.focusWindow()) {
      this.deps.onBridgeUnavailable?.()
      throw new Error('Native settings bridge was unable to refocus the macOS settings window')
    }
    if (behavior?.harnessAuthMode === 'cached') {
      void this.refreshHarnessAuthAfterUpdate(this.latestOptions, generation)
    }
  }

  private async buildSnapshot(
    options?: SettingsWindowShowOptions,
    buildOptions?: { harnessAuthMode?: 'cached' | 'refresh' },
  ): Promise<NativeSettingsSnapshot> {
    return await buildNativeSettingsSnapshot(options, buildOptions)
  }

  private async refreshHarnessAuthAfterUpdate(
    options: SettingsWindowShowOptions | undefined,
    generation: number,
  ): Promise<void> {
    try {
      const snapshot = await this.buildSnapshot(options, { harnessAuthMode: 'refresh' })
      if (generation !== this.snapshotGeneration) return
      // The window is already visible. If it was closed while auth probes were
      // running, updateWindow simply returns false and no fallback is needed.
      this.deps.bridge.updateWindow(snapshot)
    } catch (error) {
      console.warn('[settings-presenter] deferred harness auth refresh failed', error)
    }
  }
}

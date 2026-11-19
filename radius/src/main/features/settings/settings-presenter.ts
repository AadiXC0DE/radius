import type {
  NativeSettingsAction,
  NativeSettingsActionReply,
  NativeSettingsSnapshot,
  SettingsWindowRefreshBehavior,
  SettingsWindowPresenter,
  SettingsWindowShowOptions,
} from '@shared/settings/contracts'

import type { MacNativeSettingsBridge } from './native-settings-bridge'
import { buildNativeSettingsSnapshot } from './settings-snapshot-builder'
import { getBrowserShellUpdateState } from '@main/lib/updates/update-controller'
import type { BrowserShellUpdateState } from '@shared/updates/contracts'
import { withNativeSettingsUpdateState } from '@shared/updates/native-update-presentation'

export class MacNativeSettingsPresenter implements SettingsWindowPresenter {
  private latestOptions: SettingsWindowShowOptions | undefined
  private snapshotGeneration = 0
  private latestSnapshot: NativeSettingsSnapshot | undefined

  constructor(
    private readonly deps: {
      bridge: MacNativeSettingsBridge
      onBridgeUnavailable?: () => void
      onAction?: (action: NativeSettingsAction) => NativeSettingsActionReply | void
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
    this.latestSnapshot = undefined
  }

  refreshUpdateState(state: BrowserShellUpdateState): void {
    if (!this.latestSnapshot) return
    this.latestSnapshot = withNativeSettingsUpdateState(this.latestSnapshot, state)
    this.deps.bridge.updateWindow(this.latestSnapshot)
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
    this.latestSnapshot = snapshot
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
    this.latestSnapshot = snapshot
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
    const snapshot = await buildNativeSettingsSnapshot(options, buildOptions)
    // Auth probes may finish after an update check/download. Never publish
    // the stale updater state captured when that full snapshot started.
    return withNativeSettingsUpdateState(snapshot, getBrowserShellUpdateState())
  }

  private async refreshHarnessAuthAfterUpdate(
    options: SettingsWindowShowOptions | undefined,
    generation: number,
  ): Promise<void> {
    try {
      const snapshot = await this.buildSnapshot(options, { harnessAuthMode: 'refresh' })
      if (generation !== this.snapshotGeneration) return
      this.latestSnapshot = snapshot
      // The window is already visible. If it was closed while auth probes were
      // running, updateWindow simply returns false and no fallback is needed.
      this.deps.bridge.updateWindow(snapshot)
    } catch (error) {
      console.warn('[settings-presenter] deferred harness auth refresh failed', error)
    }
  }
}

import type { TabLayoutPreference } from '@shared/settings/contracts'

export interface RendererTabLayoutPreferenceSnapshot {
  layout: TabLayoutPreference
  ready: boolean
  revision: number
}

export interface RendererTabLayoutPreferenceHost {
  getSettingsPreferences: () => Promise<Record<string, unknown>>
  onSettingsPreferencesUpdated: (
    listener: (preferences: Record<string, unknown>) => void,
  ) => () => void
}

const DEFAULT_TAB_LAYOUT: TabLayoutPreference = 'sidebar'

export function parseRendererTabLayoutPreference(_value: unknown): TabLayoutPreference {
  return 'sidebar'
}

/** Renderer-window owner of the persisted tab-layout preference. */
export class RendererTabLayoutPreferenceStore {
  private initialized = false
  private unsubscribeHost: (() => void) | null = null
  private snapshot: RendererTabLayoutPreferenceSnapshot = {
    layout: DEFAULT_TAB_LAYOUT,
    ready: false,
    revision: 0,
  }
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): RendererTabLayoutPreferenceSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  initialize(host: RendererTabLayoutPreferenceHost): void {
    if (this.initialized) return
    this.initialized = true
    this.unsubscribeHost = host.onSettingsPreferencesUpdated((preferences) => {
      this.resolve(preferences?.tabLayout)
    })
    void host.getSettingsPreferences()
      .then((preferences) => this.resolve(preferences?.tabLayout))
      .catch(() => this.resolve(DEFAULT_TAB_LAYOUT))
  }

  dispose(): void {
    this.unsubscribeHost?.()
    this.unsubscribeHost = null
    this.initialized = false
  }

  resolve(value: unknown): boolean {
    const layout = parseRendererTabLayoutPreference(value)
    if (this.snapshot.ready && this.snapshot.layout === layout) return false
    this.snapshot = {
      layout,
      ready: true,
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
    return true
  }
}

export const rendererTabLayoutPreferenceStore = new RendererTabLayoutPreferenceStore()

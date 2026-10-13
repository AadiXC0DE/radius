import type { NativeBrowserShellTabsSource } from './native-browser-shell-tabs-source'

export interface NativeBrowserShellTabsBridge {
  source: NativeBrowserShellTabsSource
}

/**
 * Renderer-window handoff between the tab runtime and native-shell controller.
 *
 * This replaces the former React context. It owns no tab state; it only
 * publishes the current source identity so native-shell lifetime is no longer
 * coupled to a provider in the visible component tree.
 */
export class NativeBrowserShellTabsBridgeStore {
  private snapshot: NativeBrowserShellTabsBridge | null = null
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): NativeBrowserShellTabsBridge | null => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  publish(next: NativeBrowserShellTabsBridge): boolean {
    if (this.snapshot?.source === next.source) return false

    this.snapshot = next
    this.notify()
    return true
  }

  clear(expectedSource?: NativeBrowserShellTabsSource): boolean {
    if (!this.snapshot) return false
    if (expectedSource && this.snapshot.source !== expectedSource) return false
    this.snapshot = null
    this.notify()
    return true
  }

  private notify(): void {
    for (const listener of this.listeners) listener()
  }
}

export const rendererNativeBrowserShellTabsBridgeStore =
  new NativeBrowserShellTabsBridgeStore()

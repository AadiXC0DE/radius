export interface RendererSidebarPresentationSnapshot {
  collapsed: boolean
  revision: number
}

const INITIAL_SNAPSHOT: RendererSidebarPresentationSnapshot = {
  collapsed: false,
  revision: 0,
}

/**
 * Renderer-window compatibility mirror for sidebar presentation state.
 *
 * The legacy React shell may originate this value when it is the active shell.
 * An attached AppKit shell persists and originates the value, then writes the
 * exact result here so temporary renderer geometry consumers stay aligned. It
 * never stores committed tab or workspace state.
 */
export class RendererSidebarPresentationStore {
  private snapshot = INITIAL_SNAPSHOT
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): RendererSidebarPresentationSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setCollapsed(collapsed: boolean): boolean {
    if (collapsed === this.snapshot.collapsed) return false
    this.snapshot = {
      collapsed,
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
    return true
  }

  toggle(): boolean {
    return this.setCollapsed(!this.snapshot.collapsed)
  }
}

export const rendererSidebarPresentationStore = new RendererSidebarPresentationStore()

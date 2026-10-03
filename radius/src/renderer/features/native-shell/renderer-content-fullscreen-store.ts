export type RendererContentFullscreenOwner = object

/**
 * Renderer-window semantic projection of Chromium HTML fullscreen state.
 *
 * The browser-frame runtime already receives authoritative enter/leave events,
 * so native-shell consumers subscribe here instead of observing a DOM dataset.
 * Owner-scoped values prevent an unmounted frame from clearing a replacement.
 */
export class RendererContentFullscreenStore {
  private readonly valuesByOwner = new Map<RendererContentFullscreenOwner, boolean>()
  private snapshot = false
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): boolean => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  update(owner: RendererContentFullscreenOwner, fullscreen: boolean): boolean {
    if (this.valuesByOwner.get(owner) === fullscreen) return false
    this.valuesByOwner.set(owner, fullscreen)
    return this.publishIfChanged()
  }

  release(owner: RendererContentFullscreenOwner): boolean {
    if (!this.valuesByOwner.delete(owner)) return false
    return this.publishIfChanged()
  }

  private publishIfChanged(): boolean {
    const next = Array.from(this.valuesByOwner.values()).some(Boolean)
    if (next === this.snapshot) return false
    this.snapshot = next
    for (const listener of this.listeners) listener()
    return true
  }
}

export const rendererContentFullscreenStore = new RendererContentFullscreenStore()

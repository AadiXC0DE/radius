export interface RendererWindowFullscreenSnapshot {
  fullscreen: boolean
  revision: number
}

const INITIAL_SNAPSHOT: RendererWindowFullscreenSnapshot = {
  fullscreen: false,
  revision: 0,
}

/** Renderer-window projection of Electron's native fullscreen state. */
export class RendererWindowFullscreenStore {
  private snapshot = INITIAL_SNAPSHOT
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): RendererWindowFullscreenSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  setFullscreen(fullscreen: boolean): boolean {
    if (this.snapshot.fullscreen === fullscreen) return false
    this.snapshot = {
      fullscreen,
      revision: this.snapshot.revision + 1,
    }
    for (const listener of this.listeners) listener()
    return true
  }
}

export const rendererWindowFullscreenStore = new RendererWindowFullscreenStore()

export class RendererTabPreviewStore {
  private tabId: number | null = null
  private readonly listeners = new Set<() => void>()

  readonly getSnapshot = (): number | null => this.tabId

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly set = (tabId: number | null): boolean => {
    const next = typeof tabId === 'number' && Number.isInteger(tabId) && tabId > 0
      ? tabId
      : null
    if (this.tabId === next) return false
    this.tabId = next
    for (const listener of this.listeners) listener()
    return true
  }
}

export const rendererTabPreviewStore = new RendererTabPreviewStore()

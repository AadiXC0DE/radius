// Tracks which `<contentview>` element is currently bound for each
// split cell, plus which cell is "active" (the one whose element is
// the canonical input for chat-host snapshots, tab-thumbnail
// captures, and newtab command listener wiring).
//
// This is the single source of truth for "the active contentview
// element". Consumers pull via `getActive()` or subscribe via
// `subscribeActiveChange(...)`. The previous architecture exposed a
// `setActiveContentViewElement` setter that cells had to push into;
// this module replaces that by inverting the dependency.

export type ActiveContentViewListener = (
  element: ContentViewElement | null,
) => void

export interface ActiveContentViewRegistry {
  /**
   * Bind / unbind a cell's `<contentview>` element. Pass `null` to
   * detach when the cell unmounts or transitions to a chat surface.
   * Triggers the active-change listener if `cellId` matches the
   * current active cell.
   */
  bind: (cellId: string, element: ContentViewElement | null) => void
  /**
   * Update which cell is "active" -- the one whose element should be
   * surfaced via `getActive()`. Triggers the active-change listener
   * when the resolved element changes.
   */
  setActiveCellId: (
    cellId: string | null,
    options?: { deferNotificationUntilBound?: boolean },
  ) => void
  /** Resolve the element bound to a specific cell without making it active. */
  getCell: (cellId: string | null | undefined) => ContentViewElement | null
  /** Resolve the bound cell whose contentview contains a client-space point. */
  getCellIdAtClientPoint: (point: { x: number; y: number } | null | undefined) => string | null
  /** Resolve the currently active cell's element (may be null). */
  getActive: () => ContentViewElement | null
  /** Resolve the currently active cell id. */
  getActiveCellId: () => string | null
  /**
   * Subscribe to active-element transitions. Listeners receive every
   * change to "the active element" (cell switches, rebinds, unbinds).
   * Returns an unsubscribe function.
   */
  subscribeActiveChange: (listener: ActiveContentViewListener) => () => void
  /** Clear every cell binding and active identity without replacing the registry. */
  clear: () => void
}

export function createActiveContentViewRegistry(): ActiveContentViewRegistry {
  const elements = new Map<string, ContentViewElement>()
  const listeners = new Set<ActiveContentViewListener>()
  let activeCellId: string | null = null
  let lastEmitted: ContentViewElement | null = null
  let lastEmittedCellId: string | null = null
  let lastEmittedWebContentsId: number | undefined
  let deferredNotificationCellId: string | null = null

  function resolveActive(): ContentViewElement | null {
    return activeCellId ? elements.get(activeCellId) ?? null : null
  }

  function emitIfChanged(): void {
    const next = resolveActive()
    const nextWebContentsId = next?.getBoundWebContentsId?.()
    // A visible tab switch commonly reuses one <contentview> DOM element and
    // atomically rebinds it to a different native WebContents. Element-only
    // dedupe suppresses that transition and strands pending focus requests.
    // Treat cell and native binding identity as part of the signal while
    // still deduping the later onBoundReady acknowledgement for the same bind.
    if (
      next === lastEmitted &&
      activeCellId === lastEmittedCellId &&
      nextWebContentsId === lastEmittedWebContentsId
    ) return
    lastEmitted = next
    lastEmittedCellId = activeCellId
    lastEmittedWebContentsId = nextWebContentsId
    for (const listener of listeners) {
      try {
        listener(next)
      } catch (error) {
        console.error('[active-contentview-registry] listener threw', error)
      }
    }
  }

  return {
    bind(cellId, element) {
      if (element) elements.set(cellId, element)
      else elements.delete(cellId)
      if (cellId === activeCellId) {
        if (element && deferredNotificationCellId === cellId) {
          deferredNotificationCellId = null
        }
        if (deferredNotificationCellId !== cellId) emitIfChanged()
      }
    },
    setActiveCellId(cellId, options = {}) {
      if (cellId === activeCellId) return
      activeCellId = cellId
      if (
        options.deferNotificationUntilBound === true &&
        cellId !== null &&
        !elements.has(cellId)
      ) {
        deferredNotificationCellId = cellId
        return
      }
      deferredNotificationCellId = null
      emitIfChanged()
    },
    getCell: (cellId) => (cellId ? elements.get(cellId) ?? null : null),
    getCellIdAtClientPoint(point) {
      if (!point) return null
      let match: { cellId: string; area: number } | null = null
      for (const [cellId, element] of elements) {
        const rect = element.getBoundingClientRect()
        const area = rect.width * rect.height
        if (rect.width <= 0 || rect.height <= 0) continue
        if (
          point.x < rect.left ||
          point.x > rect.right ||
          point.y < rect.top ||
          point.y > rect.bottom
        ) {
          continue
        }
        if (!match || area <= match.area) {
          match = { cellId, area }
        }
      }
      return match?.cellId ?? null
    },
    getActive: resolveActive,
    getActiveCellId: () => activeCellId,
    subscribeActiveChange(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    clear() {
      elements.clear()
      activeCellId = null
      deferredNotificationCellId = null
      emitIfChanged()
    },
  }
}

/**
 * Renderer-window service for live ContentView element bindings.
 *
 * The service owns the registry independently of React component lifetime.
 * React may currently mount the custom elements, but a stale hook/component
 * owner cannot clear or replace bindings published by its successor.
 */
export class RendererContentViewRegistryService {
  private owner: object | null = null
  private readonly registry = createActiveContentViewRegistry()
  private readonly facades = new WeakMap<object, ActiveContentViewRegistry>()

  forOwner(owner: object): ActiveContentViewRegistry {
    this.claim(owner)
    const current = this.facades.get(owner)
    if (current) return current
    const facade: ActiveContentViewRegistry = {
      bind: (cellId, element) => {
        if (this.owner === owner) this.registry.bind(cellId, element)
      },
      setActiveCellId: (cellId, options) => {
        if (this.owner === owner) this.registry.setActiveCellId(cellId, options)
      },
      getCell: (cellId) => this.owner === owner ? this.registry.getCell(cellId) : null,
      getCellIdAtClientPoint: (point) => (
        this.owner === owner ? this.registry.getCellIdAtClientPoint(point) : null
      ),
      getActive: () => this.owner === owner ? this.registry.getActive() : null,
      getActiveCellId: () => this.owner === owner ? this.registry.getActiveCellId() : null,
      subscribeActiveChange: (listener) => {
        if (this.owner !== owner) return () => {}
        return this.registry.subscribeActiveChange((element) => {
          if (this.owner === owner) listener(element)
        })
      },
      clear: () => {
        if (this.owner === owner) this.registry.clear()
      },
    }
    this.facades.set(owner, facade)
    return facade
  }

  // Passed directly to window-lifetime consumers such as the Ctrl-Tab switcher.
  // Preserve the service receiver while resolving the current owner's binding.
  readonly getActive = (): ContentViewElement | null => {
    return this.registry.getActive()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.registry.clear()
    this.owner = null
    return true
  }

  private claim(owner: object): void {
    if (this.owner === owner) return
    this.registry.clear()
    this.owner = owner
  }
}

export const rendererContentViewRegistryService = new RendererContentViewRegistryService()

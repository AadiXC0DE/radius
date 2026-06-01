import type {
  WebContentsHandle,
  WebContentsObservedState,
} from '../runtime/tab-manager.ts'

type HighlightableWebContentsHandle = WebContentsHandle & {
  readonly highlighted?: boolean
  setHighlighted?: (highlighted: boolean) => boolean
}

const lastRequestedHighlightState = new WeakMap<WebContentsHandle, boolean>()

export function syncNativeHighlightedTab(
  handles: readonly WebContentsHandle[],
  activeTabId: number | null,
  getObservedState: (handle: WebContentsHandle) => WebContentsObservedState | undefined,
): void {
  const activeHandle = activeTabId === null
    ? null
    : handles.find((handle) => handle.id === activeTabId) ?? null

  const applyHighlight = (handle: WebContentsHandle, shouldHighlight: boolean) => {
    const typed = handle as HighlightableWebContentsHandle
    if (typeof typed.setHighlighted !== 'function') return
    const observedHighlighted = getObservedState(handle)?.highlighted
    if (observedHighlighted === shouldHighlight) {
      lastRequestedHighlightState.set(handle, shouldHighlight)
      return
    }

    const lastRequested = lastRequestedHighlightState.get(handle)
    if (lastRequested === shouldHighlight) return
    if (!shouldHighlight && observedHighlighted !== true && lastRequested !== true) return

    try {
      if (typed.setHighlighted(shouldHighlight) !== false) {
        lastRequestedHighlightState.set(handle, shouldHighlight)
      }
    } catch (error) {
      console.warn('[browser-shell] failed to sync native highlighted tab state', error)
    }
  }

  if (activeHandle) {
    applyHighlight(activeHandle, true)
  }
  for (const handle of handles) {
    if (handle !== activeHandle) {
      applyHighlight(handle, false)
    }
  }
}

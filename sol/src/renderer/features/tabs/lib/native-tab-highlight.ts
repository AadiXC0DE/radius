import type {
  WebContentsHandle,
  WebContentsObservedState,
} from '../runtime/tab-manager.ts'

type HighlightableWebContentsHandle = WebContentsHandle & {
  readonly highlighted?: boolean
  setHighlighted?: (highlighted: boolean) => boolean
}

const lastRequestedHighlightState = new WeakMap<
  WebContentsHandle,
  { value: boolean; atMs: number }
>()

// How long a previous identical request suppresses a re-request. The request
// echo (native event updating the observed state) lands well within this;
// after it expires, an observed state that still contradicts the request
// means native was changed externally (tear-in, stash) and must be re-synced
// — otherwise native can wedge at zero highlighted tabs.
const HIGHLIGHT_REQUEST_ECHO_GRACE_MS = 1500

export function syncNativeHighlightedTab(
  handles: readonly WebContentsHandle[],
  activeTabId: number | null,
  getObservedState: (handle: WebContentsHandle) => WebContentsObservedState | undefined,
): void {
  const activeHandle = activeTabId === null
    ? null
    : handles.find((handle) => handle.id === activeTabId) ?? null
  const nowMs = typeof performance !== 'undefined' ? performance.now() : 0

  const applyHighlight = (handle: WebContentsHandle, shouldHighlight: boolean) => {
    const typed = handle as HighlightableWebContentsHandle
    if (typeof typed.setHighlighted !== 'function') return
    const observedHighlighted = getObservedState(handle)?.highlighted ?? typed.highlighted
    if (observedHighlighted === shouldHighlight) {
      lastRequestedHighlightState.set(handle, { value: shouldHighlight, atMs: nowMs })
      return
    }

    const lastRequested = lastRequestedHighlightState.get(handle)
    if (
      observedHighlighted === undefined &&
      lastRequested?.value === shouldHighlight &&
      nowMs - lastRequested.atMs < HIGHLIGHT_REQUEST_ECHO_GRACE_MS
    ) {
      return
    }
    if (!shouldHighlight && observedHighlighted !== true && lastRequested?.value !== true) return

    try {
      if (typed.setHighlighted(shouldHighlight) !== false) {
        lastRequestedHighlightState.set(handle, { value: shouldHighlight, atMs: nowMs })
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

/**
 * Main → host-renderer notice that the browser harness is about to inject
 * keyboard input into a page through CDP (`Input.dispatchKeyEvent`).
 *
 * Why this exists: CDP-injected keys carry `skip_if_unhandled`, so Chromium
 * never routes them through the browser-side shortcut paths (PreHandle /
 * HandleKeyboardEvent / globalShortcut). The only observer left is the page's
 * DOM, where Radius's `contentview-keybindings` preload forwards shortcut-shaped
 * keys (Esc, Cmd+F, …) to the host as "website keybindings". The DOM cannot
 * tell a synthetic key from a real one, so the host has to be told out of band.
 *
 * The notice names the exact WebContents the harness is driving. It is NOT tied
 * to the conversation's "current" tab: the agent may open or claim other tabs,
 * and every dispatch announces its own target.
 */
export const BROWSER_HARNESS_SYNTHETIC_INPUT_EVENT = 'browser-shell:browser-harness-synthetic-input'

/**
 * Grace kept after a key dispatch has round-tripped through the renderer: the
 * page's forwarded keybinding event may still be in flight to the host.
 */
export const BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS = 1_000

/**
 * Cap on the mute while a dispatch is still in flight. The hold is announced
 * before the CDP dispatch and settled to the grace once the dispatch has been
 * acknowledged, so a slow renderer (busy VM, heavy page) cannot outlive a fixed
 * window and let the agent's Escape reach Radius shortcuts. A dispatch that is
 * never acknowledged is settled by the dispatcher at this cap, so the in-flight
 * count cannot stay raised and genuine user shortcuts on the tab are muted for
 * at most this long. It must exceed the user-runtime input timeout
 * (BROWSER_RUN_INPUT_TIMEOUT_MS, 8 s): a key the runtime is still waiting on
 * must still be muted when it finally lands, otherwise a 5–8 s dispatch would
 * escape suppression.
 */
export const BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS = 10_000

export type BrowserHarnessSyntheticInputKind = 'key'

export type BrowserHarnessSyntheticInputPhase = 'start' | 'end'

export interface BrowserHarnessSyntheticInputEvent {
  /** Main-process WebContents id of the page receiving the injected input (same namespace as renderer handle ids). */
  targetWebContentsId: number
  kind: BrowserHarnessSyntheticInputKind
  /**
   * `start` (default): the dispatch is about to happen — mute for `holdMs`.
   * `end`: the dispatch was acknowledged — shorten the mute to `holdMs` of grace.
   */
  phase?: BrowserHarnessSyntheticInputPhase
  /** Suppression window, in ms, measured from receipt. */
  holdMs: number
}

export interface SyntheticInputGate {
  /** Record that `targetWebContentsId` is receiving synthetic input until `now + holdMs`. */
  mark(targetWebContentsId: number, holdMs: number, now?: number): void
  /**
   * One announced dispatch finished. When it was the last one still in flight
   * for the target, keep the mute for `graceMs` more but no longer; while
   * another dispatch is still in flight the window is left alone.
   */
  settle(targetWebContentsId: number, graceMs: number, now?: number): void
  /** True while a mark for this target is still within its hold window. */
  isActive(targetWebContentsId: number, now?: number): boolean
  /** Drop a target's mark (tab destroyed). */
  clear(targetWebContentsId: number): void
  size(): number
}

export function isBrowserHarnessSyntheticInputEvent(value: unknown): value is BrowserHarnessSyntheticInputEvent {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<BrowserHarnessSyntheticInputEvent>
  return (
    typeof event.targetWebContentsId === 'number' &&
    Number.isInteger(event.targetWebContentsId) &&
    event.targetWebContentsId > 0 &&
    event.kind === 'key' &&
    (event.phase === undefined || event.phase === 'start' || event.phase === 'end') &&
    typeof event.holdMs === 'number' &&
    Number.isFinite(event.holdMs) &&
    event.holdMs > 0
  )
}

/**
 * Per-target hold windows. Marks extend (never shorten) an existing window so a
 * rapid key sequence stays muted for the whole burst. Expired entries are
 * pruned opportunistically on every mark so the map stays bounded by the number
 * of tabs the agent touched recently.
 */
export function createSyntheticInputGate(): SyntheticInputGate {
  // `inFlight` counts announced dispatches that have not settled yet, so the
  // end of an older dispatch (one that outlived its own timeout) cannot
  // shorten the mute a newer, still-running dispatch relies on: only the last
  // in-flight dispatch's settle trims the window. An expired window resets it.
  const holds = new Map<number, { until: number; inFlight: number }>()
  const prune = (now: number) => {
    for (const [id, hold] of holds) {
      if (hold.until <= now) holds.delete(id)
    }
  }
  return {
    mark(targetWebContentsId, holdMs, now = Date.now()) {
      if (!Number.isInteger(targetWebContentsId) || targetWebContentsId <= 0) return
      if (!Number.isFinite(holdMs) || holdMs <= 0) return
      prune(now)
      const until = now + holdMs
      const existing = holds.get(targetWebContentsId)
      if (existing) {
        existing.until = Math.max(existing.until, until)
        existing.inFlight += 1
      } else {
        holds.set(targetWebContentsId, { until, inFlight: 1 })
      }
    },
    settle(targetWebContentsId, graceMs, now = Date.now()) {
      if (!Number.isInteger(targetWebContentsId) || targetWebContentsId <= 0) return
      if (!Number.isFinite(graceMs) || graceMs <= 0) return
      const hold = holds.get(targetWebContentsId)
      if (!hold) return
      if (hold.until <= now) {
        holds.delete(targetWebContentsId)
        return
      }
      hold.inFlight = Math.max(0, hold.inFlight - 1)
      if (hold.inFlight === 0) hold.until = Math.min(hold.until, now + graceMs)
    },
    isActive(targetWebContentsId, now = Date.now()) {
      const hold = holds.get(targetWebContentsId)
      if (hold === undefined) return false
      if (hold.until <= now) {
        holds.delete(targetWebContentsId)
        return false
      }
      return true
    },
    clear(targetWebContentsId) {
      holds.delete(targetWebContentsId)
    },
    size() {
      return holds.size
    },
  }
}

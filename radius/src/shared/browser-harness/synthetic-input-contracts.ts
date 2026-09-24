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
 * window and let the agent's Escape reach Radius shortcuts. The cap bounds the
 * mute if the settle never arrives (target destroyed mid-dispatch).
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
   * The dispatch finished: keep the target muted for `graceMs` more, but no
   * longer than that (a live burst re-marks and extends again).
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
  const untilByTarget = new Map<number, number>()
  const prune = (now: number) => {
    for (const [id, until] of untilByTarget) {
      if (until <= now) untilByTarget.delete(id)
    }
  }
  return {
    mark(targetWebContentsId, holdMs, now = Date.now()) {
      if (!Number.isInteger(targetWebContentsId) || targetWebContentsId <= 0) return
      if (!Number.isFinite(holdMs) || holdMs <= 0) return
      prune(now)
      const until = now + holdMs
      const existing = untilByTarget.get(targetWebContentsId) ?? 0
      untilByTarget.set(targetWebContentsId, Math.max(existing, until))
    },
    settle(targetWebContentsId, graceMs, now = Date.now()) {
      if (!Number.isInteger(targetWebContentsId) || targetWebContentsId <= 0) return
      if (!Number.isFinite(graceMs) || graceMs <= 0) return
      const existing = untilByTarget.get(targetWebContentsId)
      if (existing === undefined) return
      untilByTarget.set(targetWebContentsId, Math.min(existing, now + graceMs))
    },
    isActive(targetWebContentsId, now = Date.now()) {
      const until = untilByTarget.get(targetWebContentsId)
      if (until === undefined) return false
      if (until <= now) {
        untilByTarget.delete(targetWebContentsId)
        return false
      }
      return true
    },
    clear(targetWebContentsId) {
      untilByTarget.delete(targetWebContentsId)
    },
    size() {
      return untilByTarget.size
    },
  }
}

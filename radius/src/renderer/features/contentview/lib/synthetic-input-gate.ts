import {
  createSyntheticInputGate,
  isBrowserHarnessSyntheticInputEvent,
  type BrowserHarnessSyntheticInputEvent,
} from '@shared/browser-harness/synthetic-input-contracts'

/**
 * Host-renderer side of the synthetic-input handshake. Main announces the exact
 * WebContents it is about to drive with CDP keys; while that hold is live, the
 * host drops the page's forwarded `browser-shell:keybinding-event` for that tab
 * so agent keypresses (Escape to dismiss a modal, Cmd+F on a page…) never fire
 * Radius shortcuts such as "close side chat".
 */
const gate = createSyntheticInputGate()
let subscribed = false

export function ensureSyntheticInputSubscription(): void {
  if (subscribed || typeof window === 'undefined') return
  const api = window.browserShell?.browserHarnessSyntheticInput
  if (!api || typeof api.onEvent !== 'function') return
  subscribed = true
  api.onEvent((event) => {
    recordSyntheticInputEvent(event)
  })
}

export function recordSyntheticInputEvent(event: BrowserHarnessSyntheticInputEvent, now = Date.now()): void {
  if (!isBrowserHarnessSyntheticInputEvent(event)) return
  if (event.phase === 'end') gate.settle(event.targetWebContentsId, event.holdMs, now)
  else gate.mark(event.targetWebContentsId, event.holdMs, now)
}

/** True while the harness has recently injected keys into `webContentsId`. */
export function isSyntheticInputActiveFor(webContentsId: number, now = Date.now()): boolean {
  ensureSyntheticInputSubscription()
  return gate.isActive(webContentsId, now)
}

export function clearSyntheticInputFor(webContentsId: number): void {
  gate.clear(webContentsId)
}

export function resetSyntheticInputGateForTest(): void {
  for (let id = 0; gate.size() > 0 && id < 1_000_000; id += 1) gate.clear(id)
}

// Main announces a synthetic key once, before dispatching it, and IPC does not
// replay events to late subscribers. Subscribe when the host loads this module
// (the preload API exists before renderer code runs) so the very first agent
// key already has its mark; the lazy call in isSyntheticInputActiveFor only
// covers hosts that load without the preload API.
ensureSyntheticInputSubscription()

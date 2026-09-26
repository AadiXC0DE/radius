// Namespace import: node-side tests import the page session without an
// Electron runtime, and a named `BrowserWindow` import fails at link time there.
import * as electron from 'electron'
import type { WebContents } from 'electron'

import {
  BROWSER_HARNESS_SYNTHETIC_INPUT_EVENT,
  BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS,
  BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS,
  type BrowserHarnessSyntheticInputEvent,
  type BrowserHarnessSyntheticInputPhase,
} from '@shared/browser-harness/synthetic-input-contracts'

export type SyntheticInputAnnouncerTargets = () => Array<Pick<WebContents, 'isDestroyed' | 'send'>>

const defaultTargets: SyntheticInputAnnouncerTargets = () => {
  const BrowserWindow = (electron as { BrowserWindow?: typeof import('electron').BrowserWindow }).BrowserWindow
  if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') return []
  return BrowserWindow.getAllWindows()
    .filter((window) => !window.isDestroyed())
    .map((window) => window.webContents)
}

/**
 * Tell every host renderer that `wc` is about to receive CDP-injected keyboard
 * input (`phase: 'start'`, muted up to the cap) or that the dispatch has been
 * acknowledged (`phase: 'end'`, mute shortened to the grace). The start is sent
 * before the CDP dispatch so it is ordered ahead of the page's own
 * `browser-shell:keybinding-event` forward, which can only happen after the key
 * has round-tripped through the renderer; the end is sent after that round trip
 * so a slow renderer never outlives the mute.
 *
 * Broadcast to all windows rather than resolved to one host: the harness may be
 * driving a tab that lives in a different window than the conversation, and
 * the cost is one small IPC per window per keypress.
 */
export function announceSyntheticKeyInput(
  wc: Pick<WebContents, 'id' | 'isDestroyed'>,
  options: { phase?: BrowserHarnessSyntheticInputPhase; holdMs?: number; targets?: SyntheticInputAnnouncerTargets } = {},
): BrowserHarnessSyntheticInputEvent | null {
  if (wc.isDestroyed()) return null
  const phase = options.phase ?? 'start'
  const event: BrowserHarnessSyntheticInputEvent = {
    targetWebContentsId: wc.id,
    kind: 'key',
    phase,
    holdMs: options.holdMs ?? (phase === 'end' ? BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MS : BROWSER_HARNESS_SYNTHETIC_KEY_HOLD_MAX_MS),
  }
  for (const host of (options.targets ?? defaultTargets)()) {
    if (host.isDestroyed()) continue
    try {
      host.send(BROWSER_HARNESS_SYNTHETIC_INPUT_EVENT, event)
    } catch {
      // A host mid-teardown must not block the agent's keypress.
    }
  }
  return event
}

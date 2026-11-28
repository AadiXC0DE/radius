import type { WebContents } from 'electron'

import { validateBrowserCursorInput } from '../cursor/activity-scope.ts'
import { getBrowserPageSession } from './index.ts'
import { assertBrowserOperationActive } from './operation-scope.ts'
import { keyDefinition } from './input-dispatch.ts'
import {
  browserShortcutError,
  classifyBrowserShortcut,
  comboLabel,
  type BrowserShortcut,
  type BrowserShortcutAction,
} from './browser-shortcuts.ts'
import {
  installKeyEffectProbeSource,
  parseKeyEffectReading,
  readKeyEffectProbeSource,
  type KeyEffectChange,
  type KeyEffectReading,
} from './key-effect-probe.ts'
import type { BrowserPageInputModifiers, BrowserPageKeypressInput } from './types.ts'

/**
 * What an agent keypress did, reported for modified keys (Cmd/Ctrl/Alt) and
 * browser shortcuts. Plain keys (Enter, Tab, letters) return undefined: they
 * are the bulk of agent input and rarely silent.
 *
 * - `changed`: the page changed (`changes` says how).
 * - `handled`: a page handler claimed the key (preventDefault) without a
 *   visible change yet, e.g. it started a fetch.
 * - `browser`: the page left a browser shortcut alone and the harness ran it
 *   (`browserAction`).
 * - `none`: nothing handled the key and nothing changed. `note` says so.
 * - `unknown`: the probe could not watch the key (focus in an iframe, the
 *   page could not be read). `note` says so.
 */
export type AgentKeypressOutcome = {
  effect: 'changed' | 'handled' | 'browser' | 'none' | 'unknown'
  changes?: KeyEffectChange[]
  browserAction?: BrowserShortcutAction
  note?: string
}

/** First read after the press, then one later read before calling a press silent (debounced handlers). */
export const KEY_EFFECT_FIRST_READ_MS = 150
export const KEY_EFFECT_SECOND_READ_MS = 350
const BROWSER_ACTION_LOAD_TIMEOUT_MS = 3_000

// Notes for the cell envelope, keyed by tab, so the model sees them even when
// the script drops the keypress's return value.
const pendingNotes = new Map<number, string[]>()
const MAX_NOTES_PER_TAB = 5

function recordKeyNote(webContentsId: number, note: string): void {
  const notes = pendingNotes.get(webContentsId) ?? []
  if (notes.length >= MAX_NOTES_PER_TAB) return
  notes.push(note)
  pendingNotes.set(webContentsId, notes)
}

/** Notes recorded since the last call for this tab; clears them. */
export function takeAgentKeyNotes(webContentsId: number): string[] {
  const notes = pendingNotes.get(webContentsId) ?? []
  pendingNotes.delete(webContentsId)
  return notes
}

function isModified(modifiers: BrowserPageInputModifiers): boolean {
  return modifiers.some((modifier) => modifier === 'alt' || modifier === 'control' || modifier === 'meta')
}


export type AgentKeypressDeps = {
  platform?: NodeJS.Platform
  sleep?: (ms: number) => Promise<void>
  /** Test seam; defaults to the tab's page session. */
  session?: Pick<ReturnType<typeof getBrowserPageSession>, 'dispatchKeypress' | 'evaluatePageFunction' | 'waitForLoadState'>
  /**
   * Rechecked right before the harness navigates for a shortcut: the probe's
   * waits do not check input authority, and the agent may have been stopped
   * or lost the tab's control lease meanwhile. Throws to cancel.
   */
  assertCanNavigate?: () => void
}

function assertAgentCanNavigate(): void {
  assertBrowserOperationActive()
  validateBrowserCursorInput()
}

// One probe-and-press at a time per tab: a second press would replace the
// first one's probe, and each probe would see the other's keydown.
const tabQueues = new Map<number, Promise<unknown>>()

function serializeForTab<T>(webContentsId: number, run: () => Promise<T>): Promise<T> {
  const previous = tabQueues.get(webContentsId) ?? Promise.resolve()
  const next = previous.catch(() => undefined).then(run)
  const settled = next.catch(() => undefined)
  tabQueues.set(webContentsId, settled)
  void settled.then(() => {
    if (tabQueues.get(webContentsId) === settled) tabQueues.delete(webContentsId)
  })
  return next
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Dispatches an agent keypress, routes browser shortcuts, and reports whether
 * the press had any effect. Internal presses (fill()'s select-all, the Escape
 * in figma-copy-svg) keep calling dispatchKeypress directly.
 */
export function pressKeyForAgent(
  wc: WebContents,
  input: BrowserPageKeypressInput,
  deps: AgentKeypressDeps = {},
): Promise<AgentKeypressOutcome | undefined> {
  return serializeForTab(wc.id, () => pressKeyForAgentNow(wc, input, deps))
}

async function pressKeyForAgentNow(
  wc: WebContents,
  input: BrowserPageKeypressInput,
  deps: AgentKeypressDeps,
): Promise<AgentKeypressOutcome | undefined> {
  const session = deps.session ?? getBrowserPageSession(wc)
  const sleep = deps.sleep ?? defaultSleep
  const modifiers = [...(input.modifiers ?? [])]
  const key = keyDefinition(input.key).key
  const shortcut = classifyBrowserShortcut(key, modifiers, deps.platform)
  if (shortcut?.kind === 'reserved') throw browserShortcutError(shortcut)
  if (!shortcut && !isModified(modifiers)) {
    await session.dispatchKeypress(input)
    return undefined
  }

  const urlBefore = wc.getURL()
  const installed = await session.evaluatePageFunction(installKeyEffectProbeSource(key), [], { world: 'isolated', readonly: false })
    .then((value) => value === true)
    .catch(() => false)

  let reading: KeyEffectReading | null = null
  let disposed = !installed
  try {
    await session.dispatchKeypress(input)
    if (installed) {
      await sleep(KEY_EFFECT_FIRST_READ_MS)
      reading = await readProbe(session, false)
      if (reading && !reading.handled && reading.changes.length === 0 && !reading.inFrame) {
        await sleep(KEY_EFFECT_SECOND_READ_MS)
        reading = await readProbe(session, true)
      } else {
        await readProbe(session, true)
      }
      disposed = true
      // The probe lives in the document; a press that navigated replaced it.
      if (!reading && (wc.getURL() !== urlBefore || wc.isLoading())) {
        reading = { sawKeydown: true, handled: false, inFrame: false, changes: ['navigation'] }
      }
    }
  } finally {
    // A rejected press (the cell ended, input authority was revoked) must not
    // leave the document-wide observer and listeners behind. Page evaluation
    // does not need input authority, so this still runs.
    if (!disposed) await readProbe(session, true)
  }

  const outcome = await decide(wc, session, comboLabel(key, modifiers, deps.platform ?? process.platform), shortcut, reading, deps.assertCanNavigate ?? assertAgentCanNavigate)
  if (outcome.note) recordKeyNote(wc.id, outcome.note)
  return outcome
}

async function readProbe(session: NonNullable<AgentKeypressDeps['session']>, dispose: boolean): Promise<KeyEffectReading | null> {
  try {
    return parseKeyEffectReading(await session.evaluatePageFunction(readKeyEffectProbeSource(dispose), [], { world: 'isolated', readonly: false }))
  } catch {
    return null
  }
}

async function decide(
  wc: WebContents,
  session: NonNullable<AgentKeypressDeps['session']>,
  combo: string,
  shortcut: BrowserShortcut | null,
  reading: KeyEffectReading | null,
  assertCanNavigate: () => void,
): Promise<AgentKeypressOutcome> {
  const known = reading !== null && !reading.inFrame
  const unknownNote = (advice: string) => reading?.inFrame
    ? `Could not tell whether ${combo} did anything: focus is inside an iframe. ${advice}`
    : `Could not tell whether ${combo} did anything: the page could not be read after the press. ${advice}`

  if (reading?.handled) return { effect: 'handled', ...(reading.changes.length > 0 ? { changes: reading.changes } : {}) }

  if (shortcut?.kind === 'browser-action') {
    if (reading && reading.changes.includes('navigation')) return { effect: 'changed', changes: reading.changes }
    if (!known) {
      return { effect: 'unknown', note: unknownNote(`It was not run as a browser shortcut; call tab.${historyMethod(shortcut.action)}() if you meant ${shortcut.action}.`) }
    }
    assertCanNavigate()
    const ran = await runBrowserAction(wc, session, shortcut.action)
    return {
      effect: ran.ok ? 'browser' : 'none',
      browserAction: shortcut.action,
      note: ran.ok
        ? `${shortcut.label} is a browser shortcut the page did not handle, so the harness ran ${shortcut.action}. Next time call tab.${historyMethod(shortcut.action)}() directly.`
        : `${shortcut.label} (${shortcut.action}) did nothing: ${ran.reason}.`,
    }
  }

  // Only the page claiming the key (handled above) counts for these: a live
  // clock or a loading spinner changing the DOM is not the zoom or address
  // bar the agent asked for.
  if (shortcut?.kind === 'unsupported') {
    if (!known) return { effect: 'unknown', note: unknownNote(shortcut.guidance) }
    throw browserShortcutError(shortcut)
  }

  if (reading && reading.changes.length > 0) return { effect: 'changed', changes: reading.changes }

  if (!known) return { effect: 'unknown', note: unknownNote('Check the page before relying on it.') }
  return {
    effect: 'none',
    note: `${combo} had no visible effect: the page did not handle the key and nothing changed (DOM, focus, selection, field value, scroll, URL). Do not assume it worked; use a locator action, tab.goto(), or the page's own controls instead.`,
  }
}

function historyMethod(action: BrowserShortcutAction): string {
  return action === 'back' ? 'goBack' : action === 'forward' ? 'goForward' : 'reload'
}

type HistoryApi = {
  canGoBack?: () => boolean
  canGoForward?: () => boolean
  goBack?: () => void
  goForward?: () => void
}

async function runBrowserAction(
  wc: WebContents,
  session: NonNullable<AgentKeypressDeps['session']>,
  action: BrowserShortcutAction,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (action === 'reload') {
    wc.reload()
  } else {
    // Modern `navigationHistory` or the legacy WebContents methods; every
    // member is optional so WebContents assigns structurally (as in history.ts).
    const legacy: HistoryApi & { navigationHistory?: HistoryApi } = wc
    const api = legacy.navigationHistory ?? legacy
    const can = action === 'back' ? api.canGoBack?.() : api.canGoForward?.()
    if (can === false) return { ok: false, reason: `there is no ${action} history` }
    const go = action === 'back' ? api.goBack : api.goForward
    if (typeof go !== 'function') return { ok: false, reason: `history ${action} is unavailable` }
    go.call(api)
  }
  await session.waitForLoadState('load', BROWSER_ACTION_LOAD_TIMEOUT_MS).catch(() => undefined)
  return { ok: true }
}

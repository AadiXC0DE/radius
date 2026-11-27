import type { BrowserPageInputModifiers } from './types.ts'

/**
 * Browser-window shortcuts an agent sends as page keypresses.
 *
 * A harness keypress goes to the page only (no native key code, see
 * input-dispatch.ts), so nothing in the browser chrome handles it. Before this
 * table existed Cmd+- "zoomed", Cmd+[ "went back" and Cmd+L "focused the
 * address bar" without anything happening, and the agent went on under a wrong
 * assumption (zoom alone showed up in about 13 local transcripts).
 *
 * - `reserved`: Chromium never lets a page see these (new tab, close tab, tab
 *   switching, quit). The press is refused before anything is dispatched and
 *   the error names the harness API that does the job.
 * - `browser-action`: the page gets the key first, as in a real browser; when
 *   it does not handle it (no preventDefault) the harness runs the browser
 *   action itself (back, forward, reload).
 * - `unsupported`: the page gets the key first; when it does not handle it the
 *   press fails with the API to use instead (zoom, find, address bar).
 */
export type BrowserShortcutAction = 'back' | 'forward' | 'reload'

export type BrowserShortcut =
  | { kind: 'reserved'; label: string; guidance: string }
  | { kind: 'browser-action'; label: string; action: BrowserShortcutAction }
  | { kind: 'unsupported'; label: string; guidance: string }

const NEW_TAB = 'Open a tab with browser.tabs.open({ url, background: true }) in browser_run (or browser_navigate).'
const CLOSE_TAB = 'Agents do not close tabs. Hand a tab back with browser.tabs.release() when you are done with it.'
const SWITCH_TAB = 'Switch tabs with browser.tabs.list() and browser.tabs.claim({ ... }) (or browser_claim_tab), then act on the claimed tab.'
const ADDRESS_BAR = 'There is no address bar for agents. Navigate with tab.goto(url) in browser_run (or browser_navigate).'
const ZOOM = 'Browser zoom is not available to agents (it would change the zoom of every tab on this site). To see more of the page, scroll, take tab.screenshot(), or read tab.ax.get().'
const FIND = 'The find bar is not available to agents. Search the page with tab.findText(text), tab.searchPage(query) or tab.radiuswright.getByText(text).'
const APP = 'App shortcuts (quit, hide, minimize) are not available to agents.'
const BROWSER_DIALOG = 'Browser dialogs (print, save page, bookmark) are not available to agents.'

function has(modifiers: readonly string[], modifier: BrowserPageInputModifiers[number]): boolean {
  return modifiers.includes(modifier)
}

export function comboLabel(key: string, modifiers: readonly string[], platform: NodeJS.Platform): string {
  const names: Record<string, string> = platform === 'darwin'
    ? { control: 'Ctrl', alt: 'Option', shift: 'Shift', meta: 'Cmd' }
    : { control: 'Ctrl', alt: 'Alt', shift: 'Shift', meta: 'Meta' }
  const order = ['control', 'alt', 'shift', 'meta']
  const parts = order.filter((modifier) => modifiers.includes(modifier)).map((modifier) => names[modifier])
  return [...parts, key.length === 1 ? key.toUpperCase() : key].join('+')
}

/**
 * The browser shortcut a keypress stands for, or null for an ordinary key.
 * `key` is the DOM key name the dispatcher resolved (`'a'`, `'['`, `'ArrowLeft'`, `'F5'`).
 */
export function classifyBrowserShortcut(
  key: string,
  modifiers: readonly string[],
  platform: NodeJS.Platform = process.platform,
): BrowserShortcut | null {
  const mac = platform === 'darwin'
  const primary = has(modifiers, mac ? 'meta' : 'control')
  const other = has(modifiers, mac ? 'control' : 'meta')
  const alt = has(modifiers, 'alt')
  const shift = has(modifiers, 'shift')
  const lower = key.length === 1 ? key.toLowerCase() : key
  const label = comboLabel(key, modifiers, platform)
  const reserved = (guidance: string): BrowserShortcut => ({ kind: 'reserved', label, guidance })
  const unsupported = (guidance: string): BrowserShortcut => ({ kind: 'unsupported', label, guidance })
  const action = (value: BrowserShortcutAction): BrowserShortcut => ({ kind: 'browser-action', label, action: value })

  // Function keys and Ctrl+Tab work the same with or without the primary modifier.
  if (key === 'F5' && !alt && !other) return action('reload')
  if (key === 'F6' && modifiers.length === 0) return unsupported(ADDRESS_BAR)
  if (key === 'Tab' && has(modifiers, 'control') && !alt && !has(modifiers, 'meta')) return reserved(SWITCH_TAB)
  if (!mac && alt && !primary && !other && !shift) {
    if (key === 'ArrowLeft') return action('back')
    if (key === 'ArrowRight') return action('forward')
    if (lower === 'd') return unsupported(ADDRESS_BAR)
    if (key === 'F4') return reserved(CLOSE_TAB)
  }
  if (!primary || other) return null

  if (alt) {
    // Cmd+Option+Left/Right switches tabs on macOS; Ctrl+Alt is not a browser chord elsewhere.
    if (mac && !shift && (key === 'ArrowLeft' || key === 'ArrowRight')) return reserved(SWITCH_TAB)
    return null
  }
  if (shift) {
    if (lower === 't' || lower === 'n') return reserved(NEW_TAB)
    if (lower === 'w') return reserved(CLOSE_TAB)
    if (key === '[' || key === ']' || key === '{' || key === '}') return reserved(SWITCH_TAB)
    if (lower === 'r') return action('reload')
    if (key === '+' || key === '=') return unsupported(ZOOM)
    if (lower === 'g') return unsupported(FIND)
    return null
  }
  if (lower === 't' || lower === 'n') return reserved(NEW_TAB)
  if (lower === 'w') return reserved(CLOSE_TAB)
  if (/^[1-9]$/.test(key)) return reserved(SWITCH_TAB)
  if (!mac && (key === 'PageUp' || key === 'PageDown')) return reserved(SWITCH_TAB)
  if (mac && (lower === 'q' || lower === 'h' || lower === 'm')) return reserved(APP)
  if (lower === 'l') return unsupported(ADDRESS_BAR)
  if (key === '[') return action('back')
  if (key === ']') return action('forward')
  if (lower === 'r') return action('reload')
  if (key === '-' || key === '=' || key === '+' || key === '0') return unsupported(ZOOM)
  if (lower === 'f' || lower === 'g') return unsupported(FIND)
  if (lower === 'p' || lower === 's' || lower === 'd') return unsupported(BROWSER_DIALOG)
  return null
}

export function browserShortcutError(shortcut: Extract<BrowserShortcut, { kind: 'reserved' | 'unsupported' }>, handledNote = ''): Error {
  const what = shortcut.kind === 'reserved'
    ? `${shortcut.label} is a browser shortcut that never reaches the page, so the keypress was not sent.`
    : `${shortcut.label} is a browser shortcut and the page did not handle it, so nothing happened.`
  return new Error(`${what}${handledNote} ${shortcut.guidance}`)
}

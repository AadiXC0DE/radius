import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import type { IDisposable, ITheme } from '@xterm/xterm'

import type { BrowserShellTerminalSnapshot } from '@shared/terminal/contracts'

import {
  DEFAULT_TERMINAL_ROWS,
} from './terminal-constants'
import type { TerminalSize } from './terminal-types'

/**
 * Module-level registry of live xterm views, keyed by
 * `<sessionKey>::<retentionScope>`. The browser shell renders only the
 * active tab's React tree, so terminal surfaces unmount on every tab
 * switch — retaining the xterm instance and its DOM host here (VS Code
 * style: detach, don't dispose) preserves scrollback, scroll position,
 * and selection across remounts, and keeps streaming pty data into the
 * buffer while the surface is hidden.
 *
 * A view is disposed only when its pty session ends: an explicit
 * terminal-tab close, or the owning browser tab(s) closing (see
 * `terminal-session-lifecycle`).
 */
export interface RetainedTerminalView {
  terminal: Terminal
  fitAddon: FitAddon
  /** Detachable DOM node the xterm renders into; reparented on each mount. */
  host: HTMLDivElement
  /** Whether `terminal.open(host)` ran (deferred to the first connected mount). */
  opened: boolean
  inputDisposable: IDisposable
  /** Observer of the currently mounted container; null while detached. */
  resizeObserver: ResizeObserver | null
  offData: (() => void) | null
  offState: (() => void) | null
  startedSessionKey: string | null
  startToken: symbol | null
  snapshot: BrowserShellTerminalSnapshot | null
  lastSize: TerminalSize | null
  /** Set by the currently mounted surface; cleared on detach. */
  onSnapshotChanged: ((snapshot: BrowserShellTerminalSnapshot | null) => void) | null
}

const retainedViews = new Map<string, RetainedTerminalView>()

export type TerminalDocumentTheme = 'light' | 'dark'

const XTERM_LIGHT_THEME: ITheme = {
  background: '#ffffff',
  black: '#24292f',
  blue: '#0969da',
  brightBlack: '#57606a',
  brightBlue: '#218bff',
  brightCyan: '#3192aa',
  brightGreen: '#1a7f37',
  brightMagenta: '#8250df',
  brightRed: '#cf222e',
  brightWhite: '#f6f8fa',
  brightYellow: '#9a6700',
  cursor: '#111827',
  cyan: '#1b7c83',
  foreground: '#24292f',
  green: '#116329',
  magenta: '#8250df',
  red: '#cf222e',
  selectionBackground: '#dbeafe',
  white: '#eaeef2',
  yellow: '#9a6700',
}

const XTERM_DARK_THEME: ITheme = {
  background: '#0a0a0a',
  black: '#1f2937',
  blue: '#60a5fa',
  brightBlack: '#6b7280',
  brightBlue: '#93c5fd',
  brightCyan: '#67e8f9',
  brightGreen: '#6ee7b7',
  brightMagenta: '#d8b4fe',
  brightRed: '#fca5a5',
  brightWhite: '#ffffff',
  brightYellow: '#fcd34d',
  cursor: '#f9fafb',
  cyan: '#22d3ee',
  foreground: '#e5e7eb',
  green: '#34d399',
  magenta: '#c084fc',
  red: '#f87171',
  selectionBackground: '#1d4ed8',
  white: '#e5e7eb',
  yellow: '#fbbf24',
}

function getXtermTheme(documentTheme: TerminalDocumentTheme): ITheme {
  return documentTheme === 'dark' ? XTERM_DARK_THEME : XTERM_LIGHT_THEME
}

export function setRetainedTerminalTheme(documentTheme: TerminalDocumentTheme): void {
  const theme = getXtermTheme(documentTheme)
  for (const view of retainedViews.values()) {
    view.terminal.options.theme = theme
  }
}

export function buildTerminalViewRetainKey(
  sessionKey: string,
  retentionScope: string,
): string {
  return `${sessionKey}::${retentionScope}`
}

function createXterm(documentTheme: TerminalDocumentTheme): Terminal {
  return new Terminal({
    allowProposedApi: false,
    convertEol: false,
    cursorBlink: true,
    cursorStyle: 'bar',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
    fontSize: 12,
    lineHeight: 1.35,
    rows: DEFAULT_TERMINAL_ROWS,
    scrollback: 5_000,
    tabStopWidth: 8,
    theme: getXtermTheme(documentTheme),
  })
}

export function writeToRetainedTerminalSession(
  view: RetainedTerminalView,
  data: string,
): void {
  const terminalId = view.snapshot?.id
  if (!terminalId) return
  void window.browserShell.terminal.write({ terminalId, data }).then((response) => {
    if (!response.success) view.terminal.writeln(`\r\n${response.error}`)
  })
}

export function getRetainedTerminalView(retainKey: string): RetainedTerminalView | null {
  return retainedViews.get(retainKey) ?? null
}

/**
 * Record the latest session snapshot on the view and notify the
 * currently mounted surface (if any). Detached views keep absorbing
 * snapshot updates so a remount resumes from current state.
 */
export function applyRetainedViewSnapshot(
  view: RetainedTerminalView,
  next: BrowserShellTerminalSnapshot | null,
): void {
  view.snapshot = next
  view.onSnapshotChanged?.(next)
}

export function acquireRetainedTerminalView(
  retainKey: string,
  documentTheme: TerminalDocumentTheme = 'light',
): RetainedTerminalView {
  const existing = retainedViews.get(retainKey)
  if (existing) return existing

  const terminal = createXterm(documentTheme)
  const fitAddon = new FitAddon()
  terminal.loadAddon(fitAddon)
  const host = document.createElement('div')
  host.className = 'terminal-view-host'
  host.style.width = '100%'
  host.style.height = '100%'

  const view: RetainedTerminalView = {
    terminal,
    fitAddon,
    host,
    opened: false,
    inputDisposable: terminal.onData((data) => {
      writeToRetainedTerminalSession(view, data)
    }),
    resizeObserver: null,
    offData: null,
    offState: null,
    startedSessionKey: null,
    startToken: null,
    snapshot: null,
    lastSize: null,
    onSnapshotChanged: null,
  }
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true
    if (!event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return true
    if (event.key !== 'Backspace') return true
    event.preventDefault()
    writeToRetainedTerminalSession(view, '\u0015')
    return false
  })
  retainedViews.set(retainKey, view)
  return view
}

export function disposeRetainedTerminalView(retainKey: string): void {
  const view = retainedViews.get(retainKey)
  if (!view) return
  retainedViews.delete(retainKey)
  view.resizeObserver?.disconnect()
  view.onSnapshotChanged = null
  view.inputDisposable.dispose()
  view.offData?.()
  view.offState?.()
  view.terminal.dispose()
  view.host.remove()
}

export function disposeRetainedTerminalViewsForSession(sessionKey: string): void {
  const prefix = `${sessionKey}::`
  for (const retainKey of [...retainedViews.keys()]) {
    if (retainKey.startsWith(prefix)) disposeRetainedTerminalView(retainKey)
  }
}

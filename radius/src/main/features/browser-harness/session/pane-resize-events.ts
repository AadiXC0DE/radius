import { EventEmitter } from 'node:events'

import { ipcMain, type IpcMainEvent } from 'electron'

import {
  BROWSER_HARNESS_PANE_RESIZED_CHANNEL,
  type BrowserHarnessPaneResizedEvent,
} from '@shared/browser-harness/pane-contracts'

export type PaneSize = { width: number; height: number }

// Keyed by the page WebContents id the shell reported for. Agent pages subscribe
// for the tab they drive; the shell emits for every bound ContentView, so most
// events have no listener and cost nothing.
const paneResizeEmitter = new EventEmitter()
paneResizeEmitter.setMaxListeners(0)

export function hasBrowserHarnessPaneResizeListeners(): boolean {
  return paneResizeEmitter.eventNames().length > 0
}

function finitePositive(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null
}

export function onBrowserHarnessPaneResized(webContentsId: number, listener: (pane: PaneSize) => void): () => void {
  const key = String(webContentsId)
  paneResizeEmitter.on(key, listener)
  return () => {
    paneResizeEmitter.removeListener(key, listener)
  }
}

/** Test/diagnostic hook: deliver a pane size as if the shell had reported it. */
export function emitBrowserHarnessPaneResized(event: BrowserHarnessPaneResizedEvent): boolean {
  const width = finitePositive(event?.width)
  const height = finitePositive(event?.height)
  const webContentsId = finitePositive(event?.webContentsId)
  if (width === null || height === null || webContentsId === null) return false
  return paneResizeEmitter.emit(String(webContentsId), { width, height })
}

export function registerBrowserHarnessPaneResizeHandlers(): void {
  ipcMain.on(BROWSER_HARNESS_PANE_RESIZED_CHANNEL, (_event: IpcMainEvent, payload: BrowserHarnessPaneResizedEvent) => {
    emitBrowserHarnessPaneResized(payload)
  })
}

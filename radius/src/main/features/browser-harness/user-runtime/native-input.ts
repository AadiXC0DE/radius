import type { WebContents } from 'electron'

import type {
  BrowserHarnessCursorAction,
  BrowserHarnessCursorPoint,
} from '@shared/browser-harness/cursor-contracts'

import type {
  BrowserRunClickInput,
  BrowserRunDragInput,
  BrowserRunKeypressInput,
  BrowserRunScrollInput,
} from './inputs.ts'
import { pressKeyForAgent, type AgentKeypressOutcome } from '../page-session/agent-keypress.ts'
import { getBrowserPageSession } from '../page-session/index.ts'

export type BrowserRunCursorMoveInput = {
  action: BrowserHarnessCursorAction
  x: number
  y: number
  path?: BrowserHarnessCursorPoint[]
}

export type BrowserRunCursorMove = (input: BrowserRunCursorMoveInput) => Promise<void>

export async function showBrowserRunCursor(
  cursorMove: BrowserRunCursorMove | undefined,
  input: BrowserRunCursorMoveInput,
): Promise<void> {
  if (!cursorMove) return
  await cursorMove(input).catch(() => undefined)
}

export async function sendClickToWebContents(
  wc: WebContents,
  input: BrowserRunClickInput,
  cursorMove?: BrowserRunCursorMove,
  action: BrowserHarnessCursorAction = 'click',
): Promise<void> {
  await showBrowserRunCursor(cursorMove, { action, x: input.x, y: input.y })
  await getBrowserPageSession(wc).dispatchMouseClick(input)
}

export async function sendDoubleClickToWebContents(
  wc: WebContents,
  input: BrowserRunClickInput,
  cursorMove?: BrowserRunCursorMove,
  action: BrowserHarnessCursorAction = 'double_click',
): Promise<void> {
  await showBrowserRunCursor(cursorMove, { action, x: input.x, y: input.y })
  await getBrowserPageSession(wc).dispatchDoubleClick(input)
}

export async function sendDragToWebContents(
  wc: WebContents,
  input: BrowserRunDragInput,
  cursorMove?: BrowserRunCursorMove,
): Promise<void> {
  const [first] = input.path
  await showBrowserRunCursor(cursorMove, {
    action: 'drag',
    x: first.x,
    y: first.y,
    path: input.path,
  })
  await getBrowserPageSession(wc).dispatchDrag(input)
}

export async function sendKeypressToWebContents(wc: WebContents, input: BrowserRunKeypressInput): Promise<AgentKeypressOutcome | undefined> {
  return pressKeyForAgent(wc, input)
}

export async function sendScrollToWebContents(
  wc: WebContents,
  input: BrowserRunScrollInput,
  cursorMove?: BrowserRunCursorMove,
  action: BrowserHarnessCursorAction = 'scroll',
): Promise<{ x: number; y: number; deltaX: number; deltaY: number }> {
  const viewport = input.x === undefined || input.y === undefined
    ? await getBrowserPageSession(wc).getViewport()
    : { width: 0, height: 0 }
  const x = input.x ?? Math.max(0, Math.floor(Number(viewport.width) / 2) || 0)
  const y = input.y ?? Math.max(0, Math.floor(Number(viewport.height) / 2) || 0)
  await showBrowserRunCursor(cursorMove, { action, x, y })
  await getBrowserPageSession(wc).dispatchWheel({ x, y, deltaX: input.deltaX, deltaY: input.deltaY })
  return { x, y, deltaX: input.deltaX, deltaY: input.deltaY }
}

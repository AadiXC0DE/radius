import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { pressKeyForAgent } from '../../page-session/agent-keypress.ts'
import { withInputTimeout } from '../../operations/browser-harness-utils.ts'
import { BROWSER_RUN_INPUT_TIMEOUT_MS } from '../constants.ts'
import {
  parseBrowserRunClickInput,
  parseBrowserRunDragInput,
  parseBrowserRunKeypressInput,
  parseBrowserRunMoveInput,
  parseBrowserRunScrollInput,
  parseBrowserRunTypeInput,
  type BrowserRunTypeInput,
} from '../inputs.ts'
import {
  sendClickToWebContents,
  sendDoubleClickToWebContents,
  sendDragToWebContents,
  sendScrollToWebContents,
  showBrowserRunCursor,
  type BrowserRunCursorMove,
} from '../native-input.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'

export type CuaFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
  recordAction?: BrowserRunActionTraceRecorder
}

/**
 * Native-coordinate "computer use agent" surface. Each entry shows the cursor
 * decoration, dispatches through `sendInputEvent`-equivalent CDP commands,
 * and returns a normalised `{ ok: true, action, ... }` payload.
 */
export function createCuaFacade(options: CuaFacadeOptions): Record<string, unknown> {
  const { wc } = options
  return {
    click: async (input: unknown, ...rest: unknown[]) => {
      const parsed = parseBrowserRunClickInput(input, ...rest)
      await withInputTimeout(() => sendClickToWebContents(wc, parsed, options.cursor?.move), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.cua.click')
      await options.recordAction?.({
        action: 'CLICK',
        source: 'tab.cua.click',
        ok: true,
        target: `viewport (${Math.round(parsed.x)}, ${Math.round(parsed.y)})`,
        x: parsed.x,
        y: parsed.y,
        button: parsed.button,
        clickCount: parsed.clickCount,
      })
      return { ok: true, action: 'click', x: parsed.x, y: parsed.y, button: parsed.button, clickCount: parsed.clickCount }
    },
    doubleClick: async (input: unknown, ...rest: unknown[]) => {
      const parsed = { ...parseBrowserRunClickInput(input, ...rest), clickCount: 2 }
      await withInputTimeout(() => sendDoubleClickToWebContents(wc, parsed, options.cursor?.move), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.cua.doubleClick')
      await options.recordAction?.({
        action: 'DOUBLE_CLICK',
        source: 'tab.cua.doubleClick',
        ok: true,
        target: `viewport (${Math.round(parsed.x)}, ${Math.round(parsed.y)})`,
        x: parsed.x,
        y: parsed.y,
        button: parsed.button,
        clickCount: 2,
      })
      return { ok: true, action: 'double_click', x: parsed.x, y: parsed.y, button: parsed.button, clickCount: 2 }
    },
    move: async (input: unknown, ...rest: unknown[]) => {
      const parsed = parseBrowserRunMoveInput(input, ...rest)
      await withInputTimeout(async () => {
        await showBrowserRunCursor(options.cursor?.move, { action: 'move', x: parsed.x, y: parsed.y })
        await getBrowserPageSession(wc).dispatchMouseMove({ x: parsed.x, y: parsed.y })
      }, BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.cua.move')
      await options.recordAction?.({
        action: 'MOVE',
        source: 'tab.cua.move',
        ok: true,
        target: `viewport (${Math.round(parsed.x)}, ${Math.round(parsed.y)})`,
        x: parsed.x,
        y: parsed.y,
      })
      return { ok: true, action: 'move', x: parsed.x, y: parsed.y }
    },
    drag: async (input: unknown) => {
      const parsed = parseBrowserRunDragInput(input)
      await withInputTimeout(() => sendDragToWebContents(wc, parsed, options.cursor?.move), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.cua.drag')
      await options.recordAction?.({
        action: 'DRAG',
        source: 'tab.cua.drag',
        ok: true,
        pointCount: parsed.path.length,
        button: parsed.button,
        modifiers: parsed.modifiers,
      })
      return {
        ok: true,
        action: 'drag',
        pointCount: parsed.path.length,
        button: parsed.button,
        modifiers: parsed.modifiers,
      }
    },
    type: async (input: string | BrowserRunTypeInput) => {
      const parsed = parseBrowserRunTypeInput(input)
      await withInputTimeout(() => getBrowserPageSession(wc).insertText(parsed.text), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.cua.type')
      await options.recordAction?.({
        action: 'TYPE',
        source: 'tab.cua.type',
        ok: true,
        charCount: parsed.text.length,
        value: parsed.text,
      })
      return { ok: true, charCount: parsed.text.length }
    },
    keypress: async (input: unknown) => {
      const parsed = parseBrowserRunKeypressInput(input)
      const outcome = await withInputTimeout(() => pressKeyForAgent(wc, parsed), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.cua.keypress')
      await options.recordAction?.({
        action: 'KEYPRESS',
        source: 'tab.cua.keypress',
        ok: true,
        key: parsed.key,
        modifiers: parsed.modifiers,
        ...(outcome ? { keyEffect: outcome.effect } : {}),
      })
      return { ok: true, key: parsed.key, modifiers: parsed.modifiers, ...outcome }
    },
    scroll: async (input: unknown, ...rest: unknown[]) => {
      const parsed = parseBrowserRunScrollInput(input, ...rest)
      const scrolled = await withInputTimeout(() => sendScrollToWebContents(wc, parsed, options.cursor?.move, 'scroll'), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.cua.scroll')
      await options.recordAction?.({
        action: 'SCROLL',
        source: 'tab.cua.scroll',
        ok: true,
        deltaX: parsed.deltaX,
        deltaY: parsed.deltaY,
      })
      return { ok: true, ...scrolled }
    },
  }
}

import type { Rectangle, WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { pressKeyForAgent } from '../../page-session/agent-keypress.ts'
import { withInputTimeout } from '../../operations/browser-harness-utils.ts'
import {
  BROWSER_RUN_INPUT_TIMEOUT_MS,
  BROWSER_RUN_VISIBLE_DOM_LIMIT,
} from '../constants.ts'
import {
  parseBrowserRunClickInput,
  parseBrowserRunDomNodeInput,
  parseBrowserRunDomScrollInput,
  parseBrowserRunKeypressInput,
  parseBrowserRunTypeInput,
  type BrowserRunDomNodeInput,
  type BrowserRunTypeInput,
} from '../inputs.ts'
import {
  sendClickToWebContents,
  sendDoubleClickToWebContents,
  sendScrollToWebContents,
  showBrowserRunCursor,
  type BrowserRunCursorMove,
} from '../native-input.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'

export type DomCuaFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
  getVisibleDom: (maxChars: number) => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
}

async function resolveNodeCenter(wc: WebContents, nodeId: string, label: string): Promise<{ x: number; y: number; rect: Rectangle }> {
  const rect = await withInputTimeout(() => getBrowserPageSession(wc).resolveDomNodeRect(nodeId), BROWSER_RUN_INPUT_TIMEOUT_MS, label) as Rectangle | null
  if (!rect) throw new Error(`${label} could not resolve visible node_id ${nodeId}.`)
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, rect }
}

/**
 * Node-id based "DOM CUA" surface: same recipe as `cua.ts`, but the input is
 * a `node_id` produced by `tab.dom_cua.get_visible_dom()` rather than viewport
 * coordinates. Each call resolves the node geometry, decorates the cursor,
 * then dispatches the native input event.
 */
export function createDomCuaFacade(options: DomCuaFacadeOptions): Record<string, unknown> {
  const { wc } = options
  return {
    get_visible_dom: (visibleOptions: { maxChars?: number } = {}) => options.getVisibleDom(visibleOptions.maxChars ?? BROWSER_RUN_VISIBLE_DOM_LIMIT),
    click: async (input: unknown) => {
      const { nodeId } = parseBrowserRunDomNodeInput(input, 'tab.dom_cua.click')
      const { x, y } = await resolveNodeCenter(wc, nodeId, 'tab.dom_cua.click')
      const parsed = parseBrowserRunClickInput({ x, y })
      await sendClickToWebContents(wc, parsed, options.cursor?.move, 'dom_click')
      await options.recordAction?.({
        action: 'CLICK',
        source: 'tab.dom_cua.click',
        ok: true,
        target: `node ${nodeId}`,
        node_id: nodeId,
        x: parsed.x,
        y: parsed.y,
      })
      return { ok: true, action: 'dom_click', node_id: nodeId, x: parsed.x, y: parsed.y }
    },
    doubleClick: async (input: unknown) => {
      const { nodeId } = parseBrowserRunDomNodeInput(input, 'tab.dom_cua.doubleClick')
      const { x, y } = await resolveNodeCenter(wc, nodeId, 'tab.dom_cua.doubleClick')
      const parsed = parseBrowserRunClickInput({ x, y, clickCount: 2 })
      await sendDoubleClickToWebContents(wc, parsed, options.cursor?.move, 'dom_double_click')
      await options.recordAction?.({
        action: 'DOUBLE_CLICK',
        source: 'tab.dom_cua.doubleClick',
        ok: true,
        target: `node ${nodeId}`,
        node_id: nodeId,
        x: parsed.x,
        y: parsed.y,
        clickCount: 2,
      })
      return { ok: true, action: 'dom_double_click', node_id: nodeId, x: parsed.x, y: parsed.y }
    },
    scroll: async (input: unknown) => {
      const parsed = parseBrowserRunDomScrollInput(input)
      if (parsed.nodeId) {
        const ok = await withInputTimeout(async () => {
          const rect = await getBrowserPageSession(wc).resolveDomNodeRect(parsed.nodeId ?? '').catch(() => null) as Rectangle | null
          if (rect) {
            await showBrowserRunCursor(options.cursor?.move, {
              action: 'dom_scroll',
              x: rect.x + rect.width / 2,
              y: rect.y + rect.height / 2,
            })
          }
          return getBrowserPageSession(wc).scrollDomNode(parsed.nodeId ?? '', parsed.deltaX, parsed.deltaY)
        }, BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.dom_cua.scroll')
        if (!ok) throw new Error(`tab.dom_cua.scroll could not resolve scrollable node_id ${parsed.nodeId}.`)
        await options.recordAction?.({
          action: 'SCROLL',
          source: 'tab.dom_cua.scroll',
          ok: true,
          target: `node ${parsed.nodeId}`,
          node_id: parsed.nodeId,
          deltaX: parsed.deltaX,
          deltaY: parsed.deltaY,
        })
        return { ok: true, action: 'dom_scroll', node_id: parsed.nodeId, deltaX: parsed.deltaX, deltaY: parsed.deltaY }
      }
      const scrolled = await sendScrollToWebContents(wc, parsed, options.cursor?.move, 'dom_scroll')
      await options.recordAction?.({
        action: 'SCROLL',
        source: 'tab.dom_cua.scroll',
        ok: true,
        deltaX: parsed.deltaX,
        deltaY: parsed.deltaY,
      })
      return { ok: true, action: 'dom_scroll', ...scrolled }
    },
    type: async (input: BrowserRunDomNodeInput & BrowserRunTypeInput) => {
      const { nodeId } = parseBrowserRunDomNodeInput(input, 'tab.dom_cua.type')
      const { x, y } = await resolveNodeCenter(wc, nodeId, 'tab.dom_cua.type')
      await sendClickToWebContents(
        wc,
        parseBrowserRunClickInput({ x, y }),
        options.cursor?.move,
        'dom_type',
      )
      const parsed = parseBrowserRunTypeInput(input)
      await getBrowserPageSession(wc).insertText(parsed.text)
      await options.recordAction?.({
        action: 'TYPE',
        source: 'tab.dom_cua.type',
        ok: true,
        target: `node ${nodeId}`,
        node_id: nodeId,
        x,
        y,
        charCount: parsed.text.length,
        value: parsed.text,
      })
      return { ok: true, action: 'dom_type', node_id: nodeId, charCount: parsed.text.length }
    },
    keypress: async (input: unknown) => {
      const parsed = parseBrowserRunKeypressInput(input)
      const outcome = await pressKeyForAgent(wc, parsed)
      await options.recordAction?.({
        action: 'KEYPRESS',
        source: 'tab.dom_cua.keypress',
        ok: true,
        key: parsed.key,
        modifiers: parsed.modifiers,
        ...(outcome ? { keyEffect: outcome.effect } : {}),
      })
      return { ok: true, key: parsed.key, modifiers: parsed.modifiers, ...outcome }
    },
  }
}

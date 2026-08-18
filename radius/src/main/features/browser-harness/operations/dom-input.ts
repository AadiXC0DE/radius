import type { Rectangle } from 'electron'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { showCursorBeforeInput } from '../cursor/browser-harness-cursor-input.ts'
import { getBrowserPageSession } from '../page-session/index.ts'
import { browserSessions } from '../session/index.ts'

import { BROWSER_INPUT_TIMEOUT_MS } from './browser-harness-constants.ts'
import {
  parseBrowserDomNodeInput,
  parseBrowserDomScrollInput,
} from './browser-harness-inputs.ts'
import { getBrowserHarnessViewportInfo } from './browser-harness-observation.ts'
import { withTimeout } from './browser-harness-utils.ts'

import { withActionObservation } from './shared.ts'

export async function domClick(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { nodeId } = parseBrowserDomNodeInput(input, 'browser_dom_click')
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  const rect = await withTimeout(
    getBrowserPageSession(wc).resolveDomNodeRect(nodeId),
    BROWSER_INPUT_TIMEOUT_MS,
    'browser_dom_click',
  ) as Rectangle | null
  if (!rect) throw new Error(`browser_dom_click could not resolve visible node_id ${nodeId}.`)
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  return withActionObservation(context, wc, 'browser_dom_click', {
    action: 'dom_click',
    node_id: nodeId,
    x,
    y,
  }, async () => {
    await showCursorBeforeInput(context, wc, { action: 'dom_click', x, y })
    await getBrowserPageSession(wc).dispatchMouseClick({ x, y, button: 'left', clickCount: 1 })
  })
}

export async function domDoubleClick(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { nodeId } = parseBrowserDomNodeInput(input, 'browser_dom_double_click')
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  const rect = await withTimeout(
    getBrowserPageSession(wc).resolveDomNodeRect(nodeId),
    BROWSER_INPUT_TIMEOUT_MS,
    'browser_dom_double_click',
  ) as Rectangle | null
  if (!rect) throw new Error(`browser_dom_double_click could not resolve visible node_id ${nodeId}.`)
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  return withActionObservation(context, wc, 'browser_dom_double_click', {
    action: 'dom_double_click',
    node_id: nodeId,
    x,
    y,
  }, async () => {
    await showCursorBeforeInput(context, wc, { action: 'dom_double_click', x, y })
    await getBrowserPageSession(wc).dispatchDoubleClick({ x, y, button: 'left' })
  })
}

export async function domScroll(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const parsed = parseBrowserDomScrollInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  if (parsed.nodeId) {
    const rect = await withTimeout(
      getBrowserPageSession(wc).resolveDomNodeRect(parsed.nodeId).catch(() => null),
      BROWSER_INPUT_TIMEOUT_MS,
      'browser_dom_scroll',
    ) as Rectangle | null
    const cursorPoint = rect
      ? {
          x: rect.x + rect.width / 2,
          y: rect.y + rect.height / 2,
        }
      : null
    return withActionObservation(context, wc, 'browser_dom_scroll', {
      action: 'dom_scroll',
      node_id: parsed.nodeId,
      ...(cursorPoint ? { x: cursorPoint.x, y: cursorPoint.y } : {}),
      deltaX: parsed.deltaX,
      deltaY: parsed.deltaY,
    }, async () => {
      if (cursorPoint) {
        await showCursorBeforeInput(context, wc, {
          action: 'dom_scroll',
          x: cursorPoint.x,
          y: cursorPoint.y,
        })
      }
      const resolved = Boolean(await getBrowserPageSession(wc).scrollDomNode(parsed.nodeId ?? '', parsed.deltaX, parsed.deltaY))
      if (!resolved) throw new Error(`browser_dom_scroll could not resolve scrollable node_id ${parsed.nodeId}.`)
    })
  }
  const scrollInput = {
    ...(parsed.x === undefined ? {} : { x: parsed.x }),
    ...(parsed.y === undefined ? {} : { y: parsed.y }),
    deltaX: parsed.deltaX,
    deltaY: parsed.deltaY,
  }
  const viewport = await getBrowserHarnessViewportInfo(wc)
  const x = parsed.x ?? Math.max(0, Math.floor(viewport.width / 2))
  const y = parsed.y ?? Math.max(0, Math.floor(viewport.height / 2))
  return withActionObservation(context, wc, 'browser_dom_scroll', {
    action: 'dom_scroll',
    x,
    y,
    deltaX: parsed.deltaX,
    deltaY: parsed.deltaY,
  }, async () => {
    await showCursorBeforeInput(context, wc, { action: 'dom_scroll', x, y })
    await getBrowserPageSession(wc).dispatchWheel({
      x,
      y,
      deltaX: scrollInput.deltaX,
      deltaY: scrollInput.deltaY,
    })
  })
}

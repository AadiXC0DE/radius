import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { showCursorBeforeInput } from '../cursor/browser-harness-cursor-input.ts'
import { getBrowserPageSession } from '../page-session/index.ts'
import { pressKeyForAgent, takeAgentKeyNotes, type AgentKeypressOutcome } from '../page-session/agent-keypress.ts'
import { browserSessions } from '../session/index.ts'

import {
  parseBrowserClickInput,
  parseBrowserDragInput,
  parseBrowserKeypressInput,
  parseBrowserMoveInput,
  parseBrowserScrollInput,
  parseBrowserTypeInput,
} from './browser-harness-inputs.ts'
import { getBrowserHarnessViewportInfo } from './browser-harness-observation.ts'

import { withActionObservation } from './shared.ts'

export async function click(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { x, y, button, clickCount } = parseBrowserClickInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  return withActionObservation(context, wc, 'browser_click', {
    action: 'click',
    x,
    y,
    button,
    clickCount,
  }, async () => {
    await showCursorBeforeInput(context, wc, { action: 'click', x, y })
    await getBrowserPageSession(wc).dispatchMouseClick({ x, y, button, clickCount })
  })
}

export async function doubleClick(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const parsed = parseBrowserClickInput({ ...(input && typeof input === 'object' ? input as Record<string, unknown> : {}), clickCount: 2 })
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  return withActionObservation(context, wc, 'browser_double_click', {
    action: 'double_click',
    x: parsed.x,
    y: parsed.y,
    button: parsed.button,
    clickCount: 2,
  }, async () => {
    await showCursorBeforeInput(context, wc, { action: 'double_click', x: parsed.x, y: parsed.y })
    await getBrowserPageSession(wc).dispatchDoubleClick({
      x: parsed.x,
      y: parsed.y,
      button: parsed.button,
    })
  })
}

export async function copy(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
): Promise<Record<string, unknown>> {
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  return withActionObservation(context, wc, 'browser_copy', {
    action: 'copy',
  }, async () => {
    wc.copy()
  })
}

export async function paste(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
): Promise<Record<string, unknown>> {
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  return withActionObservation(context, wc, 'browser_paste', {
    action: 'paste',
  }, async () => {
    wc.paste()
  })
}

export async function move(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { x, y } = parseBrowserMoveInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  return withActionObservation(context, wc, 'browser_move', {
    action: 'move',
    x,
    y,
  }, async () => {
    await showCursorBeforeInput(context, wc, { action: 'move', x, y })
    await getBrowserPageSession(wc).dispatchMouseMove({ x, y })
  })
}

export async function drag(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { path, button, modifiers } = parseBrowserDragInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  const [first] = path
  return withActionObservation(context, wc, 'browser_drag', {
    action: 'drag',
    pointCount: path.length,
    button,
    modifiers,
  }, async () => {
    await showCursorBeforeInput(context, wc, {
      action: 'drag',
      x: first.x,
      y: first.y,
      path,
    })
    await getBrowserPageSession(wc).dispatchDrag({ path, button, modifiers })
  })
}

export async function typeText(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { text } = parseBrowserTypeInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  return withActionObservation(context, wc, 'browser_type', {
    action: 'type',
    charCount: text.length,
  }, () => getBrowserPageSession(wc).insertText(text))
}

export async function keypress(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const { key, modifiers } = parseBrowserKeypressInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  let outcome: AgentKeypressOutcome | undefined
  const result = await withActionObservation(context, wc, 'browser_keypress', {
    action: 'keypress',
    key,
    modifiers,
  }, async () => {
    outcome = await pressKeyForAgent(wc, { key, modifiers })
  })
  // This tool returns the note itself; drop the copy queued for a browser_run cell.
  takeAgentKeyNotes(wc.id)
  return outcome ? { ...result, ...outcome } : result
}

export async function scroll(
  context: RadiusAgentHostBrowserHarnessContext | undefined,
  input: unknown,
): Promise<Record<string, unknown>> {
  const parsed = parseBrowserScrollInput(input)
  const wc = (await browserSessions.for(context).ensureActivePage(context)).wc
  const viewport = await getBrowserHarnessViewportInfo(wc)
  const x = parsed.x ?? Math.max(0, Math.floor(viewport.width / 2))
  const y = parsed.y ?? Math.max(0, Math.floor(viewport.height / 2))
  return withActionObservation(context, wc, 'browser_scroll', {
    action: 'scroll',
    x,
    y,
    deltaX: parsed.deltaX,
    deltaY: parsed.deltaY,
  }, async () => {
    await showCursorBeforeInput(context, wc, { action: 'scroll', x, y })
    await getBrowserPageSession(wc).dispatchWheel({
      x,
      y,
      deltaX: parsed.deltaX,
      deltaY: parsed.deltaY,
    })
  })
}

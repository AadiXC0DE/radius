import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { sleep, withTimeout } from '../../operations/browser-harness-utils.ts'
import { BROWSER_RUN_WAIT_TIMEOUT_MS } from '../constants.ts'
import {
  clampTimeout,
  normalizeBrowserRunKey,
} from '../inputs.ts'
import {
  descriptorTargetSummary,
  safeStringLength,
  type BrowserRunActionTraceRecorder,
} from '../action-trace.ts'

import {
  isRegExpLike,
  normalizeLocatorName,
  normalizeLocatorNamePattern,
  normalizeLocatorValue,
  parseBrowserRunLocatorSelector,
  type BrowserRunLocatorDescriptor,
  type BrowserRunLocatorFilterOptions,
  type BrowserRunLocatorKind,
  type BrowserRunLocatorOptions,
} from './descriptors.ts'

async function runLocatorAction(
  wc: WebContents,
  descriptor: BrowserRunLocatorDescriptor,
  action: string,
  payload: Record<string, unknown> = {},
): Promise<unknown> {
  return getBrowserPageSession(wc).performLocatorAction(descriptor, action, payload)
}

type BrowserRunLocatorTraceOptions = {
  source: string
  recordAction?: BrowserRunActionTraceRecorder
}

const RECORDED_LOCATOR_ACTIONS = new Set([
  'click',
  'dblclick',
  'fill',
  'type',
  'press',
  'selectOption',
])

function locatorActionSucceeded(result: unknown): boolean {
  if (result === null || result === false) return false
  if (result && typeof result === 'object' && (result as Record<string, unknown>).ok === false) return false
  return true
}

function traceActionName(action: string): string {
  switch (action) {
    case 'dblclick':
      return 'DOUBLE_CLICK'
    case 'fill':
    case 'type':
      return 'TYPE'
    case 'press':
      return 'KEYPRESS'
    case 'selectOption':
      return 'SELECT'
    default:
      return action.toUpperCase()
  }
}

/**
 * Single locator factory used by `tab.solwright`, `tab.playwright`, and the
 * frame-locator chain. Frame and base context are threaded through every
 * `getBy*` / `locator` call so children inherit their parent's scope.
 */
export function createBrowserRunLocator(
  wc: WebContents,
  descriptor: BrowserRunLocatorDescriptor,
  trace: BrowserRunLocatorTraceOptions = { source: 'locator' },
): Record<string, unknown> {
  const childFrameSelectors = descriptor.frameSelectors
  const childBase = childFrameSelectors?.length
    ? { ...descriptor, frameSelectors: undefined }
    : descriptor
  const selectorChild = (selector: string) => createBrowserRunLocator(wc, {
    ...parseBrowserRunLocatorSelector(selector),
    frameSelectors: childFrameSelectors,
    base: childBase,
  }, trace)
  const child = (kind: BrowserRunLocatorKind, value: string | RegExp, options: BrowserRunLocatorOptions = {}) => {
    const normalized = normalizeLocatorValue(value)
    return createBrowserRunLocator(wc, {
      kind,
      ...normalized,
      exact: options.exact,
      name: normalizeLocatorName(options.name),
      namePattern: normalizeLocatorNamePattern(options.name),
      frameSelectors: childFrameSelectors,
      base: childBase,
    }, trace)
  }
  const expectNode = async (action: string, payload: Record<string, unknown> = {}) => {
    const result = await runLocatorAction(wc, descriptor, action, payload)
    const record = result && typeof result === 'object' ? result as Record<string, unknown> : {}
    const ok = locatorActionSucceeded(result)
    if (RECORDED_LOCATOR_ACTIONS.has(action)) {
      await trace.recordAction?.({
        action: traceActionName(action),
        source: `${trace.source}.locator.${action}`,
        ok,
        target: descriptorTargetSummary(descriptor),
        elementHtml: typeof record.elementHtml === 'string' ? record.elementHtml : undefined,
        node_id: typeof record.nodeId === 'string' ? record.nodeId : undefined,
        value: typeof payload.value === 'string' && (action === 'fill' || action === 'type') ? payload.value : undefined,
        option: typeof payload.value === 'string' && action === 'selectOption' ? payload.value : undefined,
        valueCharCount: safeStringLength(payload.value),
        optionValueCharCount: action === 'selectOption' ? safeStringLength(payload.value) : undefined,
        key: typeof payload.key === 'string' ? payload.key : undefined,
        modifiers: Array.isArray(payload.modifiers) ? payload.modifiers.map(String) : undefined,
      })
    }
    if (!ok) {
      const detail = typeof record.error === 'string' ? record.error : 'could not resolve a matching element.'
      throw new Error(`locator.${action} ${detail}`)
    }
    return result
  }

  return {
    __descriptor: descriptor,
    locator: selectorChild,
    getByRole: (role: string, options: BrowserRunLocatorOptions = {}) => child('role', role, options),
    getByText: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('text', text, options),
    getByLabel: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('label', text, options),
    getByPlaceholder: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('placeholder', text, options),
    getByTestId: (testId: string) => child('testid', testId),
    first: () => createBrowserRunLocator(wc, { ...descriptor, index: 0 }, trace),
    last: () => createBrowserRunLocator(wc, { ...descriptor, index: -1 }, trace),
    nth: (index: number) => createBrowserRunLocator(wc, { ...descriptor, index }, trace),
    filter: (options: BrowserRunLocatorFilterOptions = {}) => createBrowserRunLocator(wc, {
      ...descriptor,
      hasText: isRegExpLike(options.hasText) ? options.hasText.source : options.hasText,
    }, trace),
    all: async () => {
      const count = Math.max(0, Number(await runLocatorAction(wc, descriptor, 'count')) || 0)
      return Array.from({ length: count }, (_unused, index) => createBrowserRunLocator(wc, { ...descriptor, index }, trace))
    },
    count: () => runLocatorAction(wc, descriptor, 'count'),
    allTextContents: () => runLocatorAction(wc, descriptor, 'allTextContents'),
    innerText: () => expectNode('innerText'),
    textContent: () => expectNode('textContent'),
    getAttribute: (name: string) => expectNode('getAttribute', { name }),
    isVisible: () => runLocatorAction(wc, descriptor, 'isVisible'),
    isEnabled: () => runLocatorAction(wc, descriptor, 'isEnabled'),
    scrollIntoViewIfNeeded: () => expectNode('scrollIntoViewIfNeeded'),
    waitFor: async (options: BrowserRunLocatorOptions = {}) => {
      const timeoutMs = clampTimeout(options.timeoutMs ?? options.timeout, 5_000, BROWSER_RUN_WAIT_TIMEOUT_MS)
      const state = options.state ?? 'visible'
      await withTimeout((async () => {
        while (true) {
          const count = Number(await runLocatorAction(wc, descriptor, 'count')) || 0
          const visible = Boolean(await runLocatorAction(wc, descriptor, 'isVisible'))
          if (state === 'attached' && count > 0) return
          if (state === 'visible' && visible) return
          if (state === 'detached' && count === 0) return
          if (state === 'hidden' && (!visible || count === 0)) return
          await sleep(100)
        }
      })(), timeoutMs, 'locator.waitFor')
    },
    click: () => expectNode('click'),
    dblclick: () => expectNode('dblclick'),
    fill: (value: string) => expectNode('fill', { value }),
    type: (value: string) => expectNode('type', { value }),
    press: (key: string, options: { modifiers?: Array<'alt' | 'control' | 'meta' | 'shift'> } = {}) => {
      return expectNode('press', {
        key: normalizeBrowserRunKey(key),
        modifiers: Array.isArray(options.modifiers) ? options.modifiers : [],
      })
    },
    selectOption: (value: string) => expectNode('selectOption', { value }),
    evaluate: (source: string | ((node: Element, ...args: unknown[]) => unknown), ...args: unknown[]) => {
      const sourceText = typeof source === 'function' ? source.toString() : source
      return expectNode('evaluate', { source: sourceText, args })
    },
  }
}

/**
 * Frame-scoped locator entry point: every locator built from this object
 * inherits `frameSelectors` so the descriptor resolves inside the matching
 * iframe.
 */
export function createBrowserRunFrameLocator(
  wc: WebContents,
  frameSelectors: string[],
  trace: BrowserRunLocatorTraceOptions = { source: 'frameLocator' },
): Record<string, unknown> {
  const scopedLocator = (descriptor: BrowserRunLocatorDescriptor) => createBrowserRunLocator(wc, {
    ...descriptor,
    frameSelectors,
  }, trace)

  return {
    frameLocator: (frameSelector: string) => createBrowserRunFrameLocator(wc, [
      ...frameSelectors,
      String(frameSelector),
    ], trace),
    locator: (selector: string) => scopedLocator(parseBrowserRunLocatorSelector(selector)),
    getByRole: (role: string, options: BrowserRunLocatorOptions = {}) => scopedLocator({
      kind: 'role',
      value: role,
      exact: options.exact,
      name: normalizeLocatorName(options.name),
      namePattern: normalizeLocatorNamePattern(options.name),
    }),
    getByText: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => scopedLocator({
      kind: 'text',
      ...normalizeLocatorValue(text),
      exact: options.exact,
    }),
    getByLabel: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => scopedLocator({
      kind: 'label',
      ...normalizeLocatorValue(text),
      exact: options.exact,
    }),
    getByPlaceholder: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => scopedLocator({
      kind: 'placeholder',
      ...normalizeLocatorValue(text),
      exact: options.exact,
    }),
    getByTestId: (testId: string) => scopedLocator({
      kind: 'testid',
      value: testId,
    }),
  }
}

export { runLocatorAction }

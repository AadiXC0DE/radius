import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { sleep, withTimeout } from '../../operations/browser-harness-utils.ts'
import {
  ACTION_SETTLE_BACKSTOP_SLACK_MS,
  BROWSER_RUN_WAIT_TIMEOUT_MS,
  DEFAULT_ACTION_TIMEOUT_MS,
} from '../constants.ts'
import {
  clampTimeout,
  parseBrowserRunKeyCombo,
} from '../inputs.ts'
import {
  descriptorTargetSummary,
  safeStringLength,
  type BrowserRunActionTraceRecorder,
} from '../action-trace.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'

import { candidateHint, hiddenHint, obstructionHint } from './error-hints.ts'
import {
  browserRunLocatorDescriptorFromTarget,
  isRegExpLike,
  normalizeLocatorName,
  normalizeLocatorNamePattern,
  normalizeLocatorValue,
  parseBrowserRunLocatorSelector,
  roleStateFromOptions,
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
  'hover',
  'fill',
  'clear',
  'replaceText',
  'type',
  'press',
  'selectOption',
  'check',
  'uncheck',
])

// Actions whose in-page prep is wrapped in the settle-to-actionable loop. The
// budget is threaded to the helper as payload.settleTimeoutMs; at the default of
// 0 the loop runs exactly once (single-shot legacy behaviour).
const SETTLE_LOOP_ACTIONS = new Set([
  'click',
  'dblclick',
  'hover',
  'type',
  'press',
  'fill',
  'clear',
  'replaceText',
  'check',
  'uncheck',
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
    case 'clear':
    case 'replaceText':
    case 'type':
      return 'TYPE'
    case 'hover':
      return 'HOVER'
    case 'press':
      return 'KEYPRESS'
    case 'selectOption':
      return 'SELECT'
    case 'check':
    case 'uncheck':
      return 'CLICK'
    default:
      return action.toUpperCase()
  }
}

const LOCATOR_API_HINT =
  'click, dblclick, hover, fill, clear, replaceText, type, press, selectOption, check, uncheck, isChecked, getAttribute, ' +
  'innerText, textContent, innerHTML, inputValue, selectedValues, allTextContents, allInnerTexts, isVisible, isHidden, isEnabled, isDisabled, isEditable, isFocused, isInViewport, ' +
  'setChecked, focus, blur, selectText, pressSequentially, dispatchEvent, ariaSnapshot, ariaRole, computedStyle, boundingBox, count, all, first, last, nth, ' +
  'filter, scrollIntoViewIfNeeded, waitFor, evaluate, evaluateAll, ' +
  'locator/getByRole/getByText/getByLabel/getByPlaceholder/getByAltText/getByTitle/getByTestId'

/**
 * Wraps a locator facade so accessing an unsupported method (e.g. Playwright's
 * `screenshot`) throws a message that names the supported subset and points at
 * `tab.playwright.evaluate(...)` as the escape hatch,
 * instead of the opaque "X is not a function". `then` and symbol access are
 * passed through untouched so the object never looks like a thenable and stays
 * safe to inspect.
 */
function wrapLimitedLocatorFacade(facade: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(facade, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver)
      if (prop in target) return Reflect.get(target, prop, receiver)
      if (prop === 'then') return undefined
      return () => {
        throw new Error(
          `locator.${String(prop)} is not part of the browser_run locator API (a deliberately small Playwright subset: ${LOCATOR_API_HINT}). For anything else, use tab.playwright.evaluate(() => ...) to run code in the page.`,
        )
      }
    },
  })
}

/**
 * Single locator factory used by `tab.radiuswright`, `tab.playwright`, and the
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
      ...(kind === 'role' ? roleStateFromOptions(options) : {}),
      frameSelectors: childFrameSelectors,
      base: childBase,
    }, trace)
  }
  const expectNode = async (action: string, payload: Record<string, unknown> = {}) => {
    if (RECORDED_LOCATOR_ACTIONS.has(action)) {
      await ensureBrowserRunCommandAllowed({
        kind: 'currentTab',
        action: `${trace.source}.${action}`,
        currentUrl: wc.getURL(),
      })
    }
    const settleTimeoutMs = SETTLE_LOOP_ACTIONS.has(action) ? DEFAULT_ACTION_TIMEOUT_MS : 0
    const callPayload = settleTimeoutMs > 0 ? { ...payload, settleTimeoutMs } : payload
    const invoke = () => runLocatorAction(wc, descriptor, action, callPayload)
    const startedAtMs = Date.now()
    // Main-process backstop: bound total wall-clock to the in-page budget plus
    // slack so a hung page (navigation mid-poll) cannot exceed it. At timeout 0
    // there is no settle window, so call straight through.
    const result = settleTimeoutMs > 0
      ? await withTimeout(invoke(), settleTimeoutMs + ACTION_SETTLE_BACKSTOP_SLACK_MS, `locator.${action}`)
      : await invoke()
    const record = result && typeof result === 'object' ? result as Record<string, unknown> : {}
    const ok = locatorActionSucceeded(result)
    // Build the failure text before recording so the trace carries the exact
    // message the agent will see (the recorder runs before the throw below).
    let failureDetail: string | undefined
    if (!ok) {
      failureDetail = typeof record.error === 'string' ? record.error : 'could not resolve a matching element.'
      const hint = obstructionHint(record.hitTarget) ?? hiddenHint(record.hiddenTarget) ?? candidateHint(record.candidates)
      if (hint) failureDetail += ` ${hint}`
      failureDetail = `locator.${action} ${failureDetail}`
    }
    if (RECORDED_LOCATOR_ACTIONS.has(action)) {
      await trace.recordAction?.({
        action: traceActionName(action),
        source: `${trace.source}.locator.${action}`,
        ok,
        ...(failureDetail ? { error: failureDetail } : {}),
        startedAtMs,
        elapsedMs: Date.now() - startedAtMs,
        target: descriptorTargetSummary(descriptor),
        elementHtml: typeof record.elementHtml === 'string' ? record.elementHtml : undefined,
        node_id: typeof record.nodeId === 'string' ? record.nodeId : undefined,
        value: typeof payload.value === 'string' && (action === 'fill' || action === 'replaceText' || action === 'type') ? payload.value : undefined,
        option: typeof payload.value === 'string' && action === 'selectOption' ? payload.value : undefined,
        valueCharCount: safeStringLength(payload.value),
        optionValueCharCount: action === 'selectOption' ? safeStringLength(payload.value) : undefined,
        key: typeof payload.key === 'string' ? payload.key : undefined,
        modifiers: Array.isArray(payload.modifiers) ? payload.modifiers.map(String) : undefined,
      })
    }
    if (!ok) {
      throw new Error(failureDetail ?? `locator.${action} could not resolve a matching element.`)
    }
    // Attach a compact page delta to mutating actions so the agent can see the
    // result (url/controls/focus/dialogs) without a separate full observe().
    if (RECORDED_LOCATOR_ACTIONS.has(action) && result && typeof result === 'object') {
      const page = await getBrowserPageSession(wc).compactObserve().catch(() => null)
      if (page) return { ...(result as Record<string, unknown>), page }
    }
    return result
  }

  return wrapLimitedLocatorFacade({
    __descriptor: descriptor,
    locator: selectorChild,
    getByRole: (role: string, options: BrowserRunLocatorOptions = {}) => child('role', role, options),
    getByText: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('text', text, options),
    getByLabel: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('label', text, options),
    getByPlaceholder: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('placeholder', text, options),
    getByAltText: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('alttext', text, options),
    getByTitle: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => child('title', text, options),
    getByTestId: (testId: string) => child('testid', testId),
    first: () => createBrowserRunLocator(wc, { ...descriptor, index: 0 }, trace),
    last: () => createBrowserRunLocator(wc, { ...descriptor, index: -1 }, trace),
    nth: (index: number) => createBrowserRunLocator(wc, { ...descriptor, index }, trace),
    filter: (options: BrowserRunLocatorFilterOptions = {}) => createBrowserRunLocator(wc, {
      ...descriptor,
      ...(options.hasText !== undefined
        ? { hasText: isRegExpLike(options.hasText) ? options.hasText.source : options.hasText }
        : {}),
      ...(typeof options.visible === 'boolean' ? { visible: options.visible } : {}),
      ...(options.has !== undefined ? { has: browserRunLocatorDescriptorFromTarget(options.has, 'filter({ has })') } : {}),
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
    isHidden: () => runLocatorAction(wc, descriptor, 'isHidden'),
    isEnabled: () => runLocatorAction(wc, descriptor, 'isEnabled'),
    isDisabled: () => runLocatorAction(wc, descriptor, 'isDisabled'),
    isEditable: () => runLocatorAction(wc, descriptor, 'isEditable'),
    isChecked: () => runLocatorAction(wc, descriptor, 'isChecked'),
    inputValue: () => expectNode('inputValue'),
    innerHTML: () => expectNode('innerHTML'),
    blur: () => runLocatorAction(wc, descriptor, 'blur'),
    selectText: () => expectNode('selectText'),
    pressSequentially: (value: string) => expectNode('type', { value }),
    dispatchEvent: (type: string, init: Record<string, unknown> = {}) => expectNode('dispatchEvent', { type, init }),
    isFocused: () => runLocatorAction(wc, descriptor, 'isFocused'),
    isInViewport: (options: { ratio?: number } = {}) => runLocatorAction(wc, descriptor, 'isInViewport', { ratio: options.ratio }),
    computedStyle: (name: string) => expectNode('computedStyle', { name }),
    ariaRole: () => expectNode('ariaRole'),
    selectedValues: () => expectNode('selectedValues'),
    ariaSnapshot: (options: { maxChars?: number } = {}) => expectNode('ariaSnapshot', { maxChars: options.maxChars }),
    allInnerTexts: () => runLocatorAction(wc, descriptor, 'allInnerTexts'),
    setChecked: (checked: boolean) => expectNode(checked ? 'check' : 'uncheck'),
    focus: () => runLocatorAction(wc, descriptor, 'focus'),
    boundingBox: () => runLocatorAction(wc, descriptor, 'boundingBox'),
    check: () => expectNode('check'),
    uncheck: () => expectNode('uncheck'),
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
    click: (options: { force?: boolean } = {}) => expectNode('click', options.force ? { force: true } : {}),
    dblclick: (options: { force?: boolean } = {}) => expectNode('dblclick', options.force ? { force: true } : {}),
    hover: (options: { force?: boolean } = {}) => expectNode('hover', options.force ? { force: true } : {}),
    fill: (value: string) => expectNode('fill', { value }),
    clear: () => expectNode('clear'),
    replaceText: (value: string) => expectNode('replaceText', { value }),
    type: (value: string) => expectNode('type', { value }),
    press: (key: string, options: { modifiers?: Array<'alt' | 'control' | 'meta' | 'shift'> } = {}) => {
      const combo = parseBrowserRunKeyCombo(key, Array.isArray(options.modifiers) ? options.modifiers : [])
      return expectNode('press', {
        key: combo.key,
        modifiers: combo.modifiers,
      })
    },
    selectOption: (value: string) => expectNode('selectOption', { value }),
    evaluate: (source: string | ((node: Element, ...args: unknown[]) => unknown), ...args: unknown[]) => {
      const sourceText = typeof source === 'function' ? source.toString() : source
      return expectNode('evaluate', { source: sourceText, args })
    },
    evaluateAll: (source: string | ((elements: Element[], ...args: unknown[]) => unknown), ...args: unknown[]) => {
      const sourceText = typeof source === 'function' ? source.toString() : source
      return runLocatorAction(wc, descriptor, 'evaluateAll', { source: sourceText, args })
    },
  })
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
      ...roleStateFromOptions(options),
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
    getByAltText: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => scopedLocator({
      kind: 'alttext',
      ...normalizeLocatorValue(text),
      exact: options.exact,
    }),
    getByTitle: (text: string | RegExp, options: BrowserRunLocatorOptions = {}) => scopedLocator({
      kind: 'title',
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

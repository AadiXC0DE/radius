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

/**
 * When a click is rejected because an overlay intercepts the point, the engine
 * attaches a `hitTarget` describing the covering element and, when found, a
 * close control. Fold that into the thrown error so the model dismisses the
 * overlay in one step instead of retrying the blocked target with a different
 * action (the most common obstruction anti-pattern observed in evals).
 */
function obstructionHint(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const hitTarget = value as {
    cssPath?: unknown
    role?: unknown
    recovery?: { kind?: unknown; cssPath?: unknown; elementHtml?: unknown } | null
  }
  const recovery = hitTarget.recovery
  const recoveryPath = recovery && typeof recovery.cssPath === 'string' ? recovery.cssPath : ''
  const recoveryHtml = recovery && typeof recovery.elementHtml === 'string' ? ` (${recovery.elementHtml})` : ''
  if (recovery?.kind === 'dismiss' && recoveryPath) {
    return `An overlay is covering the target. Clear it first: locator(${JSON.stringify(recoveryPath)}).click()${recoveryHtml}, then retry the original action. Do not reissue the same target with a different action.`
  }
  if (recovery?.kind === 'clickThrough' && recoveryPath) {
    return `The click lands on locator(${JSON.stringify(recoveryPath)})${recoveryHtml}, which sits over the target as its visual layer — click that element directly, or retry with { force: true }. Switching click→press on the same target will not help.`
  }
  // 'force' (or unknown): an overlay/cover with no actionable handle.
  if (typeof hitTarget.cssPath === 'string') {
    const role = typeof hitTarget.role === 'string' && hitTarget.role ? ` [role=${hitTarget.role}]` : ''
    return `The click is intercepted by locator(${JSON.stringify(hitTarget.cssPath)})${role}; dismiss/close that overlay, or retry with { force: true } to click through. Switching click→press on the same target will not help.`
  }
  return null
}

/**
 * When a locator matches nothing, the engine attaches `candidates`: the closest
 * visible interactive elements by role/name. Fold them into the error so the
 * model retargets an element that actually exists instead of re-guessing the
 * same locator (the no-match anti-pattern observed in evals).
 */
function candidateHint(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return null
  const items = value.slice(0, 5).map((entry) => {
    const candidate = entry && typeof entry === 'object' ? entry as Record<string, unknown> : {}
    const cssPath = typeof candidate.cssPath === 'string' ? candidate.cssPath : ''
    if (!cssPath) return null
    const role = typeof candidate.role === 'string' && candidate.role ? ` [${candidate.role}]` : ''
    const name = typeof candidate.name === 'string' && candidate.name ? ` "${candidate.name}"` : ''
    return `locator(${JSON.stringify(cssPath)})${role}${name}`
  }).filter((item): item is string => item !== null)
  if (!items.length) return null
  return `Nothing matched. Nearby visible candidates: ${items.join('; ')}. Retarget one of these, or call browser_observe to see current controls — do not reissue the same locator.`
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
  'check',
  'uncheck',
])

// Actions whose in-page prep is wrapped in the settle-to-actionable loop. The
// budget is threaded to the helper as payload.settleTimeoutMs; at the default of
// 0 the loop runs exactly once (single-shot legacy behaviour).
const SETTLE_LOOP_ACTIONS = new Set([
  'click',
  'dblclick',
  'type',
  'press',
  'fill',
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
    case 'type':
      return 'TYPE'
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
  'click, dblclick, fill, type, press, selectOption, check, uncheck, isChecked, getAttribute, ' +
  'innerText, textContent, isVisible, isEnabled, focus, boundingBox, count, all, first, last, nth, ' +
  'filter, scrollIntoViewIfNeeded, waitFor, evaluate, evaluateAll, ' +
  'locator/getByRole/getByText/getByLabel/getByPlaceholder/getByAltText/getByTitle/getByTestId'

/**
 * Wraps a locator facade so accessing an unsupported method (e.g. Playwright's
 * `hover`, `screenshot`, `check`) throws a message that names the supported
 * subset and points at `tab.playwright.evaluate(...)` as the escape hatch,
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
    // Main-process backstop: bound total wall-clock to the in-page budget plus
    // slack so a hung page (navigation mid-poll) cannot exceed it. At timeout 0
    // there is no settle window, so call straight through.
    const result = settleTimeoutMs > 0
      ? await withTimeout(invoke(), settleTimeoutMs + ACTION_SETTLE_BACKSTOP_SLACK_MS, `locator.${action}`)
      : await invoke()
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
      let detail = typeof record.error === 'string' ? record.error : 'could not resolve a matching element.'
      const hint = obstructionHint(record.hitTarget) ?? candidateHint(record.candidates)
      if (hint) detail += ` ${hint}`
      throw new Error(`locator.${action} ${detail}`)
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
    isEnabled: () => runLocatorAction(wc, descriptor, 'isEnabled'),
    isChecked: () => runLocatorAction(wc, descriptor, 'isChecked'),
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
    fill: (value: string) => expectNode('fill', { value }),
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

export { runLocatorAction, obstructionHint, candidateHint }

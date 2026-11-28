import type { WebContents } from 'electron'

import type { BrowserHarnessCursorAction } from '@shared/browser-harness/cursor-contracts'

import { getBrowserPageSession, type BrowserPageLocatorHooks, type BrowserPageLocatorReadReview } from '../../page-session/index.ts'
import { assertBrowserOperationActive, runWithBrowserOperation, withBrowserOperationTimeout } from '../../page-session/operation-scope.ts'
import { javaScriptDialogs, readOrNativeDialog } from '../../../dialogs/javascript-dialog-registry.ts'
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
  type BrowserRunReviewRecorder,
} from '../action-trace.ts'
import { showBrowserRunCursor, type BrowserRunCursorMove } from '../native-input.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'
import { createAxFacade } from '../facades/ax.ts'

import { hiddenHint, obstructionHint, noMatchHint } from './error-hints.ts'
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
  hooks: BrowserPageLocatorHooks = {},
): Promise<unknown> {
  return getBrowserPageSession(wc).performLocatorAction(descriptor, action, payload, hooks)
}

type BrowserRunLocatorTraceOptions = {
  source: string
  recordAction?: BrowserRunActionTraceRecorder
  recordReview?: BrowserRunReviewRecorder
  cursor?: { move: BrowserRunCursorMove }
}

/** Internal widget snapshot: labels and refs are captured atomically, not nth() locators. */
export async function snapshotBrowserRunLocator(
  wc: WebContents, locator: unknown, options: boolean, trace?: BrowserRunLocatorTraceOptions,
) {
  const descriptor = browserRunLocatorDescriptorFromTarget(locator, 'widget target')
  const targets = await runLocatorAction(wc, descriptor, 'snapshotTargets', { options }) as Array<{
    ref: string; documentToken: string; text: string; role: string; disabled: boolean; href?: string
  }>
  return targets.map(target => ({
    ...target,
    locator: createBrowserRunLocator(wc, {
      kind: 'ref', value: target.ref, documentToken: target.documentToken,
      expectedText: options ? target.text : undefined, frameSelectors: descriptor.frameSelectors,
    }, trace),
  }))
}

// Locator operations that change something rather than read it; reviewers see
// them as actions on the element, not as reads.
const NON_READ_LOCATOR_OPERATIONS = new Set(['focus', 'blur', 'selectText', 'dispatchEvent', 'scrollIntoViewIfNeeded'])

function cursorActionFor(action: string): BrowserHarnessCursorAction {
  switch (action) {
    case 'dblclick':
      return 'dom_double_click'
    case 'hover':
      return 'move'
    case 'type':
    case 'press':
      return 'dom_type'
    default:
      return 'dom_click'
  }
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
// Bounds for a caller-supplied settle budget (`{ timeout }` on an action).
const MIN_ACTION_TIMEOUT_MS = 100
const MAX_ACTION_TIMEOUT_MS = 30_000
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
  'innerText, textContent, textSnapshot, innerHTML, inputValue, selectedValues, allTextContents, allInnerTexts, isVisible, isHidden, isEnabled, isDisabled, isEditable, isFocused, isInViewport, ' +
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
const LOCATOR_ACTION_OPTIONS: Record<string, { arguments: number; options: string[] }> = {
  click: { arguments: 0, options: ['force', 'timeout', 'timeoutMs'] }, dblclick: { arguments: 0, options: ['force', 'timeout', 'timeoutMs'] },
  hover: { arguments: 0, options: ['force', 'timeout', 'timeoutMs'] }, press: { arguments: 1, options: ['modifiers', 'timeout', 'timeoutMs'] },
  fill: { arguments: 1, options: ['timeout', 'timeoutMs'] }, replaceText: { arguments: 1, options: ['timeout', 'timeoutMs'] },
  type: { arguments: 1, options: ['timeout', 'timeoutMs'] }, pressSequentially: { arguments: 1, options: ['timeout', 'timeoutMs'] },
  clear: { arguments: 0, options: ['timeout', 'timeoutMs'] }, check: { arguments: 0, options: ['timeout', 'timeoutMs'] }, uncheck: { arguments: 0, options: ['timeout', 'timeoutMs'] },
  setChecked: { arguments: 1, options: ['timeout', 'timeoutMs'] }, selectOption: { arguments: 1, options: ['timeout', 'timeoutMs'] },
  focus: { arguments: 0, options: [] }, blur: { arguments: 0, options: [] },
  selectText: { arguments: 0, options: [] }, scrollIntoViewIfNeeded: { arguments: 0, options: ['timeout', 'timeoutMs'] },
  waitFor: { arguments: 0, options: ['state', 'timeout', 'timeoutMs'] },
}

const POSTCONDITION_ACTIONS = new Set(['click', 'dblclick', 'fill', 'clear', 'replaceText', 'type', 'press', 'check', 'uncheck', 'setChecked', 'selectOption', 'pressSequentially'])
for (const method of POSTCONDITION_ACTIONS) LOCATOR_ACTION_OPTIONS[method].options.push('after')

function validateActionOptions(method: string, args: unknown[]): void {
  const contract = LOCATOR_ACTION_OPTIONS[method]
  if (!contract) return
  const options = args[contract.arguments]
  const supported = contract.options.length ? contract.options.join(', ') : 'none'
  const fail = (detail: string): never => { throw new Error(`locator.${method}: ${detail}. Supported options: ${supported}. No action was started.`) }
  if (args.length > contract.arguments + 1) fail('too many arguments')
  if (options === undefined) return
  if (!options || typeof options !== 'object' || Array.isArray(options)) fail('options must be an object')
  for (const [key, value] of Object.entries(options as Record<string, unknown>)) {
    if (!contract.options.includes(key)) fail(`unsupported option "${key}"`)
    if (key === 'after') {
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail('after must be { target: locator, state }')
      const after = value as Record<string, unknown>
      if (Object.keys(after).some(k => !['target', 'state'].includes(k))) fail('after only supports target and state')
      if (!['visible', 'hidden', 'attached', 'detached', 'checked', 'unchecked'].includes(String(after.state))) fail('unsupported after.state')
      browserRunLocatorDescriptorFromTarget(after.target, `locator.${method} after.target`)
    }
    if (key === 'force' && typeof value !== 'boolean') fail('force must be a boolean')
    if (key === 'modifiers' && (!Array.isArray(value) || value.some(v => !['alt', 'control', 'meta', 'shift'].includes(v)))) fail('modifiers must contain alt, control, meta, or shift')
    if ((key === 'timeout' || key === 'timeoutMs') && (typeof value !== 'number' || !Number.isFinite(value) || value < 0)) fail(`${key} must be a non-negative finite number`)
    if (key === 'state' && !['visible', 'hidden', 'attached', 'detached'].includes(String(value))) fail('unsupported waitFor state')
  }
}

function wrapLimitedLocatorFacade(wc: WebContents, facade: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(facade, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver)
      if (prop in target) {
        const member = Reflect.get(target, prop, receiver)
        if (typeof member !== 'function' || !LOCATOR_ACTION_OPTIONS[prop]) return member
        return (...args: unknown[]) => {
          validateActionOptions(prop, args)
          const options = args[LOCATOR_ACTION_OPTIONS[prop].arguments] as { timeout?: number; timeoutMs?: number; after?: { target: unknown; state: string } } | undefined
          if (!options?.after) return Reflect.apply(member, target, args)
          const after = options.after
          const descriptor = browserRunLocatorDescriptorFromTarget(after.target, `locator.${prop} after.target`)
          return withBrowserOperationTimeout(async () => {
            const result = await Reflect.apply(member, target, args)
            // Retry reads only; the mutation above is never repeated.
            while (true) {
              assertBrowserOperationActive()
              const count = Number(await runLocatorAction(wc, descriptor, 'count'))
              if (count > 1) throw new Error(`locator.${prop} postcondition is ambiguous: target matched ${count} elements. The action already ran; observe before retrying.`)
              const state = after.state
              const checked = count === 1 && (state === 'checked' || state === 'unchecked')
                ? await runLocatorAction(wc, descriptor, 'checkedStateInfo') as { ok: boolean; state: string } : null
              const matched = state === 'attached' ? count === 1 : state === 'detached' ? count === 0
                : state === 'hidden' ? count === 0 || !await runLocatorAction(wc, descriptor, 'isVisible')
                : count === 1 && (state === 'visible' ? await runLocatorAction(wc, descriptor, 'isVisible')
                  : checked?.ok === true && checked.state === state)
              if (matched) return { ...(result && typeof result === 'object' ? result : {}),
                postcondition: { state, verified: true }, page: await getBrowserPageSession(wc).compactObserve() }
              await sleep(50)
            }
          }, clampTimeout(options.timeoutMs ?? options.timeout, DEFAULT_ACTION_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS) + ACTION_SETTLE_BACKSTOP_SLACK_MS, `locator.${prop} including after.${after.state} (the action may already have completed)`)
        }
      }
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
  const recordOperation = (action: string, startedAtMs: number, review: BrowserPageLocatorReadReview | undefined, ok = true): void => {
    trace.recordReview?.({
      action: NON_READ_LOCATOR_OPERATIONS.has(action) ? 'LOCATOR' : 'READ',
      source: `${trace.source}.locator.${action}`,
      ok,
      startedAtMs,
      target: descriptorTargetSummary(descriptor),
      review: review ?? {},
    })
  }
  // An operation that returns whatever the page says (a count, a flag, a list)
  // without the "element must exist" check of `expectNode`.
  const plain = async (action: string, payload: Record<string, unknown> = {}): Promise<unknown> => {
    let review: BrowserPageLocatorReadReview | undefined
    const startedAtMs = Date.now()
    const result = await runLocatorAction(wc, descriptor, action, payload,
      trace.recordReview ? { onRead: (value) => { review = value } } : {})
    // evaluateAll returns user data, which may legitimately contain ok:false.
    // Required target reads must never turn a diagnostic object into true.
    const failed = action !== 'evaluateAll' && result !== null && typeof result === 'object'
      && (result as { ok?: unknown }).ok === false
    if (trace.recordReview) recordOperation(action, startedAtMs, review, !failed)
    if (failed) throw new Error(`locator.${action} ${String((result as { error?: unknown }).error ?? 'could not resolve a matching element')}`)
    return result
  }
  // Playwright's `{ timeout }` (or `timeoutMs`) on an action is its settle
  // budget: how long to wait for the element to become actionable. Honour it
  // (clamped) instead of rejecting the option; models write it constantly.
  const settleFrom = (options: unknown): Record<string, unknown> => {
    if (!options || typeof options !== 'object') return {}
    const raw = (options as { timeoutMs?: unknown; timeout?: unknown }).timeoutMs ?? (options as { timeout?: unknown }).timeout
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return {}
    return { settleTimeoutMs: Math.max(MIN_ACTION_TIMEOUT_MS, Math.min(Math.round(raw), MAX_ACTION_TIMEOUT_MS)) }
  }
  const expectNode = async (action: string, payload: Record<string, unknown> = {}) => {
    assertBrowserOperationActive()
    const pendingDialog = javaScriptDialogs.list(wc.id)[0]
    if (pendingDialog) throw new Error(`The page has a pending native dialog. Use tab.dialogs.accept(${JSON.stringify(pendingDialog.id)}) or tab.dialogs.dismiss(${JSON.stringify(pendingDialog.id)}) before locator.${action}.`)
    if (RECORDED_LOCATOR_ACTIONS.has(action)) {
      await ensureBrowserRunCommandAllowed({
        kind: 'currentTab',
        action: `${trace.source}.${action}`,
        currentUrl: wc.getURL(),
      })
    }
    const requested = typeof payload.settleTimeoutMs === 'number' ? payload.settleTimeoutMs : undefined
    const { settleTimeoutMs: _requested, ...basePayload } = payload
    const settleTimeoutMs = SETTLE_LOOP_ACTIONS.has(action) ? (requested ?? DEFAULT_ACTION_TIMEOUT_MS) : 0
    const callPayload = settleTimeoutMs > 0 ? { ...basePayload, settleTimeoutMs } : basePayload
    // Where the action landed, as reported just before its input is
    // dispatched. The agent cursor follows it without the action waiting: the
    // point was resolved against the live layout, and holding the input for an
    // animation would let the page move underneath it.
    let actedAt: { x: number; y: number } | undefined
    const onPoint = RECORDED_LOCATOR_ACTIONS.has(action)
      ? (point: { x: number; y: number }) => {
        actedAt = point
        void showBrowserRunCursor(trace.cursor?.move, { action: cursorActionFor(action), x: point.x, y: point.y })
      }
      : undefined
    // Every other operation is recorded for reviewers with where the element
    // sat, measured in the page on the operation's own reply.
    let readReview: BrowserPageLocatorReadReview | undefined
    const onRead = !RECORDED_LOCATOR_ACTIONS.has(action) && trace.recordReview
      ? (review: BrowserPageLocatorReadReview) => { readReview = review }
      : undefined
    let inputDispatched = false
    const invoke = () => runWithBrowserOperation({ assertActive: () => {}, onDispatch: () => { inputDispatched = true } }, () =>
      readOrNativeDialog(wc.id,
        () => runLocatorAction(wc, descriptor, action, callPayload, { onPoint, onRead }),
        native => {
          if (!RECORDED_LOCATOR_ACTIONS.has(action)) throw new Error(`locator.${action} is blocked by a native dialog. Read tab.dialogs.list() and answer it first.`)
          return { ok: true, completion: 'paused-by-dialog', inputDispatched, dialogs: native.dialogs }
        }))
    const startedAtMs = Date.now()
    // Main-process backstop: bound total wall-clock to the in-page budget plus
    // slack so a hung page (navigation mid-poll) cannot exceed it. Every input
    // action also revokes late continuation input when a dialog interrupts it.
    const result = settleTimeoutMs > 0 || RECORDED_LOCATOR_ACTIONS.has(action)
      ? await withBrowserOperationTimeout(invoke, (settleTimeoutMs || DEFAULT_ACTION_TIMEOUT_MS) + ACTION_SETTLE_BACKSTOP_SLACK_MS, `locator.${action}`)
      : await invoke()
    const record = result && typeof result === 'object' ? result as Record<string, unknown> : {}
    const ok = (action === 'getAttribute' && result === null) || locatorActionSucceeded(result)
    // Build the failure text before recording so the trace carries the exact
    // message the agent will see (the recorder runs before the throw below).
    let failureDetail: string | undefined
    const recoverySteps = Array.isArray(record.recovery)
      ? (record.recovery as Array<{ kind: string; cssPath?: string; elementHtml?: string; overlay?: string; detail?: string }>)
      : undefined
    if (!ok) {
      failureDetail = typeof record.error === 'string' ? record.error : 'could not resolve a matching element.'
      // The engine already tried the dismiss the hint would otherwise ask for:
      // say so, so the agent does not repeat it.
      if (recoverySteps?.length && record.recoveryFailed === true) {
        const tried = recoverySteps.map((step) => `${step.kind}${step.cssPath ? ` ${step.cssPath}` : ''}`).join(', ')
        failureDetail += ` Overlay dismiss was attempted inside this action (${tried}) but the target is still intercepted.`
      }
      const hint = obstructionHint(record.hitTarget)?.replace(/,? (?:or )?retry with \{ force: true \}[^.]*\./g, action === 'click' || action === 'dblclick' || action === 'hover' ? '$&' : '. This method does not support force; dismiss the obstruction or use an appropriate control.') ?? hiddenHint(record.hiddenTarget) ?? noMatchHint(record.candidates, record.noMatch)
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
        option: action === 'selectOption' && payload.value !== undefined
          ? (typeof payload.value === 'string' ? payload.value : JSON.stringify(payload.value).slice(0, 200))
          : undefined,
        valueCharCount: safeStringLength(payload.value),
        optionValueCharCount: action === 'selectOption' ? safeStringLength(payload.value) : undefined,
        ...(recoverySteps?.length ? { recovery: recoverySteps } : {}),
        ...(record.reanchored && typeof record.reanchored === 'object' ? { reanchored: record.reanchored as { ref: string; by: 'css-path' | 'role-name'; role: string; name: string; cssPath: string } } : {}),
        key: typeof payload.key === 'string' ? payload.key : undefined,
        modifiers: Array.isArray(payload.modifiers) ? payload.modifiers.map(String) : undefined,
        ...(actedAt ? { review: { point: actedAt } } : {}),
      })
    }
    if (onRead) recordOperation(action, startedAtMs, readReview, ok)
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

  return wrapLimitedLocatorFacade(wc, {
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
    count: () => plain('count'),
    allTextContents: () => plain('allTextContents'),
    innerText: () => expectNode('innerText'),
    textContent: () => expectNode('textContent'),
    textSnapshot: () => expectNode('textSnapshot'),
    getAttribute: (name: string) => expectNode('getAttribute', { name }),
    isVisible: () => plain('isVisible'),
    isHidden: () => plain('isHidden'),
    isEnabled: () => plain('isEnabled'),
    isDisabled: () => plain('isDisabled'),
    isEditable: () => plain('isEditable'),
    isChecked: () => plain('isChecked'),
    inputValue: () => expectNode('inputValue'),
    innerHTML: () => expectNode('innerHTML'),
    blur: () => plain('blur'),
    selectText: () => expectNode('selectText'),
    pressSequentially: (value: string, options: unknown = {}) => expectNode('type', { value, ...settleFrom(options) }),
    dispatchEvent: (type: string, init: Record<string, unknown> = {}) => expectNode('dispatchEvent', { type, init }),
    isFocused: () => plain('isFocused'),
    isInViewport: (options: { ratio?: number } = {}) => plain('isInViewport', { ratio: options.ratio }),
    // Used by tab.expect: whether something is painted over the on-screen part of the element.
    occlusion: () => plain('occlusion'),
    computedStyle: (name: string) => expectNode('computedStyle', { name }),
    ariaRole: () => expectNode('ariaRole'),
    selectedValues: () => expectNode('selectedValues'),
    ariaSnapshot: (options: { maxChars?: number } = {}) => expectNode('ariaSnapshot', { maxChars: options.maxChars }),
    allInnerTexts: () => plain('allInnerTexts'),
    setChecked: (checked: boolean, options: unknown = {}) => expectNode(checked ? 'check' : 'uncheck', settleFrom(options)),
    focus: () => plain('focus'),
    boundingBox: () => plain('boundingBox'),
    check: (options: unknown = {}) => expectNode('check', settleFrom(options)),
    uncheck: (options: unknown = {}) => expectNode('uncheck', settleFrom(options)),
    scrollIntoViewIfNeeded: (options: unknown = {}) => expectNode('scrollIntoViewIfNeeded', settleFrom(options)),
    waitFor: async (options: BrowserRunLocatorOptions = {}) => {
      const timeoutMs = clampTimeout(options.timeoutMs ?? options.timeout, 5_000, BROWSER_RUN_WAIT_TIMEOUT_MS)
      const state = options.state ?? 'visible'
      await withTimeout((async () => {
        while (true) {
          assertBrowserOperationActive()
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
    click: (options: { force?: boolean } = {}) => expectNode('click', { ...(options.force ? { force: true } : {}), ...settleFrom(options) }),
    dblclick: (options: { force?: boolean } = {}) => expectNode('dblclick', { ...(options.force ? { force: true } : {}), ...settleFrom(options) }),
    hover: (options: { force?: boolean } = {}) => expectNode('hover', { ...(options.force ? { force: true } : {}), ...settleFrom(options) }),
    fill: (value: string, options: unknown = {}) => expectNode('fill', { value, ...settleFrom(options) }),
    clear: (options: unknown = {}) => expectNode('clear', settleFrom(options)),
    replaceText: (value: string, options: unknown = {}) => expectNode('replaceText', { value, ...settleFrom(options) }),
    type: (value: string, options: unknown = {}) => expectNode('type', { value, ...settleFrom(options) }),
    press: (key: string, options: { modifiers?: Array<'alt' | 'control' | 'meta' | 'shift'>; timeout?: number; timeoutMs?: number } = {}) => {
      const combo = parseBrowserRunKeyCombo(key, Array.isArray(options.modifiers) ? options.modifiers : [])
      return expectNode('press', {
        key: combo.key,
        modifiers: combo.modifiers,
        ...settleFrom(options),
      })
    },
    // Playwright shapes: 'value-or-label', { value }, { label }, { index }, or an array for <select multiple>.
    selectOption: (value: unknown, options: unknown = {}) => expectNode('selectOption', { value, ...settleFrom(options) }),
    evaluate: (source: string | ((node: Element, ...args: unknown[]) => unknown), ...args: unknown[]) => {
      const sourceText = typeof source === 'function' ? source.toString() : source
      return expectNode('evaluate', { source: sourceText, args })
    },
    evaluateAll: (source: string | ((elements: Element[], ...args: unknown[]) => unknown), ...args: unknown[]) => {
      const sourceText = typeof source === 'function' ? source.toString() : source
      return plain('evaluateAll', { source: sourceText, args })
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
    ax: createAxFacade({
      wc,
      frameSelectors,
      cursor: trace.cursor,
      recordAction: trace.recordAction,
      recordReview: trace.recordReview,
    }),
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

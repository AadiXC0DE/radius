import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { sleep, urlPatternMatcher, withTimeout, withInputTimeout } from '../../operations/browser-harness-utils.ts'
import {
  BROWSER_RUN_INPUT_TIMEOUT_MS,
  BROWSER_RUN_VISIBLE_DOM_LIMIT,
  BROWSER_RUN_WAIT_TIMEOUT_MS,
} from '../constants.ts'
import {
  clampTimeout,
  parseBrowserRunClickInput,
  parseBrowserRunMoveInput,
  parseBrowserRunScrollInput,
} from '../inputs.ts'
import {
  sendClickToWebContents,
  sendDoubleClickToWebContents,
  sendScrollToWebContents,
  showBrowserRunCursor,
  type BrowserRunCursorMove,
} from '../native-input.ts'
import {
  createBrowserRunFrameLocator,
  createBrowserRunLocator,
} from '../locators/builder.ts'
import {
  normalizeLocatorName,
  normalizeLocatorNamePattern,
  normalizeLocatorValue,
  parseBrowserRunLocatorSelector,
  roleStateFromOptions,
  type BrowserRunLocatorOptions,
} from '../locators/descriptors.ts'
import type { BrowserRunActionTraceRecorder, BrowserRunReviewRecorder } from '../action-trace.ts'
import type { PageReadSummary } from '../../page-session/page-eval-facade.ts'
import type { CellGuard } from '../cell-guard.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'
import { isRegExpLike } from '../locators/descriptors.ts'

export type PlaywrightFacadeOptions = {
  wc: WebContents
  cursor?: { move: BrowserRunCursorMove }
  getVisibleDom: (maxChars: number) => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
  recordReview?: BrowserRunReviewRecorder
  // The issuing cell's guard; waits clamp to its remaining budget so a wait
  // can never run past the cell that issued it.
  cellGuard?: Pick<CellGuard, 'remainingMs'>
}

export type NormalizedLoadStateWait = {
  state: 'load' | 'domcontentloaded'
  requestedState: string
  requestedTimeoutMs: number | undefined
}

/**
 * Accepts both call shapes the model produces for waitForLoadState:
 *   waitForLoadState('domcontentloaded', { timeout: 7000 })   (Playwright's)
 *   waitForLoadState({ state: 'domcontentloaded', timeout: 7000 })
 * The object form was 91% of calls in fork2-250 / dck-0928 and used to fall
 * through as `state = [object]`: the session then waited for `load` with the
 * 30 s default, the model's `.catch(() => {})` hid it, and the cell died on
 * its own budget while the page had been ready all along.
 * `networkidle` maps to `load` (polling/analytics sites never go idle);
 * `commit` maps to `domcontentloaded` (the earliest state the session tracks).
 */
export function normalizeWaitForLoadStateArgs(stateOrOptions: unknown, waitOptions: unknown): NormalizedLoadStateWait {
  let requestedState: unknown = stateOrOptions
  let timeout: unknown
  if (stateOrOptions && typeof stateOrOptions === 'object') {
    const record = stateOrOptions as Record<string, unknown>
    requestedState = record.state ?? record.waitUntil
    timeout = record.timeoutMs ?? record.timeout
  }
  if (waitOptions && typeof waitOptions === 'object') {
    const record = waitOptions as Record<string, unknown>
    timeout = timeout ?? record.timeoutMs ?? record.timeout
  }
  const name = typeof requestedState === 'string' && requestedState.trim() ? requestedState.trim().toLowerCase() : 'load'
  const state: 'load' | 'domcontentloaded' = name === 'domcontentloaded' || name === 'commit' ? 'domcontentloaded' : 'load'
  const parsed = Number(timeout)
  return { state, requestedState: name, requestedTimeoutMs: Number.isFinite(parsed) && parsed > 0 ? parsed : undefined }
}

// Left for the caller to observe the wait's outcome (return value, action
// trace) before the cell deadline fires.
export const WAIT_CELL_BUDGET_MARGIN_MS = 250

/** Clamp a wait so it ends before the issuing cell does. */
export function clampWaitToCellBudget(timeoutMs: number, remainingCellMs: number | undefined): { timeoutMs: number; clamped: boolean } {
  if (remainingCellMs === undefined || !Number.isFinite(remainingCellMs)) return { timeoutMs, clamped: false }
  const allowed = Math.max(0, Math.floor(remainingCellMs) - WAIT_CELL_BUDGET_MARGIN_MS)
  return allowed < timeoutMs ? { timeoutMs: allowed, clamped: true } : { timeoutMs, clamped: false }
}

const PLAYWRIGHT_API_HINT =
  'evaluate, locator, frameLocator, getByRole, getByText, getByLabel, getByPlaceholder, getByTestId, mouse, ' +
  'waitForLoadState, waitForURL, waitForTimeout, domSnapshot'

// Methods worth a targeted redirect instead of the generic hint.
const PLAYWRIGHT_METHOD_REDIRECTS: Record<string, string> = {
  on: 'Use tab.network.startCapture(...) / tab.network.captureResponses(...) to observe responses.',
  off: 'Use tab.network.startCapture(...) / tab.network.captureResponses(...) to observe responses.',
  route: 'Request interception is not supported; use tab.network to capture responses or cdp.send for low-level control.',
  unroute: 'Request interception is not supported; use tab.network to capture responses or cdp.send for low-level control.',
  waitForResponse: 'Use tab.network.captureResponses({ urlPattern, timeoutMs }) to collect matching responses.',
  waitForRequest: 'Use tab.network.captureResponses({ urlPattern, timeoutMs }) to collect matching responses.',
  addInitScript: 'Init scripts are not supported; run setup inside tab.playwright.evaluate(() => ...) or use cdp.send.',
  goBack: 'Use tab.goBack() / page.goBack() for history navigation.',
  goForward: 'Use tab.goForward() / page.goForward() for history navigation.',
  reload: 'Use tab.reload() / page.reload() to reload.',
  goto: 'Use tab.goto(url) to navigate.',
}

/**
 * Wraps the Playwright facade so accessing an unsupported method throws a
 * message that names the supported subset (and, for a few common cases like
 * `on`/`route`/`addInitScript`, points at `tab.network`, `tab.playwright.evaluate`,
 * or `cdp.send`) instead of the opaque "X is not a function".
 */
function wrapLimitedPlaywrightFacade(facade: Record<string, unknown>): Record<string, unknown> {
  return new Proxy(facade, {
    get(target, prop, receiver) {
      if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver)
      if (prop in target) return Reflect.get(target, prop, receiver)
      if (prop === 'then') return undefined
      const redirect = PLAYWRIGHT_METHOD_REDIRECTS[prop]
      return () => {
        throw new Error(
          `tab.playwright.${String(prop)} is not part of the browser_run Playwright subset (${PLAYWRIGHT_API_HINT}). ${redirect ?? 'For anything else, use tab.playwright.evaluate(() => ...) or cdp.send.'}`,
        )
      }
    },
  })
}

/**
 * Playwright-shaped subset of `tab.playwright.*` that delegates to the
 * BrowserPageSession transport. Only the calls user agents actually use are
 * surfaced; intentionally narrow to keep the contract small.
 */
const EVALUATE_DOCUMENT_READY_TIMEOUT_MS = 1_000
const EVALUATE_DOCUMENT_READY_INTERVAL_MS = 50

/**
 * Mirror Playwright's `page.evaluate`, which waits for the main-frame document
 * before running. Right after a click/navigation the document can be transiently
 * mid-swap with a null `document.body`, so agent code that reads `document.body.*`
 * throws a TypeError. Best-effort: briefly wait for a parsed document, never
 * throw, and proceed regardless so a slow/unusual page can't block evaluate.
 * Concurrent re-navigation can still race, but this removes the common case.
 */
async function waitForEvaluableDocument(wc: WebContents): Promise<void> {
  const deadline = Date.now() + EVALUATE_DOCUMENT_READY_TIMEOUT_MS
  for (;;) {
    try {
      const ready = await getBrowserPageSession(wc).evaluatePageFunction(
        'document.readyState !== "loading" && !!document.body',
        [],
        { world: 'main', readonly: false },
      )
      if (ready === true) return
    } catch {
      return // context busy/detached — don't block; let the real evaluate surface it.
    }
    if (Date.now() >= deadline) return
    await sleep(EVALUATE_DOCUMENT_READY_INTERVAL_MS)
  }
}

type MouseButtonName = 'left' | 'right' | 'middle'

function parseMouseButtonOption(input: unknown): MouseButtonName {
  const button = input && typeof input === 'object' ? (input as { button?: unknown }).button : input
  return button === 'right' || button === 'middle' ? button : 'left'
}

function createPlaywrightMouseFacade(options: PlaywrightFacadeOptions): Record<string, unknown> {
  const { wc } = options
  // Playwright's mouse is stateful: down/up act at the last moved-to point,
  // and a move between down and up is a drag, so the held button travels with
  // it (a `mouseMoved` with button 'none' would drop a slider or selection).
  const pointer: { x: number; y: number; pressed: MouseButtonName | null } = { x: 0, y: 0, pressed: null }
  const pressOrRelease = async (type: 'mousePressed' | 'mouseReleased', input: unknown) => {
    const button = type === 'mousePressed' ? parseMouseButtonOption(input) : (pointer.pressed ?? parseMouseButtonOption(input))
    const label = type === 'mousePressed' ? 'tab.playwright.mouse.down' : 'tab.playwright.mouse.up'
    await withInputTimeout(
      () => getBrowserPageSession(wc).dispatchMouseButton({ type, x: pointer.x, y: pointer.y, button, clickCount: 1 }),
      BROWSER_RUN_INPUT_TIMEOUT_MS,
      label,
    )
    pointer.pressed = type === 'mousePressed' ? button : null
    await options.recordAction?.({
      action: type === 'mousePressed' ? 'MOUSE_DOWN' : 'MOUSE_UP',
      source: label,
      ok: true,
      target: `viewport (${Math.round(pointer.x)}, ${Math.round(pointer.y)})`,
      x: pointer.x,
      y: pointer.y,
      button,
    })
    return { ok: true, action: type === 'mousePressed' ? 'down' : 'up', x: pointer.x, y: pointer.y, button }
  }
  return {
    down: (input?: unknown) => pressOrRelease('mousePressed', input),
    up: (input?: unknown) => pressOrRelease('mouseReleased', input),
    dblclick: async (input: unknown, ...rest: unknown[]) => {
      const parsed = parseBrowserRunClickInput(input, ...rest)
      pointer.x = parsed.x
      pointer.y = parsed.y
      await withInputTimeout(() => sendDoubleClickToWebContents(wc, parsed, options.cursor?.move), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.playwright.mouse.dblclick')
      await options.recordAction?.({
        action: 'DOUBLE_CLICK',
        source: 'tab.playwright.mouse.dblclick',
        ok: true,
        target: `viewport (${Math.round(parsed.x)}, ${Math.round(parsed.y)})`,
        x: parsed.x,
        y: parsed.y,
        button: parsed.button,
      })
      return { ok: true, action: 'dblclick', x: parsed.x, y: parsed.y, button: parsed.button }
    },
    move: async (input: unknown, ...rest: unknown[]) => {
      const parsed = parseBrowserRunMoveInput(input, ...rest)
      pointer.x = parsed.x
      pointer.y = parsed.y
      await withInputTimeout(async () => {
        await showBrowserRunCursor(options.cursor?.move, { action: 'move', x: parsed.x, y: parsed.y })
        await getBrowserPageSession(wc).dispatchMouseMove({ x: parsed.x, y: parsed.y }, undefined, pointer.pressed ?? undefined)
      }, BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.playwright.mouse.move')
      await options.recordAction?.({
        action: 'MOVE',
        source: 'tab.playwright.mouse.move',
        ok: true,
        target: `viewport (${Math.round(parsed.x)}, ${Math.round(parsed.y)})`,
        x: parsed.x,
        y: parsed.y,
      })
      return { ok: true, action: 'move', x: parsed.x, y: parsed.y }
    },
    click: async (input: unknown, ...rest: unknown[]) => {
      const parsed = parseBrowserRunClickInput(input, ...rest)
      pointer.x = parsed.x
      pointer.y = parsed.y
      await withInputTimeout(() => sendClickToWebContents(wc, parsed, options.cursor?.move), BROWSER_RUN_INPUT_TIMEOUT_MS, 'tab.playwright.mouse.click')
      await options.recordAction?.({
        action: 'CLICK',
        source: 'tab.playwright.mouse.click',
        ok: true,
        target: `viewport (${Math.round(parsed.x)}, ${Math.round(parsed.y)})`,
        x: parsed.x,
        y: parsed.y,
        button: parsed.button,
        clickCount: parsed.clickCount,
      })
      return { ok: true, action: 'click', x: parsed.x, y: parsed.y, button: parsed.button, clickCount: parsed.clickCount }
    },
    wheel: async (input: unknown, ...rest: unknown[]) => {
      const parsed = parseBrowserRunScrollInput(input, ...rest)
      const scrolled = await withInputTimeout(
        () => sendScrollToWebContents(wc, parsed, options.cursor?.move, 'scroll'),
        BROWSER_RUN_INPUT_TIMEOUT_MS,
        'tab.playwright.mouse.wheel',
      )
      await options.recordAction?.({
        action: 'SCROLL',
        source: 'tab.playwright.mouse.wheel',
        ok: true,
        deltaX: parsed.deltaX,
        deltaY: parsed.deltaY,
      })
      return { ok: true, ...scrolled }
    },
  }
}

function serializedLength(value: unknown): number | undefined {
  try {
    return JSON.stringify(value)?.length
  } catch {
    return undefined
  }
}

export function createPlaywrightFacade(options: PlaywrightFacadeOptions): Record<string, unknown> {
  const { wc } = options
  const trace = { source: 'tab.playwright', recordAction: options.recordAction, recordReview: options.recordReview, cursor: options.cursor }
  const locator = (selector: string) => createBrowserRunLocator(wc, parseBrowserRunLocatorSelector(selector), trace)
  // Every wait below is bounded twice: by what the model asked for (capped at
  // BROWSER_RUN_WAIT_TIMEOUT_MS) and by the issuing cell's remaining budget.
  const waitBudget = (requestedMs: number | undefined, label: string): { timeoutMs: number; label: string } => {
    const base = clampTimeout(requestedMs, BROWSER_RUN_WAIT_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS)
    const { timeoutMs, clamped } = clampWaitToCellBudget(base, options.cellGuard?.remainingMs())
    return {
      timeoutMs,
      label: clamped ? `${label} (clamped to the cell's remaining budget; asked for ${base}ms)` : label,
    }
  }
  const waitForLoadState = async (stateOrOptions?: unknown, waitOptions?: unknown) => {
    const { state, requestedTimeoutMs } = normalizeWaitForLoadStateArgs(stateOrOptions, waitOptions)
    const { timeoutMs, label } = waitBudget(requestedTimeoutMs, 'tab.playwright.waitForLoadState')
    // The session enforces the deadline itself; relabel its timeout so the
    // model sees which wait ran out and whether the cell budget clamped it.
    try {
      await getBrowserPageSession(wc).waitForLoadState(state, timeoutMs)
    } catch (error) {
      if (error instanceof Error && /timed out/i.test(error.message)) {
        throw new Error(`${label} timed out after ${timeoutMs}ms.`)
      }
      throw error
    }
  }

  return wrapLimitedPlaywrightFacade({
    evaluate: async (source: string | ((...args: never[]) => unknown), ...args: unknown[]) => {
      await ensureBrowserRunCommandAllowed({
        kind: 'currentTab',
        action: 'tab.playwright.evaluate',
        currentUrl: wc.getURL(),
      })
      await waitForEvaluableDocument(wc)
      if (!options.recordReview) return getBrowserPageSession(wc).evaluatePageFunction(source, args)
      const sourceText = typeof source === 'function' ? source.toString() : String(source)
      const script = { chars: sourceText.length, preview: sourceText.replace(/\s+/g, ' ').slice(0, 200) }
      const startedAtMs = Date.now()
      let value: unknown
      let reads: PageReadSummary | undefined
      try {
        value = await getBrowserPageSession(wc).evaluatePageFunction(source, args, {
          onReads: (summary) => { reads = summary },
        })
      } catch (error) {
        options.recordReview({
          action: 'SCRIPT',
          source: 'tab.playwright.evaluate',
          ok: false,
          error: error instanceof Error ? error.message : String(error),
          startedAtMs,
          review: { script },
        })
        throw error
      }
      options.recordReview({
        action: 'SCRIPT',
        source: 'tab.playwright.evaluate',
        ok: true,
        startedAtMs,
        review: {
          script: {
            ...script,
            resultChars: serializedLength(value),
            ...(reads
              ? { reads: { nodes: reads.nodes, wholePage: reads.wholePage, kinds: reads.kinds, queries: reads.queries, moreQueries: reads.moreQueries } }
              : {}),
          },
          ...(reads
            ? {
                viewport: reads.viewport,
                read: { total: reads.nodes, counted: reads.counted, counts: reads.counts, matches: reads.matches },
              }
            : {}),
        },
      })
      return value
    },
    locator,
    mouse: createPlaywrightMouseFacade(options),
    frameLocator: (frameSelector: string) => createBrowserRunFrameLocator(wc, [String(frameSelector)], trace),
    getByRole: (role: string, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'role',
      value: role,
      exact: locatorOptions.exact,
      name: normalizeLocatorName(locatorOptions.name),
      namePattern: normalizeLocatorNamePattern(locatorOptions.name),
      // checked/pressed/expanded/selected/disabled/level/includeHidden, as in Playwright.
      ...roleStateFromOptions(locatorOptions),
    }, trace),
    getByText: (text: string | RegExp, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'text',
      ...normalizeLocatorValue(text),
      exact: locatorOptions.exact,
    }, trace),
    getByLabel: (text: string | RegExp, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'label',
      ...normalizeLocatorValue(text),
      exact: locatorOptions.exact,
    }, trace),
    getByPlaceholder: (text: string | RegExp, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'placeholder',
      ...normalizeLocatorValue(text),
      exact: locatorOptions.exact,
    }, trace),
    getByTestId: (testId: string) => createBrowserRunLocator(wc, { kind: 'testid', value: testId }, trace),
    waitForLoadState,
    waitForURL: async (patternOrOptions: unknown, waitOptions: { timeout?: number; timeoutMs?: number } = {}) => {
      // Playwright shape is (pattern, { timeout }); also accept { url, timeout }.
      let pattern: unknown = patternOrOptions
      let requested: unknown = waitOptions?.timeoutMs ?? waitOptions?.timeout
      if (patternOrOptions && typeof patternOrOptions === 'object' && !isRegExpLike(patternOrOptions)) {
        const record = patternOrOptions as Record<string, unknown>
        pattern = record.url ?? record.pattern
        requested = record.timeoutMs ?? record.timeout ?? requested
      }
      if (pattern === undefined || pattern === null) {
        throw new Error('tab.playwright.waitForURL requires a URL pattern: waitForURL(/results/, { timeout }) or waitForURL("**/results*").')
      }
      const parsed = Number(requested)
      const { timeoutMs, label } = waitBudget(Number.isFinite(parsed) && parsed > 0 ? parsed : undefined, 'tab.playwright.waitForURL')
      const urlPattern = pattern
      await withTimeout((async () => {
        // A g/y RegExp's .test starts at lastIndex, which earlier use of the
        // caller's regex can leave past the match; test every poll from 0.
        const matchesUrl = isRegExpLike(urlPattern)
          ? (url: string) => { urlPattern.lastIndex = 0; return urlPattern.test(url) }
          : urlPatternMatcher(String(urlPattern))
        while (true) {
          if (matchesUrl(wc.getURL())) return
          await sleep(100)
        }
      })(), timeoutMs, label)
    },
    waitForTimeout: (timeoutMs = 0) => {
      const requested = Math.max(0, Math.min(Number(timeoutMs) || 0, BROWSER_RUN_WAIT_TIMEOUT_MS))
      return sleep(clampWaitToCellBudget(requested, options.cellGuard?.remainingMs()).timeoutMs)
    },
    domSnapshot: async (snapshotOptions: { maxChars?: number } = {}) => options.getVisibleDom(snapshotOptions.maxChars ?? BROWSER_RUN_VISIBLE_DOM_LIMIT),
  })
}

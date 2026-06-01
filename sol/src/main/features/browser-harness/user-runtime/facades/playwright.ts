import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { sleep, urlMatchesPattern, withTimeout } from '../../operations/browser-harness-utils.ts'
import {
  BROWSER_RUN_VISIBLE_DOM_LIMIT,
  BROWSER_RUN_WAIT_TIMEOUT_MS,
} from '../constants.ts'
import { clampTimeout } from '../inputs.ts'
import {
  createBrowserRunFrameLocator,
  createBrowserRunLocator,
} from '../locators/builder.ts'
import {
  normalizeLocatorName,
  normalizeLocatorNamePattern,
  normalizeLocatorValue,
  parseBrowserRunLocatorSelector,
  type BrowserRunLocatorOptions,
} from '../locators/descriptors.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'

export type PlaywrightFacadeOptions = {
  wc: WebContents
  getVisibleDom: (maxChars: number) => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
}

const PLAYWRIGHT_API_HINT =
  'evaluate, locator, frameLocator, getByRole, getByText, getByLabel, getByPlaceholder, getByTestId, ' +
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

export function createPlaywrightFacade(options: PlaywrightFacadeOptions): Record<string, unknown> {
  const { wc } = options
  const trace = { source: 'tab.playwright', recordAction: options.recordAction }
  const locator = (selector: string) => createBrowserRunLocator(wc, parseBrowserRunLocatorSelector(selector), trace)
  const waitForLoadState = async (state: 'load' | 'domcontentloaded' = 'load', waitOptions: { timeout?: number; timeoutMs?: number } = {}) => {
    const timeoutMs = clampTimeout(waitOptions.timeoutMs ?? waitOptions.timeout, BROWSER_RUN_WAIT_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS)
    await withTimeout(
      getBrowserPageSession(wc).waitForLoadState(state, timeoutMs),
      timeoutMs,
      'tab.playwright.waitForLoadState',
    )
  }

  return wrapLimitedPlaywrightFacade({
    evaluate: async (source: string | ((...args: never[]) => unknown), ...args: unknown[]) => {
      await ensureBrowserRunCommandAllowed({
        kind: 'currentTab',
        action: 'tab.playwright.evaluate',
        currentUrl: wc.getURL(),
      })
      await waitForEvaluableDocument(wc)
      return getBrowserPageSession(wc).evaluatePageFunction(source, args)
    },
    locator,
    frameLocator: (frameSelector: string) => createBrowserRunFrameLocator(wc, [String(frameSelector)], trace),
    getByRole: (role: string, locatorOptions: BrowserRunLocatorOptions = {}) => createBrowserRunLocator(wc, {
      kind: 'role',
      value: role,
      exact: locatorOptions.exact,
      name: normalizeLocatorName(locatorOptions.name),
      namePattern: normalizeLocatorNamePattern(locatorOptions.name),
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
    waitForURL: async (pattern: string | RegExp, waitOptions: { timeout?: number; timeoutMs?: number } = {}) => {
      const timeoutMs = clampTimeout(waitOptions.timeoutMs ?? waitOptions.timeout, BROWSER_RUN_WAIT_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS)
      await withTimeout((async () => {
        while (true) {
          const url = wc.getURL()
          if (pattern instanceof RegExp ? pattern.test(url) : urlMatchesPattern(url, String(pattern))) return
          await sleep(100)
        }
      })(), timeoutMs, 'tab.playwright.waitForURL')
    },
    waitForTimeout: (timeoutMs = 0) => sleep(Math.max(0, Math.min(Number(timeoutMs) || 0, BROWSER_RUN_WAIT_TIMEOUT_MS))),
    domSnapshot: async (snapshotOptions: { maxChars?: number } = {}) => options.getVisibleDom(snapshotOptions.maxChars ?? BROWSER_RUN_VISIBLE_DOM_LIMIT),
  })
}

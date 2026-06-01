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

export type PlaywrightFacadeOptions = {
  wc: WebContents
  getVisibleDom: (maxChars: number) => Promise<Record<string, unknown>>
  recordAction?: BrowserRunActionTraceRecorder
}

/**
 * Playwright-shaped subset of `tab.playwright.*` that delegates to the
 * BrowserPageSession transport. Only the calls user agents actually use are
 * surfaced; intentionally narrow to keep the contract small.
 */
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

  return {
    evaluate: (source: string | ((...args: unknown[]) => unknown), ...args: unknown[]) => {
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
  }
}

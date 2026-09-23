import type { WebContents } from 'electron'

import {
  parseBrowserFindElementsInput,
  parseBrowserFindTextInput,
  parseBrowserSearchPageInput,
} from '../../operations/browser-harness-inputs.ts'
import {
  evaluateFindElementsInWebContents,
  evaluateSearchPageInWebContents,
} from '../../operations/page-query.ts'
import { isRegExpLike } from '../locators/descriptors.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'

/**
 * Agents call these Playwright-style — `tab.query.findText(/wind|radar/i,
 * { maxResults: 50 })` — but the parsers want one object with a string
 * `pattern`. A RegExp serialises to `{}` and used to fail as
 * "search_page expects a non-empty pattern string" (Mind2Web traces, both
 * arms). Fold a RegExp or string first argument plus an options object into
 * the parser shape.
 */
export function normalizeQueryInput(input: unknown, extra?: unknown): unknown {
  const options = extra && typeof extra === 'object' ? (extra as Record<string, unknown>) : {}
  // `instanceof RegExp` is false for a RegExp created inside the sandbox
  // realm, so use the tag check the locator code already relies on.
  if (isRegExpLike(input)) {
    return {
      ...options,
      pattern: input.source,
      regex: true,
      caseSensitive: !input.flags.includes('i'),
    }
  }
  if (typeof input === 'string') return { ...options, pattern: input }
  return input
}

export type BrowserRunQueryFacadeOptions = {
  wc: WebContents
  recordAction?: BrowserRunActionTraceRecorder
}

export function createBrowserRunQueryFacade(options: BrowserRunQueryFacadeOptions): Record<string, unknown> {
  const recordQuery = async (action: string, target: string): Promise<void> => {
    await options.recordAction?.({
      action: 'QUERY',
      source: `tab.query.${action}`,
      ok: true,
      target,
    })
  }

  return {
    searchPage: async (input: unknown, extra?: unknown) => {
      const parsed = parseBrowserSearchPageInput(normalizeQueryInput(input, extra))
      const result = await evaluateSearchPageInWebContents(options.wc, parsed, 'tab.query.searchPage')
      await recordQuery('searchPage', parsed.pattern)
      return result
    },
    findText: async (input: unknown, extra?: unknown) => {
      const parsed = parseBrowserFindTextInput(normalizeQueryInput(input, extra))
      const result = await evaluateSearchPageInWebContents(options.wc, parsed, 'tab.query.findText')
      await recordQuery('findText', parsed.pattern)
      return result
    },
    findElements: async (input: unknown) => {
      const parsed = parseBrowserFindElementsInput(input)
      const result = await evaluateFindElementsInWebContents(options.wc, parsed)
      await recordQuery('findElements', parsed.selector)
      return result
    },
  }
}

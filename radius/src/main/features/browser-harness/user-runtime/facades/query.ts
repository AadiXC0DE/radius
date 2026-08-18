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
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'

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
    searchPage: async (input: unknown) => {
      const parsed = parseBrowserSearchPageInput(input)
      const result = await evaluateSearchPageInWebContents(options.wc, parsed, 'tab.query.searchPage')
      await recordQuery('searchPage', parsed.pattern)
      return result
    },
    findText: async (input: unknown) => {
      const parsed = parseBrowserFindTextInput(input)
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

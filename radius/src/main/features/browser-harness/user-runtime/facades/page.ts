import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import { BROWSER_RUN_TEXT_LIMIT } from '../constants.ts'
import { inspectBrowserRunPage } from '../inspection.ts'

export type PageFacadeOptions = {
  wc: WebContents
  playwrightFacade: Record<string, unknown>
  getDomSummary: () => Promise<unknown>
}

/**
 * Legacy `page` facade. Almost everything is forwarded from the Playwright
 * facade via `Object.assign` so the overlap is visible; only `url`, `title`,
 * `safeDomSummary`, `inspect`, and `text` are added on top.
 */
export function createPageFacade(options: PageFacadeOptions): Record<string, unknown> {
  const { wc, playwrightFacade } = options
  return Object.assign({}, playwrightFacade, {
    url: () => wc.getURL(),
    title: () => wc.getTitle(),
    safeDomSummary: () => options.getDomSummary(),
    inspect: (inspectOptions: unknown = {}) => inspectBrowserRunPage(wc, inspectOptions),
    text: async (maxChars = BROWSER_RUN_TEXT_LIMIT) => {
      const result = await getBrowserPageSession(wc).evaluatePageFunction(`
        (document.body?.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, ${Math.max(0, Math.min(maxChars, 20_000))})
      `, [], { world: 'main', readonly: false })
      return typeof result === 'string' ? result : ''
    },
    frames: async () => {
      const result = await getBrowserPageSession(wc).evaluatePageFunction(
        `(() => {
          const out = [{ url: location.href, name: '', main: true }];
          for (const el of Array.from(document.querySelectorAll('iframe'))) {
            out.push({ url: el.getAttribute('src') || '', name: el.getAttribute('name') || el.id || '', main: false });
          }
          return out;
        })()`,
        [],
        { world: 'main', readonly: false },
      )
      return Array.isArray(result) ? result : []
    },
  })
}

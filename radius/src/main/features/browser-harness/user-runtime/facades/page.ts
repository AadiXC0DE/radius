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
          const uniqueSelector = (el) => {
            if (el.id) {
              const idSel = '#' + CSS.escape(el.id);
              if (document.querySelectorAll(idSel).length === 1) return idSel;
            }
            const nameAttr = el.getAttribute('name');
            if (nameAttr) {
              const nameSel = 'iframe[name=' + JSON.stringify(nameAttr) + ']';
              if (document.querySelectorAll(nameSel).length === 1) return nameSel;
            }
            const parts = [];
            let cur = el;
            while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
              const tag = cur.tagName.toLowerCase();
              if (cur.id) {
                const idSel = '#' + CSS.escape(cur.id);
                if (document.querySelectorAll(idSel).length === 1) {
                  parts.unshift(idSel);
                  break;
                }
              }
              const parent = cur.parentElement;
              if (!parent) { parts.unshift(tag); break; }
              let nth = 1;
              for (let sib = cur.previousElementSibling; sib; sib = sib.previousElementSibling) {
                if (sib.tagName === cur.tagName) nth += 1;
              }
              parts.unshift(tag + ':nth-of-type(' + nth + ')');
              cur = parent;
            }
            return parts.join(' > ');
          };
          const out = [{ url: location.href, name: '', main: true, selector: null, origin: location.origin }];
          for (const el of Array.from(document.querySelectorAll('iframe'))) {
            const src = el.getAttribute('src') || '';
            const name = el.getAttribute('name') || el.id || '';
            const selector = uniqueSelector(el);
            let origin = '';
            try { origin = src ? new URL(src, document.baseURI || location.href).origin : location.origin; } catch {}
            out.push({ url: src, name, main: false, selector, origin, crossOrigin: Boolean(origin && origin !== location.origin) });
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

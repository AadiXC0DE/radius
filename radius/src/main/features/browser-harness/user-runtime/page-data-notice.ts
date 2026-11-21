import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../page-session/index.ts'

const SETTLE_MS = 300
const NOTICE_URL_CHARS = 160

export type PageDataNotice = {
  note: string
  largest: Array<{ id: number; url: string; chars: number; shape?: string }>
}

/**
 * The `pageData` block of a browser_run result (network buffer only): the JSON
 * responses the page loaded since the previous cell's notice, largest first.
 * An agent reading the accessibility tree cannot see that a page has its rows
 * as data unless a result says so; each response is announced once. Bounded
 * and never fatal, like the other post-cell evidence.
 */
export async function describeNewPageData(wc: WebContents, remainingMs: number): Promise<PageDataNotice | undefined> {
  try {
    if (wc.isDestroyed()) return undefined
    const buffer = getBrowserPageSession(wc).networkBuffer
    if (!buffer) return undefined
    await buffer.settle(Math.min(SETTLE_MS, remainingMs))
    const { count, largest } = buffer.takeUnannounced()
    if (count === 0) return undefined
    return {
      note: `The page loaded ${count} JSON response${count === 1 ? '' : 's'} during this cell. tab.network.json(id) parses one; tab.network.recent() lists them.`,
      largest: largest.map(({ id, url, chars, shape }) => ({
        id,
        url: url.length > NOTICE_URL_CHARS ? `${url.slice(0, NOTICE_URL_CHARS)}…` : url,
        chars,
        ...(shape ? { shape } : {}),
      })),
    }
  } catch {
    return undefined
  }
}

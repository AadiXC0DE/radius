/**
 * Wires the renderer-side `content-fetch-ipc-handler` to the tab-manager
 * registry so main can address tabs by id.
 *
 * Call this once at app startup from the renderer entry point. The
 * handler stays registered for the lifetime of the renderer.
 */

import {
  registerContentFetchIpcHandler,
} from './content-fetch-ipc-handler.ts'
import type { ResolveWebContents, WebContentsLike } from './webview-html-fetcher.ts'

interface WebContentsWithExecuteJS {
  executeJavaScript?: <T = unknown>(code: string, expectedDocumentId?: string, options?: { userGesture?: boolean }) => Promise<T>
  observeState?: (callback: (state: unknown) => void) => () => void
}

/**
 * Adapt a `getWebContentsById(tabId: number) → handle` lookup into the
 * `(tabId: string) → { webContents, state }` shape the IPC handler needs.
 */
export interface WireContentFetchOptions {
  getWebContentsById: (tabId: number) => WebContentsWithExecuteJS | null
  getCurrentState?: (tabId: number) => { url: string; title: string } | null
}

export function wireContentFetchIntoTabManager(
  options: WireContentFetchOptions,
): () => void {
  const resolve: ResolveWebContents = (rawTabId: string) => {
    const numericId = parseTabId(rawTabId)
    if (numericId === null) return { webContents: null, state: null }
    const handle = options.getWebContentsById(numericId)
    if (!handle || typeof handle.executeJavaScript !== 'function') {
      return { webContents: null, state: null }
    }
    const wc: WebContentsLike = {
      executeJavaScript: handle.executeJavaScript.bind(handle),
    }
    const state = options.getCurrentState?.(numericId) ?? { url: '', title: '' }
    return { webContents: wc, state }
  }
  return registerContentFetchIpcHandler(resolve)
}

const TAB_PREFIX_RE = /^tab:(-?\d+)$/

export function parseTabId(value: string): number | null {
  const m = TAB_PREFIX_RE.exec(value)
  if (!m) {
    const direct = Number.parseInt(value, 10)
    return Number.isFinite(direct) ? direct : null
  }
  const n = Number.parseInt(m[1], 10)
  return Number.isFinite(n) ? n : null
}

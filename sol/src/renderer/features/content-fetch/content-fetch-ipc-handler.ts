/**
 * Renderer-side IPC handler for the `browser-shell:content-fetch:extract`
 * channel. Resolves `tabId → WebContentsHandle` via the same registry the
 * frame context uses, then defers to `runRendererExtract`.
 *
 * Wired at app startup by `wired-into-tab-manager.ts`.
 */

import {
  type ExtractRequest,
  type ExtractResponse,
} from '../../../shared/content-fetch/tab-attachment-contracts.ts'
import {
  runRendererExtract,
  type ResolveWebContents,
} from './webview-html-fetcher.ts'

/**
 * Bridge surface exposed by the preload as `window.browserShell.contentFetch`.
 * Wraps `ipcRenderer.on / send` so the renderer never sees the raw API.
 *
 * The actual `Window['browserShell'].contentFetch` declaration lives in
 * `src/renderer/global.d.ts`; this is the structural type used by the
 * runtime helper below for narrowing.
 */
export interface BrowserShellContentFetchBridge {
  onExtractRequest(
    handler: (request: ExtractRequest) => Promise<ExtractResponse>,
  ): () => void
}

let activeUnsubscribe: (() => void) | null = null

export function registerContentFetchIpcHandler(
  resolve: ResolveWebContents,
  bridge?: BrowserShellContentFetchBridge,
): () => void {
  const wired =
    bridge ??
    (typeof window !== 'undefined' ? window.browserShell?.contentFetch : undefined)
  if (!wired) {
    if (typeof console !== 'undefined') {
      console.warn(
        '[content-fetch] browserShell.contentFetch bridge missing; renderer extraction handler not wired',
      )
    }
    return () => undefined
  }

  activeUnsubscribe = wired.onExtractRequest(async (request) => {
    return await safeRun(request, resolve)
  })
  return () => {
    activeUnsubscribe?.()
    activeUnsubscribe = null
  }
}

async function safeRun(
  request: ExtractRequest,
  resolve: ResolveWebContents,
): Promise<ExtractResponse> {
  try {
    return await runRendererExtract(request, resolve)
  } catch (err) {
    return {
      ok: false,
      requestId: request.requestId,
      tabId: request.tabId,
      code: 'extractorThrew',
      message: err instanceof Error ? err.message : String(err),
    }
  }
}

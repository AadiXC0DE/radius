/**
 * Renderer-side wrapper around `WebContentsHandle.executeJavaScript` that
 * matches Dia's `WebViewHTMLFetcher`:
 *   - Core JS: `document?.documentElement?.outerHTML || ''`
 *   - 5MB payload cap (`excessiveHTMLPayload`)
 *   - Configurable timeout
 *   - Iframe-content marker for downstream merge
 */

import type { ExtractRequest, ExtractResponse } from '../../../shared/content-fetch/tab-attachment-contracts.ts'

const DEFAULT_TIMEOUT_MS = 12_000
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024
const IFRAME_CONTENT_MARKER = 'data-dia-iframe-content'

export interface WebContentsLike {
  executeJavaScript<T = unknown>(code: string, expectedDocumentId?: string, options?: { userGesture?: boolean }): Promise<T>
}

// Reading a page is not the user interacting with it. A tab script carries
// user activation unless told otherwise, and activation is sticky: it would let
// the page start sound for the rest of the document's life.
const READ_ONLY = { userGesture: false } as const

export interface WebContentsState {
  url: string
  title: string
}

export type ResolveWebContents = (
  tabId: string,
) => { webContents: WebContentsLike | null; state: WebContentsState | null }

const RAW_OUTER_HTML_JS = `(() => {
  try {
    return document && document.documentElement
      ? (document.documentElement.outerHTML || '')
      : '';
  } catch (e) {
    return '';
  }
})()`

const STRIP_DATA_URI_RE = /(<img[^>]*\bsrc=)["']data:[^"']{200,}["']/gi

function stripBigDataUris(html: string): string {
  // Matches Dia's pre-cap normalization: drop inline base64 image dumps
  // BEFORE the size cap so legitimately-small visible pages don't trip
  // `excessiveHTMLPayload`.
  return html.replace(STRIP_DATA_URI_RE, '$1"data:stripped"')
}

export async function runRendererExtract(
  request: ExtractRequest,
  resolveWebContents: ResolveWebContents,
): Promise<ExtractResponse> {
  const { webContents, state } = resolveWebContents(request.tabId)
  if (!webContents || !state) {
    return {
      ok: false,
      requestId: request.requestId,
      tabId: request.tabId,
      code: 'tabClosedDuringFetch',
      message: `No WebContents handle for tabId=${request.tabId}`,
    }
  }

  const startedAt = Date.now()
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxBytes = request.maxPayloadBytes ?? DEFAULT_MAX_BYTES

  try {
    const preInjectionJS = request.preInjectionJS
    if (preInjectionJS) {
      await runWithTimeout(
        () => webContents.executeJavaScript(preInjectionJS, '', READ_ONLY),
        timeoutMs,
        'preInjectionJS timeout',
      )
    }

    if (request.isReadyXPath) {
      const ready = await waitForXPath(webContents, request.isReadyXPath, timeoutMs)
      if (!ready) {
        return {
          ok: false,
          requestId: request.requestId,
          tabId: request.tabId,
          code: 'extractorTimeout',
          message: `IsReady XPath did not resolve: ${request.isReadyXPath}`,
        }
      }
    }

    const integrationScript = request.integrationScript
    if (integrationScript) {
      const result = await runWithTimeout(
        () => webContents.executeJavaScript(integrationScript, '', READ_ONLY),
        timeoutMs,
        'integrationScript timeout',
      )
      const payloadStr = typeof result === 'string' ? result : JSON.stringify(result)
      if (payloadStr.length > maxBytes) {
        return {
          ok: false,
          requestId: request.requestId,
          tabId: request.tabId,
          code: 'excessiveHTMLPayload',
          message: `integration payload exceeds ${maxBytes} bytes`,
        }
      }
      return {
        ok: true,
        requestId: request.requestId,
        tabId: request.tabId,
        url: state.url,
        title: state.title,
        payload: payloadStr,
        payloadBytes: payloadStr.length,
        conversionStrategy: request.conversionStrategy ?? 'json',
        linkStyle: request.linkStyle ?? 'inline',
        durationMs: Date.now() - startedAt,
        readinessHit: Boolean(request.isReadyXPath),
        integrationResult: result,
      }
    }

    const raw = await runWithTimeout(
      () => webContents.executeJavaScript<string>(RAW_OUTER_HTML_JS, '', READ_ONLY),
      timeoutMs,
      'outerHTML timeout',
    )
    const html = typeof raw === 'string' ? raw : ''
    if (!html) {
      return {
        ok: false,
        requestId: request.requestId,
        tabId: request.tabId,
        code: 'invalidResponseData',
        message: 'document.documentElement.outerHTML returned empty',
      }
    }
    const normalized = stripBigDataUris(html)
    if (normalized.length > maxBytes) {
      return {
        ok: false,
        requestId: request.requestId,
        tabId: request.tabId,
        code: 'excessiveHTMLPayload',
        message: `HTML payload exceeds ${maxBytes} bytes (got ${normalized.length})`,
      }
    }
    return {
      ok: true,
      requestId: request.requestId,
      tabId: request.tabId,
      url: state.url,
      title: state.title,
      payload: normalized,
      payloadBytes: normalized.length,
      conversionStrategy: request.conversionStrategy ?? 'convertHTMLToMarkdown',
      linkStyle: request.linkStyle ?? 'inline',
      durationMs: Date.now() - startedAt,
      readinessHit: Boolean(request.isReadyXPath),
    }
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

async function runWithTimeout<T>(
  fn: () => Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  return await Promise.race([
    fn(),
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(message)), timeoutMs).unref?.() ?? null,
    ),
  ])
}

const XPATH_POLL_INTERVAL_MS = 150

async function waitForXPath(
  webContents: WebContentsLike,
  xpath: string,
  timeoutMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  const probe = `(() => {
    try {
      const r = document.evaluate(${JSON.stringify(xpath)}, document, null, XPathResult.BOOLEAN_TYPE, null);
      return Boolean(r.booleanValue);
    } catch (e) { return false; }
  })()`
  while (Date.now() < deadline) {
    const ok = await webContents.executeJavaScript<boolean>(probe, '', READ_ONLY)
    if (ok) return true
    await new Promise((r) => setTimeout(r, XPATH_POLL_INTERVAL_MS))
  }
  return false
}

export const __test = {
  RAW_OUTER_HTML_JS,
  stripBigDataUris,
  IFRAME_CONTENT_MARKER,
}

/**
 * Renderer-side wrapper around `WebContentsHandle.executeJavaScript`.
 *
 * A tab is read inside the page: a script walks the live DOM of the main
 * content and returns markdown, so no HTML leaves the page. `fingerprint`
 * mode does the same walk and returns only a hash of the result, for callers
 * that hold an earlier read and want to know if it is still current.
 */

import {
  buildPageFingerprintScript,
  buildPageReadScript,
  DEFAULT_PAGE_READ_MAX_CHARS,
  DEFAULT_PAGE_READ_WAIT_FOR_DOM_MS,
  parsePageFingerprintResult,
  parsePageReadResult,
  type PageReadResult,
  type PageReadShape,
} from '../../../shared/content-fetch/page-reader-script.ts'
import type { ExtractRequest, ExtractResponse } from '../../../shared/content-fetch/tab-attachment-contracts.ts'

const DEFAULT_TIMEOUT_MS = 12_000
/**
 * A tab that was just opened still shows its initial empty document until the
 * navigation commits. A read waits this long for the real one.
 */
const COMMIT_WAIT_MS = 5_000
const COMMIT_POLL_INTERVAL_MS = 150
const DEFAULT_MAX_BYTES = 5 * 1024 * 1024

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
    if (request.mode === 'fingerprint') {
      const probe = parsePageFingerprintResult(await runWithTimeout(
        () => webContents.executeJavaScript(buildPageFingerprintScript(readShape(request)), '', READ_ONLY),
        timeoutMs,
        'fingerprint timeout',
      ))
      if (!probe) {
        return {
          ok: false,
          requestId: request.requestId,
          tabId: request.tabId,
          code: 'invalidResponseData',
          message: 'page fingerprint probe returned no result',
        }
      }
      return {
        ok: true,
        requestId: request.requestId,
        tabId: request.tabId,
        url: probe.url,
        title: state.title,
        payload: '',
        payloadKind: 'fingerprint',
        payloadBytes: 0,
        fingerprint: probe.fingerprint,
        readyState: probe.readyState,
        conversionStrategy: request.conversionStrategy ?? 'convertHTMLToMarkdown',
        linkStyle: request.linkStyle ?? 'text',
        durationMs: Date.now() - startedAt,
      }
    }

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
        linkStyle: request.linkStyle ?? 'text',
        durationMs: Date.now() - startedAt,
        readinessHit: Boolean(request.isReadyXPath),
        integrationResult: result,
      }
    }

    const read = await runWithTimeout(
      () => readPageMarkdown(webContents, request, state, timeoutMs),
      timeoutMs,
      'page read timeout',
    )
    if (!read) {
      return {
        ok: false,
        requestId: request.requestId,
        tabId: request.tabId,
        code: 'invalidResponseData',
        message: 'the page did not return readable content',
      }
    }
    return {
      ok: true,
      requestId: request.requestId,
      tabId: request.tabId,
      url: read.url,
      title: read.title || state.title,
      payload: read.markdown,
      payloadKind: 'markdown',
      payloadBytes: read.markdown.length,
      fingerprint: read.fingerprint,
      readyState: read.readyState,
      truncated: read.truncated,
      ...(read.matchedSelector ? { matchedSelector: read.matchedSelector } : {}),
      conversionStrategy: request.conversionStrategy ?? 'convertHTMLToMarkdown',
      linkStyle: request.linkStyle ?? 'text',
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

/** What a read of this request contains. A fingerprint probe must use the same. */
function readShape(request: ExtractRequest): PageReadShape {
  return {
    selectors: request.contentSelectors ?? [],
    landmarkSelectors: request.landmarkSelectors ?? [],
    linkStyle: request.linkStyle ?? 'text',
    maxChars: request.maxMarkdownChars ?? DEFAULT_PAGE_READ_MAX_CHARS,
  }
}

function isWebUrl(url: string): boolean {
  return /^https?:/i.test(url)
}

/**
 * Run the in-page reader. If the tab is headed for a web page but still shows
 * its initial empty document, wait for the navigation to commit first:
 * reading that document would return nothing for a page that is about to
 * exist.
 */
async function readPageMarkdown(
  webContents: WebContentsLike,
  request: ExtractRequest,
  state: WebContentsState,
  timeoutMs: number,
): Promise<PageReadResult | null> {
  const script = buildPageReadScript({
    ...readShape(request),
    waitForDomMs: Math.min(DEFAULT_PAGE_READ_WAIT_FOR_DOM_MS, Math.floor(timeoutMs / 2)),
  })
  const deadline = Date.now() + Math.min(COMMIT_WAIT_MS, Math.floor(timeoutMs / 2))
  for (;;) {
    const read = parsePageReadResult(await webContents.executeJavaScript(script, '', READ_ONLY))
    if (!read) return null
    const uncommitted = !isWebUrl(read.url) && isWebUrl(state.url)
    if (!uncommitted) return read
    if (Date.now() >= deadline) return null
    await new Promise((resolve) => setTimeout(resolve, COMMIT_POLL_INTERVAL_MS))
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

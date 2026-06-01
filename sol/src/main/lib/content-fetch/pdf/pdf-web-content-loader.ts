/**
 * Downloads PDF bytes from the web. Mirrors Dia's `PDFWebContentLoader`.
 *
 * In production the runner injects an Electron-session-aware fetcher so
 * cookies travel with the request; tests use the global `fetch`.
 */

import { ContentFetchError } from '../../../../shared/content-fetch/content-fetch-models.ts'

export interface PDFFetcher {
  (url: string, init?: RequestInit): Promise<Response>
}

let fetcher: PDFFetcher = (url, init) => globalThis.fetch(url, init)

export function setPDFFetcher(next: PDFFetcher): void {
  fetcher = next
}

export function resetPDFFetcher(): void {
  fetcher = (url, init) => globalThis.fetch(url, init)
}

export interface DownloadedPDF {
  bytes: Uint8Array
  contentType: string
  url: string
  size: number
}

const PDF_MIME_RE = /^application\/pdf\b/i

export async function downloadPDF(url: string, init?: RequestInit): Promise<DownloadedPDF> {
  let resp: Response
  try {
    resp = await fetcher(url, init)
  } catch (err) {
    throw new ContentFetchError(
      'invalidResponseData',
      'PDFWebContentLoader fetch failed: ' + (err instanceof Error ? err.message : String(err)),
      { url },
    )
  }
  if (!resp.ok) {
    throw new ContentFetchError(
      'invalidResponseStatusCode',
      `PDFWebContentLoader status=${resp.status}`,
      { url, status: resp.status },
    )
  }
  const contentType = resp.headers.get('content-type') ?? ''
  if (!PDF_MIME_RE.test(contentType) && !/\.pdf(\?|$)/i.test(url)) {
    throw new ContentFetchError(
      'invalidResponseData',
      `PDFWebContentLoader content-type is not application/pdf (got "${contentType}")`,
      { url, contentType },
    )
  }
  const bytes = new Uint8Array(await resp.arrayBuffer())
  if (bytes.length === 0) {
    throw new ContentFetchError('invalidResponseData', 'PDFWebContentLoader empty body', { url })
  }
  return { bytes, contentType, url, size: bytes.length }
}

/**
 * Native PDF text extraction surface — port of Dia's `PDFUtilities`.
 *
 * Phase 4 ships the *interface* and a no-op default backend; the real
 * `pdfjs-dist` adapter is registered at app boot via `setPDFTextBackend`
 * so tests don't need the heavy dependency.
 */

import type { ContentFetchErrorCode } from '../../../../shared/content-fetch/content-fetch-models.ts'
import { ContentFetchError } from '../../../../shared/content-fetch/content-fetch-models.ts'

export interface PDFPageText {
  pageNumber: number
  /** Raw text content, in document order. */
  text: string
  /** True when the page produced no text via native extraction. */
  empty: boolean
  /**
   * Optional per-text-item position info, used by the multi-column
   * sort heuristic in `pdf-content-fetch-controller.ts`.
   */
  items?: PDFTextItem[]
}

export interface PDFTextItem {
  text: string
  /** Page-space x coordinate (0=left). */
  x: number
  /** Page-space y coordinate (0=top). */
  y: number
  width?: number
  height?: number
}

export interface PDFTextBackend {
  /** Whether this backend is loaded + functional. */
  available: boolean
  describe?: () => string
  extractText(buffer: Uint8Array): Promise<{ pages: PDFPageText[] }>
}

let backend: PDFTextBackend = {
  available: false,
  async extractText(): Promise<{ pages: PDFPageText[] }> {
    throw new ContentFetchError(
      'PDFUtilitiesNotAvailable' as ContentFetchErrorCode,
      'PDF text backend not registered; call setPDFTextBackend() at boot',
    )
  },
}

export function setPDFTextBackend(next: PDFTextBackend): void {
  backend = next
}

export function getPDFTextBackend(): PDFTextBackend {
  return backend
}

/**
 * Convenience: returns flat plaintext separated by form-feed page breaks
 * for prompt mention context.
 */
export async function extractPDFPlainText(buffer: Uint8Array): Promise<string> {
  const { pages } = await backend.extractText(buffer)
  return pages.map((p) => p.text.trimEnd()).join('\n\n\f\n\n')
}

/**
 * Heuristic: are at least N% of the pages empty? Drives the OCR fallback
 * decision in `pdf-content-fetch-controller.ts`.
 */
export function hasMostlyEmptyPages(pages: PDFPageText[], thresholdPct = 80): boolean {
  if (pages.length === 0) return true
  const empty = pages.filter((p) => p.empty || p.text.trim().length < 8).length
  return (empty / pages.length) * 100 >= thresholdPct
}

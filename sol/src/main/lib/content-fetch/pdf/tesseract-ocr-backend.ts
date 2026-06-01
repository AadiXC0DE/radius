/**
 * Cross-platform OCR fallback using `tesseract.js`. Used when the native
 * pdfjs path returns mostly-empty pages (scanned PDFs, image-only PDFs).
 *
 * macOS deployments will eventually swap this for a Vision native helper
 * (much faster, no WASM, no language-data downloads), but tesseract.js
 * works on every Electron host today and matches the Dia "always-on"
 * fallback contract.
 *
 * Tesseract worker lifecycle:
 *   - One worker per process, lazily initialised on first call.
 *   - Languages default to ['eng']; callers can install additional
 *     workers via `setOCRBackendLanguages(['eng', 'fra', ...])`.
 *   - `installTesseractOCRBackend()` registers the backend with the
 *     content-fetch OCR singleton.
 */

import { createRequire } from 'node:module'

import {
  setOCRBackend,
  type OCRBackend,
  type OCRObservation,
} from './pdf-ocr-extractor.ts'
import { tabContextDebugLog } from '../debug-log.ts'

interface TesseractWorkerLike {
  recognize(image: Uint8Array): Promise<{ data: TesseractRecognizeData }>
  terminate(): Promise<void>
}

interface TesseractRecognizeData {
  text?: string
  confidence?: number
  words?: Array<{
    text: string
    confidence?: number
    bbox?: { x0: number; y0: number; x1: number; y1: number }
  }>
}

interface TesseractModule {
  createWorker: (
    langs?: string | string[],
    oem?: number,
    options?: Record<string, unknown>,
  ) => Promise<TesseractWorkerLike>
}

let cachedWorker: TesseractWorkerLike | null = null
let cachedWorkerPromise: Promise<TesseractWorkerLike> | null = null
let languages: string[] = ['eng']

async function getWorker(): Promise<TesseractWorkerLike> {
  if (cachedWorker) return cachedWorker
  if (cachedWorkerPromise) return cachedWorkerPromise
  cachedWorkerPromise = (async () => {
    const req = createRequire(import.meta.url)
    const tess = req('tesseract.js') as TesseractModule
    const worker = await tess.createWorker(languages)
    cachedWorker = worker
    tabContextDebugLog('[OCR] tesseract.js worker ready langs=', languages.join(','))
    return worker
  })()
  return cachedWorkerPromise
}

export function setOCRBackendLanguages(next: string[]): void {
  if (!Array.isArray(next) || next.length === 0) return
  languages = [...next]
  // Force a re-init on next call.
  cachedWorker = null
  cachedWorkerPromise = null
}

function dataToObservations(
  data: TesseractRecognizeData,
): OCRObservation[] {
  const words = Array.isArray(data.words) ? data.words : []
  if (words.length > 0) {
    return words.map((w) => {
      const x = w.bbox?.x0 ?? 0
      const y = w.bbox?.y0 ?? 0
      const width = (w.bbox?.x1 ?? x) - x
      const height = (w.bbox?.y1 ?? y) - y
      return {
        text: w.text ?? '',
        x,
        y,
        width: Number.isFinite(width) ? width : 0,
        height: Number.isFinite(height) ? height : 0,
        confidence: typeof w.confidence === 'number' ? w.confidence / 100 : 0,
      }
    }).filter((o) => o.text.trim().length > 0)
  }
  // Fallback: split flat `data.text` into pseudo-observations so the
  // multi-column sort doesn't crash on backends that omit word boxes.
  const flat = (data.text ?? '').trim()
  if (!flat) return []
  return [
    {
      text: flat,
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      confidence: typeof data.confidence === 'number' ? data.confidence / 100 : 0.5,
    },
  ]
}

const TESSERACT_BACKEND: OCRBackend = {
  available: true,
  describe(): string {
    return `tesseract.js (${languages.join(',')}) cross-platform OCR backend`
  },
  async recognize(input): Promise<OCRObservation[]> {
    const worker = await getWorker()
    const { data } = await worker.recognize(input.image)
    return dataToObservations(data)
  },
}

let installed = false

export function installTesseractOCRBackend(opts: { langs?: string[] } = {}): void {
  if (opts.langs) setOCRBackendLanguages(opts.langs)
  if (installed) return
  setOCRBackend(TESSERACT_BACKEND)
  installed = true
  tabContextDebugLog('[OCR] tesseract.js backend installed')
}

/**
 * Best-effort cleanup; useful for tests and graceful shutdown. Awaiting
 * is optional — the worker's terminate is fire-and-forget.
 */
export async function disposeTesseractOCRBackend(): Promise<void> {
  const worker = cachedWorker
  cachedWorker = null
  cachedWorkerPromise = null
  installed = false
  if (worker) {
    try {
      await worker.terminate()
    } catch {
      // Best-effort.
    }
  }
}

export const __test = {
  dataToObservations,
}

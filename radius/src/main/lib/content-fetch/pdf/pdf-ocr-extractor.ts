/**
 * OCR fallback for scanned PDFs — port of Dia's `PDFOCRExtractor`.
 *
 * Production wiring: macOS Vision via a small native helper binary
 * (`tools/pdf-ocr/`) shelled out from main; non-darwin falls back to
 * tesseract.js. Both register via `setOCRBackend` so this module stays
 * dependency-free.
 *
 * Includes:
 *   - `OCRCapacitySemaphore` — caps concurrent OCR jobs.
 *   - per-page timeout
 *   - confidence floor
 *   - multi-column sort heuristic
 *   - memory-pressure abort
 */

import { ContentFetchError } from '../../../../shared/content-fetch/content-fetch-models.ts'
import type { PDFPageText, PDFTextItem } from './pdf-utilities.ts'
import { tabContextDebugLog } from '../debug-log.ts'

export interface OCRObservation {
  text: string
  /** Page-space bounding box. Origin = top-left. */
  x: number
  y: number
  width: number
  height: number
  /** 0..1 confidence reported by the OCR backend. */
  confidence: number
}

export interface OCRBackend {
  available: boolean
  describe(): string
  /** Run OCR on a single page (already-rasterised image, page index 0-based). */
  recognize(input: {
    image: Uint8Array
    pageNumber: number
    timeoutMs: number
  }): Promise<OCRObservation[]>
}

let ocrBackend: OCRBackend = {
  available: false,
  describe: () => 'no-op OCR backend (call setOCRBackend at boot)',
  async recognize() {
    throw new ContentFetchError('pdfOCRFailed', 'OCR backend not registered')
  },
}

export function setOCRBackend(next: OCRBackend): void {
  ocrBackend = next
}

export function getOCRBackend(): OCRBackend {
  return ocrBackend
}

/* -------------------------------------------------------------------------- */
/* Concurrency cap                                                            */
/* -------------------------------------------------------------------------- */

export class OCRCapacitySemaphore {
  private inflight = 0
  private waiters: (() => void)[] = []
  private capacity: number
  constructor(capacity: number) {
    if (!Number.isFinite(capacity) || capacity <= 0) {
      throw new Error('OCRCapacitySemaphore capacity must be > 0')
    }
    this.capacity = capacity
  }
  setCapacity(next: number): void {
    if (!Number.isFinite(next) || next <= 0) return
    this.capacity = next
    while (this.inflight < this.capacity && this.waiters.length > 0) {
      const wake = this.waiters.shift()
      if (wake) {
        this.inflight += 1
        wake()
      }
    }
  }
  async acquire(): Promise<() => void> {
    if (this.inflight >= this.capacity) {
      await new Promise<void>((resolve) => this.waiters.push(resolve))
    } else {
      this.inflight += 1
    }
    let released = false
    return () => {
      if (released) return
      released = true
      this.inflight -= 1
      const wake = this.waiters.shift()
      if (wake) {
        this.inflight += 1
        wake()
      }
    }
  }
  get inFlight(): number {
    return this.inflight
  }
  get queued(): number {
    return this.waiters.length
  }
}

/* -------------------------------------------------------------------------- */
/* Multi-column layout sort                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Cluster observations into columns by x-bucket, then sort top-to-bottom
 * within each column. Returns reading order for the page.
 *
 * Mirrors Dia's `sortObservationsByColumns(_:)` and the
 * `Found N columns` / `Using single-column layout` log strings.
 */
export function sortOCRMultiColumnLayout(
  observations: OCRObservation[],
  pageWidth: number,
): { ordered: OCRObservation[]; columns: number } {
  if (observations.length === 0) return { ordered: [], columns: 0 }
  // Bucket by 10% page-width slots; merge adjacent low-density buckets.
  const buckets: OCRObservation[][] = Array.from({ length: 10 }, () => [])
  for (const obs of observations) {
    const i = Math.min(9, Math.max(0, Math.floor((obs.x / pageWidth) * 10)))
    buckets[i].push(obs)
  }
  const cols: OCRObservation[][] = []
  let current: OCRObservation[] = []
  for (const bucket of buckets) {
    if (bucket.length > 0) {
      current = current.concat(bucket)
    } else if (current.length > 0) {
      cols.push(current)
      current = []
    }
  }
  if (current.length > 0) cols.push(current)
  if (cols.length === 0) cols.push(observations)
  if (cols.length === 1) {
    tabContextDebugLog('[OCR] single-column layout (n=', observations.length, ')')
  } else {
    tabContextDebugLog('[OCR] multi-column layout cols=', cols.length, 'n=', observations.length)
  }
  const ordered: OCRObservation[] = []
  for (const col of cols) {
    col.sort((a, b) => a.y - b.y || a.x - b.x)
    ordered.push(...col)
  }
  return { ordered, columns: cols.length }
}

/* -------------------------------------------------------------------------- */
/* Per-page timeout + memory pressure                                          */
/* -------------------------------------------------------------------------- */

export interface MemoryPressureMonitor {
  /** Returns true when memory pressure is at or above the moderate threshold. */
  isUnderPressure(): boolean
}

export const defaultMemoryPressureMonitor: MemoryPressureMonitor = {
  isUnderPressure(): boolean {
    if (typeof process === 'undefined' || typeof process.memoryUsage !== 'function') return false
    const rss = process.memoryUsage.rss?.() ?? process.memoryUsage().rss
    // 2 GB cap mirrors Dia's "moderateToCritical" threshold for OCR jobs.
    return rss > 2 * 1024 * 1024 * 1024
  },
}

let memoryPressureMonitor: MemoryPressureMonitor = defaultMemoryPressureMonitor

export function setMemoryPressureMonitor(next: MemoryPressureMonitor): void {
  memoryPressureMonitor = next
}

/* -------------------------------------------------------------------------- */
/* OCR-driven page extraction                                                 */
/* -------------------------------------------------------------------------- */

export interface PerformOCROptions {
  imagesByPage: Map<number, Uint8Array>
  pageWidthByPage?: Map<number, number>
  /** Per-page timeout. */
  timeoutMs?: number
  /** Concurrency cap; defaults to 2. */
  concurrency?: number
  /** Confidence floor; observations below this are dropped. */
  minConfidence?: number
}

export async function performPDFOCR(opts: PerformOCROptions): Promise<PDFPageText[]> {
  const concurrency = opts.concurrency ?? 2
  const timeoutMs = opts.timeoutMs ?? 30_000
  const minConfidence = opts.minConfidence ?? 0.4
  const semaphore = new OCRCapacitySemaphore(concurrency)
  const out: PDFPageText[] = []

  const work = Array.from(opts.imagesByPage.entries()).sort((a, b) => a[0] - b[0])

  for (const [pageNumber, image] of work) {
    if (memoryPressureMonitor.isUnderPressure()) {
      tabContextDebugLog('[OCR] memory pressure abort at page=', pageNumber)
      out.push({ pageNumber, text: '[OCR aborted: memory pressure]', empty: true })
      continue
    }
    const release = await semaphore.acquire()
    try {
      let observations: OCRObservation[]
      try {
        observations = await Promise.race([
          ocrBackend.recognize({ image, pageNumber, timeoutMs }),
          new Promise<OCRObservation[]>((_, reject) =>
            setTimeout(() => reject(new Error(`OCR TIMEOUT after ${timeoutMs}ms`)), timeoutMs),
          ),
        ])
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        tabContextDebugLog('[OCR] page=', pageNumber, 'failed:', msg)
        out.push({ pageNumber, text: '[OCR failed: ' + msg + ']', empty: true })
        continue
      }
      const filtered = observations.filter((obs) => {
        if (obs.confidence < minConfidence) {
          tabContextDebugLog(
            '[OCR] filter low-confidence page=',
            pageNumber,
            'conf=',
            obs.confidence,
          )
          return false
        }
        return true
      })
      const pageWidth = opts.pageWidthByPage?.get(pageNumber) ?? 1
      const { ordered } = sortOCRMultiColumnLayout(filtered, pageWidth)
      const text = ordered.length === 0 ? '[No text detected via OCR]' : ordered.map((o) => o.text).join(' ')
      const items: PDFTextItem[] = ordered.map((o) => ({
        text: o.text,
        x: o.x,
        y: o.y,
        width: o.width,
        height: o.height,
      }))
      out.push({ pageNumber, text, empty: ordered.length === 0, items })
    } finally {
      release()
    }
  }
  return out
}

export const __test = { defaultMemoryPressureMonitor }

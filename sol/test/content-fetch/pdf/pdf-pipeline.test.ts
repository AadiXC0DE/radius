import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'

import {
  setPDFTextBackend,
  hasMostlyEmptyPages,
  type PDFTextBackend,
} from '../../../src/main/lib/content-fetch/pdf/pdf-utilities.ts'
import {
  setOCRBackend,
  performPDFOCR,
  sortOCRMultiColumnLayout,
  OCRCapacitySemaphore,
  setMemoryPressureMonitor,
  type OCRBackend,
} from '../../../src/main/lib/content-fetch/pdf/pdf-ocr-extractor.ts'
import {
  extractFromPDFBytes,
} from '../../../src/main/lib/content-fetch/pdf/pdf-content-fetch-controller.ts'
import {
  loadPDFFromPath,
} from '../../../src/main/lib/content-fetch/pdf/pdf-file-loader.ts'
import {
  setPDFFetcher,
  resetPDFFetcher,
  downloadPDF,
} from '../../../src/main/lib/content-fetch/pdf/pdf-web-content-loader.ts'

test('hasMostlyEmptyPages threshold', () => {
  assert.equal(hasMostlyEmptyPages([], 80), true)
  assert.equal(
    hasMostlyEmptyPages(
      [
        { pageNumber: 1, text: 'lots of text here', empty: false },
        { pageNumber: 2, text: 'more text', empty: false },
      ],
      80,
    ),
    false,
  )
  assert.equal(
    hasMostlyEmptyPages(
      [
        { pageNumber: 1, text: '', empty: true },
        { pageNumber: 2, text: '   ', empty: true },
        { pageNumber: 3, text: 'lots of content here we go', empty: false },
      ],
      60,
    ),
    true,
  )
})

test('OCRCapacitySemaphore caps concurrent acquisitions and queues the rest', async () => {
  const sem = new OCRCapacitySemaphore(2)
  let liveMax = 0
  const work = async (): Promise<void> => {
    const release = await sem.acquire()
    liveMax = Math.max(liveMax, sem.inFlight)
    await new Promise((r) => setTimeout(r, 20))
    release()
  }
  await Promise.all([work(), work(), work(), work(), work()])
  assert.equal(liveMax, 2)
  assert.equal(sem.inFlight, 0)
  assert.equal(sem.queued, 0)
})

test('sortOCRMultiColumnLayout returns single-column when observations cluster together', () => {
  const obs = [
    { text: 'a', x: 10, y: 100, width: 0, height: 0, confidence: 1 },
    { text: 'b', x: 12, y: 200, width: 0, height: 0, confidence: 1 },
    { text: 'c', x: 14, y: 50, width: 0, height: 0, confidence: 1 },
  ]
  const { ordered, columns } = sortOCRMultiColumnLayout(obs, 100)
  assert.equal(columns, 1)
  assert.deepEqual(ordered.map((o) => o.text), ['c', 'a', 'b'])
})

test('sortOCRMultiColumnLayout splits two columns when there is an empty x bucket between them', () => {
  const obs = [
    { text: 'L1', x: 10, y: 50, width: 0, height: 0, confidence: 1 },
    { text: 'L2', x: 12, y: 100, width: 0, height: 0, confidence: 1 },
    { text: 'R1', x: 90, y: 50, width: 0, height: 0, confidence: 1 },
    { text: 'R2', x: 92, y: 100, width: 0, height: 0, confidence: 1 },
  ]
  const { columns } = sortOCRMultiColumnLayout(obs, 100)
  assert.equal(columns, 2)
})

test('downloadPDF rejects non-PDF content type', async () => {
  setPDFFetcher(async () => new Response('hello', { status: 200, headers: { 'content-type': 'text/html' } }))
  try {
    await assert.rejects(
      downloadPDF('https://example.com/file'),
      /content-type is not application\/pdf/,
    )
  } finally {
    resetPDFFetcher()
  }
})

test('downloadPDF accepts URLs ending in .pdf even with missing content-type', async () => {
  setPDFFetcher(async () => new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31]).buffer, {
    status: 200,
    headers: { 'content-type': '' },
  }))
  try {
    const r = await downloadPDF('https://example.com/file.pdf')
    assert.equal(r.size, 6)
  } finally {
    resetPDFFetcher()
  }
})

test('loadPDFFromPath rejects non-PDF files via header sniff', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'pdf-test-'))
  const fakeFile = path.join(tmp, 'fake.pdf')
  await fs.writeFile(fakeFile, 'not a pdf')
  try {
    await assert.rejects(loadPDFFromPath(fakeFile), /missing %PDF- header/)
  } finally {
    await fs.rm(tmp, { recursive: true, force: true })
  }
})

test('extractFromPDFBytes uses native backend then triggers OCR when most pages are empty', async () => {
  const nativeBackend: PDFTextBackend = {
    available: true,
    async extractText() {
      return {
        pages: [
          { pageNumber: 1, text: '', empty: true },
          { pageNumber: 2, text: '', empty: true },
          { pageNumber: 3, text: '  ', empty: true },
        ],
      }
    },
  }
  setPDFTextBackend(nativeBackend)
  let ocrCalled = 0
  const ocrBackend: OCRBackend = {
    available: true,
    describe: () => 'mock',
    async recognize({ pageNumber }) {
      ocrCalled += 1
      return [{ text: `OCR-page-${pageNumber}`, x: 10, y: 10, width: 50, height: 12, confidence: 0.9 }]
    },
  }
  setOCRBackend(ocrBackend)
  setMemoryPressureMonitor({ isUnderPressure: () => false })
  const pageImages = new Map<number, Uint8Array>([
    [1, new Uint8Array([0])],
    [2, new Uint8Array([0])],
    [3, new Uint8Array([0])],
  ])
  const result = await extractFromPDFBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
    enableOCR: true,
    pageImages,
  })
  assert.equal(result.hadOCR, true)
  assert.deepEqual(result.methodsUsed.sort(), ['native-pdfjs', 'ocr'])
  assert.equal(ocrCalled, 3)
  assert.match(result.fullText, /OCR-page-1/)
  assert.match(result.fullText, /OCR-page-3/)
})

test('extractFromPDFBytes skips OCR when native produces enough text', async () => {
  setPDFTextBackend({
    available: true,
    async extractText() {
      return {
        pages: [
          { pageNumber: 1, text: 'first page has plenty of text content', empty: false },
          { pageNumber: 2, text: 'second page also has body text', empty: false },
        ],
      }
    },
  })
  setOCRBackend({
    available: true,
    describe: () => 'should-not-be-called',
    async recognize() {
      throw new Error('OCR should not have been invoked on text-heavy PDF')
    },
  })
  const result = await extractFromPDFBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46]))
  assert.equal(result.hadOCR, false)
  assert.deepEqual(result.methodsUsed, ['native-pdfjs'])
  assert.match(result.fullText, /first page/)
})

test('performPDFOCR aborts pages under memory pressure with a sentinel string', async () => {
  setOCRBackend({
    available: true,
    describe: () => 'mock',
    async recognize() {
      throw new Error('should not be called when under memory pressure')
    },
  })
  setMemoryPressureMonitor({ isUnderPressure: () => true })
  const out = await performPDFOCR({
    imagesByPage: new Map([[1, new Uint8Array([0])]]),
  })
  assert.equal(out.length, 1)
  assert.match(out[0].text, /memory pressure/)
  // Reset for downstream tests.
  setMemoryPressureMonitor({ isUnderPressure: () => false })
})

test('performPDFOCR enforces per-page timeout and surfaces sentinel', async () => {
  setOCRBackend({
    available: true,
    describe: () => 'slow',
    async recognize() {
      return await new Promise(() => undefined as never)
    },
  })
  const out = await performPDFOCR({
    imagesByPage: new Map([[1, new Uint8Array([0])]]),
    timeoutMs: 30,
  })
  assert.equal(out.length, 1)
  assert.match(out[0].text, /OCR TIMEOUT/)
})

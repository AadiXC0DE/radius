import test from 'node:test'
import assert from 'node:assert/strict'

import {
  __test,
  installPDFJSBackend,
} from '../../../src/main/lib/content-fetch/pdf/pdfjs-backend.ts'
import {
  getPDFTextBackend,
  hasMostlyEmptyPages,
} from '../../../src/main/lib/content-fetch/pdf/pdf-utilities.ts'
import {
  extractFromPDFBytes,
} from '../../../src/main/lib/content-fetch/pdf/pdf-content-fetch-controller.ts'

/**
 * Build a minimal valid PDF that contains one page with the given text.
 * Computes xref offsets dynamically so the byte stream is structurally
 * correct even as we tweak the body. Used for tests so we don't need a
 * binary fixture in the repo.
 */
function buildMinimalPdf(text: string): Uint8Array {
  const escapedText = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const stream = `BT /F1 24 Tf 72 720 Td (${escapedText}) Tj ET`
  const objects: string[] = [
    `<< /Type /Catalog /Pages 2 0 R >>`,
    `<< /Type /Pages /Kids [3 0 R] /Count 1 >>`,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ]

  const header = '%PDF-1.4\n%\xff\xff\xff\xff\n'
  const offsets: number[] = []
  let body = ''
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(header.length + body.length)
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`
  }
  const xrefOffset = header.length + body.length
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  const full = header + body + xref + trailer
  return new TextEncoder().encode(full)
}

test('joinPageItems collapses adjacent items with proper spacing + EOLs', () => {
  const text = __test.joinPageItems([
    { str: 'Hello' },
    { str: 'World' },
    { str: '', hasEOL: true },
    { str: 'Second line' },
  ])
  assert.match(text, /Hello World/)
  assert.match(text, /Second line/)
})

test('itemToPosition reads x/y from the PDF transform vector', () => {
  const item = __test.itemToPosition({ str: 'foo', transform: [1, 0, 0, 1, 100, 200], width: 50, height: 12 })
  assert.ok(item)
  assert.equal(item.text, 'foo')
  assert.equal(item.x, 100)
  assert.equal(item.y, 200)
  assert.equal(item.width, 50)
})

test('itemToPosition returns null for empty-string items', () => {
  assert.equal(__test.itemToPosition({ str: '' }), null)
})

test('installPDFJSBackend swaps in the real pdfjs adapter', () => {
  __test.reset()
  installPDFJSBackend()
  const backend = getPDFTextBackend()
  assert.equal(backend.available, true)
  assert.match(backend.describe?.() ?? '', /pdfjs-dist/)
})

test('pdfjs adapter extracts text from a minimal hand-built PDF', async () => {
  __test.reset()
  installPDFJSBackend()
  const backend = getPDFTextBackend()
  const pdfBytes = buildMinimalPdf('Hello World From Test')
  const { pages } = await backend.extractText(pdfBytes)
  assert.equal(pages.length, 1)
  assert.match(pages[0].text, /Hello World From Test/)
  assert.equal(pages[0].empty, false)
  assert.equal(hasMostlyEmptyPages(pages), false)
})

test('extractFromPDFBytes flows native-pdfjs end-to-end (no OCR triggered)', async () => {
  __test.reset()
  installPDFJSBackend()
  const result = await extractFromPDFBytes(buildMinimalPdf('Smoke text from controller'), {
    enableOCR: false,
  })
  assert.equal(result.hadOCR, false)
  assert.deepEqual(result.methodsUsed, ['native-pdfjs'])
  assert.match(result.fullText, /Smoke text from controller/)
  assert.equal(result.pageCount, 1)
})

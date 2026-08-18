import test from 'node:test'
import assert from 'node:assert/strict'

import {
  __test,
  disposeTesseractOCRBackend,
  installTesseractOCRBackend,
  setOCRBackendLanguages,
} from '../../../src/main/lib/content-fetch/pdf/tesseract-ocr-backend.ts'
import {
  getOCRBackend,
  setOCRBackend,
} from '../../../src/main/lib/content-fetch/pdf/pdf-ocr-extractor.ts'

test('installTesseractOCRBackend swaps in the tesseract.js backend', async () => {
  installTesseractOCRBackend()
  const backend = getOCRBackend()
  assert.equal(backend.available, true)
  assert.match(backend.describe(), /tesseract\.js/)
  // Cleanup so downstream tests can install their own mock backends.
  await disposeTesseractOCRBackend()
  setOCRBackend({
    available: false,
    describe: () => 'reset',
    async recognize() {
      throw new Error('reset')
    },
  })
})

test('setOCRBackendLanguages updates the describe() output', async () => {
  installTesseractOCRBackend({ langs: ['eng', 'fra'] })
  assert.match(getOCRBackend().describe(), /eng,fra/)
  await disposeTesseractOCRBackend()
  // Restore default.
  setOCRBackendLanguages(['eng'])
})

test('dataToObservations converts tesseract word boxes to OCR observations', () => {
  const observations = __test.dataToObservations({
    text: 'Hello World',
    confidence: 92,
    words: [
      { text: 'Hello', confidence: 90, bbox: { x0: 10, y0: 100, x1: 60, y1: 120 } },
      { text: 'World', confidence: 88, bbox: { x0: 70, y0: 100, x1: 120, y1: 120 } },
      { text: '', confidence: 50, bbox: { x0: 0, y0: 0, x1: 0, y1: 0 } },
    ],
  })
  assert.equal(observations.length, 2)
  assert.equal(observations[0].text, 'Hello')
  assert.equal(observations[0].x, 10)
  assert.equal(observations[0].y, 100)
  assert.equal(observations[0].width, 50)
  assert.equal(observations[0].confidence, 0.9)
})

test('dataToObservations falls back to flat text when word boxes missing', () => {
  const observations = __test.dataToObservations({
    text: 'Just some plain text',
    confidence: 80,
    words: [],
  })
  assert.equal(observations.length, 1)
  assert.equal(observations[0].text, 'Just some plain text')
  assert.equal(observations[0].confidence, 0.8)
})

test('dataToObservations returns empty array for empty input', () => {
  const observations = __test.dataToObservations({ text: '', words: [] })
  assert.equal(observations.length, 0)
})

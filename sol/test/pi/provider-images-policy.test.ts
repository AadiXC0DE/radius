import assert from 'node:assert/strict'
import test from 'node:test'

import { validDataImageUrl } from '../../src/main/lib/pi/runtime-extension/policies/provider-images.ts'

test('provider image policy accepts only provider-safe raster data URLs', () => {
  assert.equal(validDataImageUrl('data:image/png;base64,aGVsbG8='), true)
  assert.equal(validDataImageUrl('data:image/jpeg;base64,aGVsbG8='), true)
  assert.equal(validDataImageUrl('data:image/webp;base64,aGVsbG8='), true)

  assert.equal(validDataImageUrl('data:image/svg+xml;base64,PHN2Zy8+'), false)
  assert.equal(validDataImageUrl('data:image/bmp;base64,Qk0='), false)
  assert.equal(validDataImageUrl('data:image/png;base64,'), false)
})

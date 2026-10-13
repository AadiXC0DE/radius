import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_TAB_HOVER_PREVIEW_DATA_URI_LENGTH, normalizeTabHoverPreviewDataUri } from '../../src/shared/tab-hover-card/contracts.ts'

test('hover images accept bounded embedded PNG/JPEG only, before native decoding', () => {
  for (const image of ['data:image/png;base64,aW1hZ2U=', 'DATA:IMAGE/JPEG;BASE64,YQ==']) {
    assert.equal(normalizeTabHoverPreviewDataUri(image), image)
  }
  for (const image of [undefined, null, {}, '', 'file:///tmp/image.png', 'https://example.test/image.png',
    'data:image/svg+xml;base64,YQ==', 'data:image/png;base64,', 'data:image/png;base64,***',
    `data:image/png;base64,${'A'.repeat(MAX_TAB_HOVER_PREVIEW_DATA_URI_LENGTH)}`]) {
    assert.equal(normalizeTabHoverPreviewDataUri(image), null)
  }
})

test('Retina PNGs fit the bounded native transport budget', () => {
  // A high-detail 528x336 PNG can exceed the previous 512 KiB data-URI limit.
  const retina = `data:image/png;base64,${'A'.repeat(800_000)}`
  assert.equal(normalizeTabHoverPreviewDataUri(retina), retina)
  assert.equal(MAX_TAB_HOVER_PREVIEW_DATA_URI_LENGTH, 1_048_576)
})

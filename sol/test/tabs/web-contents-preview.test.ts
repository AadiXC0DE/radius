import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ensureTabPreviewSource,
  getCachedTabPreviewPaneSource,
  getCachedTabPreviewSource,
  pruneTabPreviewSources,
  type PreviewCapableWebContents,
} from '../../src/renderer/features/tabs/lib/web-contents-preview.ts'
import { clearFaviconCacheForTest } from '../../src/renderer/shared/lib/favicon-cache.ts'

const FAVICON_DATA_URI = 'data:image/png;base64,AA=='
const NATIVE_THUMBNAIL_BYTES = new Uint8Array([1, 2, 3, 4])
const NATIVE_THUMBNAIL_DATA_URI = 'data:image/png;base64,AQIDBA=='
const NATIVE_PREVIEW_BYTES = new Uint8Array([5, 6, 7, 8])
const NATIVE_PREVIEW_DATA_URI = 'data:image/png;base64,BQYHCA=='

class TestFileReader {
  result: string | ArrayBuffer | null = null
  onerror: (() => void) | null = null
  onload: (() => void) | null = null

  readAsDataURL(blob: Blob): void {
    void blob.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer)
      const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')
      this.result = `data:${blob.type || 'application/octet-stream'};base64,${btoa(binary)}`
      this.onload?.()
    }, () => {
      this.onerror?.()
    })
  }
}

(globalThis as typeof globalThis & { FileReader: typeof TestFileReader }).FileReader = TestFileReader

test.beforeEach(() => {
  pruneTabPreviewSources(new Set())
  clearFaviconCacheForTest()
})

test('favicon thumbnail fallback is not exposed as a full-pane tab preview', async () => {
  const webContents = {
    id: 42,
    getPreview: async () => ({
      title: 'Example',
      url: 'https://example.test',
      thumbnailPngData: null,
      previewPngData: null,
      thumbnailError: 'no thumbnail',
      previewError: 'no preview',
    }),
  } as unknown as PreviewCapableWebContents

  const preview = await ensureTabPreviewSource(webContents, {
    favicons: [FAVICON_DATA_URI],
    tabId: 42,
    title: 'Example',
    url: 'https://example.test',
  })

  assert.equal(preview?.thumbnailDataUri, FAVICON_DATA_URI)
  assert.equal(preview?.thumbnailSource, 'favicon')
  assert.equal(getCachedTabPreviewSource(42)?.thumbnailDataUri, FAVICON_DATA_URI)
  assert.equal(getCachedTabPreviewPaneSource(42), undefined)
})

test('native thumbnail is retained for small UI but not exposed as a full-pane tab preview', async () => {
  const webContents = {
    id: 43,
    getPreview: async () => ({
      title: 'Native thumbnail',
      url: 'https://native-thumbnail.test',
      thumbnailPngData: NATIVE_THUMBNAIL_BYTES,
      previewPngData: null,
      thumbnailError: '',
      previewError: 'no preview',
    }),
  } as unknown as PreviewCapableWebContents

  const preview = await ensureTabPreviewSource(webContents, {
    favicons: [FAVICON_DATA_URI],
    tabId: 43,
    title: 'Native thumbnail',
    url: 'https://native-thumbnail.test',
  })

  assert.equal(preview?.thumbnailDataUri, NATIVE_THUMBNAIL_DATA_URI)
  assert.equal(preview?.thumbnailSource, 'native')
  assert.equal(getCachedTabPreviewSource(43)?.thumbnailDataUri, NATIVE_THUMBNAIL_DATA_URI)
  assert.equal(getCachedTabPreviewPaneSource(43), undefined)
})

test('native preview image is exposed as a full-pane tab preview', async () => {
  const webContents = {
    id: 44,
    getPreview: async () => ({
      title: 'Native preview',
      url: 'https://native-preview.test',
      thumbnailPngData: NATIVE_THUMBNAIL_BYTES,
      previewPngData: NATIVE_PREVIEW_BYTES,
      thumbnailError: '',
      previewError: '',
    }),
  } as unknown as PreviewCapableWebContents

  const preview = await ensureTabPreviewSource(webContents, {
    favicons: [FAVICON_DATA_URI],
    tabId: 44,
    title: 'Native preview',
    url: 'https://native-preview.test',
  })

  assert.equal(preview?.thumbnailDataUri, NATIVE_THUMBNAIL_DATA_URI)
  assert.equal(preview?.previewDataUri, NATIVE_PREVIEW_DATA_URI)
  assert.equal(getCachedTabPreviewPaneSource(44), NATIVE_PREVIEW_DATA_URI)
})

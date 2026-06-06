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

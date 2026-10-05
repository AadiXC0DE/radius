import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ensureTabPreviewSource,
  ensureSyntheticTabPreviewSource,
  getCachedTabPreviewPaneSource,
  getCachedTabPreviewSource,
  hasRealTabPreviewSource,
  pruneTabPreviewSources,
  setLiveCapturedTabPreviewSource,
  type PreviewCapableWebContents,
} from '../../src/renderer/features/tabs/lib/web-contents-preview.ts'
import { clearFaviconCacheForTest } from '../../src/renderer/shared/lib/favicon-cache.ts'

const FAVICON_DATA_URI = 'data:image/png;base64,AA=='
const NATIVE_THUMBNAIL_BYTES = new Uint8Array([1, 2, 3, 4])
const NATIVE_THUMBNAIL_DATA_URI = 'data:image/png;base64,AQIDBA=='
const NATIVE_PREVIEW_BYTES = new Uint8Array([5, 6, 7, 8])
const NATIVE_PREVIEW_DATA_URI = 'data:image/png;base64,BQYHCA=='

class TestFileReader {
  static readonly EMPTY = 0
  static readonly LOADING = 1
  static readonly DONE = 2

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

(globalThis as unknown as { FileReader: typeof TestFileReader }).FileReader = TestFileReader

test.beforeEach(() => {
  pruneTabPreviewSources(new Set())
  clearFaviconCacheForTest()
})

test('favicon thumbnail fallback does not create a fake full-pane preview', async () => {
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
    webContentsId: 42,
    title: 'Example',
    url: 'https://example.test',
  })

  assert.equal(preview?.thumbnailDataUri, FAVICON_DATA_URI)
  assert.equal(preview?.thumbnailSource, 'favicon')
  assert.equal(preview?.previewSource, undefined)
  assert.equal(preview?.previewDataUri, undefined)
  assert.equal(hasRealTabPreviewSource(preview ?? undefined), false)
  assert.equal(getCachedTabPreviewSource(42)?.thumbnailDataUri, FAVICON_DATA_URI)
  assert.equal(getCachedTabPreviewPaneSource(42), undefined)
})

test('native thumbnail is retained for small UI without completing the full-pane preview', async () => {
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
    webContentsId: 43,
    title: 'Native thumbnail',
    url: 'https://native-thumbnail.test',
  })

  assert.equal(preview?.thumbnailDataUri, NATIVE_THUMBNAIL_DATA_URI)
  assert.equal(preview?.thumbnailSource, 'native')
  assert.equal(preview?.previewSource, undefined)
  assert.equal(preview?.previewDataUri, undefined)
  assert.equal(hasRealTabPreviewSource(preview ?? undefined), false)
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
    webContentsId: 44,
    title: 'Native preview',
    url: 'https://native-preview.test',
  })

  assert.equal(preview?.thumbnailDataUri, NATIVE_THUMBNAIL_DATA_URI)
  assert.equal(preview?.previewDataUri, NATIVE_PREVIEW_DATA_URI)
  assert.equal(preview?.previewSource, 'native')
  assert.equal(hasRealTabPreviewSource(preview ?? undefined), true)
  assert.equal(getCachedTabPreviewPaneSource(44), NATIVE_PREVIEW_DATA_URI)
})

test('Retina hover captures upgrade undersized native last frames but background warming does not', async () => {
  for (const upgradeCachedPreview of [false, true]) for (const cachedSize of [
    { width: 264, height: 168 }, { width: 528, height: 336 }, { width: 528, height: 297 },
  ]) {
    const reads: unknown[] = []
    const webContents = {
      id: 48,
      getPreview: async (options: unknown) => {
        reads.push(options)
        return {
          title: 'Retina', url: 'https://retina.test', thumbnailPngData: null,
          previewPngData: reads.length === 1 ? NATIVE_THUMBNAIL_BYTES : NATIVE_PREVIEW_BYTES,
          thumbnailError: '', previewError: '', previewSource: reads.length === 1 ? 'last-frame' : 'live-capture',
          previewWidth: reads.length === 1 ? cachedSize.width : 528,
          previewHeight: reads.length === 1 ? cachedSize.height : 336,
        }
      },
    } as unknown as PreviewCapableWebContents
    const preview = await ensureTabPreviewSource(webContents, {
      tabId: 48, title: 'Retina', url: 'https://retina.test', favicons: [],
    }, { upgradeCachedPreview })
    const needsUpgrade = upgradeCachedPreview && (cachedSize.width < 528 || cachedSize.height < 336)
    assert.deepEqual(reads, [
      { includeThumbnail: true, includePreview: true, preferLastFrame: true, previewSize: { width: 528, height: 336 } },
      ...(needsUpgrade ? [{ includeThumbnail: true, includePreview: true, preferLastFrame: false,
        previewSize: { width: 528, height: 336 } }] : []),
    ])
    assert.equal(preview?.previewDataUri, needsUpgrade ? NATIVE_PREVIEW_DATA_URI : NATIVE_THUMBNAIL_DATA_URI)
  }
})

test('failed quality upgrades retain the available frame and stale tabs never trigger recapture', async () => {
  for (const failure of ['empty', 'throws', 'navigation', 'navigation-during-upgrade'] as const) {
    let reads = 0
    let current = true
    const webContents = {
      id: 49,
      getPreview: async () => {
        reads++
        if (reads === 2) {
          if (failure === 'navigation-during-upgrade') current = false
          if (failure === 'throws') throw new Error('Surface unavailable')
          return null
        }
        if (failure === 'navigation') current = false
        return {
          title: 'Retina', url: 'https://quality.test', thumbnailPngData: null,
          previewPngData: NATIVE_PREVIEW_BYTES, thumbnailError: '', previewError: '',
          previewSource: 'last-frame', previewWidth: 264, previewHeight: 168,
        }
      },
    } as unknown as PreviewCapableWebContents
    const preview = await ensureTabPreviewSource(webContents, {
      tabId: 49, title: 'Retina', url: 'https://quality.test', favicons: [],
    }, { upgradeCachedPreview: true, isCurrentIdentity: () => current })
    assert.equal(reads, failure === 'navigation' ? 1 : 2)
    assert.equal(preview?.previewDataUri ?? null, current ? NATIVE_PREVIEW_DATA_URI : null)
  }
})

test('an in-flight split capture cannot supply a lower-resolution image to a full-card request', async () => {
  const sizes: Array<{ width: number; height: number }> = []
  const finish: Array<() => void> = []
  const webContents = { id: 50, getPreview: (options: { previewSize: { width: number; height: number } }) => {
    sizes.push(options.previewSize)
    return new Promise<null>(resolve => { finish.push(() => resolve(null)) })
  } } as unknown as PreviewCapableWebContents
  const tab = { tabId: 50, title: 'Resize', url: 'https://resize.test', favicons: [] }
  const small = ensureTabPreviewSource(webContents, tab, { previewSize: { width: 132, height: 168 } })
  const full = ensureTabPreviewSource(webContents, tab)
  const sharedFull = ensureTabPreviewSource(webContents, tab)
  assert.deepEqual(sizes, [{ width: 264, height: 336 }, { width: 528, height: 336 }])
  finish.forEach(resolve => resolve())
  await Promise.all([small, full, sharedFull])
})

test('preview cache is scoped to tab webContents and url identity', async () => {
  const webContents = {
    id: 45,
    getPreview: async () => ({
      title: 'Old URL',
      url: 'https://old.example.test',
      thumbnailPngData: null,
      previewPngData: NATIVE_PREVIEW_BYTES,
      thumbnailError: '',
      previewError: '',
    }),
  } as unknown as PreviewCapableWebContents

  await ensureTabPreviewSource(webContents, {
    favicons: [FAVICON_DATA_URI],
    tabId: 45,
    webContentsId: 45,
    title: 'Old URL',
    url: 'https://old.example.test',
  })

  assert.equal(getCachedTabPreviewPaneSource({
    tabId: 45,
    webContentsId: 45,
    url: 'https://old.example.test',
  }), NATIVE_PREVIEW_DATA_URI)
  assert.equal(getCachedTabPreviewPaneSource({
    tabId: 45,
    webContentsId: 45,
    url: 'https://new.example.test',
  }), undefined)
})

test('stale native preview results do not overwrite the current tab identity', async () => {
  type PreviewResult = {
    title: string
    url: string
    thumbnailPngData: Uint8Array | null
    previewPngData: Uint8Array | null
    thumbnailError: string
    previewError: string
  } | null
  let resolvePreview: ((value: PreviewResult) => void) | null = null
  let current = true
  const webContents = {
    id: 46,
    getPreview: () => new Promise<PreviewResult>((resolve) => {
      resolvePreview = resolve
    }),
  } as unknown as PreviewCapableWebContents

  const task = ensureTabPreviewSource(webContents, {
    favicons: [FAVICON_DATA_URI],
    tabId: 46,
    webContentsId: 46,
    title: 'Race',
    url: 'https://race.example.test',
  }, {
    isCurrentIdentity: () => current,
  })
  current = false
  const finishPreview = resolvePreview as unknown as ((value: PreviewResult) => void) | null
  assert.ok(finishPreview)
  finishPreview({
    title: 'Race',
    url: 'https://race.example.test',
    thumbnailPngData: null,
    previewPngData: NATIVE_PREVIEW_BYTES,
    thumbnailError: '',
    previewError: '',
  })

  assert.equal(await task, null)
  assert.equal(getCachedTabPreviewPaneSource({
    tabId: 46,
    webContentsId: 46,
    url: 'https://race.example.test',
  }), undefined)
})

test('synthetic and live-capture previews populate full-pane preview slots', async () => {
  const synthetic = await ensureSyntheticTabPreviewSource({
    favicons: [FAVICON_DATA_URI],
    tabId: 47,
    webContentsId: 47,
    title: 'Synthetic',
    url: 'https://synthetic.example.test',
  })

  assert.equal(synthetic.previewSource, 'synthetic')
  assert.match(synthetic.previewDataUri ?? '', /^data:image\/png;base64,/)

  const live = setLiveCapturedTabPreviewSource({
    favicons: [],
    tabId: 47,
    webContentsId: 47,
    title: 'Synthetic',
    url: 'https://synthetic.example.test',
  }, 'data:image/jpeg;base64,live')

  assert.equal(live?.previewSource, 'live-capture')
  assert.equal(getCachedTabPreviewPaneSource({
    tabId: 47,
    webContentsId: 47,
    url: 'https://synthetic.example.test',
  }), 'data:image/jpeg;base64,live')
})

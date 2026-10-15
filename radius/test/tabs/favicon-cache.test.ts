import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearFaviconCacheForTest,
  ensureFaviconDataUri,
  ensureSavedPageFaviconDataUri,
  getFaviconCacheSnapshot,
  getCachedFaviconDataUri,
  getPreferredFaviconPixelSize,
  getRenderableFaviconSrc,
  registerFaviconSourceForWebContents,
  refreshFaviconDataUri,
  subscribeFaviconCache,
} from '../../src/renderer/shared/lib/favicon-cache.ts'

const globalWithWindow = globalThis as {
  btoa: (value: string) => string
  window?: unknown
}

if (typeof globalThis.btoa !== 'function') {
  globalWithWindow.btoa = (value) => Buffer.from(value, 'binary').toString('base64')
}

const originalWindow = globalWithWindow.window

function pngHeaderDataUri(width: number, height: number): string {
  const header = Buffer.alloc(24)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(header, 0)
  header.writeUInt32BE(13, 8)
  header.write('IHDR', 12, 'ascii')
  header.writeUInt32BE(width, 16)
  header.writeUInt32BE(height, 20)
  return `data:image/png;base64,${header.toString('base64')}`
}

test.beforeEach(() => {
  clearFaviconCacheForTest()
})

test.after(() => {
  if (originalWindow === undefined) {
    delete globalWithWindow.window
  } else {
    globalWithWindow.window = originalWindow
  }
})

test('remote favicon URL without a WebContents source is not fetched by renderer cache', async () => {
  const faviconUrl = 'https://example.test/favicon.ico'
  const calls: Array<{ kind: string; args: unknown[] }> = []
  globalWithWindow.window = {
    browserShell: {
      resolveTabSwitcherFavicon: async (...args: unknown[]) => {
        calls.push({ kind: 'browserShell', args })
        return null
      },
    },
    webContents: {
      getFaviconImageForWebContents: async (...args: unknown[]) => {
        calls.push({ kind: 'webContents', args })
        return { faviconUrl: null, pngData: null }
      },
    },
  }

  assert.equal(await ensureFaviconDataUri(faviconUrl), null)
  assert.deepEqual(calls, [{ kind: 'browserShell', args: [faviconUrl] }])
  assert.equal(getCachedFaviconDataUri(faviconUrl), undefined)
})

test('registered WebContents source resolves cached PNG bytes without passing a URL to native', async () => {
  const faviconUrl = 'https://example.test/favicon.ico'
  const calls: Array<{ kind: string; args: unknown[] }> = []
  globalWithWindow.window = {
    browserShell: {
      resolveTabSwitcherFavicon: async (...args: unknown[]) => {
        calls.push({ kind: 'browserShell', args })
        return null
      },
    },
    webContents: {
      getFaviconImageForWebContents: async (...args: unknown[]) => {
        calls.push({ kind: 'webContents', args })
        return {
          faviconUrl,
          pngData: new Uint8Array([1, 2, 3, 4]),
          pixelWidth: 48,
          pixelHeight: 48,
        }
      },
    },
  }

  registerFaviconSourceForWebContents(faviconUrl, { id: 7 })

  assert.equal(
    await ensureFaviconDataUri(faviconUrl),
    'data:image/png;base64,AQIDBA==',
  )
  assert.deepEqual(calls, [{ kind: 'webContents', args: [7, 48] }])
  assert.equal(getCachedFaviconDataUri(faviconUrl), 'data:image/png;base64,AQIDBA==')
})

test('saved page favicon lookup asks Chromium favicon storage for the page URL', async () => {
  const pageUrl = 'https://example.test/docs'
  const faviconUrl = 'https://example.test/favicon.ico'
  const restoredFaviconUrl = 'https://example.test/assets/icon.png'
  const calls: unknown[][] = []
  let cacheChangeCount = 0
  const startVersion = getFaviconCacheSnapshot()
  const unsubscribe = subscribeFaviconCache(() => {
    cacheChangeCount += 1
  })
  globalWithWindow.window = {
    browserShell: {
      resolveTabSwitcherFavicon: async () => null,
    },
    webContents: {
      getFaviconImageForPageUrlForWebContents: async (...args: unknown[]) => {
        calls.push(args)
        return {
          faviconUrl,
          pngData: new Uint8Array([5, 6, 7, 8]),
          pixelWidth: 32,
          pixelHeight: 32,
        }
      },
    },
  }

  assert.equal(
    await ensureSavedPageFaviconDataUri(pageUrl, { id: 42 }, 32, [restoredFaviconUrl]),
    'data:image/png;base64,BQYHCA==',
  )
  unsubscribe()
  assert.deepEqual(calls, [[42, pageUrl, 32]])
  assert.equal(cacheChangeCount, 1)
  assert.equal(getFaviconCacheSnapshot(), startVersion + 1)
  assert.equal(getCachedFaviconDataUri(pageUrl), 'data:image/png;base64,BQYHCA==')
  assert.equal(getRenderableFaviconSrc(pageUrl), 'data:image/png;base64,BQYHCA==')
  assert.equal(getCachedFaviconDataUri(faviconUrl), 'data:image/png;base64,BQYHCA==')
  assert.equal(getCachedFaviconDataUri(restoredFaviconUrl), 'data:image/png;base64,BQYHCA==')
  assert.equal(getRenderableFaviconSrc(restoredFaviconUrl), 'data:image/png;base64,BQYHCA==')
})

test('preferred favicon size covers CSS pixels at the active device scale', () => {
  assert.equal(getPreferredFaviconPixelSize(16, 1), 16)
  assert.equal(getPreferredFaviconPixelSize(18, 1), 32)
  assert.equal(getPreferredFaviconPixelSize(16, 2), 32)
  assert.equal(getPreferredFaviconPixelSize(18, 2), 48)
  assert.equal(getPreferredFaviconPixelSize(18, 3), 64)
})

test('late lower-resolution favicon results cannot replace a sharper cache entry', async () => {
  const faviconUrl = 'https://example.test/racy-favicon.png'
  const pending = new Map<number, (value: {
    faviconUrl: string
    pngData: Uint8Array
    pixelWidth: number
    pixelHeight: number
  }) => void>()
  const source = {
    id: 9,
    getFaviconImage: (size = 48) => new Promise((resolve) => {
      pending.set(size, resolve)
    }),
  }
  globalWithWindow.window = {
    browserShell: { resolveTabSwitcherFavicon: async () => null },
  }
  registerFaviconSourceForWebContents(faviconUrl, source)

  const lowResolution = ensureFaviconDataUri(faviconUrl, 32)
  const highResolution = ensureFaviconDataUri(faviconUrl, 48)

  pending.get(48)?.({
    faviconUrl,
    pngData: new Uint8Array([4, 8]),
    pixelWidth: 48,
    pixelHeight: 48,
  })
  assert.equal(await highResolution, 'data:image/png;base64,BAg=')

  pending.get(32)?.({
    faviconUrl,
    pngData: new Uint8Array([3, 2]),
    pixelWidth: 32,
    pixelHeight: 32,
  })
  assert.equal(await lowResolution, 'data:image/png;base64,BAg=')
  assert.equal(getCachedFaviconDataUri(faviconUrl), 'data:image/png;base64,BAg=')
})

test('intrinsic resolver PNG size allows a later native source to upgrade the cache', async () => {
  const faviconUrl = 'https://example.test/upgrade-favicon.png'
  const lowResolutionDataUri = pngHeaderDataUri(32, 32)
  const calls: string[] = []
  let resolveFallback: ((value: string) => void) | undefined
  globalWithWindow.window = {
    browserShell: {
      resolveTabSwitcherFavicon: () => new Promise<string>((resolve) => {
        calls.push('fallback')
        resolveFallback = resolve
      }),
    },
  }

  const fallbackResult = ensureFaviconDataUri(faviconUrl, 48)

  registerFaviconSourceForWebContents(faviconUrl, {
    id: 11,
    getFaviconImage: async (size = 48) => {
      calls.push(`native:${size}`)
      return {
        faviconUrl,
        pngData: new Uint8Array([4, 8, 1, 6]),
        pixelWidth: 48,
        pixelHeight: 48,
      }
    },
  })

  resolveFallback?.(lowResolutionDataUri)
  assert.equal(await fallbackResult, lowResolutionDataUri)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(
    getCachedFaviconDataUri(faviconUrl),
    'data:image/png;base64,BAgBBg==',
  )
  assert.deepEqual(calls, ['fallback', 'native:48'])
})


test('image-ready refresh retries after an in-flight empty lookup', async () => {
  const faviconUrl = 'https://example.test/delayed.png'
  globalWithWindow.window = {}
  let finishFirst!: (value: null) => void
  let calls = 0
  const source = {
    id: 71,
    getFaviconImage: async () => {
      calls++
      if (calls === 1) return new Promise<null>((resolve) => { finishFirst = resolve })
      return { pngData: new Uint8Array([1, 2, 3]), pixelWidth: 48, pixelHeight: 48 }
    },
  }
  const candidateLookup = refreshFaviconDataUri(faviconUrl, source)
  const imageReadyLookup = refreshFaviconDataUri(faviconUrl, source)
  finishFirst(null)
  assert.equal(await candidateLookup, null)
  assert.equal(await imageReadyLookup, 'data:image/png;base64,AQID')
  assert.equal(calls, 2)
  assert.equal(getCachedFaviconDataUri(faviconUrl), 'data:image/png;base64,AQID')
})

test('image-ready notification refreshes pixels when the favicon URL is unchanged', async () => {
  const faviconUrl = 'https://example.test/same.png'
  globalWithWindow.window = {}
  let value = 1
  const source = {
    id: 72,
    getFaviconImage: async () => ({ pngData: new Uint8Array([value]), pixelWidth: 48, pixelHeight: 48 }),
  }
  await refreshFaviconDataUri(faviconUrl, source)
  const before = getFaviconCacheSnapshot()
  value = 2
  await refreshFaviconDataUri(faviconUrl, source)
  assert.equal(getCachedFaviconDataUri(faviconUrl), 'data:image/png;base64,Ag==')
  assert.ok(getFaviconCacheSnapshot() > before)
})


test('saved PNG wins over data-URL pages and SVG candidate URLs', async () => {
  const pageUrl = 'data:text/html,<title>restored pin</title>'
  const faviconUrl = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'
  const source = {
    id: 27,
    getFaviconImageForPageUrl: async () => ({
      faviconUrl, pngData: new Uint8Array([5, 6, 7, 8]), pixelWidth: 32, pixelHeight: 32,
    }),
  }
  assert.equal(getCachedFaviconDataUri(pageUrl), undefined)
  const png = await ensureSavedPageFaviconDataUri(pageUrl, source, 32)
  assert.equal(png, 'data:image/png;base64,BQYHCA==')
  for (const key of [pageUrl, faviconUrl]) {
    assert.equal(getCachedFaviconDataUri(key), png)
    assert.equal(getRenderableFaviconSrc(key), png)
    assert.equal(await ensureFaviconDataUri(key, 32), png)
    assert.equal(getCachedFaviconDataUri(key), png)
  }
})

test('non-image data URIs are never published as favicon images', async () => {
  const html = 'data:text/html,<title>not an image</title>'
  globalWithWindow.window = { browserShell: { resolveTabSwitcherFavicon: async () => html } }
  for (const key of [html, 'https://example.test/bad-resolver.ico']) {
    assert.equal(await ensureFaviconDataUri(key), null)
    assert.equal(getCachedFaviconDataUri(key), undefined)
    assert.equal(getRenderableFaviconSrc(key), undefined)
  }
})

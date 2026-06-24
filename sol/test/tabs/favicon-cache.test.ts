import assert from 'node:assert/strict'
import test from 'node:test'

import {
  clearFaviconCacheForTest,
  ensureFaviconDataUri,
  ensureSavedPageFaviconDataUri,
  getFaviconCacheSnapshot,
  getCachedFaviconDataUri,
  getRenderableFaviconSrc,
  registerFaviconSourceForWebContents,
  subscribeFaviconCache,
} from '../../src/renderer/shared/lib/favicon-cache.ts'

const globalWithWindow = globalThis as typeof globalThis & {
  btoa: (value: string) => string
  window?: unknown
}

if (typeof globalThis.btoa !== 'function') {
  globalWithWindow.btoa = (value) => Buffer.from(value, 'binary').toString('base64')
}

const originalWindow = globalWithWindow.window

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
        }
      },
    },
  }

  registerFaviconSourceForWebContents(faviconUrl, { id: 7 })

  assert.equal(
    await ensureFaviconDataUri(faviconUrl),
    'data:image/png;base64,AQIDBA==',
  )
  assert.deepEqual(calls, [{ kind: 'webContents', args: [7, 32] }])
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

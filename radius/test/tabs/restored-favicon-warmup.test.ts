import assert from 'node:assert/strict'
import test from 'node:test'
import {
  faviconTabsFromNativeSnapshot,
  warmRestoredTabFavicons,
} from '../../src/renderer/features/tabs/runtime/tab-session-restore-helpers.ts'
import {
  clearFaviconCacheForTest,
  getCachedFaviconDataUri,
} from '../../src/renderer/shared/lib/favicon-cache.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

test('already-adopted restored handles warm saved pixels by native ID without selecting or loading', async () => {
  clearFaviconCacheForTest()
  const calls: Array<[number, string]> = []
  const handles = [71, 72].map(id => ({
    id, isDestroyed: false, url: 'about:blank', favicons: [],
    getFaviconImageForPageUrl: async (url: string) => {
      calls.push([id, url])
      return { pngData: new Uint8Array([id]), pixelWidth: 48, pixelHeight: 48 }
    },
    loadURL: () => { throw new Error('favicon warmup must not load a restored tab') },
    activate: () => { throw new Error('favicon warmup must not activate a restored tab') },
  })) as unknown as WebContentsHandle[]
  const states = [
    { id: 72, url: 'https://two.test/', favicons: [] },
    { id: 71, url: 'https://one.test/', favicons: ['https://one.test/icon.png'] },
  ]
  const tabs = faviconTabsFromNativeSnapshot(handles, states)
  assert.deepEqual(tabs.map(tab => tab.id), ['71', '72'])
  warmRestoredTabFavicons(tabs, handles)
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(calls, [[71, 'https://one.test/'], [72, 'https://two.test/']])
  assert.equal(getCachedFaviconDataUri('https://one.test/'), 'data:image/png;base64,Rw==')
  assert.equal(getCachedFaviconDataUri('https://two.test/'), 'data:image/png;base64,SA==')
  assert.equal(getCachedFaviconDataUri('https://one.test/icon.png'), 'data:image/png;base64,Rw==')
})

import assert from 'node:assert/strict'
import test from 'node:test'
import type { PreviewCapableWebContents } from '../../src/renderer/features/tabs/lib/web-contents-preview'
import type { RampartPreviewPolicy } from '../../src/shared/rampart-preview'
import { updateRampartPreviewPolicy } from '../../src/main/features/rampart/preview-policy-state'
import { captureTearOutContentSnapshot } from '../../src/main/features/tabs/tab-tearout-snapshot'

let changed!: (policy: RampartPreviewPolicy) => void
Object.assign(globalThis, { window: { browserShell: { rampartPreview: {
  getState: () => ({ enabled: false, generation: 0 }),
  onChanged: (listener: typeof changed) => { changed = listener },
} } } })
const previews = await import('../../src/renderer/features/tabs/lib/web-contents-preview')
const thumbnails = await import('../../src/renderer/features/tabs/lib/tab-thumbnails')
const policy = await import('../../src/renderer/features/tabs/lib/tab-preview-policy')
let generation = 0
function setPolicy(enabled: boolean) { changed({ enabled, generation: ++generation }) }
const tab = { tabId: 42, title: 'Fixture', url: 'https://example.test', favicons: [] }
const image = 'data:image/png;base64,AQIDBA=='

test('activation removes existing previews and blocks captures and synthetic replacements', async () => {
  previews.setLiveCapturedTabPreviewSource(tab, image)
  thumbnails.setCachedTabThumbnail(tab.tabId, image)
  assert.equal(previews.getCachedTabPreviewPaneSource(tab), image)
  assert.equal(thumbnails.getCachedTabThumbnail(tab.tabId), image)
  setPolicy(true)
  assert.equal(previews.getCachedTabPreviewPaneSource(tab), undefined)
  assert.equal(thumbnails.getCachedTabThumbnail(tab.tabId), undefined)
  let captures = 0
  const contents = { getPreview: async () => { captures++; return null } } as unknown as PreviewCapableWebContents
  assert.equal(await previews.ensureTabPreviewSource(contents, tab), null)
  assert.equal(await thumbnails.captureActiveTabThumbnail({ capturePage: async () => { captures++; return null } }, 42), null)
  assert.equal((await previews.ensureSyntheticTabPreviewSource(tab)).previewDataUri, undefined)
  assert.equal(captures, 0)
  setPolicy(false)
  assert.equal(previews.getCachedTabPreviewPaneSource(tab), undefined)
  assert.equal(thumbnails.getCachedTabThumbnail(tab.tabId), undefined)
})

test('an old capture cannot return or replace a newer generation after on/off', async () => {
  let finish!: (value: unknown) => void
  const contents = { getPreview: () => new Promise(resolve => { finish = resolve }) } as unknown as PreviewCapableWebContents
  const pending = previews.ensureTabPreviewSource(contents, tab)
  await new Promise(resolve => setImmediate(resolve))
  setPolicy(true); setPolicy(false)
  previews.setLiveCapturedTabPreviewSource(tab, image)
  finish({ previewPngData: new Uint8Array([9, 9, 9]), thumbnailPngData: null })
  assert.equal(await pending, null)
  assert.equal(previews.getCachedTabPreviewPaneSource(tab), image)
})

test('late policy messages cannot reopen previews and invalidate subscribers synchronously', () => {
  let calls = 0
  const unsubscribe = policy.subscribeTabPreviewPolicy(() => { calls++ })
  setPolicy(true)
  assert.equal(calls, 1)
  changed({ enabled: false, generation: generation - 1 })
  assert.equal(policy.canUseTabPreview(), false)
  assert.equal(calls, 1)
  unsubscribe(); setPolicy(false)
})

test('native tear-out capture finishing after activation cannot provide its old pixels', async () => {
  let finish!: (value: unknown) => void
  let captures = 0
  const contents = { id: 77, isDestroyed: () => false, capturePage: () => {
    captures++; return new Promise<{ isEmpty(): boolean; toPNG(): Buffer }>(resolve => { finish = value => resolve(value as { isEmpty(): boolean; toPNG(): Buffer }) })
  } }
  const owner = { isDestroyed: () => false, getBrowserTab: () => ({ webContents: contents }) }
  const pending = captureTearOutContentSnapshot(owner, { tabId: 42, webContentsId: 77 })
  updateRampartPreviewPolicy({ enabled: true, generation: 1 })
  finish({ isEmpty: () => false, toPNG: () => Buffer.from('old sensitive pixels') })
  assert.equal(await pending, undefined)
  assert.equal(await captureTearOutContentSnapshot(owner, { tabId: 42, webContentsId: 77 }), undefined)
  assert.equal(captures, 1)
})

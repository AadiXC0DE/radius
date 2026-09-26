import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { captureTearOutContentSnapshot } from '../../src/main/features/tabs/tab-tearout-snapshot'

test('native-sidebar initial lifting phase reaches the native animation trigger', () => {
  const main = readFileSync(new URL('../../src/main/features/tabs/tab-tearout.ts', import.meta.url), 'utf8')
  const begin = main.slice(main.indexOf('      await waitForNativePreviewReady(previewSessionId)'),
    main.indexOf('  ipcMain.handle(TEAROUT_PREVIEW_UPDATE_CHANNEL'))
  assert.match(begin, /request\.initialPhase === 'lifting' && tearOutPreviewSessions\.has\(previewSessionId\)/)
  assert.match(begin, /tearOutPreviewBridge\.beginLift\(previewSessionId\)/)
})

function fixture() {
  let calls = 0
  let destroyed = false
  const contents = { id: 72, isDestroyed: () => destroyed, capturePage: async () => {
    calls += 1
    return { isEmpty: () => false, toPNG: () => Buffer.from('page') }
  } }
  let tabs = [{ webContents: contents }]
  const owner = { isDestroyed: () => false, getBrowserTabs: () => tabs }
  return { contents, owner, calls: () => calls, destroy: () => { destroyed = true },
    detach: () => { tabs = [] } }
}

test('captures the requested owned WebContents, not the active tab or a numeric alias', async () => {
  const f = fixture()
  const other = { ...f.contents, id: 10, capturePage: async () => { throw Error('wrong tab') } }
  const owner = { ...f.owner, getBrowserTab: () => ({ webContents: other }) }
  assert.equal(await captureTearOutContentSnapshot(owner, { tabId: 10, webContentsId: 72 }),
    'data:image/png;base64,cGFnZQ==')
  assert.equal(f.calls(), 1)
})

test('captures owned split/surface tabs without using a process-global lookup', async () => {
  const f = fixture()
  const owner = { isDestroyed: () => false, getBrowserSurfaceTabs: () => [{ webContents: f.contents }] }
  assert.ok(await captureTearOutContentSnapshot(owner, { tabId: 19, webContentsId: 72 }))
  assert.equal(await captureTearOutContentSnapshot(owner, { tabId: 72, webContentsId: 19 }), undefined)
})

test('does not capture unknown, closed or invalid tab identities', async () => {
  const f = fixture()
  for (const webContentsId of [NaN, Infinity, -1, 0, 1.5, 700]) {
    assert.equal(await captureTearOutContentSnapshot(f.owner, { tabId: 1, webContentsId }), undefined)
  }
  f.destroy()
  assert.equal(await captureTearOutContentSnapshot(f.owner, { tabId: 1, webContentsId: 72 }), undefined)
  assert.equal(f.calls(), 0)
})

test('drops a capture that completes after the tab transfers out', async () => {
  const f = fixture()
  const pending = captureTearOutContentSnapshot(f.owner, { tabId: 1, webContentsId: 72 })
  f.detach()
  assert.equal(await pending, undefined)
})

test('failed and empty captures preserve the native placeholder', async () => {
  const f = fixture()
  f.contents.capturePage = async () => { throw Error('compositor closed') }
  assert.equal(await captureTearOutContentSnapshot(f.owner, { tabId: 1, webContentsId: 72 }), undefined)
  f.contents.capturePage = async () => ({ isEmpty: () => true, toPNG: () => Buffer.from('') })
  assert.equal(await captureTearOutContentSnapshot(f.owner, { tabId: 1, webContentsId: 72 }), undefined)
})

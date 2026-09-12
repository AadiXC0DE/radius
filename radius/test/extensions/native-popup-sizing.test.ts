import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

function harness(nativeApi = true) {
  const windows: FakeWindow[] = []
  class FakeWindow extends EventEmitter {
    id = windows.length + 1
    destroyed = false
    sizes: number[][] = []
    measurements = 0
    options: any
    bounds: any
    webContents: any
    constructor(options: any = {}) {
      super()
      this.options = options
      this.bounds = { x: 100, y: 100, width: 1000, height: 800, ...options }
      this.webContents = Object.assign(new EventEmitter(), {
        isDestroyed: () => this.destroyed,
        ...(nativeApi ? { isExtensionPopup: () => options.webPreferences?.extensionPopup === true } : {}),
        executeJavaScript: async () => { this.measurements++; return { width: 300, height: 200 } },
        close: () => { this.destroyed = true; this.emit('closed') },
      })
      windows.push(this)
    }
    isDestroyed() { return this.destroyed }
    isFocused() { return true }
    getContentBounds() { return { ...this.bounds } }
    getBounds() { return { ...this.bounds } }
    setContentSize(width: number, height: number) {
      this.sizes.push([width, height])
      Object.assign(this.bounds, { width, height })
    }
    setBounds(bounds: any) { this.bounds = bounds }
    setTitle() {}
    setBrowserSurfaceOwnerWindowId() { return true }
    async loadURL() {}
    show() {}
    showInactive() {}
    focus() {}
  }
  const source = readFileSync(resolve(import.meta.dirname, '../../src/main/features/browser-surfaces/browser-surface-popup.ts'), 'utf8')
  const exports: any = {}
  runInNewContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, {
    exports, setTimeout, clearTimeout, console,
    require: (name: string) => {
      assert.equal(name, 'electron')
      return { BrowserWindow: FakeWindow, screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) } }
    },
  })
  const owner = new FakeWindow()
  const host = new exports.BrowserSurfacePopupHost()
  return {
    owner, host, windows,
    async show(overrides: any = {}) {
      const result = await host.show({
        ownerWindow: owner, browserSession: {}, url: 'chrome-extension://test/popup.html',
        title: 'Extension', anchorRect: { x: 750, y: 30, width: 24, height: 24 },
        browserSurface: { type: 'extension-action-popup', ownerWindowId: owner.id },
        metadata: {}, autoSize: true,
        closeReasons: { blur: 'blur', dismissed: 'dismissed', loadFailed: 'failed', ownerWindowClosed: 'owner', replaced: 'replaced' },
        ...overrides,
      })
      assert.equal(result.success, true, result.error)
      return windows.at(-1)!
    },
    close() { host.closeWhere(() => true, 'test-cleanup') },
  }
}

test('native extension popups opt in before loading and use continuous bounded sizing', async (t) => {
  const h = harness()
  t.after(() => h.close())
  const popup = await h.show()
  assert.equal(popup.options.webPreferences.extensionPopup, true)
  assert.equal(popup.options.paintWhenInitiallyHidden, true)
  assert.equal(popup.measurements, 0, 'native popups must not run DOM polling')
  popup.webContents.emit('content-size-changed', {}, { width: 450, height: 310 })
  assert.deepEqual(popup.sizes.at(-1), [450, 310])
  assert.equal(popup.bounds.x, 100 + 750 + 24 - 450, 'keep the popup anchored after resizing')
  popup.webContents.emit('content-size-changed', {}, { width: 5000, height: 1 })
  assert.deepEqual(popup.sizes.at(-1), [800, 120])
})

test('native popup sizing rejects invalid payloads and stops after close', async (t) => {
  const h = harness()
  t.after(() => h.close())
  const popup = await h.show()
  assert.equal(popup.webContents.listenerCount('content-size-changed'), 1)
  for (const width of [0, -1, NaN, Infinity]) popup.webContents.emit('content-size-changed', {}, { width, height: 200 })
  assert.equal(popup.sizes.length, 0)
  h.close()
  assert.equal(popup.webContents.listenerCount('content-size-changed'), 0)
  popup.webContents.emit('content-size-changed', {}, { width: 400, height: 300 })
  assert.equal(popup.sizes.length, 0)
  assert.equal(h.owner.listenerCount('closed'), 0)
})

test('explicit dimensions and autoSize=false retain their meaning with native events', async (t) => {
  const h = harness()
  t.after(() => h.close())
  const fixed = await h.show({ requestedWidth: 320, requestedHeight: 240 })
  fixed.webContents.emit('content-size-changed', {}, { width: 700, height: 500 })
  assert.equal(fixed.bounds.width, 320)
  assert.equal(fixed.bounds.height, 240)
  const disabled = await h.show({ autoSize: false, paintWhenInitiallyHidden: false })
  disabled.webContents.emit('content-size-changed', {}, { width: 700, height: 500 })
  assert.equal(disabled.sizes.length, 0)
  assert.equal(disabled.options.paintWhenInitiallyHidden, false)
})

test('older forks retain the existing DOM sizing fallback', async (t) => {
  const h = harness(false)
  t.after(() => h.close())
  const popup = await h.show()
  assert.ok(popup.measurements > 0)
  assert.deepEqual(popup.sizes.at(-1), [300, 200])
})

test('ordinary popup windows do not opt into extension view semantics', async (t) => {
  const h = harness()
  t.after(() => h.close())
  const popup = await h.show({ browserSurface: undefined })
  assert.equal(popup.options.webPreferences.extensionPopup, undefined)
  assert.equal(popup.options.paintWhenInitiallyHidden, false)
  assert.ok(popup.measurements > 0)
})

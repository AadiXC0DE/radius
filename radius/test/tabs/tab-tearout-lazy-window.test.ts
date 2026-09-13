import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import ts from 'typescript'
import * as channels from '../../src/shared/tabs/tab-tearout'

const nodeRequire = createRequire(import.meta.url)
const root = resolve(import.meta.dirname, '../..')

// Run the actual main-process handlers; fake only Electron and the native panel.
function harness() {
  const handlers = new Map<string, Function>()
  const timers = new Set<Function>()
  const windows = new Map<number, FakeWindow>()
  const created: FakeWindow[] = []
  const panels: Array<{ method: string; args: unknown[] }> = []
  let nextId = 1
  let creationError: Error | undefined
  let pendingAtBootstrap: boolean | undefined
  let capture = async () => ({ isEmpty: () => true })
  class FakeWindow {
    id = nextId++
    destroyed = false
    visible = true
    bounds = { x: 100, y: 100, width: 1200, height: 800 }
    sent: Array<{ channel: string; payload: unknown }> = []
    webContents = {
      capturePage: () => capture(),
      send: (channel: string, payload: unknown) => this.sent.push({ channel, payload }),
    }
    constructor() { windows.set(this.id, this) }
    static fromId(id: number) { return windows.get(id) ?? null }
    static fromWebContents(sender: unknown) {
      return [...windows.values()].find((window) => window.webContents === sender) ?? null
    }
    getBounds() { return { ...this.bounds } }
    getNativeWindowHandle() { return Buffer.from([this.id]) }
    isDestroyed() { return this.destroyed }
    isMinimized() { return false }
    isVisible() { return this.visible }
    showInactive() { this.visible = true }
    show() { this.visible = true }
    close() {
      this.destroyed = true
      windows.delete(this.id)
      main.cleanupTabTearOutState(this.id)
    }
  }
  const bridge = new Proxy({}, {
    get: (_target, method: string) => (...args: unknown[]) => {
      panels.push({ method, args })
      return method === 'getSplitDropZoneIntent' ? 'right' : true
    },
  })
  const modules = new Map<string, any>()
  function load(path: string): any {
    if (modules.has(path)) return modules.get(path)
    const source = readFileSync(path, 'utf8')
    const code = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText
    const module = { exports: {} }
    const require = (name: string) => {
      if (name === 'electron') return {
        BrowserWindow: FakeWindow,
        ipcMain: {
          handle: (channel: string, handler: Function) => handlers.set(channel, handler),
          on: (channel: string, handler: Function) => handlers.set(channel, handler),
        },
        screen: { getCursorScreenPoint: () => ({ x: 150, y: 120 }) },
      }
      if (name.endsWith('/native-tab-tearout-preview-bridge')) return { createNativeTabTearOutPreviewBridge: () => bridge }
      if (name.endsWith('/native-appearance')) return { getNativeAppearanceForWindow: () => 'dark' }
      if (name.endsWith('/tab-tearout-debug-store')) return { getTabTearOutDebugConfig: () => ({}) }
      if (name.startsWith('@main/')) return load(resolve(root, 'src/main', name.slice(6) + '.ts'))
      if (name.startsWith('@shared/')) return load(resolve(root, 'src/shared', name.slice(8) + '.ts'))
      return nodeRequire(name)
    }
    new Function('require', 'module', 'exports', 'setTimeout', 'clearTimeout', code)(
      require, module, module.exports,
      (callback: Function) => { timers.add(callback); return callback },
      (callback: Function) => timers.delete(callback),
    )
    modules.set(path, module.exports)
    return module.exports
  }
  const main = load(resolve(root, 'src/main/features/tabs/tab-tearout.ts'))
  const source = new FakeWindow()
  const call = (channel: string, request: unknown = {}, window = source) => {
    const event = { sender: window.webContents, returnValue: undefined }
    const result = handlers.get(channel)!(event, request)
    return channel === channels.TEAROUT_HAS_PENDING_CHANNEL ? event.returnValue : result
  }
  main.registerTabTearOutHandlers((options: any) => {
    if (creationError) throw creationError
    const target = new FakeWindow()
    target.bounds = options.bounds
    target.visible = options.show
    created.push(target)
    options.beforeLoad?.(target)
    pendingAtBootstrap = call(channels.TEAROUT_HAS_PENDING_CHANNEL, {}, target)
    return target
  }, () => 'production-profile-copy', () => [...windows.values()])
  const tab = { id: 81, active: true, title: 'Existing chat', url: 'radius://chat/?id=fixture', favicons: [] }
  const begin = () => call(channels.TEAROUT_PREVIEW_BEGIN_CHANNEL, {
    tab, pointer: { x: 150, y: 120 }, tabRect: { x: 110, y: 110, width: 200, height: 36 },
    initialPhase: 'reordering',
  })
  return {
    source, created, panels, timers, tab, call, begin,
    addWindow: () => new FakeWindow(),
    pendingAtBootstrap: () => pendingAtBootstrap,
    expireTimers: () => {
      for (const callback of [...timers]) { timers.delete(callback); callback() }
    },
    failCreation: (error: Error) => { creationError = error },
    delayCapture: (promise: Promise<void>) => { capture = async () => { await promise; return { isEmpty: () => true } } },
  }
}

test('reorder, lift, same-window split intent and cancellation allocate no BrowserWindow', async () => {
  const h = harness()
  const { previewSessionId } = await h.begin()
  assert.equal(h.created.length, 0, 'begin must not restore a hidden copy of the persistent profile')
  h.call(channels.TEAROUT_PREVIEW_UPDATE_CHANNEL, { previewSessionId, phase: 'reordering', pointer: { x: 200, y: 120 } })
  h.call(channels.TEAROUT_PREVIEW_BEGIN_LIFT_CHANNEL, { previewSessionId })
  h.call(channels.TEAROUT_PREVIEW_UPDATE_CHANNEL, { previewSessionId, pointer: { x: 500, y: 300 } })
  assert.equal(h.call(channels.TEAROUT_PREVIEW_GET_SPLIT_INTENT_CHANNEL, { previewSessionId }), 'right')
  h.call(channels.TEAROUT_PREVIEW_CANCEL_CHANNEL, { previewSessionId })
  assert.equal(h.created.length, 0)
  assert.equal(h.source.destroyed, false)
  assert.ok(h.panels.some((entry) => entry.method === 'startPreview'))
  assert.ok(h.panels.some((entry) => entry.method === 'cancelPreview'))
})

test('a new-window drop allocates once at release and exposes adoption before bootstrap', async () => {
  const h = harness()
  const { previewSessionId } = await h.begin()
  h.call(channels.TEAROUT_PREVIEW_UPDATE_CHANNEL, { previewSessionId, pointer: { x: 500, y: 300 } })
  h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId, closeSourceWindow: true, transferToken: 'transfer' })
  assert.equal(h.created.length, 1)
  const target = h.created[0]
  assert.deepEqual(target.bounds, { x: 460, y: 290, width: 1200, height: 800 })
  assert.equal(h.pendingAtBootstrap(), true)
  assert.equal(h.source.destroyed, false, 'source survives until the adoption ACK')
  assert.equal(target.visible, false)
  h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId })
  assert.equal(h.created.length, 1)
  const pending = h.call(channels.TEAROUT_CONSUME_PENDING_CHANNEL, {}, target)
  assert.equal(pending.tab.id, 81)
  assert.equal(pending.transferToken, 'transfer')
  assert.equal(h.call(channels.TEAROUT_CONSUME_PENDING_CHANNEL, {}, target), null)
  h.call(channels.TEAROUT_TARGET_ADOPTED_CHANNEL, { previewSessionId }, target)
  assert.equal(target.visible, true)
  assert.equal(target.destroyed, false)
  assert.equal(h.source.destroyed, true)
  assert.equal(h.timers.size, 0)
})

test('a drop into an existing split row allocates no window and uses tab-aligned insertion', async () => {
  const h = harness()
  const target = h.addWindow()
  h.call(channels.TEAROUT_TARGET_BAR_LAYOUT_CHANNEL, {
    tabBarRect: { x: 1400, y: 100, width: 600, height: 40 },
    slots: [
      { rect: { x: 1400, y: 100, width: 200, height: 40 }, tabIds: [1, 2] },
      { rect: { x: 1600, y: 100, width: 200, height: 40 }, tabIds: [3] },
    ],
  }, target)
  const { previewSessionId } = await h.begin()
  h.call(channels.TEAROUT_PREVIEW_UPDATE_CHANNEL, { previewSessionId, pointer: { x: 1650, y: 120 } })
  h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId, closeSourceWindow: true })
  const pending = h.call(channels.TEAROUT_CONSUME_PENDING_CHANNEL, {}, target)
  assert.equal(pending.insertionIndex, 2)
  assert.equal(h.created.length, 0)
  assert.equal(h.source.destroyed, false)
  h.call(channels.TEAROUT_TARGET_ADOPTED_CHANNEL, { previewSessionId }, target)
  assert.equal(h.source.destroyed, true)
  assert.equal(target.destroyed, false)
})

test('a failed window constructor rejects commit and releases the preview for source rollback', async () => {
  const h = harness()
  const { previewSessionId } = await h.begin()
  h.failCreation(new Error('constructor failed'))
  assert.throws(() => h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId }), /constructor failed/)
  assert.equal(h.source.destroyed, false)
  assert.equal(h.created.length, 0)
  assert.equal(h.timers.size, 0)
  assert.ok(h.panels.some((entry) => entry.method === 'cancelPreview'))
  assert.throws(() => h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId }), /No tear-out preview/)
})

test('source close during capture cannot create an orphan preview or hidden window', async () => {
  const h = harness()
  let release!: () => void
  h.delayCapture(new Promise<void>((resolve) => { release = resolve }))
  const begin = h.begin()
  h.source.close()
  release()
  await assert.rejects(begin, /source window closed/)
  assert.equal(h.created.length, 0)
  assert.equal(h.panels.length, 0)
})

test('an unconsumed adoption timeout returns the tab to its source and closes the failed target', async () => {
  const h = harness()
  const { previewSessionId } = await h.begin()
  h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId, closeSourceWindow: true })
  h.expireTimers()
  const pending = h.call(channels.TEAROUT_CONSUME_PENDING_CHANNEL)
  assert.equal(pending.tab.id, 81)
  assert.equal(pending.insertionIndex, Number.MAX_SAFE_INTEGER)
  assert.equal(h.source.destroyed, false)
  assert.equal(h.created[0].destroyed, true)
})

test('a slow destination that consumed its transfer survives the timeout and can ACK later', async () => {
  const h = harness()
  const { previewSessionId } = await h.begin()
  h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId, closeSourceWindow: true })
  const target = h.created[0]
  h.call(channels.TEAROUT_CONSUME_PENDING_CHANNEL, {}, target)
  h.expireTimers()
  assert.equal(target.destroyed, false, 'a timer must not destroy already transferred native tabs')
  assert.equal(h.source.destroyed, false)
  assert.equal(h.call(channels.TEAROUT_CONSUME_PENDING_CHANNEL), null, 'do not duplicate a consumed transfer')
  h.call(channels.TEAROUT_TARGET_ADOPTED_CHANNEL, { previewSessionId }, target)
  assert.equal(target.visible, true)
  assert.equal(target.destroyed, false)
  assert.equal(h.source.destroyed, true)
  assert.equal(h.timers.size, 0)
})

test('a late drag cancellation cannot close a destination that already claimed the transfer', async () => {
  const h = harness()
  const { previewSessionId } = await h.begin()
  h.call(channels.TEAROUT_PREVIEW_COMMIT_CHANNEL, { previewSessionId, closeSourceWindow: true })
  const target = h.created[0]
  h.call(channels.TEAROUT_CONSUME_PENDING_CHANNEL, {}, target)
  h.call(channels.TEAROUT_PREVIEW_CANCEL_CHANNEL, { previewSessionId })
  assert.equal(target.destroyed, false)
  assert.equal(h.source.destroyed, false)
  h.call(channels.TEAROUT_TARGET_ADOPTED_CHANNEL, { previewSessionId }, target)
  assert.equal(target.visible, true)
  assert.equal(h.source.destroyed, true)
})

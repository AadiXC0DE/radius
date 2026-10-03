import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { registerHooks } from 'node:module'
import test, { type TestContext } from 'node:test'
import * as React from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import type {
  BrowserShellJavaScriptDialogBoundsUpdate,
  BrowserShellJavaScriptDialogRequest,
  BrowserShellJavaScriptDialogResponse,
} from '../../src/shared/dialogs/contracts'
import type {
  TabManager as TabManagerType,
  WebContentsHandle,
  WebContentsObservedState,
} from '../../src/renderer/features/tabs/runtime/tab-manager'
import { useTabManagerLifecycle } from '../../src/renderer/features/tabs/hooks/use-tab-manager-lifecycle'

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.includes('?inline')) {
      return { shortCircuit: true, url: 'data:text/javascript,export default "test-icon"' }
    }
    return nextResolve(specifier, context)
  },
})
const { TabManager } = await import('../../src/renderer/features/tabs/runtime/tab-manager')

class FakeWebContents extends EventTarget {
  id = 42
  url = 'about:blank'
  title = 'Disposable tab'
  loading = false
  canGoBack = false
  canGoForward = false
  isDestroyed = false
  destroyCalls = 0
  platformBindings = 0
  observedStateListeners = new Set<(state: WebContentsObservedState) => void>()
  passwordListeners = new Set<() => void>()
  platformApis = {
    install: () => {
      this.platformBindings += 1
      return () => { this.platformBindings -= 1 }
    },
  }
  passwords = {
    setSavePromptEnabled: async () => {},
    onSaveRequest: (listener: () => void) => {
      this.passwordListeners.add(listener)
      return () => { this.passwordListeners.delete(listener) }
    },
  }

  observeState(listener: (state: WebContentsObservedState) => void) {
    this.observedStateListeners.add(listener)
    return () => { this.observedStateListeners.delete(listener) }
  }

  destroy() { this.destroyCalls += 1; this.isDestroyed = true }
  asHandle() { return this as unknown as WebContentsHandle }
}

function fixture(t: TestContext) {
  t.mock.method(console, 'info', () => {})
  const dom = new JSDOM('<!doctype html><body><div id="root"></div><contentview></contentview></body>')
  const prior = new Map(['window', 'document', 'IS_REACT_ACT_ENVIRONMENT'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })) {
    Object.defineProperty(globalThis, key, { configurable: true, value })
  }
  const managers: TabManagerType[] = []
  const roots: Root[] = []
  const dialogs: Array<{ request: BrowserShellJavaScriptDialogRequest; finish: (response: BrowserShellJavaScriptDialogResponse) => void }> = []
  const boundsUpdates: BrowserShellJavaScriptDialogBoundsUpdate[] = []
  const frames = new Map<number, FrameRequestCallback>()
  let nextFrameId = 0
  const surface = { boundId: 42, activeTabId: 42, visible: true }
  const viewport = dom.window.document.querySelector('contentview')!
  Object.assign(viewport, {
    getBoundWebContentsId: () => surface.boundId,
    getBoundingClientRect: () => ({ x: 240, y: 44, width: 600, height: 700 }),
    checkVisibility: () => surface.visible,
  })
  Object.assign(dom.window, {
    webContents: { tabStripStore: { getSnapshot: () => ({ activeTabId: surface.activeTabId }) } },
    browserShell: {
      debugLog: async () => true,
      showJavaScriptDialog: (request: BrowserShellJavaScriptDialogRequest) => new Promise<BrowserShellJavaScriptDialogResponse>(finish => {
        dialogs.push({ request, finish })
      }),
      updateJavaScriptDialogBounds: (update: BrowserShellJavaScriptDialogBoundsUpdate) => { boundsUpdates.push(update) },
    },
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++nextFrameId, callback)
      return nextFrameId
    },
    cancelAnimationFrame: (id: number) => { frames.delete(id) },
  })
  t.after(async () => {
    for (const root of roots) await React.act(() => root.unmount())
    for (const manager of managers) manager.disconnect()
    for (const dialog of dialogs) dialog.finish({ action: 'cancel' })
    await new Promise(resolve => setTimeout(resolve, 0))
    dom.window.close()
    for (const [key, descriptor] of prior) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  return {
    dialogs, boundsUpdates, frames, surface,
    manager() {
      const manager = new TabManager()
      managers.push(manager)
      return manager
    },
    root() {
      const root = createRoot(dom.window.document.getElementById('root')!)
      roots.push(root)
      return root
    },
    flushFrame() {
      const callbacks = [...frames.values()]
      frames.clear()
      for (const callback of callbacks) callback(0)
    },
  }
}

function alertEvent(id: string) {
  const responses: unknown[] = []
  const event = Object.assign(new Event('prompt-request'), {
    id, kind: 'js-alert', origin: 'radius://dialog-playground/', payload: { message: 'Test alert' },
    respond: async (response: unknown) => { responses.push(response) },
  })
  return { event, responses }
}

test('subscriber failures preserve their stack in the console transport and do not stop other listeners', t => {
  const f = fixture(t)
  const manager = f.manager()
  const error = new RangeError('Maximum call stack size exceeded')
  error.stack = 'RangeError: Maximum call stack size exceeded\n    at startupSubscriber (fixture.ts:10:3)'
  const logged = t.mock.method(console, 'error', () => {})
  let notifications = 0
  manager.subscribe(() => { throw error })
  manager.subscribe(() => { notifications += 1 })
  const guest = new FakeWebContents().asHandle()
  manager.adopt(guest)
  manager.updateObservedState(guest, { title: 'Updated title' })
  assert.ok(notifications > 0)
  assert.ok(logged.mock.calls.some(({ arguments: args }) =>
    args[0] === '[tab-manager] subscribe listener threw' && args[1] === error.stack,
  ))
})

test('disconnect releases all guest bindings without destroying tabs or clearing their projection', async t => {
  const f = fixture(t)
  const manager = f.manager()
  const guest = new FakeWebContents()
  let additions = 0
  let removals = 0
  manager.onTabAdded(() => { additions += 1 })
  manager.onTabRemoved(() => { removals += 1 })
  manager.adopt(guest.asHandle(), { notifySnapshot: false })
  const snapshot = manager.getSnapshot()
  assert.equal(getEventListeners(guest, 'prompt-request').length, 1)
  assert.ok(guest.observedStateListeners.size > 0)
  assert.equal(guest.passwordListeners.size, 1)
  assert.equal(guest.platformBindings, 1)

  manager.disconnect()
  manager.disconnect()
  assert.equal(getEventListeners(guest, 'prompt-request').length, 0)
  assert.equal(getEventListeners(guest, 'destroyed').length, 0)
  assert.equal(getEventListeners(guest, 'page-title-updated').length, 0)
  assert.equal(guest.observedStateListeners.size, 0)
  assert.equal(guest.passwordListeners.size, 0)
  assert.equal(guest.platformBindings, 0)
  assert.equal(guest.destroyCalls, 0)
  assert.equal(manager.getSnapshot(), snapshot)
  assert.deepEqual(manager.list(), [guest])
  manager.adopt(guest.asHandle()) // A late callback cannot revive an obsolete manager.
  guest.dispatchEvent(alertEvent('disconnected').event)
  assert.equal(f.dialogs.length, 0)

  for (let replay = 0; replay < 3; replay += 1) {
    manager.connect()
    manager.connect()
    assert.equal(getEventListeners(guest, 'prompt-request').length, 1)
    assert.equal(guest.passwordListeners.size, 1)
    assert.equal(guest.platformBindings, 1)
    assert.deepEqual(manager.list(), [guest])
    assert.equal(additions, 1, 'effect replay must not announce another native tab')
    assert.equal(removals, 0)
    manager.disconnect()
  }
})

test('a replaced manager no longer observes the shared guest', async t => {
  const f = fixture(t)
  const guest = new FakeWebContents()
  const previous = f.manager()
  previous.adopt(guest.asHandle())
  previous.disconnect()
  const current = f.manager()
  current.adopt(guest.asHandle())
  assert.equal(getEventListeners(guest, 'prompt-request').length, 1)
  const alert = alertEvent('after-manager-replacement')
  guest.dispatchEvent(alert.event)
  assert.equal(f.dialogs.length, 1)
  f.dialogs[0].finish({ action: 'accept' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(alert.responses, [{ accept: true }])
  assert.equal(f.frames.size, 0)
})

test('the router contains duplicate listeners even before an old manager is disconnected', async t => {
  const f = fixture(t)
  const guest = new FakeWebContents()
  f.manager().adopt(guest.asHandle())
  f.manager().adopt(guest.asHandle())
  assert.equal(getEventListeners(guest, 'prompt-request').length, 2)
  const alert = alertEvent('same-event-two-listeners')
  guest.dispatchEvent(alert.event)
  assert.equal(f.dialogs.length, 1)
  assert.equal(f.frames.size, 1)
  f.dialogs[0].finish({ action: 'accept' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(alert.responses, [{ accept: true }])
  assert.equal(f.frames.size, 0)
})

test('delayed background alert survives manager replay and tab switches as one pending dialog', async t => {
  const f = fixture(t)
  const guest = new FakeWebContents()
  const manager = f.manager()
  manager.adopt(guest.asHandle())
  const alert = alertEvent('delayed-alert')
  f.surface.boundId = 99
  f.surface.activeTabId = 99
  await new Promise<void>(resolve => setTimeout(() => { guest.dispatchEvent(alert.event); resolve() }, 0))
  assert.equal(f.dialogs.length, 1)
  assert.equal(f.dialogs[0].request.presentationScope, 'page')
  assert.equal(f.dialogs[0].request.keyboardActive, false)
  f.flushFrame()
  assert.equal(f.boundsUpdates.at(-1)?.visible, false)

  manager.disconnect()
  manager.connect()
  f.surface.boundId = 42
  f.surface.activeTabId = 42
  f.flushFrame()
  assert.equal(f.boundsUpdates.at(-1)?.visible, true)
  assert.equal(f.boundsUpdates.at(-1)?.keyboardActive, true)
  f.surface.activeTabId = 99 // Another split pane has focus; this page is still visible.
  f.flushFrame()
  assert.equal(f.boundsUpdates.at(-1)?.visible, true)
  assert.equal(f.boundsUpdates.at(-1)?.keyboardActive, false)
  assert.equal(f.dialogs.length, 1)
  assert.ok(f.boundsUpdates.every(update => update.dialogId === f.dialogs[0].request.dialogId))
  f.dialogs[0].finish({ action: 'accept' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(alert.responses, [{ accept: true }])
  assert.equal(f.frames.size, 0)
})

test('React StrictMode, manager replacement and unmount own exactly one subscription', async t => {
  const f = fixture(t)
  const guest = new FakeWebContents()
  const first = f.manager()
  const second = f.manager()
  function Harness({ manager }: { manager: TabManagerType }) {
    useTabManagerLifecycle(manager)
    React.useLayoutEffect(() => { manager.adopt(guest.asHandle()) }, [manager])
    return null
  }
  const root = f.root()
  await React.act(() => root.render(React.createElement(React.StrictMode, null, React.createElement(Harness, { manager: first }))))
  assert.equal(getEventListeners(guest, 'prompt-request').length, 1)
  assert.deepEqual(first.list(), [guest])
  await React.act(() => root.render(React.createElement(React.StrictMode, null, React.createElement(Harness, { manager: second }))))
  assert.equal(getEventListeners(guest, 'prompt-request').length, 1)
  assert.deepEqual(second.list(), [guest])
  const alert = alertEvent('strict-mode-replacement')
  guest.dispatchEvent(alert.event)
  assert.equal(f.dialogs.length, 1)
  f.dialogs[0].finish({ action: 'accept' })
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.deepEqual(alert.responses, [{ accept: true }])
  await React.act(() => root.render(null))
  assert.equal(getEventListeners(guest, 'prompt-request').length, 0)
  assert.equal(guest.passwordListeners.size, 0)
  assert.equal(guest.platformBindings, 0)
  assert.equal(guest.destroyCalls, 0)
})

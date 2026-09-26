import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  NativeBrowserShellViewportFocusController,
  type NativeViewportFocusTab,
  type NativeViewportFocusTarget,
} from '../../src/main/features/native-shell/native-browser-shell-viewport-focus'
import { nativeActiveTabForClose } from '../../src/shared/tabs/native-active-close'

class Page extends EventEmitter {
  destroyed = false
  isDestroyed() { return this.destroyed }
}

function fixture() {
  const pages = [new Page(), new Page(), new Page()]
  // Browser ids deliberately overlap OTHER tabs' holder ids on the older fork.
  let tabs: NativeViewportFocusTab[] = pages.map((webContents, index) => ({
    id: index + 2, webContentsHandleId: index + 1, webContents, focused: index === 0,
  }))
  const calls: number[] = []
  const failures: unknown[] = []
  let apply = () => true
  let destroyed = false
  let duringActivation = () => {}
  const target: NativeViewportFocusTarget = {
    isDestroyed: () => destroyed,
    getBrowserTabs: () => tabs,
    setBrowserTabHighlighted: (id, highlighted) => {
      assert.equal(highlighted, true)
      calls.push(id)
      tabs = tabs.map((tab) => ({ ...tab, focused: tab.id === id }))
      duringActivation()
      return tabs.find((tab) => tab.id === id) ?? null
    },
    setBrowserTabViewports: () => apply(),
  }
  const controller = new NativeBrowserShellViewportFocusController(target, (error) => failures.push(error))
  const viewports = [1, 2].map((webContentsHandleId) => ({
    webContentsHandleId, bounds: { x: (webContentsHandleId - 1) * 400, y: 0, width: 400, height: 600 },
    visible: true,
  }))
  controller.setViewports(viewports)
  return { controller, pages, calls, failures, target, viewports,
    getTabs: () => tabs, setTabs: (value: NativeViewportFocusTab[]) => { tabs = value },
    setApply: (value: () => boolean) => { apply = value },
    setDestroyed: () => { destroyed = true },
    setDuringActivation: (value: () => void) => { duringActivation = value },
  }
}

test('native viewport focus activates exactly that split pane before the next Cmd+W', () => {
  const f = fixture()
  for (let step = 0; step < 40; step++) {
    const index = step % 2 === 0 ? 1 : 0
    f.pages[index].emit('focus')
    assert.equal(nativeActiveTabForClose(f.getTabs())?.webContentsHandleId, index + 1)
    assert.equal(f.calls.at(-1), index + 2, 'native command takes browser id, not holder id')
    assert.equal(f.calls.length, step + 1)
  }
  assert.deepEqual(f.failures, [])
  f.controller.release()
})

test('already active focus and geometry-only updates never reactivate or steal focus', () => {
  const f = fixture()
  f.pages[0].emit('focus')
  f.setApply(() => { f.pages[1].emit('focus'); return true })
  f.controller.setViewports(f.viewports)
  assert.deepEqual(f.calls, [])
  for (const page of f.pages.slice(0, 2)) assert.equal(page.listenerCount('focus'), 1)
  f.pages[1].emit('focus')
  assert.deepEqual(f.calls, [3])
})

test('native activation reentrancy cannot reactivate the previous pane', () => {
  const f = fixture()
  f.setDuringActivation(() => f.pages[0].emit('focus'))
  f.pages[1].emit('focus')
  assert.deepEqual(f.calls, [3])
  assert.equal(nativeActiveTabForClose(f.getTabs())?.webContentsHandleId, 2)
})

test('resize frames do not read full tab snapshots or recreate focus listeners', () => {
  const f = fixture()
  let reads = 0
  f.target.getBrowserTabs = () => { reads++; return f.getTabs() }
  for (let frame = 0; frame < 120; frame++) {
    f.controller.setViewports(f.viewports.map((v) => ({ ...v,
      bounds: { ...v.bounds, width: v.bounds.width + frame } })))
  }
  assert.equal(reads, 0)
  f.pages[1].emit('focus')
  assert.equal(reads, 1)
  assert.equal(f.pages[1].listenerCount('focus'), 1)
})

test('late focus from an old slot cannot undo a native tab switch', () => {
  const f = fixture()
  f.setTabs(f.getTabs().map((tab) => ({ ...tab, focused: tab.webContentsHandleId === 3 })))
  f.pages[1].emit('focus')
  assert.deepEqual(f.calls, [])
})

test('hidden, removed and auxiliary surfaces cannot become the close target', () => {
  const f = fixture()
  f.controller.setViewports(f.viewports.map((viewport) => ({ ...viewport, visible: viewport.webContentsHandleId === 1 })))
  f.pages[1].emit('focus')
  assert.equal(f.pages[1].listenerCount('focus'), 0)
  f.setTabs(f.getTabs().map((tab) => ({ ...tab, browserSurfaceHosted: tab.webContentsHandleId === 2 })))
  f.controller.setViewports(f.viewports)
  f.pages[1].emit('focus')
  assert.equal(f.pages[1].listenerCount('focus'), 0)
  assert.deepEqual(f.calls, [])
})

test('destroyed, transferred and replaced pages invalidate their old input subscriptions', () => {
  for (const change of ['destroyed', 'transferred', 'replaced'] as const) {
    const f = fixture()
    const callback = f.pages[1].listeners('focus')[0]
    if (change === 'destroyed') { f.pages[1].destroyed = true; f.pages[1].emit('destroyed') }
    if (change === 'transferred') f.setTabs(f.getTabs().filter((tab) => tab.webContentsHandleId !== 2))
    if (change === 'replaced') f.setTabs(f.getTabs().map((tab) => tab.webContentsHandleId === 2
      ? { ...tab, webContents: new Page() } : tab))
    callback()
    f.controller.setViewports(f.viewports)
    assert.equal(f.pages[1].listenerCount('focus'), 0)
    assert.deepEqual(f.calls, [])
  }
})

test('no/ambiguous active identity and a destroyed window never guess a target', () => {
  for (const count of [0, 2]) {
    const f = fixture()
    f.setTabs(f.getTabs().map((tab, i) => ({ ...tab, focused: i < count })))
    f.pages[1].emit('focus')
    assert.deepEqual(f.calls, [])
  }
  const f = fixture()
  f.setDestroyed()
  f.pages[1].emit('focus')
  assert.deepEqual(f.calls, [])
})

test('failed hosting and release drain subscriptions, including retained callbacks', () => {
  for (const mode of ['failure', 'throw', 'release'] as const) {
    const f = fixture()
    const callback = f.pages[1].listeners('focus')[0]
    if (mode === 'release') f.controller.release()
    else {
      f.setApply(() => { if (mode === 'throw') throw Error('window gone'); return false })
      if (mode === 'throw') assert.throws(() => f.controller.setViewports(f.viewports), /window gone/)
      else assert.equal(f.controller.setViewports(f.viewports), false)
    }
    callback()
    for (const page of f.pages) {
      assert.equal(page.listenerCount('focus'), 0)
      assert.equal(page.listenerCount('destroyed'), 0)
    }
    assert.deepEqual(f.calls, [])
  }
})

test('rejected native activation is reported without a local selection repair', () => {
  const f = fixture()
  f.target.setBrowserTabHighlighted = () => null
  f.pages[1].emit('focus')
  assert.equal(f.failures.length, 1)
  assert.equal(nativeActiveTabForClose(f.getTabs())?.webContentsHandleId, 1)
})

test('the AppKit host routes actual viewport batches through the focus input adapter', () => {
  const source = readFileSync(new URL('../../src/main/features/native-shell/native-browser-shell.ts', import.meta.url), 'utf8')
  assert.match(source, /new NativeBrowserShellViewportFocusController\(/)
  assert.match(source, /viewportFocus\.setViewports\(viewports\)/)
  assert.match(source, /owner\.viewportFocus\.release\(\)/)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { BrowserSurfaceRegistry } from '../../src/main/features/profiles/window-manager/browser-surface-registry'
import { ProfileSpacesController } from '../../src/main/features/profiles/window-manager/profile-spaces-controller'
import { StableProfileSpacePresentation } from '../../src/main/features/profiles/window-manager/stable-profile-space-presentation'

class Window {
  destroyed = false
  host: Window | null = null
  selected: Window = this
  constructor(readonly id: number, readonly space: string) {}
  isDestroyed() { return this.destroyed }
  setBrowserWindowPresentationHost(host: Window | null) {
    assert(!host?.destroyed, 'never attach to a destroyed native host')
    this.host = host
    return true
  }
  presentBrowserViewportSource(source: Window) { this.selected = source; return true }
}

function fixture() {
  const registry = new BrowserSurfaceRegistry<Window>()
  const windows = [new Window(1, 'a')]
  let rejectChrome = false
  const rehosts: number[] = []
  const errors: unknown[] = []
  const presentation = new StableProfileSpacePresentation<Window>({
    present: () => !rejectChrome,
    focus: target => assert.equal(controller.activeWindowFor(windows[0]), target,
      'focus observes the committed identity before the async switch resumes'),
  }, {
    ready: async () => {}, cancelSwitches: window => controller.cancelPending(window.id),
    hide() {}, show() {}, selected: window => { controller.activate(window) },
    reportError: error => { errors.push(error) },
    rehost: window => {
      const host = presentation.host(window)
      assert(!host.destroyed, 'chrome sees the replacement, not the destroyed host')
      assert.equal(window.host ?? window, host, 'engine and chrome agree on the new host')
      rehosts.push(window.id)
    },
    requestClose: async window => {
      // Native teardown returns all leases home before the closed callback.
      for (const sibling of windows) if (sibling.host === window) sibling.host = null
      window.destroyed = true
      const result = presentation.closed(window.id)
      controller.forget(window.id, { activeWindow: result?.active, dissolve: result?.hostClosed })
      return true
    },
  }, registry)
  const controller = new ProfileSpacesController<Window>({
    spaceId: window => window.space, hasSpace: id => ['a', 'b', 'c'].includes(id),
    create: (id, source) => {
      const window = new Window(windows.length + 1, id)
      windows.push(window)
      presentation.attach(source, window)
      return window
    },
    ready: async () => {}, present: async (from, to) => presentation.present(from, to), selected() {},
  }, registry)
  return { registry, windows, presentation, controller, rehosts, errors,
    rejectChrome: (reject: boolean) => { rejectChrome = reject } }
}

test('runtime coordination and presentation share a single revisioned selection', async () => {
  const f = fixture(), a = f.windows[0]
  const b = (await f.controller.switchTo(a, 'b')).window
  assert.equal(f.presentation.active(a), b)
  assert.equal(f.controller.activeWindowFor(a), b)
  assert.equal(f.registry.snapshot(a)?.revision, 1, 'one commit, not one per controller')
  f.rejectChrome(true)
  await assert.rejects(f.controller.switchTo(b, 'c'), /Native chrome rejected/)
  assert.equal(f.registry.snapshot(a)?.revision, 1)
  assert.equal(f.presentation.active(a), b)
  assert.equal(a.selected, b, 'failed chrome restores the engine source')
})

test('deleting the host publishes its replacement before reattaching every surviving shell', async () => {
  const f = fixture(), a = f.windows[0]
  const b = (await f.controller.switchTo(a, 'b')).window
  const c = await f.controller.prepareTransferTarget(b, 'c')
  const surfaceId = f.registry.snapshot(a)?.surfaceId
  assert(await f.presentation.closeMember(a))
  assert.equal(f.presentation.host(b), b)
  assert.equal(f.presentation.host(c), b)
  assert.equal(f.controller.activeWindowFor(c), b)
  assert.equal(c.host, b)
  assert.deepEqual(f.rehosts, [b.id, c.id])
  assert.equal(f.registry.snapshot(b)?.surfaceId, surfaceId, 'surface identity outlives its original host')
  assert.equal(f.registry.has(a.id), false)
})

test('failed replacement-host acquisition dissolves every mapping before chrome recovery', async () => {
  const f = fixture(), a = f.windows[0]
  const b = (await f.controller.switchTo(a, 'b')).window
  const c = await f.controller.prepareTransferTarget(b, 'c')
  c.setBrowserWindowPresentationHost = host => {
    if (host === b) return false
    c.host = host
    return true
  }
  assert(await f.presentation.closeMember(a))
  assert.equal(f.errors.length, 1)
  assert.deepEqual(f.rehosts, [b.id, c.id])
  for (const runtime of [b, c]) {
    assert.equal(runtime.destroyed, false)
    assert.equal(runtime.host, null)
    assert.equal(f.presentation.host(runtime), runtime)
    assert.equal(f.controller.activeWindowFor(runtime), runtime)
    assert.equal(f.registry.has(runtime.id), false)
  }
})

test('surface registration rejects stealing another surface runtime', () => {
  const registry = new BrowserSurfaceRegistry<Window>()
  const a = new Window(1, 'a'), b = new Window(2, 'b')
  registry.ensure(a); registry.ensure(b)
  assert.throws(() => registry.attach(a, b), /between browser surfaces/)
  assert.equal(registry.get(a.id)?.active, a)
  assert.equal(registry.get(b.id)?.active, b)
})

test('a neutral host shares selection without becoming a tab/session runtime', async () => {
  const f = fixture(), initial = f.windows[0]
  const host = new Window(100, '')
  f.presentation.createSurface(host, initial)
  const selected = (await f.controller.switchTo(initial, 'b')).window
  const identity = f.registry.get(host.id)!
  assert.equal(f.registry.get(initial.id), identity)
  assert.equal(f.registry.get(selected.id), identity)
  assert.equal(f.controller.activeWindowFor(host), selected)
  assert.equal(f.presentation.host(selected), host)
  assert.equal(identity.id, host.id)
  assert.equal(identity.revision, 1)
  assert.equal(identity.neutral, true)
  assert.equal(identity.members.has(host), false)
  assert.deepEqual(new Set(f.registry.snapshot(host)?.runtimeWindowIds), new Set([initial.id, selected.id]))
  assert(await f.presentation.closeMember(initial))
  assert.equal(host.destroyed, false)
  assert.equal(f.registry.get(host.id), identity)
  assert.equal(f.controller.activeWindowFor(host), selected)
  assert.deepEqual([...identity.members], [selected])
})

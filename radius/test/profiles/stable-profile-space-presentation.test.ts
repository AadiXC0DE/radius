import assert from 'node:assert/strict'
import test from 'node:test'
import { StableProfileSpacePresentation, type StableSpaceWindow } from '../../src/main/features/profiles/window-manager/stable-profile-space-presentation'

class Window implements StableSpaceWindow {
  destroyed = false
  accepted = true
  lease: StableSpaceWindow | null = null
  presentations: number[] = []
  constructor(readonly id: number) {}
  isDestroyed() { return this.destroyed }
  setBrowserWindowPresentationHost(host: StableSpaceWindow | null) { this.lease = host; return this.accepted }
  presentBrowserViewportSource(source: StableSpaceWindow) { this.presentations.push(source.id); return this.accepted }
}

test('deactivation is post-commit, one-shot and does not fire for a rolled-back switch', () => {
  const a = new Window(1), b = new Window(2)
  let accepted = false, notified = 0
  const surface = new StableProfileSpacePresentation<Window>({ present: () => accepted, focus: () => {} })
  surface.attach(a, b)
  surface.onDeactivated(a, () => { assert.equal(surface.active(a), b); notified++ })
  assert.throws(() => surface.present(a, b), /Native chrome rejected/)
  assert.equal(notified, 0)
  accepted = true
  surface.present(a, b)
  assert.equal(notified, 1)
  surface.present(b, a)
  surface.present(a, b)
  assert.equal(notified, 1)
})

test('deactivation cleanup is unsubscribeable and listener failure cannot roll back committed state', () => {
  const a = new Window(1), b = new Window(2)
  const surface = new StableProfileSpacePresentation<Window>({ present: () => true, focus: () => {} })
  surface.attach(a, b)
  const stop = surface.onDeactivated(a, () => assert.fail('unsubscribed'))
  stop()
  surface.onDeactivated(a, () => { throw new Error('fixture observer failure') })
  let notified = 0
  surface.onDeactivated(a, () => { notified++ })
  surface.present(a, b)
  assert.equal(notified, 1)
  assert.equal(surface.active(a), b)
})

test('closing an independent window retires its outstanding presentation observer', () => {
  const a = new Window(1)
  const surface = new StableProfileSpacePresentation<Window>({ present: () => true, focus: () => {} })
  let notified = 0
  surface.onDeactivated(a, () => { notified++ })
  surface.closed(a.id)
  surface.closed(a.id)
  assert.equal(notified, 1)
})

test('cold and warm profiles retain one host and independent logical identities', () => {
  const a = new Window(1), b = new Window(2), c = new Window(3)
  const focus: number[] = [], chrome: string[] = []
  const surface = new StableProfileSpacePresentation<Window>({
    present: (from, to) => { chrome.push(`${from.id}:${to.id}`); return true },
    focus: to => { focus.push(to.id) },
  })
  surface.attach(a, b)
  surface.present(a, b)
  surface.attach(b, c)
  for (const [from, to] of [[b, c], [c, a], [a, b], [b, a]]) surface.present(from, to)
  assert.equal(surface.host(b), a)
  assert.equal(surface.host(c), a)
  assert.equal(b.lease, a)
  assert.equal(c.lease, a)
  assert.deepEqual(a.presentations, [2, 3, 1, 2, 1])
  assert.deepEqual(focus, a.presentations)
  assert.equal(chrome.length, 5)
  assert.equal(surface.active(c), a)
  assert.deepEqual(surface.members(a), [a, b, c])
})

test('rejected native chrome restores the old engine presentation and active identity', () => {
  const a = new Window(1), b = new Window(2)
  const surface = new StableProfileSpacePresentation<Window>({ present: () => false, focus: () => assert.fail() })
  surface.attach(a, b)
  assert.throws(() => surface.present(a, b), /Native chrome rejected/)
  assert.deepEqual(a.presentations, [2, 1])
  assert.equal(surface.active(a), a)
})

test('engine rejection does not select chrome; foreign, stale and destroyed sources cannot switch', () => {
  const a = new Window(1), b = new Window(2), c = new Window(3), d = new Window(4)
  let chrome = 0
  const surface = new StableProfileSpacePresentation<Window>({ present: () => { chrome++; return true }, focus: () => {} })
  surface.attach(a, b); surface.attach(c, d)
  assert.throws(() => surface.attach(c, b), /cannot move/)
  assert.throws(() => surface.present(a, d), /no longer available/)
  assert.throws(() => surface.present(b, a), /no longer available/)
  a.accepted = false
  assert.throws(() => surface.present(a, b), /Electron rejected/)
  a.accepted = true; b.destroyed = true
  assert.throws(() => surface.present(a, b), /no longer available/)
  assert.equal(chrome, 0)
})

test('failed attachment leaves the source independent; teardown forgets every host mapping', () => {
  const a = new Window(1), b = new Window(2)
  const surface = new StableProfileSpacePresentation<Window>({ present: () => true, focus: () => {} })
  b.accepted = false
  assert.throws(() => surface.attach(a, b), /could not retain/)
  assert.deepEqual(surface.members(a), [a])
  b.accepted = true
  surface.attach(a, b); surface.present(a, b)
  surface.forget(b)
  assert.equal(surface.active(a), a)
  surface.attach(a, b)
  surface.forget(a)
  assert.equal(surface.host(b), b)
})

test('focus failure does not undo a committed renderer/chrome selection', () => {
  const a = new Window(1), b = new Window(2)
  const surface = new StableProfileSpacePresentation<Window>({ present: () => true, focus: () => { throw new Error('focus') } })
  surface.attach(a, b)
  surface.present(a, b)
  assert.equal(surface.active(a), b)
  assert.deepEqual(a.presentations, [2])
})

function lifecycleFixture() {
  const a = new Window(1), b = new Window(2), c = new Window(3)
  const closed: number[] = [], rehosted: number[] = [], selected: number[] = [], persisted: number[] = [], errors: unknown[] = []
  let veto = 0, cancelled = 0, visible = true
  let onClose: (window: Window) => void = () => {}
  let ready: (window: Window) => Promise<void> = async () => {}
  const surface = new StableProfileSpacePresentation<Window>({ present: () => true, focus: () => {} }, {
    cancelSwitches: () => { cancelled++ },
    hide: () => { visible = false },
    show: () => { visible = true },
    ready: window => ready(window),
    requestClose: async window => {
      assert.equal(surface.interceptClose(window), false, 'internal close must not recurse')
      onClose(window)
      if (window.id === veto) return false
      closed.push(window.id); window.destroyed = true; surface.closed(window.id)
      return true
    },
    selected: (window, persist) => { selected.push(window.id); if (persist) persisted.push(window.id) },
    rehost: window => { rehosted.push(window.id) },
    reportError: error => { errors.push(error) },
  })
  surface.attach(a, b); surface.attach(a, c)
  return { surface, a, b, c, closed, rehosted, selected, persisted, errors,
    veto: (id: number) => { veto = id }, cancelled: () => cancelled,
    visible: () => visible, onClose: (callback: typeof onClose) => { onClose = callback },
    ready: (callback: typeof ready) => { ready = callback } }
}

test('surface close is coalesced, blocks new switches, and closes its physical host last', async () => {
  const f = lifecycleFixture()
  assert(f.surface.interceptClose(f.a))
  const pending = f.surface.close(f.a)
  assert.equal(pending, f.surface.close(f.a))
  assert.throws(() => f.surface.present(f.a, f.b), /closing/)
  assert.throws(() => f.surface.attach(f.a, new Window(4)), /closing/)
  assert.equal(await pending, true)
  assert.deepEqual(f.closed, [2, 3, 1])
  assert.deepEqual(f.selected, [])
  assert.deepEqual(f.a.presentations, [], 'closing never selects a Space')
  assert.equal(f.visible(), false)
  assert.deepEqual(f.persisted, [], 'successful close preserves the original restore choice')
  assert.equal(f.cancelled(), 1)
  assert.deepEqual(f.errors, [])
})

test('native unload cancellation keeps the existing Space and allows a later retry', async () => {
  const f = lifecycleFixture()
  f.veto(2)
  assert.equal(await f.surface.close(f.a), false)
  assert.deepEqual(f.closed, [])
  assert.equal(f.surface.active(f.a), f.a)
  assert.equal(f.visible(), true)
  assert.deepEqual(f.a.presentations, [])
  assert.equal(f.surface.isClosing(f.a), false)
  assert.deepEqual(f.persisted, [1], 'cancelled close preserves the existing selection')
  f.veto(0)
  assert.equal(await f.surface.close(f.a), true)
})

test('a later veto does not destroy remaining profiles or force close the host', async () => {
  const f = lifecycleFixture()
  f.veto(3)
  assert.equal(await f.surface.close(f.a), false)
  assert.deepEqual(f.closed, [2])
  assert.equal(f.a.destroyed, false)
  assert.equal(f.c.destroyed, false)
  assert.equal(f.surface.active(f.a), f.a)
  assert.deepEqual(f.rehosted, [])
})

test('unexpected host teardown dissolves all leases and rehosts surviving native chrome', () => {
  const f = lifecycleFixture()
  f.surface.present(f.a, f.b)
  f.a.destroyed = true
  assert.deepEqual(f.surface.closed(f.a.id), { hostClosed: true, active: null, closing: false })
  assert.deepEqual(f.rehosted, [2, 3])
  assert.equal(f.surface.host(f.b), f.b)
  assert.equal(f.surface.active(f.c), f.c)
  assert.equal(f.b.destroyed || f.c.destroyed, false)
  assert.equal(f.surface.closed(f.a.id), null, 'cleanup is idempotent')
})

test('host destruction during cold readiness settles close without touching surviving runtimes', async () => {
  const f = lifecycleFixture()
  let release!: () => void
  f.ready(() => new Promise<void>(resolve => { release = resolve }))
  const pending = f.surface.close(f.a)
  await Promise.resolve()
  f.a.destroyed = true; f.surface.closed(f.a.id); release()
  assert.equal(await pending, false)
  assert.deepEqual(f.closed, [])
})

test('closing an inactive source leaves selection alone and does not dissolve sibling retention', () => {
  const f = lifecycleFixture()
  f.b.destroyed = true
  assert.deepEqual(f.surface.closed(f.b.id), { hostClosed: false, active: null, closing: false })
  assert.deepEqual(f.rehosted, [])
  f.surface.present(f.a, f.c)
  assert.equal(f.surface.host(f.c), f.a)
})

test('readiness failure releases close state without destroying retained profiles', async () => {
  const f = lifecycleFixture()
  f.ready(async () => { throw new Error('renderer unavailable') })
  await assert.rejects(f.surface.close(f.a), /renderer unavailable/)
  assert.equal(f.surface.isClosing(f.a), false)
  assert.deepEqual(f.closed, [])
  assert.equal(f.visible(), true)
  f.surface.present(f.a, f.c)
})

for (const activeId of [1, 2, 3]) test(`close from Space ${activeId} never presents another Space`, async () => {
  const f = lifecycleFixture()
  const active = [f.a, f.b, f.c][activeId - 1]
  if (active !== f.a) f.surface.present(f.a, active)
  f.a.presentations.length = 0
  f.ready(async () => { assert.equal(f.visible(), false, 'hide before waiting for any runtime') })
  assert.equal(await f.surface.close(f.a), true)
  assert.deepEqual(f.a.presentations, [])
  assert.deepEqual(f.selected, [])
  assert.equal(f.closed.at(-1), 1)
  assert.equal(f.visible(), false)
})

for (const accepted of [true, false]) test(`background close confirmation ${accepted ? 'accepted' : 'cancelled'} stays on the existing Space`, async () => {
  const f = lifecycleFixture()
  f.surface.present(f.a, f.c)
  f.a.presentations.length = 0
  if (!accepted) f.veto(2)
  assert.equal(f.surface.presentClosePrompt(f.b), null, 'ordinary prompts do not reveal a closing host')
  f.onClose(window => {
    if (window !== f.b) return
    assert.equal(f.visible(), false)
    const finish = f.surface.presentClosePrompt(window)
    assert(finish)
    assert.equal(f.visible(), true)
    assert.equal(f.surface.active(f.a), f.c)
    assert.deepEqual(f.a.presentations, [])
    finish(accepted)
    assert.equal(f.visible(), !accepted)
  })
  assert.equal(await f.surface.close(f.a), accepted)
  assert.deepEqual(f.a.presentations, [])
  if (!accepted) {
    assert.equal(f.surface.active(f.a), f.c)
    assert.deepEqual(f.persisted, [3])
    assert.deepEqual(f.closed, [])
  }
})

test('final host unload veto leaves a reusable host without resurrecting closed profiles', async () => {
  const f = lifecycleFixture()
  f.veto(1)
  assert.equal(await f.surface.close(f.a), false)
  assert.deepEqual(f.closed, [2, 3])
  assert.deepEqual(f.persisted, [1])
  assert.deepEqual(f.surface.members(f.a), [f.a])
  assert.equal(f.surface.interceptClose(f.a), false)
  f.surface.attach(f.a, new Window(4))
})

for (const target of ['host', 'active', 'inactive'] as const) {
  test(`deleting the ${target} Space closes only its runtime and retains other Spaces`, async () => {
    const a = new Window(1), b = new Window(2), c = new Window(3)
    const closed: number[] = [], shown: number[] = []
    let result: ReturnType<StableProfileSpacePresentation<Window>['closed']>
    const presentation = new StableProfileSpacePresentation<Window>({ present: () => true, focus() {} }, {
      cancelSwitches() {}, async ready() {}, hide() {}, show(w) { shown.push(w.id) }, selected() {}, rehost() {}, reportError(e) { throw e },
      async requestClose(w) { assert.equal(presentation.interceptClose(w), false); closed.push(w.id); w.destroyed = true; result = presentation.closed(w.id); return true },
    })
    presentation.attach(a, b); presentation.attach(a, c); presentation.present(a, b)
    const removed = target === 'host' ? a : target === 'active' ? b : c
    assert.equal(await presentation.closeMember(removed), true)
    assert.deepEqual(closed, [removed.id])
    const remaining = [a, b, c].filter(w => w !== removed)
    assert.equal(result!.hostClosed, false)
    for (const survivor of remaining) {
      assert.equal(survivor.destroyed, false)
      assert.deepEqual(presentation.members(survivor), remaining)
      assert.equal(presentation.isClosing(survivor), false)
    }
    assert.equal(presentation.host(remaining[0]), target === 'host' ? b : a)
    const from = presentation.active(remaining[0]), to = remaining.find(w => w !== from)!
    presentation.present(from, to)
    assert.equal(presentation.active(to), to)
    assert.ok(shown.length)
  })
}
test('a native unload veto preserves the Space and presentation', async () => {
  const a = new Window(1), b = new Window(2)
  const presentation = new StableProfileSpacePresentation<Window>({ present: () => true, focus() {} }, {
    cancelSwitches() {}, async ready() {}, hide() {}, show() {}, selected() {}, rehost() {}, reportError(e) { throw e },
    async requestClose() { return false },
  })
  presentation.attach(a, b); presentation.present(a, b)
  assert.equal(await presentation.closeMember(a), false)
  assert.equal(presentation.host(b), a)
  assert.equal(presentation.active(a), b)
  assert.equal(presentation.isClosing(a), false)
  assert.equal(presentation.interceptClose(a), true)
})

test('retiring the onboarding host reattaches chrome only after the replacement host is published', async () => {
  const a = new Window(1), b = new Window(2), c = new Window(3)
  const rehosted: number[] = [], errors: unknown[] = []
  const presentation = new StableProfileSpacePresentation<Window>({ present: () => true, focus() {} }, {
    cancelSwitches() {}, async ready() {}, hide() {}, show() {}, selected() {},
    rehost(window) {
      const host = presentation.host(window)
      assert.equal(host.isDestroyed(), false, 'Native handle must never be requested from the destroyed onboarding host')
      assert.equal(host, b)
      assert.equal(presentation.active(window), b, 'Only the imported active Space should paint chrome')
      if (window !== b) assert.equal(window.lease, b)
      rehosted.push(window.id)
    },
    reportError(error) { errors.push(error) },
    async requestClose(window) { window.destroyed = true; presentation.closed(window.id); return true },
  })
  presentation.attach(a, b); presentation.attach(a, c); presentation.present(a, b)
  assert.equal(await presentation.closeMember(a), true)
  assert.deepEqual(errors, [])
  assert.deepEqual(rehosted, [2, 3])
  assert.deepEqual(presentation.members(b), [b, c])
  presentation.present(b, c)
  assert.equal(presentation.active(b), c)
})

test('failed replacement lease clears every stale host mapping before recovering individual windows', async () => {
  const a = new Window(1), b = new Window(2), c = new Window(3)
  const recovered: number[] = [], errors: unknown[] = []
  const presentation = new StableProfileSpacePresentation<Window>({ present: () => true, focus() {} }, {
    cancelSwitches() {}, async ready() {}, hide() {}, show() {}, selected() {},
    rehost(window) {
      for (const survivor of [b, c]) assert.equal(presentation.host(survivor), survivor)
      assert.equal(presentation.active(window), window)
      recovered.push(window.id)
    },
    reportError(error) { errors.push(error) },
    async requestClose(window) { window.destroyed = true; presentation.closed(window.id); return true },
  })
  presentation.attach(a, b); presentation.attach(a, c); presentation.present(a, b)
  c.accepted = false
  assert.equal(await presentation.closeMember(a), true)
  assert.equal(errors.length, 1)
  assert.deepEqual(recovered, [2, 3])
  assert.equal(b.destroyed || c.destroyed, false)
})

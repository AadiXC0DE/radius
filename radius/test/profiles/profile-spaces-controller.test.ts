import assert from 'node:assert/strict'
import test from 'node:test'
import type { BeginSpaceOperation, SpaceOperationAttributes } from '../../src/main/lib/observability/space-lifecycle'
import {
  ProfileSpaceReadinessDeferredError,
  ProfileSpaceSwitchCancelledError,
  ProfileSpacesController,
} from '../../src/main/features/profiles/window-manager/profile-spaces-controller.ts'

class Window {
  destroyed = false
  visible = false
  readonly draft = { text: 'unsaved', caret: 4 }
  readonly tabs = [1, 2, 3]
  constructor(readonly id: number, readonly profile: string) {}
  isDestroyed() { return this.destroyed }
}

function fixture(prewarming = false, order = ['a', 'b', 'c'], beginOperation?: BeginSpaceOperation) {
  const profiles = new Set(order)
  const windows = [new Window(1, 'a')]
  windows[0].visible = true
  const waits = new Map<string, Promise<void>>()
  const presentationWaits = new Map<string, Promise<void>>()
  const presentations: string[] = []
  let failure = false
  const selected: string[] = []
  const idle = new Set<() => void>(), discarded: number[] = [], claimed: number[] = []
  const create = (id: string) => { const window = new Window(windows.length + 1, id); windows.push(window); return window }
  const controller = new ProfileSpacesController({
    beginOperation,
    spaceId: (window: Window) => window.profile,
    hasSpace: id => profiles.has(id),
    create,
    ...(prewarming ? { prewarm: {
      candidates: (source: Window) => {
        const ids = [...profiles], index = ids.indexOf(source.profile)
        return [ids[index - 1], ids[index + 1]].filter((id): id is string => Boolean(id))
      }, create,
      schedule: (work: () => void) => { idle.add(work); return () => { idle.delete(work) } },
      discard: (window: Window) => { window.destroyed = true; discarded.push(window.id) },
      claimed: (window: Window) => { claimed.push(window.id) },
    } } : {}),
    ready: window => waits.get(window.profile) ?? Promise.resolve(),
    present: async (source, target) => {
      presentations.push(`${source.profile}->${target.profile}`)
      await presentationWaits.get(target.profile)
      if (failure) throw new Error('presentation failed')
      source.visible = false; target.visible = true
    },
    selected: id => selected.push(id),
  })
  return { controller, windows, waits, presentationWaits, presentations, selected, profiles,
    idle, discarded, claimed,
    runIdle: async () => { const jobs = [...idle]; idle.clear(); jobs.forEach(work => work()); await new Promise(resolve => setImmediate(resolve)) },
    fail: () => { failure = true } }
}

test('idle prewarm is bounded, hidden, unselected and reused by an actual switch', async () => {
  const f = fixture(true), a = f.windows[0]
  f.controller.schedulePrewarm(a)
  assert.equal(f.windows.length, 1, 'never create synchronously on input')
  await f.runIdle()
  assert.equal(f.windows.length, 2)
  const b = f.windows[1]
  assert(f.controller.isInactive(b) && !b.visible)
  assert.deepEqual(f.selected, [])
  assert.deepEqual(f.presentations, [])
  f.controller.schedulePrewarm(a); await f.runIdle()
  assert.equal(f.windows.length, 2, 'only one never-visited candidate')
  const result = await f.controller.switchTo(a, 'b')
  assert.equal(result.window, b); assert.equal(result.created, false)
  assert.deepEqual(f.claimed, [b.id])
  await f.runIdle()
  assert.equal(f.windows.length, 3)
  f.controller.forget(b.id)
  assert.deepEqual(f.discarded, [f.windows[2].id])
  assert.equal(a.destroyed, false, 'previously visited runtimes are never disposable')
})

test('cancelling creation during readiness prevents selection and discards only unclaimed runtimes', async () => {
  const f = fixture(true), source = f.windows[0]
  f.controller.schedulePrewarm(source); await f.runIdle()
  let finish!: () => void
  f.waits.set('b', new Promise<void>(resolve => { finish = resolve }))
  const cancellation = new AbortController()
  const pending = f.controller.switchTo(source, 'b', cancellation.signal)
  cancellation.abort()
  f.controller.cancelPending(source.id, 'b')
  assert.equal(f.controller.discardUnclaimedSpace('b'), true)
  assert.equal(f.controller.discardUnclaimedSpace('a'), false)
  finish()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.deepEqual(f.presentations, [])
  assert.deepEqual(f.claimed, [])
  assert.equal(f.windows[1].destroyed, true)
  assert.equal(source.destroyed, false)
})

test('creation cleanup cannot destroy a Space that has already been opened', async () => {
  const f = fixture(true), source = f.windows[0]
  f.controller.schedulePrewarm(source); await f.runIdle()
  const { window } = await f.controller.switchTo(source, 'b')
  await f.controller.switchTo(window, 'a')
  assert.equal(f.controller.discardUnclaimedSpace('b'), false)
  assert.equal(window.destroyed, false)
})

test('both actual neighbours are prepared without selecting; obsolete unvisited pages are discarded', async () => {
  const f = fixture(true, ['b', 'a', 'c', 'd']), a = f.windows[0]
  f.controller.schedulePrewarm(a); await f.runIdle()
  assert.deepEqual(f.windows.map(w => w.profile), ['a', 'b', 'c'])
  assert.deepEqual(f.selected, [])
  assert.deepEqual(f.presentations, [])
  assert.equal(f.windows.filter(w => w.visible).length, 1)
  f.controller.schedulePrewarm(a); await f.runIdle()
  assert.equal(f.windows.length, 3, 'bounded by two actual neighbours')
  const c = f.windows[2]
  assert.equal((await f.controller.switchTo(a, 'c')).window, c)
  await f.runIdle()
  assert(f.windows[1].destroyed, 'unvisited b is no longer adjacent')
  assert(!a.destroyed && !c.destroyed, 'visited pages retain tabs and drafts')
  assert.deepEqual(f.windows.filter(w => !w.destroyed).map(w => w.profile), ['a', 'c', 'd'])
  assert.deepEqual(f.claimed, [c.id])
})

test('close invalidation cancels a pending switch without presenting a cold runtime', async () => {
  const f = fixture(), a = f.windows[0]
  let release!: () => void
  f.waits.set('b', new Promise<void>(resolve => { release = resolve }))
  const pending = f.controller.switchTo(a, 'b')
  f.controller.cancelPending(a.id)
  release()
  await assert.rejects(pending, /cancelled/)
  assert.deepEqual(f.presentations, [])
  assert.equal(f.controller.activeWindowFor(a), a)
})

test('closing the selected runtime preserves its siblings under a surviving physical host', async () => {
  const f = fixture(), a = f.windows[0]
  const { window: b } = await f.controller.switchTo(a, 'b')
  const { window: c } = await f.controller.switchTo(b, 'c')
  c.destroyed = true
  f.controller.forget(c.id, { activeWindow: a })
  assert.equal(f.controller.activeWindowFor(b), a)
  assert.equal((await f.controller.switchTo(a, 'b')).window, b)
})

test('temporary unload selections and fallback do not overwrite the restore preference', async () => {
  const f = fixture(), a = f.windows[0]
  const { window: b } = await f.controller.switchTo(a, 'b')
  const { window: c } = await f.controller.switchTo(b, 'c')
  f.controller.activate(b, { persistSelection: false })
  b.destroyed = true
  f.controller.forget(b.id, { activeWindow: a, persistSelection: false })
  assert.deepEqual(f.selected, ['b', 'c'])
  f.controller.activate(c, { persistSelection: false })
  f.controller.activate(c, { persistSelection: true })
  assert.deepEqual(f.selected, ['b', 'c', 'c'], 'persist even when the surviving selection is unchanged')
})

test('host teardown dissolves controller mappings without destroying visited runtimes', async () => {
  const f = fixture(), a = f.windows[0]
  const { window: b } = await f.controller.switchTo(a, 'b')
  const { window: c } = await f.controller.switchTo(b, 'c')
  a.destroyed = true
  f.controller.forget(a.id, { dissolve: true })
  assert.equal(f.controller.activeWindowFor(b), b)
  assert.equal(f.controller.activeWindowFor(c), c)
  assert.equal(b.destroyed || c.destroyed, false)
  const reopened = await f.controller.switchTo(b, 'a')
  assert.equal(reopened.created, true)
  assert.notEqual(reopened.window, a)
})

test('foreground input cancels queued prewarming and shares in-flight readiness', async () => {
  const f = fixture(true), a = f.windows[0]
  f.controller.schedulePrewarm(a)
  await f.controller.switchTo(a, 'c')
  assert.equal(f.windows[1].profile, 'c')
  assert(!f.windows.some(w => w.profile === 'b'))
  let release!: () => void
  f.waits.set('b', new Promise(resolve => { release = resolve }))
  await f.runIdle()
  assert.equal(f.windows.length, 3)
  const pending = f.controller.switchTo(f.windows[1], 'b')
  release(); await pending
  assert.equal(f.windows.length, 3)
  assert.deepEqual(f.selected, ['c', 'b'])
})

test('closed/deleted/failed prewarm candidates cannot present or leak a speculative runtime', async () => {
  for (const reason of ['close', 'delete', 'failure']) {
    const f = fixture(true), a = f.windows[0]
    let release!: () => void, reject!: (e: Error) => void
    f.waits.set('b', new Promise((resolve, fail) => { release = resolve; reject = fail }))
    f.controller.schedulePrewarm(a); await f.runIdle()
    if (reason === 'close') { a.destroyed = true; f.controller.forget(a.id); release() }
    if (reason === 'delete') { f.profiles.delete('b'); release() }
    if (reason === 'failure') reject(new Error('cold runtime failed'))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(f.windows[1].destroyed, true)
    assert.deepEqual(f.discarded, [f.windows[1].id])
    assert.deepEqual(f.presentations, [])
    assert.deepEqual(f.selected, [])
  }
})

test('prewarm queues do not outlive a closed source or cross browser surfaces', async () => {
  const f = fixture(true), a = f.windows[0], other = new Window(101, 'a')
  f.controller.schedulePrewarm(a); f.controller.forget(a.id); await f.runIdle()
  assert.equal(f.windows.length, 1)
  f.controller.schedulePrewarm(a); f.controller.schedulePrewarm(other); await f.runIdle()
  assert.equal(f.windows.length, 3)
  assert.notEqual(f.windows[1], f.windows[2])
})

test('A/B/C and repeated revisits retain exact runtimes, tabs and drafts', async () => {
  const f = fixture(), a = f.windows[0]
  const b = (await f.controller.switchTo(a, 'b')).window
  const c = (await f.controller.switchTo(b, 'c')).window
  assert(f.controller.isInactive(a) && f.controller.isInactive(b))
  assert.equal(f.controller.isInactive(c), false)
  for (let index = 0; index < 12; index++) {
    const from = index === 0 ? c : b
    assert.equal((await f.controller.switchTo(from, 'a')).window, a)
    assert.equal((await f.controller.switchTo(a, 'b')).window, b)
  }
  assert.equal(f.windows.length, 3)
  assert.equal(f.windows.filter(window => window.visible).length, 1)
  assert.deepEqual(a.tabs, [1, 2, 3])
  assert.deepEqual(a.draft, { text: 'unsaved', caret: 4 })
  assert(f.windows.every(window => !window.destroyed))
})

test('late completion cannot override a newer Space request', async () => {
  const f = fixture(), a = f.windows[0]
  let release!: () => void
  f.waits.set('b', new Promise(resolve => { release = resolve }))
  const b = f.controller.switchTo(a, 'b')
  const rejected = assert.rejects(b, /cancelled/)
  const c = await f.controller.switchTo(a, 'c')
  release(); await rejected
  assert(c.window.visible)
  assert.deepEqual(f.selected, ['c'])
  assert.equal((await f.controller.switchTo(c.window, 'b')).created, false)
})

test('clicking the current Space cancels a pending switch', async () => {
  const f = fixture(), a = f.windows[0]
  let release!: () => void
  f.waits.set('b', new Promise(resolve => { release = resolve }))
  const pending = assert.rejects(f.controller.switchTo(a, 'b'), /cancelled/)
  assert.equal((await f.controller.switchTo(a, 'a')).window, a)
  release(); await pending
  assert(a.visible)
})

test('separate logical browser windows do not steal a Profile runtime', async () => {
  const f = fixture(), a = f.windows[0], other = new Window(101, 'a')
  const first = await f.controller.switchTo(a, 'b')
  const second = await f.controller.switchTo(other, 'b')
  assert.notEqual(first.window, second.window)
  assert(first.window.visible && second.window.visible)
})

test('invalid/private/deleted Profiles cannot switch or instantiate windows', async () => {
  const f = fixture()
  await assert.rejects(f.controller.switchTo(f.windows[0], 'missing'), /available/)
  await assert.rejects(f.controller.switchTo(new Window(9, 'incognito'), 'b'), /available/)
  assert.equal(f.windows.length, 1)
})

test('failure leaves the original Space live, visible and selected', async () => {
  const f = fixture(), a = f.windows[0]
  f.fail()
  await assert.rejects(f.controller.switchTo(a, 'b'), /presentation failed/)
  assert(a.visible && !a.destroyed)
  assert.equal((await f.controller.switchTo(a, 'a')).window, a)
  assert.deepEqual(f.selected, [])
})

test('deleted target and closed source invalidate a pending activation', async () => {
  for (const closeSource of [false, true]) {
    const f = fixture(), a = f.windows[0]
    let release!: () => void
    f.waits.set('b', new Promise(resolve => { release = resolve }))
    const pending = assert.rejects(f.controller.switchTo(a, 'b'), /cancelled/)
    if (closeSource) { a.destroyed = true; f.controller.forget(a.id) } else f.profiles.delete('b')
    release(); await pending
    assert.deepEqual(f.selected, [])
  }
})

test('hidden source requests are rejected; explicit activation identifies siblings', async () => {
  const f = fixture(), a = f.windows[0], b = (await f.controller.switchTo(a, 'b')).window
  await assert.rejects(f.controller.switchTo(a, 'c'), /visible/)
  assert.deepEqual(f.controller.activate(a), [b])
  assert.equal((await f.controller.switchTo(a, 'b')).window, b)
})

test('new input during presentation prepares concurrently and only the newest destination proceeds', async () => {
  const f = fixture(), a = f.windows[0]
  let release!: () => void
  f.presentationWaits.set('b', new Promise(resolve => { release = resolve }))
  const first = f.controller.switchTo(a, 'b')
  while (f.presentations.length === 0) await new Promise(resolve => setImmediate(resolve))
  const obsolete = assert.rejects(f.controller.switchTo(a, 'c'), /cancelled/)
  const reverse = f.controller.switchTo(a, 'a')
  release()
  await first; await obsolete; await reverse
  assert.deepEqual(f.presentations, ['a->b', 'b->a'])
  assert.deepEqual(f.selected, ['a'])
  assert.equal(f.windows.filter(w => w.visible).length, 1)
  assert.equal(f.controller.activeWindowFor(a), a)
})

test('the newly visible target can request another Space before the OS handoff resolves', async () => {
  const f = fixture(), a = f.windows[0]
  let release!: () => void
  f.presentationWaits.set('b', new Promise(resolve => { release = resolve }))
  const first = f.controller.switchTo(a, 'b')
  while (f.presentations.length === 0) await new Promise(resolve => setImmediate(resolve))
  const b = f.windows.find(w => w.profile === 'b')!
  const next = f.controller.switchTo(b, 'c')
  release(); await first; const c = (await next).window
  assert.deepEqual(f.presentations, ['a->b', 'b->c'])
  assert.deepEqual(f.selected, ['c'])
  assert.equal(f.controller.activeWindowFor(a), c)
})

test('reselecting the in-flight destination persists the latest selection exactly once', async () => {
  const f = fixture(), a = f.windows[0]
  let release!: () => void
  f.presentationWaits.set('b', new Promise(resolve => { release = resolve }))
  const first = f.controller.switchTo(a, 'b')
  while (f.presentations.length === 0) await new Promise(resolve => setImmediate(resolve))
  const again = f.controller.switchTo(a, 'b')
  release(); await first; await again
  assert.deepEqual(f.presentations, ['a->b'])
  assert.deepEqual(f.selected, ['b'])
})

test('relative Space switching follows supplied dot order and wraps in both directions', async () => {
  const f = fixture(), a = f.windows[0]
  const order = ['a', 'c', 'b']
  await f.controller.switchAdjacent(a, order, 1)
  assert.equal(f.controller.activeWindowFor(a).profile, 'c')
  await f.controller.switchAdjacent(f.controller.activeWindowFor(a), order, 1)
  assert.equal(f.controller.activeWindowFor(a).profile, 'b')
  await f.controller.switchAdjacent(f.controller.activeWindowFor(a), order, 1)
  assert.equal(f.controller.activeWindowFor(a), a)
  await f.controller.switchAdjacent(a, order, -1)
  assert.equal(f.controller.activeWindowFor(a).profile, 'b')
  assert.equal(f.windows.length, 3)
  assert.deepEqual(a.draft, { text: 'unsaved', caret: 4 })
})

test('rapid relative presses advance from the pending destination and reverse without a queued hop', async () => {
  const f = fixture(), a = f.windows[0], order = ['a', 'b', 'c']
  let release!: () => void
  f.waits.set('b', new Promise(resolve => { release = resolve }))
  const pending = assert.rejects(f.controller.switchAdjacent(a, order, 1), /cancelled/)
  await f.controller.switchAdjacent(a, order, 1)
  assert.equal(f.controller.activeWindowFor(a).profile, 'c')
  release(); await pending
  assert.deepEqual(f.presentations, ['a->c'])

  await f.controller.switchTo(f.controller.activeWindowFor(a), 'a')
  f.waits.set('b', new Promise(resolve => { release = resolve }))
  const next = assert.rejects(f.controller.switchAdjacent(a, order, 1), /cancelled/)
  await f.controller.switchAdjacent(a, order, -1)
  release(); await next
  assert.equal(f.controller.activeWindowFor(a), a)
  assert.deepEqual(f.presentations, ['a->c', 'c->a'])
})

test('relative presses during a handoff use the latest intent and do not steal another surface', async () => {
  const f = fixture(), a = f.windows[0], other = new Window(101, 'a')
  const order = ['a', 'b', 'c']
  let release!: () => void
  f.presentationWaits.set('b', new Promise(resolve => { release = resolve }))
  const first = f.controller.switchAdjacent(a, order, 1)
  while (f.presentations.length === 0) await new Promise(resolve => setImmediate(resolve))
  const b = f.windows.find(window => window.profile === 'b')!
  const next = f.controller.switchAdjacent(b, order, 1)
  await f.controller.switchAdjacent(other, order, -1)
  release(); await first; await next
  const selected = f.controller.activeWindowFor(a)
  assert.equal(selected.profile, 'c')
  assert.notEqual(selected, f.controller.activeWindowFor(other))
  assert.equal(f.controller.activeWindowFor(other).profile, 'c')
})

test('relative cursor resets after failed readiness and respects direct dot selection', async () => {
  const f = fixture(), a = f.windows[0], order = ['a', 'b', 'c']
  f.waits.set('b', Promise.reject(new Error('renderer failed')))
  await assert.rejects(f.controller.switchAdjacent(a, order, 1), /renderer failed/)
  f.waits.delete('b')
  await f.controller.switchAdjacent(a, order, 1)
  assert.equal(f.controller.activeWindowFor(a).profile, 'b')
  await f.controller.switchTo(f.controller.activeWindowFor(a), 'a')
  let release!: () => void
  f.waits.set('c', new Promise(resolve => { release = resolve }))
  const pending = assert.rejects(f.controller.switchTo(a, 'c'), /cancelled/)
  await f.controller.switchAdjacent(a, order, 1)
  release(); await pending
  assert.equal(f.controller.activeWindowFor(a), a)
})

test('relative switching ignores missing, duplicate, private, closed and one-Space targets', async () => {
  const f = fixture(), a = f.windows[0]
  for (const order of [[], ['missing'], ['a'], ['a', 'a', 'missing']]) {
    await f.controller.switchAdjacent(a, order, 1)
  }
  await f.controller.switchAdjacent(new Window(9, 'incognito'), ['a', 'b'], 1)
  const closed = new Window(10, 'a'); closed.destroyed = true
  await f.controller.switchAdjacent(closed, ['a', 'b'], 1)
  assert.equal(f.windows.length, 1)
  assert.deepEqual(f.presentations, [])
  await f.controller.switchAdjacent(a, ['a', 'missing', 'b'], 1)
  assert.equal(f.controller.activeWindowFor(a).profile, 'b')
})

function collectionFixture(beginOperation?: BeginSpaceOperation) {
  const ids = ['a', 'b', 'c', 'd', 'e']
  const windows = [new Window(1, 'a')]
  const waits = new Map<string, Promise<void>>()
  const published: string[][] = []
  const create = (id: string) => {
    const window = new Window(windows.length + 1, id)
    windows.push(window)
    return window
  }
  const controller = new ProfileSpacesController<Window>({
    beginOperation,
    spaceId: window => window.profile,
    hasSpace: id => ids.includes(id),
    create: () => { throw new Error('Selection must never construct a cold runtime') },
    ready: window => waits.get(window.profile) ?? Promise.resolve(),
    present: async () => {},
    selected: () => {},
    collection: {
      ids: () => ids,
      create,
      discard: window => { window.destroyed = true },
      changed: () => published.push([...controller.publishedSpaceIds(windows[0])]),
    },
  })
  return { controller, windows, waits, ids, published }
}

const nextTurn = () => new Promise<void>(resolve => setImmediate(resolve))

test('a page that has not started its browser shell defers the collection instead of failing it', async () => {
  const outcomes: string[] = []
  const beginOperation: BeginSpaceOperation = operation => ({
    finish: outcome => { outcomes.push(`${operation}:${outcome}`) },
  })
  const f = collectionFixture(beginOperation), source = f.windows[0]
  // The sign-in screen comes before the browser shell, so readiness is deferred.
  f.waits.set('a', Promise.reject(new ProfileSpaceReadinessDeferredError()))
  await assert.rejects(f.controller.prepareCollection(source), ProfileSpaceReadinessDeferredError)
  assert.deepEqual(outcomes, ['prepare-collection:deferred'])
  assert.equal(f.published.length, 0, 'an unprepared collection is never published')
  // The page attaches after sign-in and the host prepares the collection again.
  f.waits.delete('a')
  await f.controller.prepareCollection(source)
  assert.deepEqual(outcomes, ['prepare-collection:deferred', 'prepare-collection:succeeded'])
  assert.deepEqual([...f.controller.publishedSpaceIds(source)], f.ids)
})

test('a cancelled stalled collection does not block preparation of the next draft', async () => {
  const f = collectionFixture(), source = f.windows[0]
  await f.controller.prepareCollection(source)
  let finish!: () => void
  f.ids.push('cancelled')
  f.waits.set('cancelled', new Promise(resolve => { finish = resolve }))
  const old = f.controller.prepareCollection(source)
  const rejected = assert.rejects(old, /cancelled/)
  await nextTurn()
  assert(f.controller.discardUnclaimedSpace('cancelled'))
  f.ids.splice(f.ids.indexOf('cancelled'), 1)
  f.ids.push('new-draft')
  await f.controller.prepareCollection(source)
  assert(f.controller.publishedSpaceIds(source).has('new-draft'))
  assert(!f.controller.publishedSpaceIds(source).has('cancelled'))
  finish()
  await rejected
  assert(f.controller.publishedSpaceIds(source).has('new-draft'), 'obsolete completion preserves the new collection')
})

test('a complete collection is constructed and published atomically before use', async () => {
  const f = collectionFixture(), source = f.windows[0]
  let finish!: () => void
  f.waits.set('e', new Promise(resolve => { finish = resolve }))
  const preparing = f.controller.prepareCollection(source)
  await nextTurn()
  assert.deepEqual(f.windows.map(window => window.profile), f.ids, 'prepare every space, not only neighbours')
  assert.deepEqual([...f.controller.publishedSpaceIds(source)], [], 'no partial catalog while any native page is missing')
  assert.deepEqual(f.published, [])
  finish(); await preparing
  assert.deepEqual([...f.controller.publishedSpaceIds(source)], f.ids)
  assert.deepEqual(f.published, [f.ids])
  for (const id of ['e', 'b', 'd', 'a']) {
    const result = await f.controller.switchTo(f.controller.activeWindowFor(source), id)
    assert.equal(result.created, false)
  }
  assert.equal(f.windows.length, 5, 'selection only uses retained runtimes')
})

test('collection preparation coalesces and includes additions made while readiness is pending', async () => {
  const f = collectionFixture(), source = f.windows[0]
  let finish!: () => void
  f.waits.set('b', new Promise(resolve => { finish = resolve }))
  const first = f.controller.prepareCollection(source)
  const second = f.controller.prepareCollection(source)
  await nextTurn()
  f.ids.push('f')
  finish(); await Promise.all([first, second])
  assert.deepEqual(f.windows.map(window => window.profile), f.ids)
  assert.deepEqual(f.published, [f.ids], 'publish only the final complete collection')
})

test('failed additions never enter the published collection and can be retried', async () => {
  const f = collectionFixture(), source = f.windows[0]
  await f.controller.prepareCollection(source)
  const original = [...f.ids]
  f.ids.push('f')
  f.waits.set('f', Promise.reject(new Error('native page failed')))
  await assert.rejects(f.controller.prepareCollection(source), /native page failed/)
  assert.deepEqual([...f.controller.publishedSpaceIds(source)], original)
  f.waits.delete('f')
  await f.controller.prepareCollection(source)
  assert.deepEqual([...f.controller.publishedSpaceIds(source)], f.ids)
  assert.equal(f.windows.length, 6, 'retry does not duplicate the owned runtime')
})

test('a closed native runtime is removed from publication and reconstructed before republishing', async () => {
  const f = collectionFixture(), source = f.windows[0]
  await f.controller.prepareCollection(source)
  const closed = f.windows[3]
  closed.destroyed = true
  f.controller.forget(closed.id)
  assert(!f.controller.publishedSpaceIds(source).has(closed.profile))
  await f.controller.prepareCollection(source)
  assert.deepEqual([...f.controller.publishedSpaceIds(source)], f.ids)
  assert.equal(f.windows.length, 6)
})

test('native detach revokes publication and stale readiness cannot republish that page', async () => {
  const f = collectionFixture(), source = f.windows[0]
  await f.controller.prepareCollection(source)
  const b = f.windows[1]
  let oldReady!: () => void, newReady!: () => void
  f.waits.set('e', new Promise(resolve => { oldReady = resolve }))
  const preparing = f.controller.prepareCollection(source)
  await nextTurn()
  f.waits.set('b', new Promise(resolve => { newReady = resolve }))
  f.controller.invalidatePage(b)
  assert(!f.controller.publishedSpaceIds(source).has('b'))
  oldReady(); await nextTurn()
  assert(!f.controller.publishedSpaceIds(source).has('b'), 'old preparation cannot publish a detached page')
  newReady(); await preparing
  assert(f.controller.publishedSpaceIds(source).has('b'))
})

test('selection cannot construct an unpublished space or wait on unrelated preparation', async () => {
  const f = collectionFixture(), source = f.windows[0]
  await assert.rejects(f.controller.switchTo(source, 'b'), /not been published/)
  assert.equal(f.windows.length, 1)
  await f.controller.prepareCollection(source)
  f.ids.push('f')
  let finish!: () => void
  f.waits.set('f', new Promise(resolve => { finish = resolve }))
  const preparing = f.controller.prepareCollection(source)
  await nextTurn()
  assert.equal((await f.controller.switchTo(source, 'c')).created, false)
  await assert.rejects(f.controller.switchTo(f.controller.activeWindowFor(source), 'f'), /not been published/)
  finish(); await preparing
  assert.equal((await f.controller.switchTo(f.controller.activeWindowFor(source), 'f')).created, false)
})

test('tab transfer retains a prewarmed Space without selecting it or stealing another surface', async () => {
  const f = fixture(true), source = f.windows[0]
  f.controller.schedulePrewarm(source)
  await f.runIdle()
  const target = await f.controller.prepareTransferTarget(source, 'b')
  assert.equal(f.controller.sharesSurface(source, target), true)
  assert.equal(f.controller.sharesSurface(source, source), true)
  assert.equal(target, f.windows[1])
  assert.equal(target.visible, false)
  assert.equal(f.controller.activeWindowFor(source), source)
  assert.deepEqual(f.presentations, [])
  assert.deepEqual(f.selected, [])
  assert.deepEqual(f.claimed, [target.id])
  assert.equal(f.controller.discardUnclaimedSpace('b'), false)
  const otherSource = new Window(100, 'a')
  const otherTarget = await f.controller.prepareTransferTarget(otherSource, 'b')
  assert.equal(f.controller.sharesSurface(source, otherTarget), false)
  assert.equal(f.controller.sharesSurface(otherSource, otherTarget), true)
  assert.notEqual(otherTarget, target)
  await assert.rejects(f.controller.prepareTransferTarget(source, 'a'))
  await assert.rejects(f.controller.prepareTransferTarget(source, 'deleted'))
})

test('deleting a Space while a transfer target becomes ready rejects the move', async () => {
  const f = fixture(), source = f.windows[0]
  let finish!: () => void
  f.waits.set('b', new Promise<void>(resolve => { finish = resolve }))
  const pending = f.controller.prepareTransferTarget(source, 'b')
  f.profiles.delete('b')
  finish()
  await assert.rejects(pending)
  assert.deepEqual(f.presentations, [])
  assert.deepEqual(f.selected, [])
  assert.equal(source.destroyed, false)
})


test('lifecycle diagnostics distinguish superseded switches, presentation failures and transfer readiness', async () => {
  const events: Array<{ operation: string; outcome: string; attributes?: SpaceOperationAttributes }> = []
  const begin: BeginSpaceOperation = operation => ({ finish: (outcome, attributes) => { events.push({ operation, outcome, attributes }) } })
  const f = fixture(false, ['a', 'b', 'c'], begin), source = f.windows[0]
  let release!: () => void
  f.waits.set('b', new Promise(resolve => { release = resolve }))
  const obsolete = f.controller.switchTo(source, 'b')
  const rejected = assert.rejects(obsolete, { name: 'ProfileSpaceSwitchCancelledError' })
  await f.controller.switchTo(source, 'c')
  release()
  await rejected
  assert.deepEqual(events.map(event => event.outcome), ['succeeded', 'cancelled'])
  const active = f.windows.find(window => window.profile === 'c')!
  f.fail()
  await assert.rejects(f.controller.switchTo(active, 'a'), /presentation failed/)
  assert.equal(events.at(-1)?.outcome, 'failed')
  const destination = await f.controller.prepareTransferTarget(active, 'a')
  assert.equal(events.at(-1)?.operation, 'prepare-transfer')
  assert.equal(events.at(-1)?.outcome, 'succeeded')
  assert.equal(events.at(-1)?.attributes?.targetWindowId, destination.id)
})


test('coalesced collection preparation emits one timed operation and reports native readiness failures', async () => {
  const events: Array<{ operation: string; outcome: string; attributes?: SpaceOperationAttributes }> = []
  let starts = 0
  const begin: BeginSpaceOperation = operation => {
    starts++
    return { finish: (outcome, attributes) => { events.push({ operation, outcome, attributes }) } }
  }
  const f = collectionFixture(begin), source = f.windows[0]
  await Promise.all([f.controller.prepareCollection(source), f.controller.prepareCollection(source)])
  assert.equal(starts, 1)
  assert.equal(events[0].attributes?.spaceCount, 5)
  f.waits.set('b', Promise.reject(new Error('native readiness failed')))
  await assert.rejects(f.controller.prepareCollection(source), /native readiness failed/)
  assert.deepEqual(events.map(event => event.outcome), ['succeeded', 'failed'])
})

for (const operation of ['switch', 'prepare-transfer', 'prepare-collection'] as const) {
  test(`${operation} reports a target closed during readiness as cancellation`, async () => {
    const events: Array<{ operation: string; outcome: string }> = []
    const begin: BeginSpaceOperation = operation => ({ finish: outcome => { events.push({ operation, outcome }) } })
    const f = operation === 'prepare-collection' ? collectionFixture(begin) : fixture(false, ['a', 'b'], begin)
    let rejectReady!: (error: Error) => void
    f.waits.set('b', new Promise<void>((_resolve, reject) => { rejectReady = reject }))
    const source = f.windows[0]
    const pending = operation === 'switch' ? f.controller.switchTo(source, 'b')
      : operation === 'prepare-transfer' ? f.controller.prepareTransferTarget(source, 'b')
        : f.controller.prepareCollection(source)
    const rejected = assert.rejects(pending, { name: 'ProfileSpaceSwitchCancelledError' })
    await new Promise(resolve => setImmediate(resolve))
    f.windows.find(window => window.profile === 'b')!.destroyed = true
    rejectReady(new Error('Space was closed before it was ready.'))
    await rejected
    assert.deepEqual(events, [{ operation, outcome: 'cancelled' }])
  })
}

test('readiness failures in a live target preserve the error and failed outcome', async () => {
  const outcomes: Array<{ outcome: string; failureReason?: string }> = []
  const f = fixture(false, ['a', 'b'], () => ({ finish: (outcome, attrs) => { outcomes.push({ outcome, failureReason: attrs?.failureReason }) } }))
  const failure = new Error('native attachment failed')
  f.waits.set('b', Promise.reject(failure))
  await assert.rejects(f.controller.switchTo(f.windows[0], 'b'), error => error === failure)
  assert.deepEqual(outcomes, [{ outcome: 'failed', failureReason: 'readiness-failed' }])
})

test('switch on a destroyed source cancels instead of failing, and unpublished index switches are no-ops', async () => {
  const events: Array<{ operation: string; outcome: string; failureReason?: string }> = []
  const f = collectionFixture((operation) => ({
    finish: (outcome, attrs) => { events.push({ operation, outcome, failureReason: attrs?.failureReason }) },
  }))
  const source = f.windows[0]

  // Unpublished Space via switchToIndex is a clean no-op (no failure emitted).
  await f.controller.switchToIndex(source, ['a', 'b'], 1)
  assert.deepEqual(events, [])

  // Direct switchTo on an unpublished Space still rejects with a bounded failureReason.
  await assert.rejects(f.controller.switchTo(source, 'b'), /not been published/)
  assert.deepEqual(events, [{ operation: 'switch', outcome: 'failed', failureReason: 'space-unpublished' }])

  // A destroyed source window reports cancellation rather than a Space failure.
  events.length = 0
  source.destroyed = true
  await assert.rejects(f.controller.switchTo(source, 'b'), ProfileSpaceSwitchCancelledError)
  assert.deepEqual(events, [{ operation: 'switch', outcome: 'cancelled', failureReason: undefined }])
})

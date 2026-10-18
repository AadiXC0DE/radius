import test from 'node:test'
import assert from 'node:assert/strict'
import { CURSOR_ARRIVAL_TIMEOUT_MS, LiveCursorController, cursorActivityLabel, type CursorPresentation } from '../../src/main/features/browser-harness/cursor/live-cursor-controller.ts'
import { planLiveCursor, sampleLiveCursor } from '../../src/main/features/browser-harness/cursor/cua-motion.ts'
import { withBrowserCursorActivity, publishBrowserCursorInput, publishBrowserCursorActivity } from '../../src/main/features/browser-harness/cursor/activity-scope.ts'
import { RADIUS_INTERACTION_DURATION_MS } from '../../src/shared/ui-motion.ts'
import type { BrowserHarnessCursorNativeMoveRequest } from '../../src/shared/browser-harness/cursor-contracts.ts'

function fixture() {
  let time = 0
  let presentation: CursorPresentation | null = {
    ownerId: 8, viewport: { x: 240, y: 56, width: 800, height: 600 }, accentColor: '#1681FF', textColor: '#171717', zoom: 1,
  }
  const shown: Array<{ targetId: number; payload: BrowserHarnessCursorNativeMoveRequest }> = []
  const hidden: string[] = []
  let refresh: (() => void) | undefined
  let subscriptions = 0
  let showAvailable = true
  let arrival: ((motionId: number, visible?: boolean) => void) | undefined
  const controller = new LiveCursorController('request:turn', {
    now: () => time, resolve: () => presentation,
    show: (targetId, payload, onArrived) => { shown.push({ targetId, payload }); arrival = onArrived; return showAvailable },
    hide: id => hidden.push(id),
    subscribe: (_id, callback) => { refresh = callback; subscriptions++; return () => { refresh = undefined; subscriptions-- } },
  })
  return { controller, shown, hidden,
    get last() { return shown.at(-1)!.payload },
    get subscriptions() { return subscriptions },
    refresh: () => refresh?.(),
    advance: (ms: number) => { time += ms },
    change: (value: CursorPresentation | null) => { presentation = value; refresh?.() },
    arrive: (motionId = shown.at(-1)!.payload.motionId!, visible = true) => arrival?.(motionId, visible),
    failShow: () => { showAvailable = false },
  }
}

test('live cursor uses the target window accent for both native artwork and label and refreshes immediately', () => {
  const f = fixture()
  f.controller.update(42, { action: 'read' }, 'Read assignment requirements')
  assert.equal(f.last.accentColor, '#1681FF')
  assert.equal(f.last.textColor, '#171717')
  assert.equal(f.last.label, 'Read assignment requirements')
  assert.deepEqual(f.last.viewport, { x: 240, y: 56, width: 800, height: 600 })
  const motionId = f.last.motionId
  f.change({ ownerId: 8, viewport: { x: 240, y: 56, width: 800, height: 600 }, accentColor: '#E8590C', textColor: '#F5F5F5', zoom: 1 })
  assert.equal(f.last.accentColor, '#E8590C')
  assert.equal(f.last.textColor, '#F5F5F5')
  assert.equal(f.last.motionId, motionId)
  assert.equal(f.last.label, 'Read assignment requirements')
  assert.equal(f.last.animationDurationMs, 0)
})

test('widget coordinates account for page zoom without applying screen or Retina scale twice', () => {
  const f = fixture()
  f.change({ ownerId: 8, viewport: { x: 240, y: 56, width: 800, height: 600 }, accentColor: '#009977', textColor: '#171717', zoom: 1.5 })
  f.controller.update(42, { action: 'click', point: { x: 100, y: 80 } })
  assert.deepEqual(f.last.points?.at(-1), { x: 150, y: 120, t: 0, heading: 0 })
  assert.equal(f.shown.at(-1)?.targetId, 42)
})

test('hidden targets remove the native overlay and never paint on a different tab', () => {
  const f = fixture()
  f.controller.update(42, { action: 'click', point: { x: 100, y: 80 } })
  const count = f.shown.length
  f.change({ ownerId: 8, viewport: null, accentColor: '#009977', textColor: '#171717', zoom: 1 })
  assert.equal(f.shown.length, count)
  assert.equal(f.hidden.at(-1), 'request:turn')
  f.change(null)
  assert.equal(f.subscriptions, 0)
})

test('release removes subscriptions and a later label cannot resurrect the cursor', () => {
  const f = fixture()
  f.controller.update(42, { action: 'read' })
  f.controller.hide()
  const count = f.shown.length
  f.controller.setLabel('Thinking')
  f.refresh()
  assert.equal(f.shown.length, count)
  assert.equal(f.subscriptions, 0)
})

test('Cua preserves readable distance-aware travel, curved easing and the exact input hotspot', () => {
  const points = planLiveCursor({ x: 24, y: 24 }, { x: 600, y: 300 })
  assert.ok(points.length > 2)
  const duration = points.at(-1)!.t
  assert.ok(duration > 500 && duration < 2000)
  assert.deepEqual(sampleLiveCursor(points, 3000), points.at(-1))
  const early = sampleLiveCursor(points, RADIUS_INTERACTION_DURATION_MS)
  assert.ok(Math.hypot(early.x - 24, early.y - 24) < 20, '80 ms must not contain the whole travel')
  const middle = sampleLiveCursor(points, duration / 2)
  assert.ok(middle.x > 24 && middle.x < 600)
  assert.ok(Math.abs((middle.x - 24) * 276 - (middle.y - 24) * 576) > 100, 'Cua follows an arc')
  assert.ok(planLiveCursor({ x: 0, y: 0 }, { x: 25, y: 0 }).at(-1)!.t < duration)
  assert.equal(points.at(-1)?.x, 600)
  assert.equal(points.at(-1)?.y, 300)
  assert.ok(points.every(point => [point.t, point.x, point.y, point.heading].every(Number.isFinite)))
  const longTravel = planLiveCursor({ x: 0, y: 0 }, { x: 3000, y: 2000 })
  assert.ok(longTravel.length <= 512, `Native payload capacity: ${longTravel.length}`)
})

test('interrupted motion retargets from the visible point; click and label updates do not restart travel', () => {
  const f = fixture()
  f.controller.update(42, { action: 'move', point: { x: 24, y: 24 } })
  f.controller.update(42, { action: 'move', point: { x: 600, y: 300 } })
  const first = f.last.points!
  const motionId = f.last.motionId
  const duration = f.last.animationDurationMs
  f.advance(30)
  f.controller.update(42, { action: 'click', point: { x: 600, y: 300 }, pressed: true })
  assert.equal(f.last.points, first)
  assert.equal(f.last.motionId, motionId)
  assert.equal(f.last.animationDurationMs, duration)
  f.advance(10)
  f.controller.setLabel('Thinking')
  assert.equal(f.last.motionId, motionId)
  assert.equal(f.last.points, first)
  const visible = sampleLiveCursor(first, 40)
  f.controller.update(42, { action: 'move', point: { x: 200, y: 500 } })
  assert.equal(f.last.points?.[0].x, visible.x)
  assert.equal(f.last.points?.[0].y, visible.y)
  assert.ok(Math.abs(Math.sin((f.last.points![0].heading! - visible.heading!) / 2)) < 1e-6)
  assert.notEqual(f.last.motionId, motionId)
})

test('zoom retargets the cursor smoothly even when the next update is only a presentation refresh', () => {
  const f = fixture()
  f.controller.update(42, { action: 'click', point: { x: 100, y: 80 } })
  const id = f.last.motionId
  f.change({ ownerId: 8, viewport: { x: 240, y: 56, width: 800, height: 600 }, accentColor: '#7DAFEF', textColor: '#171717', zoom: 1.5 })
  assert.notEqual(f.last.motionId, id)
  assert.equal(f.last.points![0].x, 100)
  assert.equal(f.last.points!.at(-1)!.x, 150)
  assert.ok(f.last.points!.at(-1)!.t > 300)
})

test('continuous dragging follows actual dispatch immediately', () => {
  const f = fixture()
  f.controller.update(42, { action: 'move', point: { x: 24, y: 24 } })
  f.controller.update(42, { action: 'drag', point: { x: 200, y: 500 }, pressed: true })
  assert.equal(f.last.animationDurationMs, 0)
  assert.equal(f.last.points?.length, 1)
  assert.equal(f.last.pressed, true)
})

test('switching target windows resubscribes and reads the new window color', () => {
  const f = fixture()
  f.controller.update(42, { action: 'read' })
  f.change({ ownerId: 9, viewport: { x: 10, y: 20, width: 700, height: 500 }, accentColor: '#9922DD', textColor: '#171717', zoom: 1 })
  f.controller.update(81, { action: 'read' })
  assert.equal(f.last.accentColor, '#9922DD')
  assert.equal(f.last.screenX, 24)
  assert.equal(f.subscriptions, 1)
})

test('activity scope isolates parallel agents, excludes typed secrets, and expires background continuations', async () => {
  const a: unknown[] = [], b: unknown[] = []
  let late!: () => void
  await Promise.all([
    withBrowserCursorActivity((id, event) => a.push({ id, event }), async () => {
      await Promise.resolve()
      publishBrowserCursorInput(42, 'Input.insertText', { text: 'never display this' })
      late = await new Promise<() => void>(resolve => {
        const callback = () => publishBrowserCursorActivity(42, { action: 'read' })
        // Capture the scope in a deferred asynchronous continuation.
        let run!: () => void
        const wait = new Promise<void>(done => { run = done })
        void wait.then(callback)
        resolve(run)
      })
    }),
    withBrowserCursorActivity((id, event) => b.push({ id, event }), async () => {
      publishBrowserCursorInput(81, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: 50, y: 60 })
    }),
  ])
  late(); await Promise.resolve()
  assert.deepEqual(a, [{ id: 42, event: { action: 'type' } }])
  assert.deepEqual(b, [{ id: 81, event: { action: 'click', point: { x: 50, y: 60 }, pressed: true } }])
  publishBrowserCursorInput(42, 'Input.insertText', { text: 'outside scope' })
  assert.equal(a.length, 1)
})

test('labels are bounded plain text with a useful action fallback', () => {
  assert.equal(cursorActivityLabel(undefined, 'read'), 'Reading page')
  assert.equal(cursorActivityLabel('Read\nsettings', 'read'), 'Read settings')
  assert.equal(cursorActivityLabel('x'.repeat(1000), 'read').length, 160)
})

test('only the matching native arrival releases input; label and theme refreshes preserve the wait', async () => {
  const f = fixture()
  f.controller.update(42, { action: 'move', point: { x: 24, y: 24 } })
  f.arrive()
  f.controller.update(42, { action: 'move', point: { x: 600, y: 300 } })
  const id = f.last.motionId!
  let done = false
  const wait = f.controller.waitForArrival().then(() => { done = true })
  f.controller.setLabel('Next task')
  f.refresh()
  f.arrive(id - 1)
  await Promise.resolve()
  assert.equal(done, false)
  f.arrive(id)
  await wait
  assert.equal(done, true)
  assert.equal(f.last.label, 'Next task')
  f.controller.hide()
})

test('missing native arrival has a 1500 ms upper bound and the next motion can still acknowledge', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const f = fixture()
  f.controller.update(42, { action: 'move', point: { x: 600, y: 300 } })
  let done = false
  const wait = f.controller.waitForArrival().then(() => { done = true })
  t.mock.timers.tick(CURSOR_ARRIVAL_TIMEOUT_MS - 1)
  await Promise.resolve()
  assert.equal(done, false)
  t.mock.timers.tick(1)
  await wait
  f.controller.update(42, { action: 'move', point: { x: 30, y: 30 } })
  const next = f.controller.waitForArrival()
  f.arrive()
  await next
  f.controller.hide()
})

test('hide, release, target destruction, failed show and retargeting settle pending arrivals', async () => {
  for (const cancel of [
    (f: ReturnType<typeof fixture>) => f.controller.hide(),
    (f: ReturnType<typeof fixture>) => f.change(null),
    (f: ReturnType<typeof fixture>) => f.change({ ownerId: 8, viewport: null, accentColor: '#7DAFEF', textColor: '#171717', zoom: 1 }),
    (f: ReturnType<typeof fixture>) => { f.failShow(); f.refresh() },
    (f: ReturnType<typeof fixture>) => f.arrive(f.last.motionId, false),
    (f: ReturnType<typeof fixture>) => f.controller.update(81, { action: 'move', point: { x: 30, y: 30 } }),
    (f: ReturnType<typeof fixture>) => f.controller.update(42, { action: 'move', point: { x: 30, y: 30 } }),
  ]) {
    const f = fixture()
    f.controller.update(42, { action: 'move', point: { x: 600, y: 300 } })
    let done = false
    const wait = f.controller.waitForArrival().then(() => { done = true })
    cancel(f)
    await Promise.resolve()
    assert.equal(done, true)
    await wait
    f.controller.hide()
  }
})

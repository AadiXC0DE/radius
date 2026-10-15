import test from 'node:test'
import assert from 'node:assert/strict'
import { beforeBrowserCursorInput, withBrowserCursorActivity, type BrowserCursorActivity } from '../../src/main/features/browser-harness/cursor/activity-scope.ts'
import { dispatchMouseClick, dispatchDoubleClick, dispatchDrag, dispatchWheel } from '../../src/main/features/browser-harness/page-session/input-dispatch.ts'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

function fixture() {
  const gate = deferred(), started = deferred()
  const events: Array<{ method: string; params: Record<string, unknown> }> = []
  const activities: BrowserCursorActivity[] = []
  const publish = (_id: number, activity: BrowserCursorActivity) => {
    activities.push(activity)
    if (activity.waitForArrival) { started.resolve(); return gate.promise }
  }
  const send = async (method: string, params: Record<string, unknown> = {}) => {
    await beforeBrowserCursorInput(42, method, params)
    events.push({ method, params })
    return {}
  }
  return { gate, started, events, activities, publish, send }
}

test('click and double click wait before any mouse event and never show a premature press', async () => {
  for (const click of [dispatchMouseClick, dispatchDoubleClick]) {
    const f = fixture()
    const run = withBrowserCursorActivity(f.publish, () => click(f.send, { x: 100, y: 200 }))
    await f.started.promise
    assert.deepEqual(f.events, [])
    assert.equal(f.activities.at(-1)?.pressed, false)
    f.gate.resolve()
    await run
    assert.equal(f.events[0].params.type, 'mouseMoved')
    assert.equal(f.events[1].params.type, 'mousePressed')
    assert.equal(f.events.at(-1)?.params.type, 'mouseReleased')
    assert(f.activities.some(activity => activity.pressed === true))
  }
})

test('wheel and synthesized scrolling wait for the cursor location', async () => {
  for (const scroll of [
    (f: ReturnType<typeof fixture>) => dispatchWheel(f.send, async () => ({ width: 800, height: 600 }), { x: 100, y: 200, deltaY: 500, deltaX: 0 }),
    (f: ReturnType<typeof fixture>) => f.send('Input.synthesizeScrollGesture', { x: 100, y: 200, yDistance: -500 }),
  ]) {
    const f = fixture()
    const run = withBrowserCursorActivity(f.publish, () => scroll(f))
    await f.started.promise
    assert.deepEqual(f.events, [])
    assert.equal(f.activities[0].action, 'scroll')
    f.gate.resolve()
    await run
    assert.equal(f.events.length, 1)
  }
})

test('drag start waits; each held point and the release bypass arrival and snap to input', async () => {
  const f = fixture()
  const path = [{ x: 100, y: 200 }, { x: 300, y: 400 }, { x: 500, y: 100 }]
  const run = withBrowserCursorActivity(f.publish, () => dispatchDrag(f.send, { path }))
  await f.started.promise
  assert.deepEqual(f.events, [])
  f.gate.resolve()
  await run
  assert.deepEqual(f.events.map(event => event.params.type), ['mouseMoved', 'mousePressed', 'mouseMoved', 'mouseMoved', 'mouseReleased'])
  const tracking = f.activities.filter(activity => activity.action === 'drag')
  assert.deepEqual(tracking.map(activity => activity.point), path.slice(1))
  assert(tracking.every(activity => !activity.waitForArrival && activity.animateMovement === false && activity.pressed))
  // Raw held-button events can use only the CDP buttons bitmask.
  await withBrowserCursorActivity(() => new Promise(() => {}), async () => {
    await f.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 10, y: 20, buttons: 1 })
    await f.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 10, y: 20, button: 'left' })
  })
})

test('overlay failures fail open, while control revoked during travel prevents the input', async () => {
  const f = fixture()
  await withBrowserCursorActivity(() => { throw new Error('overlay unavailable') }, () => dispatchMouseClick(f.send, { x: 1, y: 2 }))
  assert.equal(f.events.length, 3)
  f.events.length = 0
  let revoked = false
  const run = withBrowserCursorActivity(f.publish, () => dispatchMouseClick(f.send, { x: 100, y: 200 }), () => { if (revoked) throw new Error('control revoked') })
  const rejection = assert.rejects(run, /control revoked/)
  await f.started.promise
  revoked = true
  f.gate.resolve()
  await rejection
  assert.deepEqual(f.events, [])
})

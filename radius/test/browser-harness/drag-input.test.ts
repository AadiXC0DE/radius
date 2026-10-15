import assert from 'node:assert/strict'
import test from 'node:test'
import { DragInput } from '../../src/main/features/browser-harness/cursor/drag-input'
import { planDragInput } from '../../src/main/features/browser-harness/cursor/cua-motion'
import { withBrowserCursorActivity } from '../../src/main/features/browser-harness/cursor/activity-scope'

function fixture() {
  let now = 0
  const events: Array<Record<string, unknown> & { at: number }> = []
  const input = new DragInput(42, { now: () => now, sleep: async ms => { now += ms } })
  const send = (params: Record<string, unknown>) => input.send(params, async event => { events.push({ ...event, at: now }); return {} })
  return { input, send, events, advance: (ms: number) => { now += ms } }
}

test('held drag sends paced Cua samples to the page, preserving buttons, modifiers and exact endpoints', async () => {
  const f = fixture()
  await withBrowserCursorActivity(() => {}, async () => {
    await f.send({ type: 'mousePressed', x: 100, y: 200, button: 'left' })
    await f.send({ type: 'mouseMoved', x: 700, y: 500, button: 'left', buttons: 1, modifiers: 8 })
    await f.send({ type: 'mouseReleased', x: 700, y: 500, button: 'left' })
  })
  const moves = f.events.slice(1, -1)
  assert(moves.length > 50)
  assert(moves.at(-1)!.at >= 700 && moves.at(-1)!.at < 800)
  assert(moves.every(event => event.buttons === 1 && event.modifiers === 8))
  assert(moves.every((event, i) => !i || event.at > moves[i - 1].at))
  assert(moves.every(event => Math.abs((Number(event.x) - 100) / 600 - (Number(event.y) - 200) / 300) < 1e-8))
  assert.equal(moves.at(-1)!.x, 700); assert.equal(moves.at(-1)!.y, 500)
  assert.equal(f.events.at(-1)!.at, moves.at(-1)!.at, 'Release has no trailing animation delay')
})

test('dense path segments have no per-point minimum duration, and reverse without overshooting', async () => {
  const f = fixture()
  await withBrowserCursorActivity(() => {}, async () => {
    await f.send({ type: 'mousePressed', x: 0, y: 0, button: 'left' })
    for (const x of [16, 32, 48, 32, 16, 0]) await f.send({ type: 'mouseMoved', x, y: 0, buttons: 1 })
  })
  assert(f.events.at(-1)!.at < 120)
  assert(f.events.every(event => Number(event.x) >= 0 && Number(event.x) <= 48 && event.y === 0))
  assert.equal(f.events.at(-1)!.x, 0)
  assert.equal(planDragInput({ x: 1, y: 1 }, { x: 1, y: 1 }).length, 1)
})

test('slow browser dispatch stretches the drag without skipping positions or bursting to catch up', async () => {
  let now = 0
  const moves: Array<{ x: number; at: number }> = []
  const input = new DragInput(42, { now: () => now, sleep: async ms => { now += ms } })
  await withBrowserCursorActivity(() => {}, async () => {
    await input.send({ type: 'mousePressed', x: 0, y: 0 }, async () => {})
    await input.send({ type: 'mouseMoved', x: 600, y: 0, buttons: 1 }, async params => {
      moves.push({ x: Number(params.x), at: now })
      now += 40
    })
  })
  assert.equal(moves.length, planDragInput({ x: 0, y: 0 }, { x: 600, y: 0 }).length - 1)
  assert(moves.every((move, i) => !i || (move.x - moves[i - 1].x < 15 && move.at - moves[i - 1].at >= 40)))
  assert.equal(moves.at(-1)!.x, 600)
})

test('reduced-motion, unavailable presentation and unscoped input bypass pacing', async () => {
  for (const scoped of [true, false]) {
    const f = fixture()
    const run = async () => {
      await f.send({ type: 'mousePressed', x: 0, y: 0, button: 'left' })
      await f.send({ type: 'mouseMoved', x: 500, y: 400, buttons: 1 })
    }
    if (scoped) await withBrowserCursorActivity(() => {}, run, undefined, () => false)
    else await run()
    assert.equal(f.events.length, 2); assert.equal(f.events[1].at, 0)
  }
})

test('revoking control during paced drag prevents the remaining input', async () => {
  const f = fixture()
  await assert.rejects(withBrowserCursorActivity(() => {}, async () => {
    await f.send({ type: 'mousePressed', x: 0, y: 0, button: 'left' })
    await f.send({ type: 'mouseMoved', x: 700, y: 500, buttons: 1 })
  }, () => { if (f.events.length >= 5) throw new Error('revoked') }), /revoked/)
  assert.equal(f.events.length, 5)
  assert(Number(f.events.at(-1)!.x) < 700)
})

test('reset cancels an in-flight drag and never replays stale points', async () => {
  const events: unknown[] = []
  const input = new DragInput(42, { now: () => 0, sleep: async () => { input.reset() } })
  await assert.rejects(withBrowserCursorActivity(() => {}, async () => {
    await input.send({ type: 'mousePressed', x: 0, y: 0 }, async p => { events.push(p) })
    await input.send({ type: 'mouseMoved', x: 600, y: 0, buttons: 1 }, async p => { events.push(p) })
  }), /superseded/)
  assert.equal(events.length, 1)
})

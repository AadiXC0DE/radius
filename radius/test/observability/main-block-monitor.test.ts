import assert from 'node:assert/strict'
import test from 'node:test'
import { createMainBlockMonitor, MAIN_BLOCK_POWER_GRACE_MS, MAIN_BLOCK_TICK_MS } from '../../src/main/lib/observability/main-block-monitor.ts'
import { createMainBlockReporter } from '../../src/main/lib/observability/main-block-reporter.ts'
import { duringNativeModal, onNativeModalInterval } from '../../src/main/lib/observability/native-modal-interval.ts'

const WINDOW_MS = 60_000
const usage = { cpuPercent: 3.14159, uptimeSeconds: 181.6 }

/** A hand-driven main thread: time passes either with the loop turning or without. */
function harness() {
  const events: Array<{ message?: string; extra?: Record<string, unknown> }> = []
  const deferred: Array<{ run: () => void; delayMs: number }> = []
  let now = 1_000
  const monitor = createMainBlockMonitor({
    report: createMainBlockReporter({ captureEvent: event => { events.push(event); return 'id' } }, () => now),
    now: () => now,
    defer: (run, delayMs) => { deferred.push({ run, delayMs }) },
  })
  const stopModals = onNativeModalInterval({ entered: monitor.modalEntered, exited: monitor.modalExited })
  const occupy = (ms: number) => { now += ms }
  return {
    events, monitor, deferred,
    /** The loop turns freely for `ms`. */
    idle(ms: number) { for (let passed = 0; passed < ms; passed += MAIN_BLOCK_TICK_MS) { now += MAIN_BLOCK_TICK_MS; monitor.tick() } },
    /** Synchronous work, or a sleeping machine: time passes and the loop does not turn. */
    occupy,
    /** The user spends `ms` in a marked modal; the loop does not turn either. */
    modal(ms: number) { duringNativeModal(() => occupy(ms)) },
    /** The turn ends and the overdue ticker fires. */
    yield() { monitor.tick() },
    sample() { return monitor.sample(usage) },
    settle() { for (const entry of deferred.splice(0)) entry.run() },
    dispose: stopModals,
  }
}

function withHarness(run: (h: ReturnType<typeof harness>) => void): void {
  const h = harness()
  try { run(h) } finally { h.dispose() }
}

test('a real block is reported after the grace period, with the facts that identify it', () => withHarness((h) => {
  h.idle(WINDOW_MS - 8_000)
  h.occupy(8_000)
  h.yield()
  assert.equal(h.sample(), 8_000)
  assert.equal(h.events.length, 0, 'held until a late resume can no longer arrive')
  assert.deepEqual(h.deferred.map(entry => entry.delayMs), [MAIN_BLOCK_POWER_GRACE_MS])
  h.settle()
  assert.equal(h.events.length, 1)
  assert.equal(h.events[0].message, 'Main process event loop recovered after blocking')
  assert.deepEqual(h.events[0].extra, { blockedMs: 8_000, cpuPercent: 3.1, windowMs: WINDOW_MS, uptimeSeconds: 182, nativeModalMs: 0 })
  h.idle(WINDOW_MS)
  assert.equal(h.sample(), MAIN_BLOCK_TICK_MS, 'each window starts from an empty measurement')
}))

test('a block that ends as the sampler runs belongs to that window', () => withHarness((h) => {
  h.idle(WINDOW_MS - 8_000)
  h.occupy(8_000)
  // The sampler's timer can run before the ticker's.
  assert.equal(h.sample(), 8_000)
  h.yield()
  h.idle(WINDOW_MS)
  assert.equal(h.sample(), MAIN_BLOCK_TICK_MS)
  h.settle()
  assert.equal(h.events.length, 1)
}))

test('a window below the threshold schedules nothing', () => withHarness((h) => {
  h.idle(WINDOW_MS - 4_999)
  h.occupy(4_999)
  h.yield()
  h.sample()
  assert.equal(h.deferred.length, 0)
  assert.equal(h.events.length, 0)
}))

test('a window with a suspend and resume is not reported', () => withHarness((h) => {
  h.idle(10_000)
  h.monitor.powerEvent('suspend')
  h.occupy(600_000)
  // Resume is delivered before the overdue timers.
  h.monitor.powerEvent('resume')
  h.occupy(6_000)
  h.yield()
  assert.equal(h.sample(), 6_000, 'a stall right after the wake is measured, and discarded with its window')
  h.settle()
  assert.equal(h.events.length, 0)
}))

test('the sampler running before the resume handler does not report the sleep', () => withHarness((h) => {
  h.idle(10_000)
  h.monitor.powerEvent('suspend')
  h.occupy(600_000)
  h.yield()
  assert.equal(h.sample(), 600_000)
  assert.equal(h.deferred.length, 0, 'still suspended: discarded outright')
  h.monitor.powerEvent('resume')
  h.settle()
  assert.equal(h.events.length, 0)
}))

test('a sleep whose suspend was never observed is dropped when resume arrives in the grace period', () => withHarness((h) => {
  h.idle(10_000)
  h.occupy(600_000)
  h.yield()
  h.sample()
  assert.equal(h.deferred.length, 1)
  h.idle(200)
  h.monitor.powerEvent('resume')
  h.settle()
  assert.equal(h.events.length, 0)
}))

test('unlocking the screen discards its window, and the next clean window reports again', () => withHarness((h) => {
  h.idle(5_000)
  h.monitor.powerEvent('unlock-screen')
  h.occupy(30_000)
  h.yield()
  h.idle(25_000)
  h.sample()
  h.settle()
  assert.equal(h.events.length, 0)
  h.idle(WINDOW_MS - 7_000)
  h.occupy(7_000)
  h.yield()
  h.sample()
  h.settle()
  assert.equal(h.events.length, 1)
  assert.equal(h.events[0].extra?.blockedMs, 7_000)
}))

test('stalls while the screen is locked are discarded until unlock-screen', () => withHarness((h) => {
  h.idle(10_000)
  h.monitor.powerEvent('lock-screen')
  h.occupy(32_000)
  h.yield()
  h.sample()
  assert.equal(h.deferred.length, 0, 'locked screen discards the stall outright')
  h.occupy(20_000)
  h.yield()
  h.sample()
  assert.equal(h.deferred.length, 0, 'still locked across multiple windows')
  h.monitor.powerEvent('unlock-screen')
  h.idle(WINDOW_MS)
  h.sample()
  h.idle(WINDOW_MS - 6_500)
  h.occupy(6_500)
  h.yield()
  h.sample()
  h.settle()
  assert.equal(h.events.length, 1)
  assert.equal(h.events[0].extra?.blockedMs, 6_500)
}))

test('a turn with only a marked native modal reports nothing', () => withHarness((h) => {
  h.idle(10_000)
  h.modal(45_000)
  h.yield()
  h.idle(5_000)
  assert.equal(h.sample(), MAIN_BLOCK_TICK_MS)
  h.settle()
  assert.equal(h.events.length, 0)
}))

test('synchronous work before a modal in the same turn is reported without the modal time', () => withHarness((h) => {
  h.idle(10_000)
  h.occupy(6_000) // e.g. building previews before the picker opens
  h.modal(30_000)
  h.yield()
  h.idle(14_000)
  assert.equal(h.sample(), 6_000)
  h.settle()
  assert.deepEqual(h.events[0]?.extra, { blockedMs: 6_000, cpuPercent: 3.1, windowMs: WINDOW_MS, uptimeSeconds: 182, nativeModalMs: 30_000 })
}))

test('synchronous work after a modal in the same turn is reported without the modal time', () => withHarness((h) => {
  h.idle(10_000)
  h.modal(30_000)
  h.occupy(6_000)
  h.yield()
  assert.equal(h.sample(), 6_000)
  h.settle()
  assert.equal(h.events.length, 1)
  assert.equal(h.events[0].extra?.nativeModalMs, 30_000)
}))

test('work on both sides of a modal adds up to one block', () => withHarness((h) => {
  h.idle(10_000)
  h.occupy(3_000)
  h.modal(30_000)
  h.occupy(3_000)
  h.yield()
  assert.equal(h.sample(), 6_000, 'neither side reaches the threshold alone')
  h.settle()
  assert.equal(h.events.length, 1)
  assert.equal(h.events[0].extra?.blockedMs, 6_000)
}))

test('two modals in one turn exclude both and keep the work around them', () => withHarness((h) => {
  h.idle(10_000)
  h.occupy(2_000)
  h.modal(20_000) // picker
  h.occupy(2_500) // preparation between picker and review
  h.modal(15_000) // review
  h.occupy(1_500)
  h.yield()
  assert.equal(h.sample(), 6_000)
  h.settle()
  assert.equal(h.events.length, 1)
  assert.equal(h.events[0].extra?.nativeModalMs, 35_000)
}))

test('nested and throwing modals are excluded like any other', () => withHarness((h) => {
  h.idle(10_000)
  duringNativeModal(() => { h.occupy(10_000); h.modal(10_000); h.occupy(1_000) })
  assert.throws(() => duringNativeModal(() => { h.occupy(8_000); throw new Error('dialog unavailable') }), /dialog unavailable/)
  h.occupy(5_500)
  h.yield()
  assert.equal(h.sample(), 5_500)
  h.settle()
  assert.equal(h.events.length, 1)
  assert.equal(h.events[0].extra?.nativeModalMs, 29_000)
}))

test('a loop that keeps turning inside a modal still counts no modal time', () => withHarness((h) => {
  h.idle(10_000)
  duringNativeModal(() => { h.idle(20_000); h.occupy(9_000); h.yield() })
  h.yield()
  assert.equal(h.sample(), MAIN_BLOCK_TICK_MS)
  h.settle()
  assert.equal(h.events.length, 0)
}))

test('nested modal marks form one interval and survive a throwing modal or listener', () => {
  const edges: string[] = []
  const stopLoud = onNativeModalInterval({ entered: () => { throw new Error('diagnostics failure') }, exited: () => {} })
  const stop = onNativeModalInterval({ entered: () => edges.push('entered'), exited: () => edges.push('exited') })
  try {
    assert.equal(duringNativeModal(() => duringNativeModal(() => 7)), 7)
    assert.deepEqual(edges, ['entered', 'exited'])
    assert.throws(() => duringNativeModal(() => { throw new Error('dialog unavailable') }), /dialog unavailable/)
    assert.deepEqual(edges, ['entered', 'exited', 'entered', 'exited'])
  } finally { stop(); stopLoud() }
  duringNativeModal(() => {})
  assert.equal(edges.length, 4, 'unsubscribed listeners are not called')
})

test('on a real timer, a turn contributes its work on both sides of a modal and not the modal', async () => {
  const monitor = createMainBlockMonitor({ report: () => {} })
  const stop = onNativeModalInterval({ entered: monitor.modalEntered, exited: monitor.modalExited })
  const ticker = setInterval(monitor.tick, 10)
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  const occupy = (ms: number) => { const until = performance.now() + ms; while (performance.now() < until) { /* Stand-in for work, or for a modal. */ } }
  try {
    await wait(40)
    monitor.sample(usage)
    // No yield anywhere in this turn.
    occupy(150)
    duringNativeModal(() => occupy(500))
    occupy(150)
    await wait(40)
    const both = monitor.sample(usage)
    assert.ok(both >= 295 && both < 500, `expected about 300 ms of work without the 500 ms modal, got ${both} ms`)
    duringNativeModal(() => occupy(500))
    await wait(40)
    const modalOnly = monitor.sample(usage)
    assert.ok(modalOnly < 300, `a modal alone leaked into the measurement: ${modalOnly} ms`)
    occupy(300)
    await wait(40)
    const unmarked = monitor.sample(usage)
    assert.ok(unmarked >= 295, `unmarked work was not measured: ${unmarked} ms`)
  } finally { clearInterval(ticker); stop() }
})

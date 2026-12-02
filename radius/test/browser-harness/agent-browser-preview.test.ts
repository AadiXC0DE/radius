import test from 'node:test'
import assert from 'node:assert/strict'

import type {
  RadiusAgentHostBrowserHarnessContext,
  RadiusAgentHostBrowserHarnessControlLease,
} from '../../src/shared/agent-runtime/agent-host-contracts.ts'
import type {
  BrowserHarnessPreviewEnd,
  BrowserHarnessPreviewFrame,
  BrowserHarnessPreviewVisibility,
} from '../../src/shared/browser-harness/preview-contracts.ts'
import {
  AgentBrowserPreviewScheduler,
  PREVIEW_FOLLOW_UP_MS,
  PREVIEW_MIN_INTERVAL_MS,
  PREVIEW_SETTLE_MS,
  PreviewVisibilityWatcher,
  type PreviewCapture,
} from '../../src/main/features/browser-harness/preview/agent-browser-preview-scheduler.ts'
import { AgentBrowserPreviewStore } from '../../src/renderer/features/browser-harness/agent-browser-preview-store.ts'
import {
  PIP_MARGIN_PX,
  PIP_MIN_WIDTH_PX,
  clampPipWidth,
  interiorCorner,
  nearestPipCorner,
  pipOrigin,
  projectedPipCorner,
  releaseVelocity,
  resizedPipWidth,
  springTiming,
} from '../../src/renderer/features/browser-harness/agent-browser-pip-geometry.ts'

/** Manual clock: timers fire only when the test advances time. */
class FakeClock {
  time = 0
  private nextId = 1
  private readonly timers = new Map<number, { at: number; callback: () => void }>()

  now = () => this.time
  setTimer = (callback: () => void, ms: number) => {
    const id = this.nextId++
    this.timers.set(id, { at: this.time + ms, callback })
    return id
  }
  clearTimer = (handle: unknown) => { this.timers.delete(handle as number) }

  async advance(ms: number): Promise<void> {
    const end = this.time + ms
    for (;;) {
      const due = [...this.timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      this.timers.delete(due[0])
      this.time = Math.max(this.time, due[1].at)
      due[1].callback()
      // Let the scheduler's async capture settle before the next timer.
      for (let i = 0; i < 5; i += 1) await Promise.resolve()
    }
    this.time = end
  }
}

const lease: RadiusAgentHostBrowserHarnessControlLease = {
  requestId: 'request-1',
  turnId: 'turn-1',
  token: 'token-1',
} as RadiusAgentHostBrowserHarnessControlLease

function contextFor(conversationId = 'conversation-1'): RadiusAgentHostBrowserHarnessContext {
  return { controlLease: lease, identity: { conversationId } } as unknown as RadiusAgentHostBrowserHarnessContext
}

function capture(overrides: Partial<PreviewCapture> = {}): PreviewCapture {
  return {
    targetWebContentsId: 7,
    dataUrl: 'data:image/jpeg;base64,AAAA',
    width: 960,
    height: 600,
    url: 'https://example.com/',
    title: 'Example',
    targetVisible: false,
    capturedAt: 0,
    ...overrides,
  }
}

function harness(options: { hasTurn?: boolean } = {}) {
  const clock = new FakeClock()
  const frames: BrowserHarnessPreviewFrame[] = []
  const ends: BrowserHarnessPreviewEnd[] = []
  let captures = 0
  const scheduler = new AgentBrowserPreviewScheduler({
    hasTurn: () => options.hasTurn ?? true,
    capture: async () => {
      captures += 1
      return capture()
    },
    sendFrame: (_lease, frame) => frames.push(frame),
    sendEnd: (_lease, event) => ends.push(event),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })
  return { clock, frames, ends, scheduler, captures: () => captures }
}

test('a burst of browser input yields throttled frames, not one per call', async () => {
  const { clock, frames, scheduler, captures } = harness()
  for (let i = 0; i < 20; i += 1) {
    scheduler.schedule(contextFor())
    await clock.advance(10)
  }
  // 200 ms of input: the first capture fires after the settle delay, the
  // rest are coalesced into the throttle window.
  assert.ok(captures() <= 2, `expected at most 2 captures during the burst, got ${captures()}`)
  await clock.advance(PREVIEW_MIN_INTERVAL_MS)
  const afterBurst = captures()
  assert.ok(afterBurst >= 2, 'the trailing capture after the burst still runs')
  await clock.advance(PREVIEW_FOLLOW_UP_MS)
  assert.equal(captures(), afterBurst + 1, 'one follow-up frame once the agent goes quiet')
  assert.deepEqual(frames.map((frame) => frame.sequence), frames.map((_, index) => index + 1))
  assert.equal(frames[0]?.conversationId, 'conversation-1')
  assert.equal(frames[0]?.turnId, 'turn-1')
})

test('the first frame waits for the page to paint the action', async () => {
  const { clock, scheduler, captures } = harness()
  scheduler.schedule(contextFor())
  await clock.advance(PREVIEW_SETTLE_MS - 1)
  assert.equal(captures(), 0)
  await clock.advance(1)
  assert.equal(captures(), 1)
})

test('no chat renderer owns the turn: nothing is captured', async () => {
  const { clock, scheduler, captures } = harness({ hasTurn: false })
  scheduler.schedule(contextFor())
  await clock.advance(PREVIEW_FOLLOW_UP_MS * 2)
  assert.equal(captures(), 0)
  assert.equal(scheduler.activeTurnCount, 0)
})

test('ending the turn cancels pending captures and notifies the renderer once', async () => {
  const { clock, ends, scheduler, captures } = harness()
  scheduler.schedule(contextFor())
  scheduler.end(lease)
  scheduler.end(lease)
  await clock.advance(PREVIEW_FOLLOW_UP_MS * 2)
  assert.equal(captures(), 0)
  assert.deepEqual(ends, [{ conversationId: 'conversation-1', requestId: 'request-1', turnId: 'turn-1' }])
})

test('a failing capture never throws into the tool call and later frames still flow', async () => {
  const clock = new FakeClock()
  const frames: BrowserHarnessPreviewFrame[] = []
  let calls = 0
  const scheduler = new AgentBrowserPreviewScheduler({
    hasTurn: () => true,
    capture: async () => {
      calls += 1
      if (calls === 1) throw new Error('surface unavailable')
      return capture()
    },
    sendFrame: (_lease, frame) => frames.push(frame),
    sendEnd: () => {},
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  })
  assert.doesNotThrow(() => scheduler.schedule(contextFor()))
  await clock.advance(PREVIEW_SETTLE_MS)
  scheduler.schedule(contextFor())
  await clock.advance(PREVIEW_MIN_INTERVAL_MS)
  assert.equal(frames.length, 1)
  assert.equal(frames[0]?.sequence, 1)
})

function frame(overrides: Partial<BrowserHarnessPreviewFrame> = {}): BrowserHarnessPreviewFrame {
  return {
    ...capture(),
    conversationId: 'conversation-1',
    requestId: 'request-1',
    turnId: 'turn-1',
    sequence: 1,
    ...overrides,
  }
}

test('preview store keeps the newest frame per conversation and ignores stale ones', () => {
  const store = new AgentBrowserPreviewStore(1_000)
  store.pushFrame(frame({ sequence: 2, title: 'second' }))
  store.pushFrame(frame({ sequence: 1, title: 'first' }))
  assert.equal(store.get('conversation-1')?.frame.title, 'second')
  store.pushFrame(frame({ turnId: 'turn-2', sequence: 1, title: 'next turn' }))
  assert.equal(store.get('conversation-1')?.frame.title, 'next turn')
  store.pushFrame(frame({ conversationId: 'other', dataUrl: 'javascript:alert(1)' }))
  assert.equal(store.get('other'), null, 'only image data URLs are accepted')
  store.reset()
})

test('preview store lingers after the turn ends, then clears', async () => {
  const store = new AgentBrowserPreviewStore(20)
  store.pushFrame(frame())
  store.endTurn({ conversationId: 'conversation-1', requestId: 'request-1', turnId: 'turn-1' })
  assert.equal(store.get('conversation-1')?.ended, true)
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(store.get('conversation-1'), null)
})

test('a new turn during the linger keeps the preview up', async () => {
  const store = new AgentBrowserPreviewStore(20)
  store.pushFrame(frame())
  store.endTurn({ conversationId: 'conversation-1', requestId: 'request-1', turnId: 'turn-1' })
  store.pushFrame(frame({ turnId: 'turn-2', requestId: 'request-2' }))
  await new Promise((resolve) => setTimeout(resolve, 40))
  assert.equal(store.get('conversation-1')?.frame.turnId, 'turn-2')
  assert.equal(store.get('conversation-1')?.ended, false)
  store.reset()
})

test('each tab gets its own tile and keeps its place as it updates', () => {
  const store = new AgentBrowserPreviewStore(1_000)
  store.pushFrame(frame({ sequence: 1, targetWebContentsId: 11, title: 'a' }))
  store.pushFrame(frame({ sequence: 2, targetWebContentsId: 12, title: 'b' }))
  store.pushFrame(frame({ sequence: 3, targetWebContentsId: 11, title: 'a2' }))
  store.pushFrame(frame({ sequence: 1, targetWebContentsId: 12, title: 'stale' }))
  assert.deepEqual(store.get('conversation-1')?.tiles.map((tile) => tile.title), ['a2', 'b'], 'updates stay in place')
  assert.equal(store.showsTarget('conversation-1', 12), true)
  assert.equal(store.showsTarget('conversation-1', 99), false)
  for (const id of [13, 14, 15, 16, 17]) store.pushFrame(frame({ sequence: id, targetWebContentsId: id }))
  // Past six tabs, the one quiet longest (12) drops out; the rest keep their order.
  assert.deepEqual(store.get('conversation-1')?.tiles.map((tile) => tile.targetWebContentsId), [11, 13, 14, 15, 16, 17])
  store.pushFrame(frame({ turnId: 'turn-2', requestId: 'request-2', sequence: 1, targetWebContentsId: 11 }))
  assert.deepEqual(store.get('conversation-1')?.tiles.map((tile) => tile.targetWebContentsId), [11], 'a new turn starts a new stack')
  store.reset()
})

test('closing hides the preview for the rest of the turn only', () => {
  const store = new AgentBrowserPreviewStore(1_000)
  store.pushFrame(frame({ sequence: 1 }))
  store.dismiss('conversation-1')
  store.pushFrame(frame({ sequence: 5 }))
  assert.equal(store.isDismissed('conversation-1'), true)
  assert.equal(store.isDismissed('conversation-2'), false)
  store.pushFrame(frame({ turnId: 'turn-2', requestId: 'request-2', sequence: 1 }))
  assert.equal(store.isDismissed('conversation-1'), false)
  store.reset()
})

test('a fast flick snaps toward the corner it is thrown at', () => {
  const layer = { width: 800, height: 600 }
  const size = { width: 200, height: 125 }
  const origin = { x: 150, y: 100 }
  assert.equal(projectedPipCorner(origin, { x: 0, y: 0 }, size, layer), 'top-left')
  assert.equal(projectedPipCorner(origin, { x: 3, y: 0 }, size, layer), 'top-right')
  assert.equal(projectedPipCorner(origin, { x: 0.2, y: 0 }, size, layer), 'top-left')
})

test('pip geometry anchors each corner inside the margins', () => {
  const layer = { width: 800, height: 600 }
  const size = { width: 200, height: 125 }
  assert.deepEqual(pipOrigin('top-left', layer, size), { x: PIP_MARGIN_PX, y: PIP_MARGIN_PX })
  assert.deepEqual(pipOrigin('bottom-right', layer, size), { x: 800 - 200 - PIP_MARGIN_PX, y: 600 - 125 - PIP_MARGIN_PX })
  assert.deepEqual(pipOrigin('top-right', layer, size), { x: 800 - 200 - PIP_MARGIN_PX, y: PIP_MARGIN_PX })
  assert.deepEqual(pipOrigin('bottom-left', layer, size), { x: PIP_MARGIN_PX, y: 600 - 125 - PIP_MARGIN_PX })
})

test('releasing a drag snaps to the quadrant holding the window center', () => {
  const layer = { width: 800, height: 600 }
  const size = { width: 200, height: 125 }
  assert.equal(nearestPipCorner({ x: 10, y: 10 }, size, layer), 'top-left')
  assert.equal(nearestPipCorner({ x: 500, y: 20 }, size, layer), 'top-right')
  assert.equal(nearestPipCorner({ x: 20, y: 400 }, size, layer), 'bottom-left')
  assert.equal(nearestPipCorner({ x: 350, y: 300 }, size, layer), 'bottom-right')
})

test('resize grows away from the anchored corner and clamps to the layer', () => {
  const aspect = 0.625
  // Anchored bottom-right: the handle is top-left, so dragging up-left grows it.
  assert.equal(interiorCorner('bottom-right'), 'top-left')
  assert.equal(resizedPipWidth('bottom-right', 280, { x: -100, y: 0 }, aspect), 380)
  assert.equal(resizedPipWidth('top-left', 280, { x: 100, y: 0 }, aspect), 380)
  assert.equal(resizedPipWidth('top-left', 280, { x: 0, y: 125 }, aspect), 480)
  const layer = { width: 400, height: 900 }
  assert.equal(clampPipWidth(5_000, layer, aspect), 400 - PIP_MARGIN_PX * 2)
  assert.equal(clampPipWidth(10, layer, aspect), PIP_MIN_WIDTH_PX)
  // A layer too small for the minimum still fits rather than overflowing.
  assert.equal(clampPipWidth(280, { width: 150, height: 900 }, aspect), 150 - PIP_MARGIN_PX * 2)
})

test('spring timing turns stiffness and damping into a settling CSS easing', () => {
  const lead = springTiming(320, 42)
  const follow = springTiming(150, 30)
  assert.ok(lead.durationMs > 200 && lead.durationMs < follow.durationMs, 'followers settle slower than the lead')
  const values = lead.easing.slice('linear('.length, -1).split(', ').map(Number)
  assert.equal(values[0], 0)
  assert.equal(values.at(-1), 1)
  // Codex's springs are overdamped: no overshoot, never moving backwards.
  for (let i = 1; i < values.length; i += 1) assert.ok(values[i] >= values[i - 1] && values[i] <= 1)
})

test('visibility watcher reports when a previewed tab comes on or leaves the screen', () => {
  const onScreen = new Map<number, boolean | null>([[11, false], [12, false]])
  const sent: BrowserHarnessPreviewVisibility[] = []
  let tick: (() => void) | null = null
  let cleared = false
  const watcher = new PreviewVisibilityWatcher({
    isVisible: (id) => onScreen.get(id) ?? null,
    send: (_lease, event) => sent.push(event),
    setInterval: (callback) => { tick = callback; return 1 },
    clearInterval: () => { cleared = true },
  })
  watcher.noteFrame(lease, frame({ targetWebContentsId: 11, targetVisible: false }))
  watcher.noteFrame(lease, frame({ targetWebContentsId: 12, targetVisible: false }))
  tick!()
  assert.equal(sent.length, 0, 'nothing changed')
  onScreen.set(11, true)
  tick!()
  assert.deepEqual(sent.map((event) => [event.targetWebContentsId, event.targetVisible]), [[11, true]])
  onScreen.set(11, false)
  onScreen.set(12, null) // tab closed: stop watching and retire its cached tile
  tick!()
  assert.deepEqual(sent.map((event) => [event.targetWebContentsId, event.targetVisible]), [[11, true], [11, false], [12, true]])
  assert.equal(sent.at(-1)?.targetClosed, true)
  tick!()
  assert.equal(sent.length, 3, 'retirement is sent only once')
  watcher.end(lease)
  assert.equal(watcher.watchedTurnCount, 0)
  assert.equal(cleared, true, 'polling stops once no turn is watched')
})

test('trusted closed-target updates preserve other tiles and fence late frames and other turns', () => {
  const store = new AgentBrowserPreviewStore()
  const first = frame({ targetWebContentsId: 11, sequence: 1 })
  const second = frame({ targetWebContentsId: 12, sequence: 2 })
  store.pushFrame(first); store.pushFrame(second)
  const closed: BrowserHarnessPreviewVisibility = { ...second, targetVisible: true, targetClosed: true }
  store.setTargetVisible({ ...closed, turnId: 'foreign' })
  store.setTargetVisible({ ...closed, requestId: 'foreign' })
  store.setTargetVisible({ ...closed, conversationId: 'foreign' })
  assert.equal(store.get(first.conversationId)?.tiles.length, 2)
  store.setTargetVisible(closed)
  assert.deepEqual(store.get(first.conversationId)?.tiles.map(tile => tile.targetWebContentsId), [11])
  assert.equal(store.get(first.conversationId)?.frame.targetWebContentsId, 11)
  store.pushFrame({ ...second, sequence: 99 })
  assert.equal(store.showsTarget(first.conversationId, 12), false, 'queued frame cannot restore retired tile')
  store.setTargetVisible({ ...closed, targetWebContentsId: 11 })
  assert.equal(store.get(first.conversationId), null)
  store.pushFrame({ ...first, sequence: 100 })
  assert.equal(store.get(first.conversationId), null, 'all-closed stacks retain their turn fence')
  store.endTurn({ ...first })
  store.pushFrame({ ...second, turnId: 'next', requestId: 'next', sequence: 1 })
  assert.equal(store.showsTarget(first.conversationId, 12), true, 'a new turn has independent target scope')
  store.reset()
})

test('a visibility read failure does not retire or deauthorize a live target', () => {
  let fail = true
  const sent: BrowserHarnessPreviewVisibility[] = []
  const watcher = new PreviewVisibilityWatcher({ isVisible: () => { if (fail) throw Error('temporary'); return true },
    send: (_lease, event) => sent.push(event), setInterval: () => 1, clearInterval: () => {} })
  watcher.noteFrame(lease, frame({ targetWebContentsId: 11, targetVisible: false }))
  watcher.poll()
  assert.equal(watcher.ownsTargets({ ...frame(), targets: [11] }), true)
  assert.equal(sent.length, 0)
  fail = false; watcher.poll()
  assert.equal(sent.length, 1)
  assert.equal(sent[0]?.targetVisible, true); assert.equal(sent[0]?.targetClosed, undefined)
  watcher.end(lease)
})

test('store applies visibility updates to the matching tile of the current turn only', () => {
  const store = new AgentBrowserPreviewStore(1_000)
  store.pushFrame(frame({ sequence: 1, targetWebContentsId: 11 }))
  store.pushFrame(frame({ sequence: 2, targetWebContentsId: 12 }))
  const update = (overrides: Partial<BrowserHarnessPreviewVisibility>) => store.setTargetVisible({
    conversationId: 'conversation-1', requestId: 'request-1', turnId: 'turn-1', targetWebContentsId: 11, targetVisible: true, ...overrides,
  })
  update({ turnId: 'old-turn' })
  assert.equal(store.get('conversation-1')?.tiles[0]?.targetVisible, false, 'other turns are ignored')
  update({})
  assert.deepEqual(store.get('conversation-1')?.tiles.map((tile) => tile.targetVisible), [true, false])
  store.reset()
})

test('a drag that pauses before release does not flick', () => {
  const moving = [{ x: 0, y: 0, t: 0 }, { x: 60, y: 0, t: 30 }, { x: 120, y: 0, t: 60 }]
  assert.ok(releaseVelocity([...moving, { x: 120, y: 0, t: 70 }]).x > 1, 'released while moving')
  assert.deepEqual(releaseVelocity([...moving, { x: 120, y: 0, t: 400 }]), { x: 0, y: 0 }, 'released after a pause')
})

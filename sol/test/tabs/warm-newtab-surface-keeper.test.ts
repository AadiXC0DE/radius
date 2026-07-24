import assert from 'node:assert/strict'
import test from 'node:test'

import {
  WarmNewtabSurfaceKeeper,
  type WarmNewtabSurfaceHandle,
} from '../../src/renderer/features/tabs/runtime/warm-newtab-surface.ts'
import {
  WARM_NEWTAB_PAGE_ADOPT_ACK_CHANNEL,
  WARM_NEWTAB_PAGE_ADOPT_CHANNEL,
  WARM_NEWTAB_PAGE_ADOPT_COMMIT_CHANNEL,
} from '../../src/shared/tabs/warm-newtab-surface.ts'

type Listener = (payload: unknown) => void
const PRESENTATION_GENERATION = 'presentation:test'

class FakeSurfaceHandle implements WarmNewtabSurfaceHandle {
  readonly id: number
  isDestroyed = false
  readonly url = 'chrome-extension://ipfpagldkkhnhogkiickbhfhealnoimd/pages/chat/index.html'
  readonly posted: Array<{ channel: string; payload: unknown }> = []
  private readonly listeners = new Map<string, Set<Listener>>()
  private readonly domListeners = new Map<string, Set<() => void>>()
  /** When set, an incoming 'newtab:adopt' post is immediately acked. */
  autoAckAdopt = false

  constructor(id: number) {
    this.id = id
  }

  destroy(): void {
    this.isDestroyed = true
  }

  addEventListener(type: string, listener: () => void): void {
    let bucket = this.domListeners.get(type)
    if (!bucket) {
      bucket = new Set()
      this.domListeners.set(type, bucket)
    }
    bucket.add(listener)
  }

  removeEventListener(type: string, listener: () => void): void {
    this.domListeners.get(type)?.delete(listener)
  }

  crashRenderer(): void {
    this.isDestroyed = true
    for (const listener of [...(this.domListeners.get('render-process-gone') ?? [])]) {
      listener()
    }
  }

  emit(channel: string, payload: unknown): void {
    for (const listener of this.listeners.get(channel) ?? []) {
      listener(payload)
    }
  }

  readonly internalPages = {
    onMessage: (channel: string, listener: Listener): (() => void) => {
      let listeners = this.listeners.get(channel)
      if (!listeners) {
        listeners = new Set()
        this.listeners.set(channel, listeners)
      }
      listeners.add(listener)
      return () => {
        listeners?.delete(listener)
      }
    },
    postMessage: (channel: string, payload?: unknown): void => {
      this.posted.push({ channel, payload })
      if (channel === WARM_NEWTAB_PAGE_ADOPT_CHANNEL && this.autoAckAdopt) {
        const adoptId = (payload as { adoptId?: string })?.adoptId
        this.emit(WARM_NEWTAB_PAGE_ADOPT_ACK_CHANNEL, { adoptId })
      }
    },
  }
}

interface Harness {
  keeper: WarmNewtabSurfaceKeeper<FakeSurfaceHandle>
  handles: FakeSurfaceHandle[]
  adopted: FakeSurfaceHandle[]
  availability: boolean[]
  hostBridgeInstalls: FakeSurfaceHandle[]
  hostBridgeCleanups: FakeSurfaceHandle[]
  pendingIdle: Array<() => void>
  runIdle: () => void
  adoptSurfaceError?: Error
}

function createHarness(options: { ackTimeoutMs?: number; adoptSurfaceError?: Error } = {}): Harness {
  const harness: Partial<Harness> & {
    handles: FakeSurfaceHandle[]
    adopted: FakeSurfaceHandle[]
    availability: boolean[]
    hostBridgeInstalls: FakeSurfaceHandle[]
    hostBridgeCleanups: FakeSurfaceHandle[]
    pendingIdle: Array<() => void>
  } = {
    handles: [],
    adopted: [],
    availability: [],
    hostBridgeInstalls: [],
    hostBridgeCleanups: [],
    pendingIdle: [],
  }
  const keeper = new WarmNewtabSurfaceKeeper<FakeSurfaceHandle>({
    createSurface: () => {
      const handle = new FakeSurfaceHandle(100 + harness.handles.length)
      harness.handles.push(handle)
      return handle
    },
    adoptSurface: (handle) => {
      if (options.adoptSurfaceError) throw options.adoptSurfaceError
      harness.adopted.push(handle)
    },
    installHostBridge: (handle) => {
      harness.hostBridgeInstalls.push(handle)
      return () => {
        harness.hostBridgeCleanups.push(handle)
      }
    },
    presentationGeneration: PRESENTATION_GENERATION,
    onAvailabilityChanged: (ready) => {
      harness.availability.push(ready)
    },
    scheduleIdle: (callback) => {
      harness.pendingIdle.push(callback)
      return () => {
        harness.pendingIdle = harness.pendingIdle.filter((pending) => pending !== callback)
      }
    },
    ackTimeoutMs: options.ackTimeoutMs ?? 25,
    log: { info: () => {}, warn: () => {} },
  })
  harness.keeper = keeper
  harness.runIdle = () => {
    const pending = harness.pendingIdle.splice(0)
    for (const callback of pending) callback()
  }
  return harness as Harness
}

function hydrate(handle: FakeSurfaceHandle): void {
  handle.emit('chat:command', {
    type: 'ready',
    chatId: null,
    presentationGeneration: PRESENTATION_GENERATION,
  })
}

test('spawns off the interaction path and reports availability only after page hydration', () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  // Creation is idle-deferred: nothing happens synchronously.
  assert.equal(harness.handles.length, 0)
  harness.runIdle()
  assert.equal(harness.handles.length, 1)
  assert.deepEqual(harness.hostBridgeInstalls, [harness.handles[0]])
  // Not hydrated yet: not ready, no availability report.
  assert.equal(harness.keeper.isReady(), false)
  assert.deepEqual(harness.availability, [])

  hydrate(harness.handles[0])
  assert.equal(harness.keeper.isReady(), true)
  assert.deepEqual(harness.availability, [true])
})

test('does not expose a hydrated surface carrying a stale presentation generation', () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]

  surface.emit('chat:command', {
    type: 'ready',
    chatId: null,
    presentationGeneration: 'presentation:stale',
  })

  assert.equal(harness.keeper.isReady(), false)
  assert.deepEqual(harness.availability, [])

  hydrate(surface)
  assert.equal(harness.keeper.isReady(), true)
  assert.deepEqual(harness.availability, [true])
})

test('singleton: a second ensureWarmSurface never creates a second surface', () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  assert.equal(harness.handles.length, 1)
})

test('adopt fast-fails to the cold path when no hydrated surface exists', async () => {
  const harness = createHarness()
  assert.equal(await harness.keeper.adopt(), false)

  // Surface exists but the page has not hydrated: still the cold path.
  harness.runIdle()
  assert.equal(harness.handles.length, 1)
  assert.equal(await harness.keeper.adopt(), false)
  assert.equal(harness.adopted.length, 0)
})

test('adopt handshake: reset request -> ack -> promote -> commit, then idle refill', async () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)
  assert.deepEqual(harness.availability, [true])

  surface.autoAckAdopt = true
  const adopted = await harness.keeper.adopt()
  assert.equal(adopted, true)
  assert.deepEqual(harness.adopted, [surface])
  // Handshake wire order: adopt -> (ack) -> commit with the tab identity.
  const channels = surface.posted.map((entry) => entry.channel)
  assert.deepEqual(channels, [WARM_NEWTAB_PAGE_ADOPT_CHANNEL, WARM_NEWTAB_PAGE_ADOPT_COMMIT_CHANNEL])
  const commit = surface.posted[1].payload as { adoptId: string; browserTabId: number }
  assert.equal(commit.browserTabId, surface.id)
  assert.equal(typeof commit.adoptId, 'string')
  // The keeper's boot-time host bridge was dropped before presenting (the
  // tab-manager attach installs the tab-lifetime bridge).
  assert.deepEqual(harness.hostBridgeCleanups, [surface])
  // The adopted surface is consumed (never reused) and availability dropped.
  assert.equal(harness.keeper.isReady(), false)
  assert.deepEqual(harness.availability, [true, false])
  // Refill is queued off the interaction path.
  assert.equal(harness.pendingIdle.length, 1)
  harness.runIdle()
  assert.equal(harness.handles.length, 2)
  hydrate(harness.handles[1])
  assert.deepEqual(harness.availability, [true, false, true])
})

test('reservation is acknowledged synchronously before the page handshake settles', async () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)

  let reserved = false
  const adoption = harness.keeper.adopt({
    onReserved: () => {
      reserved = true
    },
  })
  assert.equal(reserved, true)
  assert.equal(harness.adopted.length, 0)

  const adoptId = (surface.posted[0]?.payload as { adoptId?: string })?.adoptId
  surface.emit(WARM_NEWTAB_PAGE_ADOPT_ACK_CHANNEL, { adoptId })
  assert.equal(await adoption, true)
  assert.deepEqual(harness.adopted, [surface])
})

test('replacement prewarm waits until the owning native burst settles', async () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)
  surface.autoAckAdopt = true

  harness.keeper.holdRefill('burst:1')
  assert.equal(await harness.keeper.adopt(), true)
  assert.equal(harness.pendingIdle.length, 0)

  harness.keeper.releaseRefill('burst:1')
  assert.equal(harness.pendingIdle.length, 1)
  // A new burst cancels a queued refill before it can enter surface creation.
  harness.keeper.holdRefill('burst:2')
  assert.equal(harness.pendingIdle.length, 0)
  harness.keeper.releaseRefill('burst:2')
  assert.equal(harness.pendingIdle.length, 1)
  harness.runIdle()
  assert.equal(harness.handles.length, 2)
  harness.handles[1].autoAckAdopt = true
  hydrate(harness.handles[1])
  assert.equal(await harness.keeper.adopt(), true)
  assert.deepEqual(harness.adopted, [surface, harness.handles[1]])
})

test('ack timeout falls back to the cold path and destroys the stale surface', async () => {
  const harness = createHarness({ ackTimeoutMs: 10 })
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)

  const adopted = await harness.keeper.adopt()
  assert.equal(adopted, false)
  assert.equal(harness.adopted.length, 0)
  assert.equal(surface.isDestroyed, true)
  // A replacement is queued off the interaction path.
  assert.equal(harness.pendingIdle.length, 1)
})

test('promote failure resolves false and destroys the surface', async () => {
  const harness = createHarness({ adoptSurfaceError: new Error('promote failed') })
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)
  surface.autoAckAdopt = true

  const adopted = await harness.keeper.adopt()
  assert.equal(adopted, false)
  assert.equal(surface.isDestroyed, true)
})

test('a burst second press can never race the consumed singleton', async () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)
  surface.autoAckAdopt = true

  const [first, second] = await Promise.all([harness.keeper.adopt(), harness.keeper.adopt()])
  assert.equal(first, true)
  assert.equal(second, false)
  assert.equal(harness.adopted.length, 1)
})

test('a crashed hidden renderer drops readiness immediately and refills off-path', async () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)
  assert.deepEqual(harness.availability, [true])

  surface.crashRenderer()
  assert.deepEqual(harness.availability, [true, false])
  assert.equal(harness.keeper.isReady(), false)
  // A stale press that raced the crash still resolves to the cold path.
  assert.equal(await harness.keeper.adopt(), false)
  // A replacement is queued off the interaction path.
  assert.ok(harness.pendingIdle.length >= 1)
  harness.runIdle()
  assert.equal(harness.handles.length, 2)
})

test('dispose destroys the warm surface and reports unavailability', () => {
  const harness = createHarness()
  harness.keeper.ensureWarmSurface()
  harness.runIdle()
  const surface = harness.handles[0]
  hydrate(surface)
  assert.deepEqual(harness.availability, [true])

  harness.keeper.dispose()
  assert.equal(surface.isDestroyed, true)
  assert.deepEqual(harness.availability, [true, false])
  // Disposed keepers never respawn.
  harness.keeper.ensureWarmSurface()
  assert.equal(harness.pendingIdle.length, 0)
})

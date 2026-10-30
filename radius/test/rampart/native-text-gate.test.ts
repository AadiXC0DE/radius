import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import type { WebContents, WebFrameMain } from 'electron'
import { NativeTextPaintGateService, type TextPaintBatch } from '../../src/main/features/rampart/native-text-gate'

// Include the scheduled reply flush after the classifier's promise callbacks.
async function flushWork() { await setImmediate(); await setImmediate() }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
class Frame {
  textPaintGateVersion = 2
  processId = 1
  routingId = 1
  detached = false
  destroyed = false
  isDestroyed() { return this.destroyed }
  enabled = false
  requests: TextPaintBatch[] = []
  replies: { token: string; results: unknown[] }[] = []
  waiting?: ReturnType<typeof deferred<TextPaintBatch>>
  async setTextPaintGateEnabled(enabled: boolean) {
    this.enabled = enabled
    // Native disable settles a current waiter; it does not enqueue a disabled
    // reply for a reader started by a later enable operation.
    if (!enabled && this.waiting) this.push({ enabled: false, documentId: '', requests: [] })
    return true
  }
  nextTextPaintBatch() {
    if (this.requests.length) return Promise.resolve(this.requests.shift()!)
    this.waiting?.resolve({ enabled: false, documentId: '', requests: [] })
    this.waiting = deferred<TextPaintBatch>()
    return this.waiting.promise
  }
  async resolveTextPaintBatch(token: string, results: unknown[]) { this.replies.push({ token, results }); return true }
  push(batch: TextPaintBatch) {
    if (this.waiting) { this.waiting.resolve(batch); this.waiting = undefined }
    else this.requests.push(batch)
  }
}
const batch = (text = 'Owned text', documentId = 'document-1'): TextPaintBatch =>
  ({ enabled: true, documentId, requests: [{ id: '9007199254740993', text }] })
function fixture(classify: (texts: string[]) => Promise<{ spans: { start: number; end: number }[] }[]>) {
  const frame = new Frame()
  const frames = [frame]
  const contents = Object.assign(new EventEmitter(), {
    id: 1, isDestroyed: () => false,
    mainFrame: Object.assign(frame, { framesInSubtree: frames }),
    async setTextPaintGateEnabled(enabled: boolean) { await Promise.all(frames.map(frame => frame.setTextPaintGateEnabled(enabled))) },
  }) as unknown as WebContents
  let stops = 0
  const service = new NativeTextPaintGateService({ classify, stop: () => { stops++ } })
  return { contents, frame, frames, service, stops: () => stops }
}

test('native IDs and exact document tokens survive classification; no polling when idle', async context => {
  const f = fixture(async () => [{ spans: [{ start: 0, end: 5 }] }])
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push(batch())
  await flushWork()
  assert.deepEqual(f.frame.replies, [{ token: 'document-1', results: [{ id: '9007199254740993', spans: [{ start: 0, end: 5 }] }] }])
  assert.equal(f.service.metrics(f.contents)?.requests, 1)
  assert.equal(f.service.metrics(f.contents)?.sensitiveSpans, 1)
  assert(f.frame.waiting)
  assert(!JSON.stringify(f.service.metrics(f.contents)).includes('Owned text'))
})

test('surviving frames keep their model consumer after a partial enable failure', async context => {
  const f = fixture(async () => [{ spans: [] }])
  context.after(() => f.service.stop())
  f.contents.setTextPaintGateEnabled = async enabled => {
    await f.frame.setTextPaintGateEnabled(enabled)
    if (enabled) throw Error('A child renderer disconnected')
  }
  await assert.rejects(f.service.enable(f.contents), /could not acknowledge every frame/)
  f.frame.push(batch('Surviving public text'))
  await flushWork()
  assert.deepEqual(f.frame.replies, [{ token: 'document-1', results: [{ id: '9007199254740993', spans: [] }] }])
  assert.equal(f.frame.enabled, true)
  assert.equal(f.service.metrics(f.contents)?.requests, 1)
})

test('navigation discards in-flight verdicts and restarts the frame reader', async context => {
  const pending = deferred<{ spans: never[] }[]>()
  let calls = 0
  const f = fixture(async () => ++calls === 1 ? pending.promise : [{ spans: [] }])
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push(batch())
  await flushWork()
  f.contents.emit('did-frame-navigate', {}, 'http://owned.test/new', 200, 'OK', true, 1, 1)
  await flushWork()
  f.frame.push(batch('Replacement text', 'document-2'))
  pending.resolve([{ spans: [] }])
  await flushWork()
  assert.deepEqual(f.frame.replies.map(reply => reply.token), ['document-2'])
  assert.equal(f.service.metrics(f.contents)?.staleBatches, 1)
})

test('cross-frame classification is serialized and newly created frames are consumed', async context => {
  const first = deferred<{ spans: never[] }[]>()
  let active = 0, maximum = 0, calls = 0
  const f = fixture(async () => {
    active++; maximum = Math.max(maximum, active)
    const result = ++calls === 1 ? await first.promise : [{ spans: [] }]
    active--; return result
  })
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push(batch())
  await flushWork()
  const child = new Frame(); child.routingId = 2; f.frames.push(child)
  f.contents.emit('frame-created', {}, { frame: child as unknown as WebFrameMain })
  child.push(batch('Child text', 'child'))
  await flushWork()
  assert.equal(calls, 1)
  first.resolve([{ spans: [] }])
  await flushWork()
  assert.equal(calls, 2); assert.equal(maximum, 1); assert.equal(child.replies.length, 1)
})

test('an initial frame without a renderer starts consuming after navigation', async context => {
  const f = fixture(async () => [{ spans: [] }])
  context.after(() => f.service.stop())
  let live = false
  const setEnabled = f.frame.setTextPaintGateEnabled.bind(f.frame)
  f.frame.setTextPaintGateEnabled = async enabled => live ? setEnabled(enabled) : false
  await f.service.enable(f.contents)
  await flushWork()
  assert.equal(f.service.metrics(f.contents)?.state, 'active')
  assert.equal(f.service.metrics(f.contents)?.failures, 0)
  assert.equal(f.frame.waiting, undefined)
  live = true
  f.contents.emit('did-frame-navigate', {}, 'http://owned.test/first', 200, 'OK', true, 1, 1)
  f.frame.push(batch())
  await flushWork()
  assert.equal(f.frame.replies.length, 1)
})

test('a renderer swap disconnect before navigation does not fail the replacement frame', async context => {
  const f = fixture(async () => [{ spans: [] }])
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  await flushWork()
  f.frame.routingId = 2
  f.frame.waiting!.reject(Error('Text paint frame disconnected'))
  f.frame.waiting = undefined
  await flushWork()
  assert.equal(f.service.metrics(f.contents)?.failures, 0)
  assert.equal(f.service.metrics(f.contents)?.state, 'active')
  f.contents.emit('did-frame-navigate', {}, 'http://replacement.test/', 200, 'OK', true, 1, 2)
  f.frame.push(batch('New renderer text', 'replacement'))
  await flushWork()
  assert.deepEqual(f.frame.replies.map(reply => reply.token), ['replacement'])
})

test('removing a child frame with a pending reader does not fail the live page', async context => {
  const f = fixture(async () => [{ spans: [] }])
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  const child = new Frame(); child.routingId = 2; f.frames.push(child)
  f.contents.emit('frame-created', {}, { frame: child })
  await flushWork()
  child.destroyed = true
  child.waiting!.reject(Error('Text paint frame disconnected'))
  await flushWork()
  f.frame.push(batch())
  await flushWork()
  assert.equal(f.frame.replies.length, 1)
  assert.equal(f.service.metrics(f.contents)?.failures, 0)
})

test('a frame disconnect arriving just before its deletion does not fail the live page', async context => {
  const f = fixture(async () => [{ spans: [] }])
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  const child = new Frame(); child.routingId = 2; f.frames.push(child)
  f.contents.emit('frame-created', {}, { frame: child })
  await flushWork()
  // Reproduce the ordering observed on YouTube: the promise rejects while the
  // wrapper is still live; the browser processes frame deletion next turn.
  const deletion = delay(0).then(() => { child.destroyed = true; child.detached = true })
  child.waiting!.reject(Error('Text paint frame disconnected'))
  await deletion; await delay(0); await flushWork()
  f.frame.push(batch())
  await flushWork()
  assert.equal(f.frame.replies.length, 1)
  assert.equal(f.service.metrics(f.contents)?.failures, 0)
  assert.equal(f.service.metrics(f.contents)?.state, 'active')
})

test('a disconnected frame that remains live still reports a failure', async context => {
  const f = fixture(async () => [{ spans: [] }])
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  await flushWork()
  f.frame.waiting!.reject(Error('Text paint frame disconnected'))
  await delay(0); await delay(0); await flushWork()
  assert.equal(f.service.metrics(f.contents)?.failures, 1)
  assert.equal(f.service.metrics(f.contents)?.state, 'unavailable')
  assert.equal(f.frame.enabled, true)
  assert.equal(f.frame.replies.length, 0)
})

for (const kind of ['failure', 'malformed'] as const) {
  test(`${kind} model results never approve text or disable withholding`, async context => {
    const f = fixture(async () => {
      if (kind === 'failure') throw Error('Synthetic worker failure')
      return [{ spans: [{ start: 0, end: 999 }] }]
    })
    context.after(() => f.service.stop())
    await f.service.enable(f.contents)
    f.frame.push(batch())
    await flushWork()
    assert.deepEqual(f.frame.replies[0]?.results, [{ id: '9007199254740993', spans: [], unavailable: true }])
    assert.equal(f.frame.enabled, true)
    assert.equal(f.service.metrics(f.contents)?.state, 'unavailable')
    assert.equal(f.service.metrics(f.contents)?.failures, 1)
  })
}

test('disable cancels queued results and removes listeners before restoring paint', async () => {
  const pending = deferred<{ spans: never[] }[]>()
  const f = fixture(() => pending.promise)
  await f.service.enable(f.contents)
  f.frame.push(batch())
  await flushWork()
  await f.service.disable(f.contents)
  pending.resolve([{ spans: [] }])
  await flushWork()
  assert.equal(f.frame.enabled, false)
  assert.equal(f.frame.replies.length, 0)
  assert.equal(f.stops(), 1)
  assert.equal(f.contents.listenerCount('frame-created'), 0)
  assert.equal(f.contents.listenerCount('did-frame-navigate'), 0)
})

test('oversized renderer batches are rejected without reaching the model', async context => {
  let calls = 0
  const f = fixture(async () => { calls++; return [] })
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push(batch('a'.repeat(4609)))
  await flushWork()
  assert.equal(calls, 0); assert.equal(f.frame.replies.length, 0)
  assert.equal(f.service.metrics(f.contents)?.state, 'unavailable')
})

test('a frame destroyed before its creation event is delivered is ignored', async context => {
  const f = fixture(async () => [{ spans: [] }])
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  assert.doesNotThrow(() => f.contents.emit('frame-created', {}, { frame: null }))
  f.frame.push(batch())
  await flushWork()
  assert.equal(f.frame.replies.length, 1)
  assert.equal(f.service.metrics(f.contents)?.failures, 0)
})


test('early native results paint before the rest of a large batch finishes', async context => {
  const tail = deferred<{ spans: never[] }[]>()
  let calls = 0
  const f = fixture(async texts => ++calls === 1 ? texts.map(() => ({ spans: [] })) : tail.promise)
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push({ enabled: true, documentId: 'large', requests: Array.from({ length: 6 }, (_, i) => ({ id: String(i), text: 'Public '+i })) })
  await flushWork()
  assert.equal(f.frame.replies.length, 1)
  assert.equal(f.frame.replies[0].results.length, 4)
  tail.resolve([{ spans: [] }, { spans: [] }])
  await flushWork()
  assert.equal(f.service.metrics(f.contents)?.requests, 6)
})

test('transient model failure is retried without approving or abandoning the text', async context => {
  let calls = 0
  const f = fixture(async () => { if (++calls === 1) throw Error('Transient'); return [{ spans: [] }] })
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push(batch())
  await flushWork()
  assert.equal(calls, 2)
  assert.deepEqual(f.frame.replies[0].results, [{ id: '9007199254740993', spans: [] }])
  assert.equal(f.service.metrics(f.contents)?.retries, 1)
  assert.equal(f.service.metrics(f.contents)?.failures, 0)
})


test('older forks cannot interpret a failed scan as an empty approval', async () => {
  const f = fixture(async () => [{ spans: [] }])
  f.frame.textPaintGateVersion = 1
  await assert.rejects(f.service.enable(f.contents), /version 2/)
  assert.equal(f.frame.enabled, false)
})


test('a new frame is classified before a large frame finishes its batch', async context => {
  const first = deferred<{ spans: never[] }[]>()
  const order: string[] = []
  const f = fixture(async texts => {
    order.push(texts[0])
    return order.length === 1 ? first.promise : texts.map(() => ({ spans: [] }))
  })
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push({ enabled: true, documentId: 'large', requests: Array.from({ length: 12 }, (_, i) => ({ id: String(i), text: 'Parent ' + i })) })
  await flushWork()
  const child = new Frame(); child.routingId = 2; f.frames.push(child)
  f.contents.emit('frame-created', {}, { frame: child })
  child.push(batch('Child first text', 'child'))
  await flushWork()
  first.resolve(Array.from({ length: 4 }, () => ({ spans: [] })))
  await flushWork()
  assert.deepEqual(order, ['Parent 0', 'Child first text', 'Parent 4', 'Parent 8'])
  assert.equal(f.service.metrics(f.contents)?.batches, 2)
  assert.equal(f.service.metrics(f.contents)?.requests, 13)
})

test('renderer acknowledgements overlap classification but bound each frame to one native batch', { timeout: 1000 }, async context => {
  let calls = 0
  const f = fixture(async texts => { calls++; await setImmediate(); return texts.map(() => ({ spans: [] })) })
  context.after(() => f.service.stop())
  const acknowledgements: ReturnType<typeof deferred<boolean>>[] = []
  const submitted = deferred<void>()
  f.frame.resolveTextPaintBatch = async (token, results) => {
    f.frame.replies.push({ token, results })
    const reply = deferred<boolean>(); acknowledgements.push(reply)
    if (acknowledgements.length === 3) submitted.resolve()
    return reply.promise
  }
  await f.service.enable(f.contents)
  f.frame.push({ enabled: true, documentId: 'large', requests: Array.from({ length: 12 }, (_, i) => ({ id: String(i), text: 'Public ' + i })) })
  await submitted.promise
  assert.equal(calls, 3, 'The next slice need not wait for the previous renderer acknowledgement')
  assert.equal(f.frame.replies.length, 3)
  assert.equal(f.frame.waiting, undefined, 'Do not request another native batch while replies remain outstanding')
  assert.equal(f.service.metrics(f.contents)?.requests, 0, 'Only accepted replies count as completed')
  const child = new Frame(); child.routingId = 2; f.frames.push(child)
  const childSubmitted = deferred<void>()
  child.resolveTextPaintBatch = async (token, results) => {
    child.replies.push({ token, results }); childSubmitted.resolve(); return true
  }
  f.contents.emit('frame-created', {}, { frame: child })
  child.push(batch('Child text', 'child'))
  await childSubmitted.promise
  assert.equal(child.replies.length, 1, 'A stalled renderer does not block other frames')
  acknowledgements[2].resolve(true); acknowledgements[0].resolve(true)
  await flushWork()
  assert.equal(f.frame.waiting, undefined, 'Out-of-order acknowledgements cannot release the next batch early')
  acknowledgements[1].resolve(true)
  await flushWork()
  assert(f.frame.waiting)
  assert.equal(f.service.metrics(f.contents)?.requests, 13)
  assert.equal(f.service.metrics(f.contents)?.batches, 2)
})

test('ready slices coalesce into one bounded native reply with every request identity intact', async context => {
  let calls = 0
  const f = fixture(async texts => { calls++; return texts.map(() => ({ spans: [{ start: 0, end: 1 }] })) })
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push({ enabled: true, documentId: 'cached', requests: Array.from({ length: 24 }, (_, i) => ({ id: String(i), text: 'Public ' + i })) })
  await flushWork()
  assert.equal(calls, 6, 'Classification keeps its four-request scheduling slices')
  assert.equal(f.frame.replies.length, 1, 'Ready results need only one renderer acknowledgement')
  assert.deepEqual(f.frame.replies[0].results, Array.from({ length: 24 }, (_, i) => ({ id: String(i), spans: [{ start: 0, end: 1 }] })))
  assert.equal(f.service.metrics(f.contents)?.requests, 24)
})

test('coalescing never turns a failed slice into an empty approval', async context => {
  let calls = 0
  const f = fixture(async texts => {
    if (++calls <= 2) throw Error('Owned transient and retry failure')
    return texts.map(() => ({ spans: [] }))
  })
  context.after(() => f.service.stop())
  await f.service.enable(f.contents)
  f.frame.push({ enabled: true, documentId: 'mixed', requests: Array.from({ length: 6 }, (_, i) => ({ id: String(i), text: 'Public ' + i })) })
  await flushWork()
  assert.equal(f.frame.replies.length, 1)
  assert.deepEqual(f.frame.replies[0].results, Array.from({ length: 6 }, (_, i) => ({ id: String(i), spans: [], ...(i < 4 ? { unavailable: true } : {}) })))
  assert.equal(f.service.metrics(f.contents)?.requests, 2)
  assert.equal(f.service.metrics(f.contents)?.failures, 1)
  assert.equal(f.service.metrics(f.contents)?.state, 'unavailable')
})

test('disable cancels a scheduled coalesced reply before it reaches the renderer', async () => {
  let calls = 0
  const f = fixture(async texts => {
    if (++calls === 2) await f.service.disable(f.contents)
    return texts.map(() => ({ spans: [] }))
  })
  await f.service.enable(f.contents)
  f.frame.push({ enabled: true, documentId: 'cancel', requests: Array.from({ length: 6 }, (_, i) => ({ id: String(i), text: 'Public ' + i })) })
  await flushWork()
  assert.equal(f.frame.replies.length, 0)
  assert.equal(f.frame.enabled, false)
  assert.equal(f.stops(), 1)
})

test('a late acknowledgement cannot count an old document as the replacement reader', async context => {
  const ack = deferred<boolean>()
  const f = fixture(async texts => texts.map(() => ({ spans: [] })))
  context.after(() => f.service.stop())
  const original = f.frame.resolveTextPaintBatch.bind(f.frame)
  f.frame.resolveTextPaintBatch = async (token, results) => {
    await original(token, results)
    return token === 'document-1' ? ack.promise : true
  }
  await f.service.enable(f.contents); f.frame.push(batch()); await flushWork()
  f.contents.emit('did-frame-navigate', {}, 'http://owned.test/new', 200, 'OK', true, 1, 1)
  f.frame.push(batch('New text', 'document-2')); await flushWork()
  ack.resolve(true); await flushWork()
  assert.equal(f.service.metrics(f.contents)?.requests, 1)
  assert.equal(f.service.metrics(f.contents)?.staleBatches, 1)
  assert(f.frame.waiting, 'The replacement reader remains active after the old delivery settles')
})

test('a rejected native acknowledgement is contained and keeps withholding enabled', async context => {
  const f = fixture(async texts => texts.map(() => ({ spans: [] })))
  context.after(() => f.service.stop())
  f.frame.resolveTextPaintBatch = async () => { throw Error('Synthetic disconnected reply') }
  await f.service.enable(f.contents); f.frame.push(batch()); await flushWork()
  assert.equal(f.service.metrics(f.contents)?.requests, 0)
  assert.equal(f.service.metrics(f.contents)?.failures, 1)
  assert.equal(f.service.metrics(f.contents)?.state, 'unavailable')
  assert(f.frame.enabled)
})

test('unacknowledged batches retain the cross-frame capacity limit and cancellation frees it', async context => {
  let calls = 0
  const f = fixture(async texts => { calls++; return texts.map(() => ({ spans: [] })) })
  context.after(() => f.service.stop())
  const acknowledgements: ReturnType<typeof deferred<boolean>>[] = []
  const hold = (frame: Frame) => {
    frame.resolveTextPaintBatch = async () => {
      const ack = deferred<boolean>(); acknowledgements.push(ack); return ack.promise
    }
  }
  hold(f.frame)
  await f.service.enable(f.contents); f.frame.push(batch())
  for (let i = 0; i < 64; i++) {
    const frame = new Frame(); frame.routingId = i + 2; hold(frame); f.frames.push(frame)
    f.contents.emit('frame-created', {}, { frame }); frame.push(batch('Child ' + i, 'child-' + i))
    await flushWork()
  }
  assert.equal(calls, 64, 'Empty classifier queue does not bypass the 64-batch retention limit')
  assert.equal(f.service.metrics(f.contents)?.failures, 1)
  await f.service.disable(f.contents)
  f.frames.splice(1)
  f.frame.resolveTextPaintBatch = async () => true
  await f.service.enable(f.contents); f.frame.push(batch('Fresh text', 'fresh')); await flushWork()
  assert.equal(f.service.metrics(f.contents)?.requests, 1, 'Cancellation releases capacity without waiting for old native callbacks')
  for (const ack of acknowledgements) ack.resolve(true)
  await flushWork()
  assert.equal(f.service.metrics(f.contents)?.requests, 1)
  assert.equal(f.service.metrics(f.contents)?.failures, 0)
})

import assert from 'node:assert/strict'
import test from 'node:test'
import { LatestPresentation } from '../../src/shared/native-shell/latest-presentation'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}
const flush = async () => { await new Promise<void>(resolve => setImmediate(resolve)) }

test('keeps outgoing presentation until all new documents are prepared', async () => {
  const a = deferred(), b = deferred(), painted: number[] = []
  const queue = new LatestPresentation<number>(() => [a.promise, b.promise], state => { painted.push(state); return true })
  assert.equal(queue.submit(1), true)
  a.resolve(); await flush(); assert.deepEqual(painted, [])
  b.resolve(); await flush(); assert.deepEqual(painted, [1])
})

test('rapid split and newer metadata present only the latest state', async () => {
  const ready = deferred(), painted: number[] = []
  const queue = new LatestPresentation<number>(() => [ready.promise], state => { painted.push(state); return true })
  queue.submit(1); queue.submit(2); queue.submit(3)
  ready.resolve(); await flush(); assert.deepEqual(painted, [3])
})

test('navigation or close supersedes pending creation without waiting', async () => {
  const ready = deferred(), painted: number[] = []
  const queue = new LatestPresentation<number>(state => state === 1 ? [ready.promise] : [], state => { painted.push(state); return true })
  queue.submit(1); queue.submit(2)
  assert.deepEqual(painted, [2])
  ready.resolve(); await flush(); assert.deepEqual(painted, [2])
})

test('teardown prevents late completion and rejects new updates', async () => {
  const ready = deferred(), painted: number[] = []
  const queue = new LatestPresentation<number>(() => [ready.promise], state => { painted.push(state); return true })
  queue.submit(1); queue.dispose(); ready.resolve(); await flush()
  assert.equal(queue.submit(2), false); assert.deepEqual(painted, [])
})

test('failed preparation releases to the normal loading presentation', async () => {
  const painted: number[] = []
  const queue = new LatestPresentation<number>(() => [Promise.reject(new Error('closed'))], state => { painted.push(state); return true })
  queue.submit(1); await flush(); assert.deepEqual(painted, [1])
})

test('deferred presentation rejection or exception is observable', async () => {
  for (const throws of [false, true]) {
    const results: string[] = []
    const queue = new LatestPresentation<number>(() => [Promise.resolve()], () => {
      if (throws) throw new Error('native update failed')
      return false
    }, result => { results.push(result) })
    queue.submit(1); await flush()
    assert.deepEqual(results, [throws ? 'error' : 'rejected'])
  }
})

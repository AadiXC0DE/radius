import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'

const require = createRequire(import.meta.url)
const { buildSync } = require(require.resolve('esbuild', { paths: [require.resolve('tsx')] }))
const source = buildSync({
  entryPoints: [new URL('../../src/main/features/rampart/model-service.ts', import.meta.url).pathname],
  bundle: true, platform: 'node', format: 'cjs', external: ['electron'], write: false,
}).outputFiles[0].text

function fixture() {
  class Worker extends EventEmitter {
    messages: { id: number; texts: string[] }[] = []
    killed = false
    postMessage(message: { id: number; texts: string[] }) { this.messages.push(message) }
    kill() { this.killed = true }
    reply(index = 0, results: unknown = this.messages[index].texts.map(() => ({ spans: [] }))) { this.emit('message', { id: this.messages[index].id, ok: true, results }) }
  }
  const workers: Worker[] = [], module = { exports: {} as { RampartModelService: new (options: object) => {
    classify(texts: string[]): Promise<{ spans: unknown[] }[]>; stop(): void
  } } }
  runInNewContext(source, {
    module, exports: module.exports, __dirname: '/', process, setTimeout, clearTimeout,
    require: (name: string) => name === 'electron' ? {
      app: {}, utilityProcess: { fork() { const worker = new Worker(); workers.push(worker); return worker } },
    } : require(name),
  })
  const service = new module.exports.RampartModelService({ workerPath: '/fixture-worker.cjs', modelDirectory: '/fixture-model' })
  return { service, workers }
}

test('cold classification can exceed 15 seconds; a warm worker retains its shorter deadline', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const { service, workers } = fixture()
  context.after(() => service.stop())
  const cold = service.classify(['Owned public fixture'])
  context.mock.timers.tick(16000)
  assert.equal(workers[0].killed, false)
  workers[0].reply()
  assert.deepEqual(JSON.parse(JSON.stringify(await cold)), [{ spans: [] }])
  const warm = assert.rejects(service.classify(['A new public fixture']), /Model unavailable/)
  context.mock.timers.tick(15000)
  await warm
  assert.equal(workers[0].killed, true)
})

test('hung startup rejects all pending work, ignores late replies, and gives a replacement a fresh startup budget', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const { service, workers } = fixture()
  context.after(() => service.stop())
  const first = assert.rejects(service.classify(['First owned fixture']), /Model unavailable/)
  const second = assert.rejects(service.classify(['Second owned fixture']), /Model unavailable/)
  context.mock.timers.tick(59999)
  assert.equal(workers[0].killed, false)
  context.mock.timers.tick(1)
  await Promise.all([first, second])
  assert.equal(workers[0].killed, true)
  const replacement = service.classify(['Replacement owned fixture'])
  workers[0].reply()
  context.mock.timers.tick(16000)
  assert.equal(workers[1].killed, false)
  workers[1].reply()
  assert.deepEqual(JSON.parse(JSON.stringify(await replacement)), [{ spans: [] }])
})


test('identical full text is reused across calls and duplicates in a request are inferred once', async context => {
  const { service, workers } = fixture()
  context.after(() => service.stop())
  const first = service.classify(['Owned text', 'Owned text'])
  assert.deepEqual(Array.from(workers[0].messages[0].texts), ['Owned text'])
  workers[0].reply(0, [{ spans: [{ start: 0, end: 5 }] }])
  const result = await first
  result[0].spans.length = 0
  assert.equal(result[1].spans.length, 1)
  const cached = await service.classify(['Owned text'])
  assert.equal(cached[0].spans.length, 1)
  assert.equal(workers[0].messages.length, 1)
  const changed = service.classify(['Owned text!'])
  assert.equal(workers[0].messages.length, 2)
  workers[0].reply(1)
  await changed
})

test('mixed cached and new results preserve request order and isolate caller mutation', async context => {
  const { service, workers } = fixture()
  context.after(() => service.stop())
  const initial = service.classify(['Original'])
  workers[0].reply(); await initial
  const mixed = service.classify(['New text', 'Original', 'New text'])
  assert.deepEqual(Array.from(workers[0].messages[1].texts), ['New text'])
  workers[0].reply(1, [{ spans: [{ start: 0, end: 3 }] }])
  assert.deepEqual(JSON.parse(JSON.stringify(await mixed)), [
    { spans: [{ start: 0, end: 3 }] }, { spans: [] }, { spans: [{ start: 0, end: 3 }] },
  ])
})

test('malformed and partial replies never cache any approval', async context => {
  const { service, workers } = fixture()
  context.after(() => service.stop())
  for (const invalid of [[{ spans: [] }], [{ spans: [] }, { spans: [null] }], [{ spans: [] }, { spans: [{ start: 0, end: 99 }] }]]) {
    const request = assert.rejects(service.classify(['First', 'Second']), /Model unavailable/)
    const index = workers[0].messages.length - 1
    assert.deepEqual(Array.from(workers[0].messages[index].texts), ['First', 'Second'])
    workers[0].reply(index, invalid)
    await request
  }
})

test('worker shutdown clears cached decisions and cached calls bypass an occupied inference queue', async context => {
  const { service, workers } = fixture()
  context.after(() => service.stop())
  const initial = service.classify(['Cached'])
  workers[0].reply(); await initial
  const busy = [0, 1, 2, 3].map(i => assert.rejects(service.classify(['Pending ' + i]), /Model unavailable/))
  assert.equal((await service.classify(['Cached'])).length, 1)
  assert.equal(workers[0].messages.length, 5)
  service.stop(); await Promise.all(busy)
  const replacement = service.classify(['Cached'])
  assert.equal(workers.length, 2)
  workers[1].reply(); await replacement
})

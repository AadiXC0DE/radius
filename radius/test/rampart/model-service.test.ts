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
    messages: { id: number }[] = []
    killed = false
    postMessage(message: { id: number }) { this.messages.push(message) }
    kill() { this.killed = true }
    reply(index = 0) { this.emit('message', { id: this.messages[index].id, ok: true, results: [{ spans: [] }] }) }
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
  const warm = assert.rejects(service.classify(['Owned public fixture']), /Model unavailable/)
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

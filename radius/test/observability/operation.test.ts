import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import { safeErrorAttributes } from '../../../packages/observability/src/index.ts'

function load(sdk?: unknown) {
  const source = readFileSync(new URL('../../src/main/lib/observability/operation.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: Record<string, Function> = {}
  const require = createRequire(import.meta.url)
  runInNewContext(code, { exports, performance, Promise, require: (name: string) => name === 'node:crypto' ? require(name) : name === '@inspector/observability' ? { safeErrorAttributes } : { withSentryMain: (callback: Function) => sdk ? callback(sdk) : undefined } })
  return exports
}

test('operation work and original failures survive missing or throwing telemetry exactly once', async () => {
  const boom = new Error('application failure')
  for (const sdk of [undefined, {startSpan() {throw new Error('SDK setup failed')}}, {
    startSpan(_options: unknown, callback: Function) {callback({setStatus(){throw new Error('SDK status failed')}});throw new Error('SDK cleanup failed')},
    logger: { info() {throw new Error('logger failed')} },
  }]) {
    const adapter = load(sdk)
    let calls = 0
    assert.equal(await adapter.observeOperation('test', async () => {calls++; return 42}), 42)
    assert.equal(calls, 1)
    await assert.rejects(adapter.observeOperation('test', async () => {calls++;throw boom}), error => error === boom)
    assert.equal(calls, 2)
    assert.equal(adapter.observeSyncOperation('test', () => {calls++;return 43}), 43)
    assert.throws(() => adapter.observeSyncOperation('test', () => {calls++;throw boom}), error => error === boom)
    assert.equal(calls, 4)
  }
})

test('import result classification records failure without changing application results', async () => {
  for (const profile of [null, { id: 'imported-profile' }]) {
    const statuses: Array<{ code: number }> = []
    const finished: Array<{ level: string; ok: boolean }> = []
    const outcomes: string[] = []
    const adapter = load({
      startSpan(_options: unknown, callback: Function) {
        return callback({ setStatus(status: { code: number }) { statuses.push(status) } })
      },
      logger: Object.fromEntries(['info', 'warn'].map(level => [level, (name: string, attributes: { ok: boolean }) => {
        if (name.endsWith('.finished')) finished.push({ level, ok: attributes.ok })
      }])),
      metrics: { count(_name: string, _value: number, options: { attributes: { outcome: string } }) {
        outcomes.push(options.attributes.outcome)
      } },
    })
    const result = { profile, summary: { warnings: [] } }
    let calls = 0
    assert.equal(await adapter.observeOperation('browser.import', async () => {
      calls++
      return result
    }, {}, { isSuccess: (value: typeof result) => value.profile !== null }), result)
    assert.equal(calls, 1)
    assert.equal(statuses[0].code, profile ? 1 : 2)
    assert.deepEqual(finished, [{ level: profile ? 'info' : 'warn', ok: profile !== null }])
    assert.deepEqual(outcomes, [profile ? 'success' : 'failure'])
  }
})

test('a throwing result classifier cannot change or repeat application work', async () => {
  const adapter = load({
    startSpan(_options: unknown, callback: Function) { return callback({}) },
    logger: { info() {} },
  })
  const result = { profile: null }
  let calls = 0
  assert.equal(await adapter.observeOperation('browser.import', async () => {
    calls++
    return result
  }, {}, { isSuccess() { throw new Error('classification failed') } }), result)
  assert.equal(calls, 1)
})

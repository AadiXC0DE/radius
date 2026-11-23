import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { setImmediate } from 'node:timers'
import { URL } from 'node:url'

const { structuredClone } = globalThis

const source = readFileSync(new URL('./fixtures/space-session-full-radius-case.mjs', import.meta.url), 'utf8')
// Execute the actual fixture's success/catch/finally tail, not a duplicate
// finalizer. The preceding block contains restart-state assertions and is
// deliberately outside these process-lifecycle contract tests.
const success = source.indexOf('\n  result.passed=true')
assert(success > 0)
const boundary = source.lastIndexOf('\n  }\n', success)
assert(boundary > 0)
const tail = source.slice(boundary + '\n  }\n'.length)
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
const finalize = new AsyncFunction('app', 'result', 'json', 'join', 'runDir', 'console', 'process', 'lane', 'name', 'try {\n' + tail)

function fixture({ code = 0, signal = null, forcedCleanup = false, timeout = false, quitError = false, wait } = {}) {
  const calls = [], receipts = []
  const result = { passed: false }, process = {}
  const app = {
    exit: null,
    forcedCleanup: false,
    async main(expression) {
      assert.match(expression, /e\.app\.quit\(\)/)
      calls.push('quit')
      if (quitError) throw new Error('Quit request failed')
    },
    async waitForCleanExit() {
      calls.push('wait')
      if (wait) await wait
      if (timeout) throw new Error('Timed out: natural Radius exit after close')
      this.exit = { code, signal }
      this.forcedCleanup = forcedCleanup
      assert.equal(this.forcedCleanup, false, 'Forced cleanup cannot count as a pass')
      assert.equal(signal, null, 'Radius must exit without a process signal')
      assert.equal(code, 0, 'Radius must exit normally')
    },
    async cleanupFailure() {
      calls.push('failure-cleanup')
      if (!this.exit) { this.forcedCleanup = true; this.exit = { code: null, signal: 'SIGKILL' } }
    },
  }
  const run = () => finalize(app, result, async (_path, value) => {
    receipts.push(structuredClone(value))
  }, (...parts) => parts.join('/'), '/synthetic-run', { log() {} }, process, 'A', 'restart')
  return { app, result, process, calls, receipts, run }
}

test('restarted app quits cleanly before any passing receipt, without failure cleanup', async () => {
  const f = fixture()
  await f.run()
  assert.deepEqual(f.calls, ['quit', 'wait'])
  assert.equal(f.result.passed, true)
  assert.deepEqual(f.result.exit, { code: 0, signal: null })
  assert.equal(f.result.forcedCleanup, false)
  assert.equal(f.process.exitCode, undefined)
})

test('pending clean-exit acknowledgement cannot publish a passing receipt', async () => {
  let release
  const wait = new Promise(resolve => { release = resolve })
  const f = fixture({ wait })
  const pending = f.run()
  try {
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(f.calls, ['quit', 'wait'])
    assert.equal(f.result.passed, false)
    assert(!f.receipts.some(receipt => receipt.passed))
  } finally { release(); await pending }
  assert.equal(f.result.passed, true)
})

for (const [name, options, error] of [
  ['nonzero exit', { code: 17 }, /exit normally/],
  ['signal exit', { signal: 'SIGTERM' }, /without a process signal/],
  ['hung quit', { timeout: true }, /Timed out/],
  ['prior forced cleanup', { forcedCleanup: true }, /Forced cleanup/],
  ['quit request failure', { quitError: true }, /Quit request failed/],
]) test(name + ' remains failed after owned cleanup and never publishes success', async () => {
  const f = fixture(options)
  await f.run()
  assert.equal(f.result.passed, false)
  assert.match(f.result.error, error)
  assert.equal(f.process.exitCode, 1)
  assert.equal(f.calls.filter(call => call === 'failure-cleanup').length, 1)
  assert(f.receipts.length > 0)
  assert(f.receipts.every(receipt => !receipt.passed))
})

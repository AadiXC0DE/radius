import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import test from 'node:test'
import { setImmediate as nextTurn } from 'node:timers/promises'
import { URL } from 'node:url'
import { runInNewContext } from 'node:vm'

// Execute the real exit observer and final block, without launching Radius,
// compiling probes, loading ws or creating a display/profile.
const source = readFileSync(new URL('./pane-handoff-runtime.mjs', import.meta.url), 'utf8')
const observer = source.match(/^ {2}const processExit=new Promise[^\n]+/m)?.[0]
assert(observer, 'The runtime exit observer must remain covered')
const finalStart = source.lastIndexOf('\nfinally {')
assert(finalStart >= 0, 'The runtime final block must remain covered')
const finalBlock = source.slice(finalStart + '\nfinally '.length)

function harness(options = {}) {
  const child = options.child ?? Object.assign(new EventEmitter(), { exitCode: null, signalCode: null })
  const result = { ok: options.ok ?? true, errors: options.ok === false ? ['scenario failed'] : [] }
  const kills = [], writes = new Map()
  const exit = (code, signal) => {
    child.exitCode = code
    child.signalCode = signal
    child.emit('exit', code, signal)
  }
  if (!options.child) child.kill = signal => {
    kills.push(signal)
    if (options.killExits !== false) exit(options.cleanupCode ?? null, options.cleanupCode === 0 ? null : signal)
    return true
  }
  const context = {
    result, child: options.noChild ? undefined : child,
    main: options.quit ? {
      async eval(expression) {
        if (!expression.includes('.app.quit()')) return '{}'
        if (options.quit === 'clean' || options.quit === 'reject-after-clean') exit(0, null)
        if (options.quit.startsWith('reject')) throw new Error('owned quit request rejected')
        return true
      },
      close() {},
    } : undefined,
    renderer: undefined, recorder: undefined,
    liveClip: options.captureRejects ? {} : null,
    async stopClip() { throw new Error('owned capture cleanup rejected') },
    pause: options.pause ?? (async () => {}), // Immediate by default; wait tests control the deadline separately.
    async writeFile(path, value) { writes.set(path, String(value)) },
    output: '/owned/evidence', join,
    native: 'owned-state',
    server: { close(done) { done() } },
    process: { exitCode: 0 },
    console: { log() {} },
  }
  if (!options.noChild) runInNewContext(observer, context)
  if (options.initialExit) exit(...options.initialExit)
  if (options.missingProof) child.exitCode = 0
  return {
    child, result, exit, kills, writes, context,
    async finish() {
      await runInNewContext('(async () => ' + finalBlock + ')()', context)
      return JSON.parse(writes.get('/owned/evidence/result.json'))
    },
  }
}

for (const code of [1, 7, 134]) {
  test('actual final block rejects an already-observed nonzero exit ' + code, async () => {
    const h = harness({ initialExit: [code, null] })
    const result = await h.finish()
    assert.equal(result.ok, false)
    assert.deepEqual(result.naturalExit, { code, signal: null })
    assert.equal(h.context.process.exitCode, 1)
    assert(result.errors.length > 0)
    assert.deepEqual(h.kills, [], 'An exited process must not receive cleanup signals')
  })
}

for (const signal of ['SIGABRT', 'SIGSEGV', 'SIGTERM']) {
  test('actual final block rejects an already-signalled exit ' + signal + ' without signalling it again', async () => {
    const h = harness({ initialExit: [null, signal] })
    const result = await h.finish()
    assert.equal(result.ok, false)
    assert.deepEqual(result.naturalExit, { code: null, signal })
    assert.equal(h.context.process.exitCode, 1)
    assert.deepEqual(h.kills, [])
  })
}

test('actual final block accepts only observed zero/no-signal termination', async () => {
  const h = harness({ initialExit: [0, null] })
  const result = await h.finish()
  assert.equal(result.ok, true)
  assert.deepEqual(result.naturalExit, { code: 0, signal: null })
  assert.equal(result.forcedCleanup, false)
  assert.equal(h.context.process.exitCode, 0)
  assert.deepEqual(h.kills, [])
})

for (const options of [{ missingProof: true }, { noChild: true }]) {
  test('actual final block fails closed without an exit observation: ' + JSON.stringify(options), async () => {
    const h = harness(options)
    assert.equal((await h.finish()).ok, false)
    assert.equal(h.context.process.exitCode, 1)
  })
}

test('actual final block accepts an immediately completed requested quit', async () => {
  const h = harness({ quit: 'clean' })
  const result = await h.finish()
  assert.equal(result.ok, true)
  assert.deepEqual(result.naturalExit, { code: 0, signal: null })
  assert.equal(result.forcedCleanup, false)
  assert.deepEqual(h.kills, [])
})

for (const completion of ['clean exit', 'deadline']) {
  test('actual pending quit waits for its separately controlled ' + completion, async () => {
    let expireDeadline
    const deadline = new Promise(resolve => { expireDeadline = resolve })
    const waits = []
    const h = harness({ quit: 'pending', pause(milliseconds) {
      waits.push(milliseconds)
      return milliseconds === 15000 ? deadline : Promise.resolve()
    } })
    let settled = false
    const finishing = h.finish().then(result => { settled = true; return result })
    try {
      // Drain the immediate diagnostic/eval promises, while both exit and the
      // natural-quit deadline remain pending. This is not a wall-clock sleep.
      await nextTurn()
      assert.equal(h.writes.has('/owned/evidence/result.json'), false, 'No result before shutdown settles')
      assert.deepEqual(h.kills, [], 'A pending clean quit must not be interrupted')
      assert.equal(settled, false)
      assert.deepEqual(waits, [15000], 'Only the natural-quit deadline has started')
      assert.equal(h.child.exitCode, null)
      assert.equal(h.child.signalCode, null)

      if (completion === 'clean exit') h.exit(0, null)
      else expireDeadline()
      const result = await finishing
      assert.equal(result.ok, completion === 'clean exit')
      assert.equal(result.forcedCleanup, completion !== 'clean exit')
      assert.equal(h.context.process.exitCode, completion === 'clean exit' ? 0 : 1)
      if (completion === 'clean exit') {
        assert.deepEqual(result.naturalExit, { code: 0, signal: null })
        assert.deepEqual(h.kills, [])
        assert.deepEqual(waits, [15000], 'Exit releases the wait without expiring the deadline')
      } else {
        assert.deepEqual(h.kills, ['SIGTERM'])
        assert.deepEqual(waits, [15000, 5000])
      }
    } finally {
      expireDeadline()
      if (h.child.exitCode === null && h.child.signalCode === null) h.exit(0, null)
      await finishing
    }
  })
}

test('a rejected quit request cannot pass even if an exit-zero races the rejection', async () => {
  const h = harness({ quit: 'reject-after-clean' })
  const result = await h.finish()
  assert.equal(result.ok, false)
  assert.deepEqual(result.naturalExit, { code: 0, signal: null })
  assert.equal(h.context.process.exitCode, 1)
})

test('quit timeout and forced cleanup cannot pass even when SIGTERM produces exit zero', async () => {
  const h = harness({ quit: 'timeout', cleanupCode: 0 })
  const result = await h.finish()
  assert.equal(result.ok, false)
  assert.equal(result.forcedCleanup, true)
  assert.deepEqual(result.naturalExit, { code: 0, signal: null })
  assert.deepEqual(h.kills, ['SIGTERM'])
  assert.equal(h.context.process.exitCode, 1)
})

test('cleanup escalation with no observed exit remains a failed result', async () => {
  const h = harness({ quit: 'timeout', killExits: false })
  const result = await h.finish()
  assert.equal(result.ok, false)
  assert.equal(result.forcedCleanup, true)
  assert.deepEqual(h.kills, ['SIGTERM', 'SIGKILL'])
  assert.equal(h.context.process.exitCode, 1)
})

test('capture cleanup rejection cannot become success after a clean process exit', async () => {
  const h = harness({ initialExit: [0, null], captureRejects: true })
  const result = await h.finish()
  assert.equal(result.ok, false)
  assert.match(result.errors.join('\n'), /capture cleanup/)
})

test('a clean process exit cannot erase a scenario failure', async () => {
  const h = harness({ initialExit: [0, null], ok: false })
  const result = await h.finish()
  assert.equal(result.ok, false)
  assert(result.errors.includes('scenario failed'))
})

for (const code of [0, 7]) {
  test('real owned Node child exit ' + code + ' passes through the actual observer/final block', { timeout: 5000 }, async () => {
    const child = spawn(process.execPath, ['-e', 'process.exit(' + code + ')'], { env: {}, stdio: 'ignore' })
    const h = harness({ child })
    try {
      await h.result._processExit
      const result = await h.finish()
      assert.equal(result.ok, code === 0)
      assert.deepEqual(result.naturalExit, { code, signal: null })
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
  })
}

test('real owned Node child signal cannot pass the actual observer/final block', { timeout: 5000 }, async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000);process.stdout.write("ready")'],
    { env: {}, stdio: ['ignore', 'pipe', 'ignore'] })
  const h = harness({ child })
  try {
    await once(child.stdout, 'data')
    child.kill('SIGTERM')
    await h.result._processExit
    const result = await h.finish()
    assert.equal(result.ok, false)
    assert.deepEqual(result.naturalExit, { code: null, signal: 'SIGTERM' })
    assert.equal(h.context.process.exitCode, 1)
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  }
})

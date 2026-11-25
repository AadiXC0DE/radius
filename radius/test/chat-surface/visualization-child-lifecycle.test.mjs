import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import process from 'node:process'
import { URL } from 'node:url'
import { createVisualizationChildLifecycle } from './fixtures/visualization-child-lifecycle.mjs'

const moduleUrl = new URL('./fixtures/visualization-child-lifecycle.mjs', import.meta.url).href
for (const signal of ['SIGTERM', 'SIGINT']) {
  test(`${signal} waits for app and probe, including an uncooperative child`, { timeout: 10000 }, async () => {
    const supervisor = spawn(process.execPath, ['--input-type=module', '-e', `
      import { createVisualizationChildLifecycle } from ${JSON.stringify(moduleUrl)};
      const lifecycle=createVisualizationChildLifecycle({graceMs:100});
      const children=[false,true].map(stubborn=>lifecycle.spawn(process.execPath,['-e',
        (stubborn ? "process.on('SIGTERM',()=>{});" : "process.on('SIGTERM',()=>setTimeout(()=>process.exit(0),50));")+
        "process.send('ready');setInterval(()=>{},1000)",
      ],{stdio:['ignore','ignore','inherit','ipc']}));
      await Promise.all(children.map(child=>new Promise(resolve=>child.once('message',resolve))));
      process.send(children.map(child=>child.pid));
      setInterval(()=>{},1000);
    `], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    let pids = []
    try {
      ;[pids] = await once(supervisor, 'message')
      const completion = once(supervisor, 'exit')
      const started = Date.now()
      supervisor.kill(signal)
      const [code, endedBy] = await completion
      assert.equal(code, signal === 'SIGTERM' ? 143 : 130)
      assert.equal(endedBy, null)
      assert.ok(Date.now() - started >= 80, 'must wait for the stubborn child, not exit immediately')
      for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
    } finally {
      for (const pid of pids) { try { process.kill(pid, 'SIGKILL') } catch { /* Already stopped. */ } }
      if (supervisor.exitCode === null && supervisor.signalCode === null) supervisor.kill('SIGKILL')
    }
  })
}
test('normal teardown is idempotent and refuses new children', async () => {
  const lifecycle = createVisualizationChildLifecycle({ graceMs: 100 })
  try {
    const child = lifecycle.spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'])
    await once(child, 'spawn')
    const first = lifecycle.stop()
    assert.equal(lifecycle.stop(), first)
    assert.throws(() => lifecycle.spawn(process.execPath, ['-e', '']), /stopping/)
    await first
    assert.ok(child.exitCode !== null || child.signalCode !== null)
    await delay(10)
  } finally { await lifecycle.stop(); lifecycle.dispose() }
})

test('a child that fails to spawn still permits teardown', { timeout: 2000 }, async () => {
  const lifecycle = createVisualizationChildLifecycle({ graceMs: 100 })
  try {
    const child = lifecycle.spawn('/nonexistent-radius-visualization-test-executable')
    const [error] = await once(child, 'error')
    assert.equal(error.code, 'ENOENT')
    await lifecycle.stop()
  } finally { lifecycle.dispose() }
})

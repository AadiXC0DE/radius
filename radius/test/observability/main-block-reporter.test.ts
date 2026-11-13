import assert from 'node:assert/strict'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import test from 'node:test'
import { createMainBlockReporter } from '../../src/main/lib/observability/main-block-reporter.ts'

test('recovered main-thread blocks are bounded and report duration without a misleading stack', async () => {
  const events: any[] = []
  let now = 0
  const report = createMainBlockReporter({ captureEvent: event => { events.push(event); return 'id' } }, () => now)
  report(4_999)
  report(NaN)
  report(5_001)
  report(20_000)
  assert.equal(events.length, 1)
  assert.equal(events[0].extra.blockedMs, 5_001)
  assert.equal(events[0].exception, undefined)
  now += 3_600_001
  report(6_000)
  assert.equal(events.length, 2)
  const delay = monitorEventLoopDelay({ resolution: 10 })
  delay.enable()
  await new Promise(resolve => setTimeout(resolve, 30))
  const until = performance.now() + 100
  while (performance.now() < until) { /* Deliberately block the event loop. */ }
  await new Promise(resolve => setTimeout(resolve, 30))
  delay.disable()
  assert.ok(delay.max / 1e6 >= 90)
})

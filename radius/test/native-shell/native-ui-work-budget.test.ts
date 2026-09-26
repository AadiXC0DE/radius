import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluateNativeUIWork } from '../../scripts/lib/native-ui-work-budget.mjs'

const makeTrace = (duration = 1_000_000) => ({
  schemaVersion: 1, enabled: true, clockDomain: 'DispatchTime.uptimeNanoseconds',
  overwrittenSamples: 0, invalidClockSamples: 0,
  samples: ['layout', 'stateUpdate', 'dragUpdate'].flatMap((stage, group) =>
    Array.from({ length: 20 }, (_, i) => ({ sequence: group * 20 + i + 1, stage, durationNanoseconds: duration }))),
})

test('native CPU spans cannot certify visible latency or product acceptance', () => {
  const result = evaluateNativeUIWork(makeTrace())
  assert.equal(result.passedWithinScope, true)
  assert.equal(result.visibleLatencyVerified, false)
  assert.equal(result.productPerformanceAcceptance, false)
})

test('the four millisecond p95 budget is strict', () => {
  assert.equal(evaluateNativeUIWork(makeTrace(4_000_000)).passedWithinScope, false)
})

test('missing, disabled, overwritten, and invalid-clock traces fail closed', () => {
  for (const trace of [null, {}, { ...makeTrace(), enabled: false }, { ...makeTrace(), overwrittenSamples: 1 }, { ...makeTrace(), invalidClockSamples: 1 }]) {
    assert.equal(evaluateNativeUIWork(trace).passedWithinScope, false)
  }
})

test('insufficient samples and acknowledgement-only evidence do not pass', () => {
  assert.equal(evaluateNativeUIWork({ ...makeTrace(), samples: [] }).passedWithinScope, false)
  const trace = makeTrace()
  for (const sample of trace.samples) sample.stage = 'commandAcknowledgement'
  assert.equal(evaluateNativeUIWork(trace).passedWithinScope, false)
})

test('invalid sample ordering is rejected', () => {
  const trace = makeTrace()
  trace.samples.reverse()
  assert.equal(evaluateNativeUIWork(trace).passedWithinScope, false)
})

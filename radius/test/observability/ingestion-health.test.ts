import assert from 'node:assert/strict'
import test from 'node:test'
import { installIngestionHealth } from '../../src/main/lib/observability/ingestion-health.ts'

test('client reports expose actionable drops without generating metric feedback loops', () => {
  let receive: (envelope: unknown) => void = () => { throw new Error('listener missing') }
  const measurements: unknown[] = []
  const sdk = {
    getClient: () => ({ on: (_name: string, handler: typeof receive) => { receive = handler } }),
    metrics: { count: (...args: unknown[]) => { measurements.push(args) } },
  }
  installIngestionHealth(sdk as never)
  receive([{}, [[{ type: 'client_report' }, { discarded_events: [
    { category: 'error', reason: 'queue_overflow', quantity: 3 },
    { category: 'error', reason: 'before_send', quantity: 2 },
    { category: 'metric', reason: 'queue_overflow', quantity: 8 },
    { category: 'error', reason: 'queue_overflow', quantity: NaN },
  ] }]]])
  assert.equal(measurements.length, 2)
  assert.deepEqual(measurements[0], ['telemetry.client_discarded', 3, { attributes: { category: 'error', reason: 'queue_overflow', actionable: true } }])
  assert.deepEqual(measurements[1], ['telemetry.client_discarded', 2, { attributes: { category: 'error', reason: 'before_send', actionable: false } }])
  sdk.metrics.count = () => { throw new Error('SDK failure') }
  assert.doesNotThrow(() => receive([{}, [[{ type: 'client_report' }, { discarded_events: [{ category: 'error', reason: 'queue_overflow', quantity: 1 }] }]]]))
})

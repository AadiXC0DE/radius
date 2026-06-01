import test from 'node:test'
import assert from 'node:assert/strict'

import { createPiTccTelemetrySession } from '../../src/main/lib/agent-runtime/host/pi-tcc-telemetry.ts'

test('Pi TCC telemetry dispose is idempotent', () => {
  const previousApiKey = process.env.TCC_API_KEY
  process.env.TCC_API_KEY = 'test-api-key'

  try {
    let listenerCount = 0
    let unsubscribeCount = 0
    const session = createPiTccTelemetrySession('session-id', ((source) => {
      const unsubscribe = source.subscribe(() => {
        listenerCount += 1
      })
      return {
        setRunId() {},
        unsubscribe() {
          unsubscribeCount += 1
          unsubscribe()
        },
      }
    }) as never)

    assert.ok(session)
    session.emit({ type: 'agent_start' })
    session.dispose()
    session.dispose()
    session.emit({ type: 'agent_end' })

    assert.equal(listenerCount, 1)
    assert.equal(unsubscribeCount, 1)
  } finally {
    if (previousApiKey === undefined) {
      delete process.env.TCC_API_KEY
    } else {
      process.env.TCC_API_KEY = previousApiKey
    }
  }
})

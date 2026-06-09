import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildPiTccTelemetryMetadata,
  createPiTccTelemetrySession,
  shouldEnablePiTccTelemetry,
} from '../../src/main/lib/agent-runtime/host/pi-tcc-telemetry.ts'

const failIfInstrumented = (() => {
  throw new Error('instrument should not be called')
}) as never

test('Pi TCC telemetry is disabled without an API key', () => {
  assert.equal(createPiTccTelemetrySession('session-id', failIfInstrumented, {}), null)
})

test('Pi TCC telemetry force-enables only for agent harness dev keys', () => {
  assert.equal(shouldEnablePiTccTelemetry(false, {
    TCC_API_KEY: 'dev_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
  }), true)
  assert.equal(shouldEnablePiTccTelemetry(false, {
    TCC_API_KEY: 'tcc_prod_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
  }), false)
  assert.equal(shouldEnablePiTccTelemetry(true, {
    TCC_API_KEY: 'tcc_prod_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
  }), true)
})

test('Pi TCC telemetry does not export agent harness runs with non-dev keys', () => {
  assert.equal(createPiTccTelemetrySession('session-id', failIfInstrumented, {
    TCC_API_KEY: 'tcc_prod_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
  }), null)
})

test('Pi TCC telemetry metadata identifies live agent harness dev runs', () => {
  assert.deepEqual(buildPiTccTelemetryMetadata({
    TCC_API_KEY: 'dev_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
    INSPECTOR_AGENT_HARNESS_WORKER: '2',
  }), {
    'tcc.agent': 'sol-browser-agent-harness',
    product: 'sol',
    agent: 'pi',
    feature: 'browser-harness',
    environment: 'development',
    worker: '2',
  })
})

test('Pi TCC telemetry metadata identifies ordinary Sol Pi chat runs', () => {
  assert.deepEqual(buildPiTccTelemetryMetadata({ TCC_API_KEY: 'tcc_prod_test-key' }), {
    'tcc.agent': 'sol-browser-pi',
    product: 'sol',
    agent: 'pi',
    feature: 'chat',
    environment: 'production',
  })
})

test('Pi TCC telemetry dispose is idempotent', () => {
  let listenerCount = 0
  let unsubscribeCount = 0
  let capturedConfig: Record<string, unknown> | undefined
  const session = createPiTccTelemetrySession('session-id', ((source, config) => {
    capturedConfig = config as Record<string, unknown>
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
  }) as never, {
    TCC_API_KEY: 'dev_test-key',
    TCC_DEBUG: '1',
  })

  assert.ok(session)
  session.emit({ type: 'agent_start' })
  session.dispose()
  session.dispose()
  session.emit({ type: 'agent_end' })

  assert.equal(listenerCount, 1)
  assert.equal(unsubscribeCount, 1)
  assert.equal(capturedConfig?.sessionId, 'session-id')
  assert.equal(capturedConfig?.conversational, true)
  assert.equal(capturedConfig?.debug, true)
  assert.deepEqual(capturedConfig?.metadata, {
    'tcc.agent': 'sol-browser-pi',
    product: 'sol',
    agent: 'pi',
    feature: 'chat',
    environment: 'development',
  })
})

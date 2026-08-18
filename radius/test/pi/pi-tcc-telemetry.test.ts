import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildPiTccTelemetryFingerprint,
  buildPiTccTelemetryMetadata,
  createPiTccTelemetrySession,
  shouldCreatePiTccTelemetrySession,
  shouldEnablePiTccTelemetry,
} from '../../src/main/lib/observability/tcc/pi-session.ts'

const failIfInstrumented = (() => {
  throw new Error('instrument should not be called')
}) as never

test('Pi TCC telemetry is disabled without an API key', () => {
  assert.equal(createPiTccTelemetrySession('session-id', {
    instrument: failIfInstrumented,
    env: {},
  }), null)
  assert.equal(shouldCreatePiTccTelemetrySession(true, {}), false)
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
  assert.equal(shouldCreatePiTccTelemetrySession(true, {
    TCC_API_KEY: 'tcc_prod_test-key',
  }), true)
})

test('Pi TCC telemetry does not export agent harness runs with non-dev keys', () => {
  assert.equal(createPiTccTelemetrySession('session-id', {
    instrument: failIfInstrumented,
    env: {
      TCC_API_KEY: 'tcc_prod_test-key',
      INSPECTOR_AGENT_HARNESS: '1',
    },
  }), null)
  assert.equal(shouldCreatePiTccTelemetrySession(true, {
    TCC_API_KEY: 'tcc_prod_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
  }), false)
})

test('Pi TCC telemetry metadata identifies live agent harness dev runs', () => {
  assert.deepEqual(buildPiTccTelemetryMetadata({
    TCC_API_KEY: 'dev_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
    INSPECTOR_AGENT_HARNESS_WORKER: '2',
  }, {
    selectedModel: {
      provider: 'azure-openai-responses',
      modelId: 'gpt-5.5',
      runtimeModelId: 'azure-openai-responses/gpt-5.5',
    },
    runtimeSettings: {
      intelligenceLevel: 'high',
      speed: 'fast',
      chatMode: 'agent',
    },
  }), {
    'tcc.agent': 'radius-browser-agent-harness-azure-openai-responses',
    product: 'radius',
    agent: 'pi',
    feature: 'browser-harness',
    environment: 'development',
    worker: '2',
    provider: 'azure-openai-responses',
    model: 'azure-openai-responses/gpt-5.5',
    modelId: 'gpt-5.5',
    runtimeModel: 'azure-openai-responses/gpt-5.5',
    reasoningEffort: 'high',
    intelligenceLevel: 'high',
    speed: 'fast',
    chatMode: 'agent',
  })
})

test('Pi TCC telemetry metadata identifies ordinary Radius Pi chat runs', () => {
  assert.deepEqual(buildPiTccTelemetryMetadata({ TCC_API_KEY: 'tcc_key_test-key' }), {
    'tcc.agent': 'radius-browser-pi',
    product: 'radius',
    agent: 'pi',
    feature: 'chat',
    environment: 'production',
  })
})

test('Pi TCC telemetry metadata promotes user and organization identity', () => {
  assert.deepEqual(buildPiTccTelemetryMetadata({ TCC_API_KEY: 'tcc_prod_test-key' }, {
    selectedModel: {
      provider: 'openai-codex',
      modelId: 'gpt-5.5',
      runtimeModelId: 'openai-codex/gpt-5.5',
    },
    runtimeSettings: {
      intelligenceLevel: 'xhigh',
      speed: 'priority',
      chatMode: 'agent',
    },
    user: {
      userId: 'user_123',
      userName: 'Ada Lovelace',
      userEmail: 'ada@tryinspector.com',
    },
  }), {
    'tcc.agent': 'radius-browser-pi-openai-codex',
    product: 'radius',
    agent: 'pi',
    feature: 'chat',
    environment: 'production',
    provider: 'openai-codex',
    model: 'openai-codex/gpt-5.5',
    modelId: 'gpt-5.5',
    runtimeModel: 'openai-codex/gpt-5.5',
    reasoningEffort: 'xhigh',
    intelligenceLevel: 'xhigh',
    speed: 'priority',
    chatMode: 'agent',
    'tcc.userId': 'user_123',
    userId: 'user_123',
    'tcc.userName': 'Ada Lovelace',
    userEmail: 'ada@tryinspector.com',
    'tcc.orgId': 'domain:tryinspector.com',
    orgId: 'domain:tryinspector.com',
    'tcc.orgName': 'tryinspector.com',
    orgName: 'tryinspector.com',
  })
})

test('Pi TCC telemetry fingerprint changes when provider metadata changes', () => {
  const baseContext = {
    selectedModel: {
      provider: 'openai-codex',
      modelId: 'gpt-5.5',
      runtimeModelId: 'openai-codex/gpt-5.5',
    },
  }
  const nextContext = {
    selectedModel: {
      provider: 'anthropic',
      modelId: 'claude-opus-4-8',
      runtimeModelId: 'anthropic/claude-opus-4-8',
    },
  }
  const env = { TCC_API_KEY: 'dev_test-key' }
  assert.notEqual(
    buildPiTccTelemetryFingerprint(env, baseContext),
    buildPiTccTelemetryFingerprint(env, nextContext),
  )
})

test('Pi TCC telemetry dispose is idempotent', () => {
  let listenerCount = 0
  let unsubscribeCount = 0
  let capturedConfig: Record<string, unknown> | undefined
  const session = createPiTccTelemetrySession('session-id', {
    instrument: ((source, config) => {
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
    }) as never,
    env: {
      TCC_API_KEY: 'dev_test-key',
      TCC_DEBUG: '1',
    },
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
  assert.equal(capturedConfig?.apiKey, 'dev_test-key')
  assert.deepEqual(capturedConfig?.metadata, {
    'tcc.agent': 'radius-browser-pi',
    product: 'radius',
    agent: 'pi',
    feature: 'chat',
    environment: 'development',
  })
})

test('Pi TCC telemetry passes explicit API key and custom Pi endpoint to SDK', () => {
  let capturedConfig: Record<string, unknown> | undefined
  const session = createPiTccTelemetrySession('session-id', {
    instrument: ((source, config) => {
      capturedConfig = config as Record<string, unknown>
      const unsubscribe = source.subscribe(() => {})
      return {
        setRunId() {},
        unsubscribe,
      }
    }) as never,
    env: {
      TCC_API_KEY: 'dev_test-key',
      TCC_BASE_URL: 'https://example.test/',
    },
  })

  assert.ok(session)
  assert.equal(capturedConfig?.apiKey, 'dev_test-key')
  assert.equal(capturedConfig?.endpoint, 'https://example.test/v1/pi')
  session.dispose()
})

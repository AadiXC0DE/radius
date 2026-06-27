import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import {
  buildMemoryTccRunInput,
  recordMemoryTccRun,
  shouldCreateMemoryTccTelemetryRun,
} from '../../src/main/lib/observability/tcc/memory-runs.ts'
import { readPiTccCustomEndpoint } from '../../src/main/lib/observability/tcc/pi-session.ts'

const baseTraceInput = {
  phase: 'stage_one' as const,
  sessionId: 'memory-stage-one:thread-1',
  systemPrompt: 'system memory prompt',
  userPrompt: 'actual rollout request',
  response: 'actual model response',
  stepPrompt: '{"actual":"request body"}',
  startTime: new Date('2026-06-25T12:00:00.000Z'),
  endTime: new Date('2026-06-25T12:00:01.000Z'),
  selectedModel: {
    provider: 'openai-codex',
    modelId: 'gpt-5.4-mini',
    runtimeModelId: 'openai-codex/gpt-5.4-mini',
  },
  runtimeSettings: {
    purpose: 'memory-stage-one',
    intelligenceLevel: 'low',
    speed: 'background',
    chatMode: 'agent',
  },
  metadata: {
    threadId: 'thread-1',
    requestBytes: 123,
    authRefreshed: false,
  },
  env: {
    TCC_API_KEY: 'tcc_prod_test-key',
  },
  user: {
    userId: 'user-1',
    userName: 'Ada Lovelace',
    userEmail: 'ada@tryinspector.com',
  },
}

test('memory TCC telemetry uses the same opt-in/export gate as Pi telemetry', () => {
  assert.equal(shouldCreateMemoryTccTelemetryRun(false, {
    TCC_API_KEY: 'tcc_prod_test-key',
  }), false)
  assert.equal(shouldCreateMemoryTccTelemetryRun(true, {}), false)
  assert.equal(shouldCreateMemoryTccTelemetryRun(true, {
    TCC_API_KEY: 'tcc_prod_test-key',
  }), true)
  assert.equal(shouldCreateMemoryTccTelemetryRun(false, {
    TCC_API_KEY: 'dev_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
  }), true)
  assert.equal(shouldCreateMemoryTccTelemetryRun(false, {
    TCC_API_KEY: 'tcc_prod_test-key',
    INSPECTOR_AGENT_HARNESS: '1',
  }), false)
})

test('memory TCC run input preserves the actual memory request and response', () => {
  const input = buildMemoryTccRunInput(baseTraceInput)

  assert.equal(input.sessionId, 'memory-stage-one:thread-1')
  assert.equal(input.prompt.user_prompt, 'actual rollout request')
  assert.equal(input.prompt.system_prompt, 'system memory prompt')
  assert.equal(input.response, 'actual model response')
  assert.equal(input.statusCode, 0)
  assert.equal(input.steps?.[0]?.prompt, '{"actual":"request body"}')
  assert.equal(input.steps?.[0]?.response, 'actual model response')
  assert.deepEqual(input.steps?.[0]?.model, {
    requested: 'openai-codex/gpt-5.4-mini',
    used: 'gpt-5.4-mini',
  })
  assert.equal(input.metadata?.['tcc.agent'], 'sol-browser-memory-stage-one-openai-codex')
  assert.equal(input.metadata?.agent, 'memory')
  assert.equal(input.metadata?.feature, 'memory')
  assert.equal(input.metadata?.memoryPhase, 'stage_one')
  assert.equal(input.metadata?.threadId, 'thread-1')
  assert.equal(input.metadata?.requestBytes, '123')
  assert.equal(input.metadata?.authRefreshed, 'false')
  assert.equal(input.metadata?.userEmail, 'ada@tryinspector.com')
})

test('memory TCC custom endpoint follows the shared TCC base URL', () => {
  assert.equal(readPiTccCustomEndpoint({
    TCC_BASE_URL: 'https://example.test/',
  }), 'https://example.test/v1/custom')
  assert.equal(readPiTccCustomEndpoint({
    TCC_CUSTOM_ENDPOINT: 'https://custom.example.test/ingest',
    TCC_BASE_URL: 'https://example.test/',
  }), 'https://custom.example.test/ingest')
})

test('recordMemoryTccRun is a no-op without an exportable TCC API key', async () => {
  let configured = false
  let sent = false
  await recordMemoryTccRun({
    ...baseTraceInput,
    env: {},
  }, {
    configure: () => {
      configured = true
    },
    sendRun: async () => {
      sent = true
    },
  })

  assert.equal(configured, false)
  assert.equal(sent, false)
})

test('memory stage one queues telemetry without blocking job completion', () => {
  const testPath = fileURLToPath(import.meta.url)
  const sourcePath = testPath.replace('/test/memory/memory-tcc-telemetry.test.ts', '/src/main/lib/memory/memory-stage-one.ts')
  const source = readFileSync(sourcePath, 'utf8')

  assert.match(source, /void recordMemoryTccRun\(/)
  assert.doesNotMatch(source, /await recordMemoryTccRun\(/)
})

test('memory stage one telemetry does not send raw model output before redaction', () => {
  const testPath = fileURLToPath(import.meta.url)
  const sourcePath = testPath.replace('/test/memory/memory-tcc-telemetry.test.ts', '/src/main/lib/memory/memory-stage-one.ts')
  const source = readFileSync(sourcePath, 'utf8')

  assert.match(source, /responseText:\s*JSON\.stringify\(output\)/)
  assert.doesNotMatch(source, /responseText:\s*outputText,/)
})

test('memory stage two consolidation no longer hard-disables TCC telemetry', () => {
  const testPath = fileURLToPath(import.meta.url)
  const sourcePath = testPath.replace('/test/memory/memory-tcc-telemetry.test.ts', '/src/main/lib/memory/memory-stage-two.ts')
  const source = readFileSync(sourcePath, 'utf8')

  assert.match(source, /shouldCreatePiTccTelemetrySession\(preferences\.shareChatTelemetry\)/)
  assert.match(source, /telemetryUser/)
  assert.doesNotMatch(source, /telemetryEnabled:\s*false/)
})

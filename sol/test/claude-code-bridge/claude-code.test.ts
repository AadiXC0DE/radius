import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID,
  CLAUDE_CODE_PROVIDER_ID,
  claudeCodeEffortFromIntelligenceLevel,
  claudeCodeRuntimeModelId,
  claudeCodeSdkModelFromRuntimeModel,
  isClaudeCodeRuntimeModel,
} from '../../src/shared/claude-code/claude-code-runtime.ts'
import { createClaudeCodeModelCatalog } from '../../src/shared/claude-code/claude-code-model-catalog.ts'
import {
  getUserClaudeCodeConfigStatus,
  saveUserClaudeCodeApiKey,
} from '../../src/main/lib/claude-code/user-config.ts'
import { zodRawShapeFromJsonSchema } from '../../src/main/lib/claude-code/dynamic-tools.ts'
import { parseAgentHarnessSettingsConfig } from '../../src/shared/agent-runtime/harness-settings-catalog.ts'
import { agentHarnessSettingsConfigToml } from '../../src/main/extensions/agent-harnesses/claude-code/config.generated.ts'

test('runtime model id normalizes to the claude-code namespace', () => {
  assert.equal(claudeCodeRuntimeModelId('opus-4-8'), 'claude-code/opus-4-8')
  assert.equal(claudeCodeRuntimeModelId('claude-code/sonnet-5'), 'claude-code/sonnet-5')
  assert.equal(claudeCodeRuntimeModelId(null), CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID)
  assert.equal(isClaudeCodeRuntimeModel('claude-code/haiku-4-5'), true)
  assert.equal(isClaudeCodeRuntimeModel('codex-bridge/gpt-5.5'), false)
})

test('runtime model maps to native SDK model id', () => {
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/opus-4-8'), 'claude-opus-4-8')
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/sonnet-5'), 'claude-sonnet-5')
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/haiku-4-5'), 'claude-haiku-4-5')
  // Default falls back to Opus 4.8.
  assert.equal(claudeCodeSdkModelFromRuntimeModel(null), 'claude-opus-4-8')
})

test('intelligence level maps to SDK effort, off disables thinking', () => {
  assert.equal(claudeCodeEffortFromIntelligenceLevel('off'), null)
  assert.equal(claudeCodeEffortFromIntelligenceLevel('low'), 'low')
  assert.equal(claudeCodeEffortFromIntelligenceLevel('high'), 'high')
  assert.equal(claudeCodeEffortFromIntelligenceLevel('xhigh'), 'xhigh')
})

test('model catalog exposes Opus/Sonnet/Haiku under the claude-code provider', () => {
  const catalog = createClaudeCodeModelCatalog()
  assert.equal(catalog.provider, CLAUDE_CODE_PROVIDER_ID)
  assert.equal(catalog.defaultModel, CLAUDE_CODE_DEFAULT_RUNTIME_MODEL_ID)
  const labels = catalog.models.map((model) => model.label)
  assert.deepEqual(labels, ['Opus 4.8', 'Sonnet 5', 'Haiku 4.5'])
  assert.equal(catalog.models.every((model) => model.thinking === true), true)
})

test('API key setup writes a Sol-owned credentials file and reports connected', async () => {
  const claudeHome = await mkdtemp(join(tmpdir(), 'sol-claude-user-config-'))
  const env = { BROWSER_SHELL_USER_CLAUDE_HOME: claudeHome } as NodeJS.ProcessEnv
  const savedPath = await saveUserClaudeCodeApiKey('  sk-ant-test-key  ', env)
  const auth = JSON.parse(await readFile(join(claudeHome, '.sol-credentials.json'), 'utf8')) as Record<string, unknown>
  const status = await getUserClaudeCodeConfigStatus(env)

  assert.equal(savedPath, join(claudeHome, '.sol-credentials.json'))
  assert.equal(auth.ANTHROPIC_API_KEY, 'sk-ant-test-key')
  assert.equal(status.connected, true)
  assert.equal(status.credentialSource, 'auth-file')
  assert.equal(status.credentialType, 'api-key')
})

test('native OAuth credentials are classified as a Claude account connection', async () => {
  const claudeHome = await mkdtemp(join(tmpdir(), 'sol-claude-oauth-'))
  const env = {
    BROWSER_SHELL_USER_CLAUDE_HOME: claudeHome,
    SOL_CLAUDE_SKIP_CLI_AUTH: '1',
  } as NodeJS.ProcessEnv
  await writeFile(
    join(claudeHome, '.credentials.json'),
    JSON.stringify({ claudeAiOauth: { accessToken: 'oauth-token', refreshToken: 'r' } }),
  )
  const status = await getUserClaudeCodeConfigStatus(env)
  assert.equal(status.connected, true)
  assert.equal(status.credentialType, 'oauth')
})

test('missing auth reports disconnected', async () => {
  const claudeHome = await mkdtemp(join(tmpdir(), 'sol-claude-empty-'))
  const env = {
    BROWSER_SHELL_USER_CLAUDE_HOME: claudeHome,
    SOL_CLAUDE_SKIP_CLI_AUTH: '1',
  } as NodeJS.ProcessEnv
  const status = await getUserClaudeCodeConfigStatus(env)
  assert.equal(status.connected, false)
  assert.equal(status.credentialType, 'none')
})

test('JSON Schema converts to a Zod raw shape with required/optional fields', () => {
  const shape = zodRawShapeFromJsonSchema({
    type: 'object',
    required: ['query'],
    properties: {
      query: { type: 'string', description: 'Search query' },
      maxResults: { type: 'number' },
      format: { type: 'string', enum: ['png', 'jpeg'] },
      flag: { type: 'boolean' },
    },
  })
  assert.deepEqual(Object.keys(shape).sort(), ['flag', 'format', 'maxResults', 'query'])
  // Required field parses a value; optional field accepts undefined.
  assert.equal(shape.query.safeParse('hello').success, true)
  assert.equal(shape.maxResults.safeParse(undefined).success, true)
  assert.equal(shape.format.safeParse('gif').success, false)
  assert.equal(shape.format.safeParse('png').success, true)
})

test('bundled config.toml parses with both native setup lanes', () => {
  const config = parseAgentHarnessSettingsConfig(agentHarnessSettingsConfigToml, 'claude-code/config.toml')
  assert.equal(config.id, 'claude-code')
  assert.equal(config.runtimeProvider, 'claude-code')
  assert.equal(config.logo, 'claude')
  assert.equal(config.defaultSetupLane, 'claude-oauth')
  const laneTargets = config.setupLanes.map((lane) => lane.configTarget)
  assert.ok(laneTargets.includes('claude-code-home'))
  assert.ok(laneTargets.includes('claude-code-auth-file'))
  assert.equal(config.advancedSetup?.configTarget, 'claude-code-settings-file')
  assert.deepEqual(config.models, ['Opus 4.8', 'Sonnet 5', 'Haiku 4.5'])
})

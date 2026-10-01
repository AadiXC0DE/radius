import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fetchClaudeCodeModelCatalog } from '../../src/main/lib/claude-code/model-catalog.ts'
import { claudeCodeSdkModelFromRuntimeModel } from '../../src/shared/claude-code/claude-code-runtime.ts'

test('latest CLI models keep resolved identities, effort and fast mode without relabeling older versions', async () => {
  const models = JSON.parse(readFileSync(new URL('./fixtures/supported-models-0.3.286.json', import.meta.url), 'utf8'))
  let closed = false
  const catalog = await fetchClaudeCodeModelCatalog({}, {
    ensureExecutable: async () => '/test/claude-2.1.286',
    createClient: () => ({ supportedModels: async () => models, close: () => { closed = true } }),
  })
  assert.equal(closed, true)
  assert.equal(catalog.defaultModel, 'claude-code/opus')
  assert.equal(catalog.models.find((model) => model.label === 'Opus 5.5')?.canonicalModelId, 'claude-opus-5-5')
  assert.equal(catalog.models.find((model) => model.label === 'Sonnet 5.5')?.canonicalModelId, 'claude-sonnet-5-5')
  assert.equal(catalog.models.find((model) => model.label === 'Opus 5')?.resolvedModelId, 'claude-opus-5')
  assert.equal(catalog.models.find((model) => model.label === 'Opus 5.5')?.supportsPrioritySpeed, true)
  assert.equal(catalog.models.find((model) => model.label === 'Sonnet 5.5')?.supportsPrioritySpeed, false)
  assert.deepEqual(catalog.models.find((model) => model.label === 'Sonnet 5.5')?.supportedThinkingLevels, ['low', 'medium', 'high', 'xhigh', 'max'])
  assert.equal(catalog.models.length, models.length - 1)
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/opus-5-5'), 'claude-opus-5-5')
  assert.equal(claudeCodeSdkModelFromRuntimeModel('claude-code/sonnet-5-5'), 'claude-sonnet-5-5')
})

test('API-key catalog exposes new models only when the account reports them and always selects an available default', async () => {
  const catalog = await fetchClaudeCodeModelCatalog({ setupLaneId: 'claude-api-key', secretValues: { apiKey: 'test-only-key' } }, {
    env: { BROWSER_SHELL_RADIUS_CLAUDE_HOME: '/tmp/claude-0286-model-test' },
    createAnthropicClient: () => ({ models: { list: async function* () {
      yield { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5' }
    } } }),
  })
  assert.deepEqual(catalog.models.map((model) => model.label), ['Sonnet 5.5'])
  assert.equal(catalog.models[0].providerDefault, true)
  assert.equal(catalog.models[0].available, true)
  assert.equal(catalog.defaultModel, catalog.models[0].id)
})

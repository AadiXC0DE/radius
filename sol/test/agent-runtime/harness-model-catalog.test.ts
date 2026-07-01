import assert from 'node:assert/strict'
import test from 'node:test'

import { createCodexRuntimeExtension } from '../../src/main/extensions/agent-harnesses/codex/index.ts'
import { BUNDLED_AGENT_HARNESS_SETTINGS_CONFIGS } from '../../src/main/extensions/agent-harnesses/bundled.ts'
import { createRuntimeManagedAgentExtensionRegistry } from '../../src/main/lib/agent-runtime/extensions/registry.ts'
import { parseAgentHarnessSettingsConfigSources } from '../../src/shared/agent-runtime/harness-settings-catalog.ts'
import {
  CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
  clampCodexBridgeIntelligenceLevelForRuntimeModel,
  codexReasoningEffortFromIntelligenceLevel,
  intelligenceOptionsForCodexBridgeRuntimeModel,
} from '../../src/shared/codex/codex-bridge-runtime.ts'

const noopDependencies = {
  startTurn: async () => {},
  abortTurn: () => {},
  steerTurn: () => {},
}

test('Codex harness extension owns the model catalog consumed by runtime UI', () => {
  const extension = createCodexRuntimeExtension(noopDependencies)
  const catalog = extension.models?.list()

  assert.equal(catalog?.provider, CODEX_BRIDGE_PROVIDER_ID)
  assert.equal(catalog?.defaultModel, CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID)
  assert.ok(catalog?.models.some((model) => model.id === CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID))
  assert.ok(catalog?.models.some((model) => model.id === 'codex-bridge/gpt-5.5'))
  assert.ok(catalog?.models.some((model) => model.label === 'GPT-5.5' && model.rank === 'Default'))
  assert.ok(catalog?.models.some((model) => model.label === 'GPT-5.4' && model.rank === 'Featured'))
  assert.equal(catalog?.models.some((model) => model.label === 'Codex config'), false)
  assert.ok(catalog?.models.every((model) => model.credentialSource === CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE))
  assert.ok(catalog?.models.every((model) => model.supportedThinkingLevels?.includes('off')))
  assert.ok(catalog?.models.every((model) => !model.supportedThinkingLevels?.includes('minimal')))
})

test('Codex harness reasoning levels treat minimal as thinking off', () => {
  assert.deepEqual(
    intelligenceOptionsForCodexBridgeRuntimeModel(CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID)
      .map((option) => option.id),
    ['off', 'low', 'medium', 'high', 'xhigh'],
  )
  assert.equal(codexReasoningEffortFromIntelligenceLevel('off'), null)
  assert.equal(codexReasoningEffortFromIntelligenceLevel('minimal'), null)
  assert.equal(
    clampCodexBridgeIntelligenceLevelForRuntimeModel(CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID, 'minimal'),
    'off',
  )
})

test('runtime extension registry exposes provider-keyed model catalogs', () => {
  const registry = createRuntimeManagedAgentExtensionRegistry([
    createCodexRuntimeExtension(noopDependencies),
  ])
  const catalogs = registry.listModelCatalogs()

  assert.equal(
    catalogs[CODEX_BRIDGE_PROVIDER_ID]?.defaultModel,
    CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  )
  assert.ok(catalogs[CODEX_BRIDGE_PROVIDER_ID]?.models.length)
})

test('Codex harness settings config exposes native setup lanes', () => {
  const configs = parseAgentHarnessSettingsConfigSources(BUNDLED_AGENT_HARNESS_SETTINGS_CONFIGS)
  const codex = configs.find((config) => config.id === 'codex')

  assert.equal(codex?.runtimeProvider, CODEX_BRIDGE_PROVIDER_ID)
  assert.equal(codex?.label, 'Codex')
  assert.equal(codex?.defaultSetupLane, 'codex-cli')
  assert.deepEqual(
    codex?.setupLanes.map((lane) => lane.id),
    ['codex-cli', 'codex-api-key'],
  )
  assert.equal(codex?.setupLanes[0]?.piProvider, undefined)
  assert.equal(codex?.setupLanes[0]?.label, 'CLI')
  assert.equal(codex?.setupLanes[0]?.description, 'Use Codex CLI login and config.toml')
  assert.equal(codex?.setupLanes[0]?.configTarget, 'codex-config-file')
  assert.equal(codex?.setupLanes[1]?.label, 'API key')
  assert.equal(codex?.setupLanes[1]?.credentialType, 'api-key')
  assert.equal(codex?.setupLanes[1]?.configTarget, 'codex-auth-file')
  assert.equal(codex?.advancedSetup?.file, 'config.toml')
  assert.equal(codex?.advancedSetup?.configTarget, 'codex-config-file')
  assert.equal(codex?.advancedSetup?.label, 'Codex config')
  assert.ok(codex?.settings.includes('Codex config.toml'))
  assert.ok(codex?.capabilities.includes('Browser tools'))
})

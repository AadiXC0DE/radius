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
  assert.deepEqual(catalog?.models.map((model) => model.credentialSource), [CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE])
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

test('Codex harness settings config owns settings auth lanes', () => {
  const configs = parseAgentHarnessSettingsConfigSources(BUNDLED_AGENT_HARNESS_SETTINGS_CONFIGS)
  const codex = configs.find((config) => config.id === 'codex')

  assert.equal(codex?.runtimeProvider, CODEX_BRIDGE_PROVIDER_ID)
  assert.equal(codex?.label, 'Codex')
  assert.equal(codex?.defaultAuthLane, 'codex-config')
  assert.deepEqual(
    codex?.authLanes.map((lane) => lane.id),
    ['codex-config'],
  )
  assert.equal(codex?.authLanes[0]?.piProvider, undefined)
  assert.equal(codex?.authLanes[0]?.label, 'Use Codex config')
  assert.equal(codex?.authLanes[0]?.description, 'Uses CODEX_HOME or ~/.codex for config and auth')
  assert.equal(codex?.authLanes[0]?.configTarget, 'codex-config-file')
  assert.equal(codex?.advancedSetup?.file, '~/.codex')
  assert.equal(codex?.advancedSetup?.configTarget, 'codex-home')
  assert.equal(codex?.advancedSetup?.label, 'Codex home')
  assert.ok(codex?.settings.includes('Codex config.toml'))
  assert.ok(codex?.capabilities.includes('Browser tools'))
})

import assert from 'node:assert/strict'
import test from 'node:test'

import { createCodexRuntimeExtension } from '../../src/main/extensions/agent-harnesses/codex/index.ts'
import { createRuntimeManagedAgentExtensionRegistry } from '../../src/main/lib/agent-runtime/extensions/registry.ts'
import {
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
} from '../../src/shared/codex/codex-bridge-runtime.ts'
import {
  PI_OPENAI_API_PROVIDER_ID,
  PI_OPENAI_CODEX_PROVIDER_ID,
} from '../../src/shared/pi/inference-providers.ts'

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
  assert.ok(catalog?.models.some((model) => model.credentialSource === PI_OPENAI_CODEX_PROVIDER_ID))
  assert.ok(catalog?.models.some((model) => model.credentialSource === PI_OPENAI_API_PROVIDER_ID))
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

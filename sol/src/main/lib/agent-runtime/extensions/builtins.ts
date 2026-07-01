import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import type { AgentHarnessModelCatalogListInput } from '@shared/agent-runtime/harness-model-catalog'

import { BUNDLED_AGENT_HARNESS_EXTENSIONS } from '@main/extensions/agent-harnesses/bundled.ts'
import { loadBundledAgentHarnessExtensions } from './loader.ts'
import { createRuntimeManagedAgentExtensionRegistry } from './registry.ts'

export const builtinRuntimeManagedAgentExtensionRegistry =
  createRuntimeManagedAgentExtensionRegistry(
    loadBundledAgentHarnessExtensions(BUNDLED_AGENT_HARNESS_EXTENSIONS),
  )

export function getBuiltinRuntimeManagedAgentExtensionForProvider(
  provider: BrowserShellRuntimeProvider,
) {
  return builtinRuntimeManagedAgentExtensionRegistry.getByProvider(provider)
}

export function listBuiltinRuntimeManagedAgentModelCatalogs(
  input: AgentHarnessModelCatalogListInput = {},
) {
  return builtinRuntimeManagedAgentExtensionRegistry.listModelCatalogs(input)
}

export function listBuiltinRuntimeManagedAgentRuntimeCatalogs(
  input: AgentHarnessModelCatalogListInput = {},
) {
  return builtinRuntimeManagedAgentExtensionRegistry.listRuntimeCatalogs(input)
}

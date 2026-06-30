import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'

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

import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import type {
  AgentHarnessModelCatalogListInput,
  AgentHarnessModelCatalogsByProvider,
} from '@shared/agent-runtime/harness-model-catalog'

import type { RuntimeManagedAgentExtension } from './types.ts'

export class RuntimeManagedAgentExtensionRegistry {
  private readonly byProvider = new Map<BrowserShellRuntimeProvider, RuntimeManagedAgentExtension>()
  private readonly providerByExtensionId = new Map<string, BrowserShellRuntimeProvider>()

  constructor(extensions: readonly RuntimeManagedAgentExtension[] = []) {
    for (const extension of extensions) {
      this.register(extension)
    }
  }

  register(extension: RuntimeManagedAgentExtension): void {
    const existingProvider = this.providerByExtensionId.get(extension.id)
    if (existingProvider && existingProvider !== extension.provider) {
      this.byProvider.delete(existingProvider)
    }
    this.byProvider.set(extension.provider, extension)
    this.providerByExtensionId.set(extension.id, extension.provider)
  }

  unregisterProvider(provider: BrowserShellRuntimeProvider): RuntimeManagedAgentExtension | null {
    const extension = this.byProvider.get(provider) ?? null
    if (!extension) return null
    this.byProvider.delete(provider)
    this.providerByExtensionId.delete(extension.id)
    return extension
  }

  unregisterExtension(id: string): RuntimeManagedAgentExtension | null {
    const provider = this.providerByExtensionId.get(id)
    if (!provider) return null
    return this.unregisterProvider(provider)
  }

  replaceAll(extensions: readonly RuntimeManagedAgentExtension[]): void {
    this.clear()
    for (const extension of extensions) {
      this.register(extension)
    }
  }

  clear(): void {
    this.byProvider.clear()
    this.providerByExtensionId.clear()
  }

  getByProvider(provider: BrowserShellRuntimeProvider): RuntimeManagedAgentExtension | null {
    return this.byProvider.get(provider) ?? null
  }

  list(): RuntimeManagedAgentExtension[] {
    return [...this.byProvider.values()]
  }

  listModelCatalogs(input: AgentHarnessModelCatalogListInput = {}): AgentHarnessModelCatalogsByProvider {
    const catalogs: AgentHarnessModelCatalogsByProvider = {}
    for (const extension of this.byProvider.values()) {
      const catalog = extension.models?.list(input)
      if (!catalog) continue
      catalogs[catalog.provider] = catalog
    }
    return catalogs
  }
}

export function createRuntimeManagedAgentExtensionRegistry(
  extensions: readonly RuntimeManagedAgentExtension[] = [],
): RuntimeManagedAgentExtensionRegistry {
  return new RuntimeManagedAgentExtensionRegistry(extensions)
}

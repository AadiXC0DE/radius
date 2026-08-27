import type { BrowserShellRuntimeProvider } from '@shared/chat/contracts'
import type {
  AgentHarnessModelCatalogListInput,
  AgentHarnessModelCatalogsByProvider,
  AgentHarnessRuntimeCatalogsByProvider,
  AgentHarnessRuntimeProviderRuntimeCatalog,
} from '@shared/agent-runtime/harness-model-catalog'
import {
  agentHarnessModelCatalogsFromRuntimeCatalogs as deriveModelCatalogsFromRuntimeCatalogs,
} from '@shared/agent-runtime/harness-model-catalog'
import { applyAgentHarnessModelPresentationPolicy } from '@shared/agent-runtime/harness-model-presentation-policy.ts'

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

  listRuntimeCatalogs(input: AgentHarnessModelCatalogListInput = {}): AgentHarnessRuntimeCatalogsByProvider {
    const catalogs: AgentHarnessRuntimeCatalogsByProvider = {}
    for (const extension of this.byProvider.values()) {
      const catalog = extension.models?.list(input)
      if (!catalog) continue
      // The commands facet is authoritative when present (it may curate down
      // to nothing); catalogs whose commands are static declare them on the
      // catalog itself (factory or manifest) and skip the facet.
      const commands = extension.commands ? extension.commands.list(input) : catalog.commands
      const merged: AgentHarnessRuntimeProviderRuntimeCatalog = {
        ...catalog,
        harnessId: catalog.harnessId ?? extension.id,
        label: catalog.label ?? extension.metadata?.label ?? extension.provider,
        shortLabel: catalog.shortLabel ?? catalog.label ?? extension.metadata?.label ?? extension.provider,
      }
      if (commands?.length) merged.commands = commands
      else delete merged.commands
      catalogs[catalog.provider] = applyAgentHarnessModelPresentationPolicy(merged)
    }
    return catalogs
  }

  listModelCatalogs(input: AgentHarnessModelCatalogListInput = {}): AgentHarnessModelCatalogsByProvider {
    return deriveModelCatalogsFromRuntimeCatalogs(this.listRuntimeCatalogs(input))
  }
}

export function createRuntimeManagedAgentExtensionRegistry(
  extensions: readonly RuntimeManagedAgentExtension[] = [],
): RuntimeManagedAgentExtensionRegistry {
  return new RuntimeManagedAgentExtensionRegistry(extensions)
}

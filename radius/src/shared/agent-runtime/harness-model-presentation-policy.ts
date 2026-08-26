import type { BrowserShellRuntimeProvider } from '../chat/contracts.ts'
import type {
  AgentHarnessModelPresentationPolicy,
  AgentHarnessRuntimeProviderRuntimeCatalog,
} from './harness-model-catalog.ts'

const MODEL_PRESENTATION_POLICIES: Partial<Record<BrowserShellRuntimeProvider, AgentHarnessModelPresentationPolicy>> = {
  'codex-bridge': {
    maxPrimaryModels: 3,
    primaryCanonicalModelIds: [
      'gpt-5.6-sol',
      'gpt-5.6-terra',
      'gpt-5.6-luna',
    ],
  },
  'claude-code': {
    maxPrimaryModels: 3,
    primaryCanonicalModelIds: [
      'claude-fable-5',
      'claude-opus-5',
      'claude-sonnet-5',
    ],
  },
}

export function agentHarnessModelPresentationPolicy(
  provider: BrowserShellRuntimeProvider,
): AgentHarnessModelPresentationPolicy | undefined {
  return MODEL_PRESENTATION_POLICIES[provider]
}

export function applyAgentHarnessModelPresentationPolicy(
  catalog: AgentHarnessRuntimeProviderRuntimeCatalog,
): AgentHarnessRuntimeProviderRuntimeCatalog {
  const presentationPolicy = agentHarnessModelPresentationPolicy(catalog.provider)
  if (!presentationPolicy) {
    const { presentationPolicy: _ignored, ...unconfiguredCatalog } = catalog
    return unconfiguredCatalog
  }
  return {
    ...catalog,
    presentationPolicy,
  }
}

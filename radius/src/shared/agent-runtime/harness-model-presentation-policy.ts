import type { BrowserShellRuntimeProvider } from '../chat/contracts.ts'
import {
  CODEX_BRIDGE_PROVIDER_ID,
  normalizeCodexBridgeModelDisplayLabel,
} from '../codex/codex-bridge-runtime.ts'
import type {
  AgentHarnessModelPresentationPolicy,
  AgentHarnessRuntimeProviderRuntimeCatalog,
} from './harness-model-catalog.ts'

const MODEL_PRESENTATION_POLICIES: Partial<Record<BrowserShellRuntimeProvider, AgentHarnessModelPresentationPolicy>> = {
  'codex-bridge': {
    maxPrimaryModels: 3,
    // Codex orders its live catalog. Pinning model generations here hides new
    // releases behind older models; remaining entries stay in More Models.
    primaryCanonicalModelIds: [],
  },
  'claude-code': {
    maxPrimaryModels: 3,
    primaryCanonicalModelIds: [
      'claude-fable-5-2',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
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
  const models = catalog.provider === CODEX_BRIDGE_PROVIDER_ID
    ? catalog.models.map((model) => ({
        ...model,
        label: normalizeCodexBridgeModelDisplayLabel(model.label),
      }))
    : catalog.models
  if (!presentationPolicy) {
    const { presentationPolicy: _ignored, ...unconfiguredCatalog } = catalog
    return { ...unconfiguredCatalog, models }
  }
  return {
    ...catalog,
    presentationPolicy,
    models,
  }
}

import type {
  AgentHarnessRuntimeModelOption,
  AgentHarnessRuntimeProviderModelCatalog,
} from '../agent-runtime/harness-model-catalog.ts'
import {
  CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE,
  CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  CODEX_BRIDGE_PROVIDER_ID,
  type CodexBridgeCredentialSource,
} from './codex-bridge-runtime.ts'

const CODEX_CONFIG_MODEL: AgentHarnessRuntimeModelOption = {
  id: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
  label: 'Codex config',
  description: 'Use the model, provider, profile, and auth configured by the Codex CLI.',
  thinking: false,
  supportsPrioritySpeed: false,
  rank: 'Default',
  credentialSource: CODEX_BRIDGE_CONFIG_CREDENTIAL_SOURCE,
}

export function modelsForCodexBridgeCredentialSource(
  credentialSource: CodexBridgeCredentialSource,
): AgentHarnessRuntimeModelOption[] {
  void credentialSource
  return [CODEX_CONFIG_MODEL]
}

export function createCodexBridgeModelCatalog(
  preferences?: Record<string, unknown> | null,
): AgentHarnessRuntimeProviderModelCatalog {
  void preferences
  return {
    provider: CODEX_BRIDGE_PROVIDER_ID,
    defaultModel: CODEX_BRIDGE_DEFAULT_RUNTIME_MODEL_ID,
    models: [CODEX_CONFIG_MODEL],
  }
}

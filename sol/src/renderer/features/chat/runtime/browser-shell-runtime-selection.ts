import type {
  BrowserShellChatMode,
  BrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
} from '@shared/pi/codex-runtime-settings'
import {
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'
import {
  CODEX_BRIDGE_PROVIDER_ID,
  codexCredentialSourceFromRuntimeModel,
  parseCodexBridgeRuntimeModel,
  isCodexBridgeRuntimeModel,
} from '@shared/codex/codex-bridge-runtime'
import {
  CLAUDE_CODE_PROVIDER_ID,
  CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
  claudeCodeRuntimeModelId,
  isClaudeCodeRuntimeModel,
} from '@shared/claude-code/claude-code-runtime'

import {
  DEFAULT_AGENT_RUNTIME_PROVIDER,
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  defaultModelForProvider,
  isEnabledRuntimeProvider,
  modelForDefaultPiInferenceProvider,
} from './browser-shell-runtime-provider-data'

export type BrowserShellRuntimeSelectionPatch = Partial<BrowserShellRuntimeSelection> | null | undefined

export const DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION: BrowserShellRuntimeSelection = {
  provider: DEFAULT_AGENT_RUNTIME_PROVIDER,
  model: defaultModelForProvider(DEFAULT_AGENT_RUNTIME_PROVIDER),
  credentialSource: CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE,
  intelligenceLevel: PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  speed: PI_CODEX_DEFAULT_SPEED,
  agentExecutionMode: 'no-project-browsing',
  permissionMode: 'default',
  chatMode: 'agent',
}

export function normalizeBrowserShellRuntimeProvider(
  provider?: BrowserShellRuntimeProvider | null,
): BrowserShellRuntimeProvider {
  const candidate = provider ?? undefined
  return isEnabledRuntimeProvider(candidate)
    ? candidate
    : DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.provider
}

export function normalizeBrowserShellChatMode(
  mode: BrowserShellChatMode | undefined,
  provider: BrowserShellRuntimeProvider,
): BrowserShellChatMode {
  return mode === 'plan' && (provider === 'pi' || provider === CODEX_BRIDGE_PROVIDER_ID || provider === CLAUDE_CODE_PROVIDER_ID) ? 'plan' : 'agent'
}

export function resolveRuntimeModelForDefaultInferenceProvider(
  model: string | null | undefined,
  defaultInferenceProvider: PiInferenceProviderId = PI_DEFAULT_INFERENCE_PROVIDER_ID,
): string {
  return modelForDefaultPiInferenceProvider(model, defaultInferenceProvider)
}

export function resolveDefaultProjectBrowserShellRuntimeSelection(
  defaultInferenceProvider: PiInferenceProviderId = PI_DEFAULT_INFERENCE_PROVIDER_ID,
): BrowserShellRuntimeSelection {
  void defaultInferenceProvider
  const model = defaultModelForProvider(DEFAULT_AGENT_RUNTIME_PROVIDER)
  const credentialSource = DEFAULT_AGENT_RUNTIME_PROVIDER === CODEX_BRIDGE_PROVIDER_ID
    ? codexCredentialSourceFromRuntimeModel(model)
    : CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE
  return {
    provider: DEFAULT_AGENT_RUNTIME_PROVIDER,
    model,
    credentialSource,
    intelligenceLevel: clampRuntimeIntelligenceLevelForRuntimeModel(model, PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL),
    speed: clampRuntimeSpeedForRuntimeModel(model, PI_CODEX_DEFAULT_SPEED),
    agentExecutionMode: 'project',
    permissionMode: DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.permissionMode,
    chatMode: DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.chatMode,
  }
}

export function resolveBrowserShellRuntimeSelection({
  patch,
  defaultInferenceProvider = PI_DEFAULT_INFERENCE_PROVIDER_ID,
}: {
  patch?: BrowserShellRuntimeSelectionPatch
  defaultInferenceProvider?: PiInferenceProviderId
} = {}): BrowserShellRuntimeSelection {
  const runtimePatch = patch ?? {}
  const provider = normalizeBrowserShellRuntimeProvider(runtimePatch.provider)
  const patchedModel = runtimePatch.model
  const model = provider === 'pi'
    ? resolveRuntimeModelForDefaultInferenceProvider(patchedModel, defaultInferenceProvider)
    : provider === CLAUDE_CODE_PROVIDER_ID
      ? claudeCodeRuntimeModelId(
        typeof patchedModel === 'string' && isClaudeCodeRuntimeModel(patchedModel)
          ? patchedModel
          : defaultModelForProvider(provider),
      )
      : (() => {
        const candidate = typeof patchedModel === 'string' && isCodexBridgeRuntimeModel(patchedModel)
          ? patchedModel
          : defaultModelForProvider(provider)
        return parseCodexBridgeRuntimeModel(candidate, runtimePatch.credentialSource).runtimeModelId
      })()
  const credentialSource = provider === CODEX_BRIDGE_PROVIDER_ID
    ? codexCredentialSourceFromRuntimeModel(model, runtimePatch.credentialSource)
    : provider === CLAUDE_CODE_PROVIDER_ID
      ? CLAUDE_CODE_DEFAULT_CREDENTIAL_SOURCE
      : undefined

  return {
    provider,
    model,
    ...(credentialSource ? { credentialSource } : {}),
    intelligenceLevel: clampRuntimeIntelligenceLevelForRuntimeModel(model, runtimePatch.intelligenceLevel),
    speed: clampRuntimeSpeedForRuntimeModel(model, runtimePatch.speed),
    agentExecutionMode: runtimePatch.agentExecutionMode
      ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.agentExecutionMode,
    permissionMode: runtimePatch.permissionMode
      ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.permissionMode,
    chatMode: normalizeBrowserShellChatMode(
      runtimePatch.chatMode ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.chatMode,
      provider,
    ),
  }
}

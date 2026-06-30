import type {
  BrowserShellChatMode,
  BrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import {
  clampPiCodexIntelligenceLevelForRuntimeModel,
  clampPiCodexSpeedForRuntimeModel,
} from '@shared/pi/codex-models'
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
  isCodexBridgeRuntimeModel,
} from '@shared/codex/codex-bridge-runtime'

import {
  defaultModelForProvider,
  isEnabledRuntimeProvider,
  modelForDefaultPiInferenceProvider,
} from './browser-shell-runtime-provider-data'

export type BrowserShellRuntimeSelectionPatch = Partial<BrowserShellRuntimeSelection> | null | undefined

export const DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION: BrowserShellRuntimeSelection = {
  provider: 'pi',
  model: defaultModelForProvider('pi'),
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
  return mode === 'plan' && (provider === 'pi' || provider === CODEX_BRIDGE_PROVIDER_ID) ? 'plan' : 'agent'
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
  const model = resolveRuntimeModelForDefaultInferenceProvider(undefined, defaultInferenceProvider)
  return {
    provider: 'pi',
    model,
    intelligenceLevel: clampPiCodexIntelligenceLevelForRuntimeModel(model, PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL),
    speed: clampPiCodexSpeedForRuntimeModel(model, PI_CODEX_DEFAULT_SPEED),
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
    : typeof patchedModel === 'string' && isCodexBridgeRuntimeModel(patchedModel)
      ? patchedModel
      : defaultModelForProvider(provider)

  return {
    provider,
    model,
    intelligenceLevel: clampPiCodexIntelligenceLevelForRuntimeModel(model, runtimePatch.intelligenceLevel),
    speed: clampPiCodexSpeedForRuntimeModel(model, runtimePatch.speed),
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

import type {
  BrowserShellChatMode,
  BrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import type { ChatInputModelSelection } from '@inspector/chat-ui'
import { PI_RUNTIME_PROVIDER_ID } from '@shared/chat/contracts'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
} from '@shared/pi/codex-runtime-settings'
import {
  PI_DEFAULT_INFERENCE_PROVIDER_ID,
  type PiInferenceProviderId,
} from '@shared/pi/inference-providers'
import {
  DEFAULT_AGENT_RUNTIME_PROVIDER,
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  credentialSourceForRuntimeModel,
  defaultModelForProvider,
  isRuntimeProvider,
  modelForDefaultPiInferenceProvider,
  providerForRuntimeModel,
  runtimeCatalogForProvider,
  runtimeModelForProvider,
} from './browser-shell-runtime-provider-data'

export type BrowserShellRuntimeSelectionPatch = Partial<BrowserShellRuntimeSelection> | null | undefined

export const DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION: BrowserShellRuntimeSelection = {
  provider: DEFAULT_AGENT_RUNTIME_PROVIDER,
  model: defaultModelForProvider(DEFAULT_AGENT_RUNTIME_PROVIDER),
  credentialSource: credentialSourceForRuntimeModel(
    DEFAULT_AGENT_RUNTIME_PROVIDER,
    defaultModelForProvider(DEFAULT_AGENT_RUNTIME_PROVIDER),
  ),
  intelligenceLevel: PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  speed: PI_CODEX_DEFAULT_SPEED,
  agentExecutionMode: 'no-project-browsing',
  permissionMode: 'default',
  chatMode: 'agent',
}

export function normalizeBrowserShellRuntimeProvider(
  provider?: BrowserShellRuntimeProvider | null,
): BrowserShellRuntimeProvider {
  const candidate = typeof provider === 'string' && provider.trim().length > 0
    ? provider.trim() as BrowserShellRuntimeProvider
    : undefined
  return candidate ?? DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION.provider
}

export function normalizeBrowserShellChatMode(
  mode: BrowserShellChatMode | undefined,
  provider: BrowserShellRuntimeProvider,
): BrowserShellChatMode {
  if (mode !== 'plan') return 'agent'
  if (provider === PI_RUNTIME_PROVIDER_ID) return 'plan'
  return runtimeCatalogForProvider(provider)?.chatModes?.includes('plan') === true ? 'plan' : 'agent'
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
  const credentialSource = credentialSourceForRuntimeModel(DEFAULT_AGENT_RUNTIME_PROVIDER, model)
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
  const model = runtimeModelForProvider(provider, runtimePatch.model, defaultInferenceProvider)
  const credentialSource = provider === PI_RUNTIME_PROVIDER_ID
    ? undefined
    : credentialSourceForRuntimeModel(provider, model) ?? runtimePatch.credentialSource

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
    ...(typeof runtimePatch.revision === 'number' ? { revision: runtimePatch.revision } : {}),
  }
}

export function resolveBrowserShellRuntimeSelectionForModelSelection({
  runtime,
  selection,
  defaultInferenceProvider = PI_DEFAULT_INFERENCE_PROVIDER_ID,
}: {
  runtime: BrowserShellRuntimeSelection
  selection?: ChatInputModelSelection | null
  defaultInferenceProvider?: PiInferenceProviderId
}): BrowserShellRuntimeSelection {
  if (!selection?.model) return runtime

  const inferredProvider = providerForRuntimeModel(selection.model)
  const nextProvider = selection.provider && isRuntimeProvider(selection.provider)
    ? selection.provider
    : inferredProvider && isRuntimeProvider(inferredProvider)
      ? inferredProvider
      : runtime.provider

  return resolveBrowserShellRuntimeSelection({
    patch: {
      ...runtime,
      provider: nextProvider,
      model: selection.model,
      credentialSource: selection.credentialSource,
      intelligenceLevel: clampRuntimeIntelligenceLevelForRuntimeModel(
        selection.model,
        runtime.intelligenceLevel,
      ),
      speed: clampRuntimeSpeedForRuntimeModel(selection.model, runtime.speed),
    },
    defaultInferenceProvider,
  })
}

import type { DefaultChatAgent } from '@shared/settings/contracts'
import {
  PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
  PI_CODEX_MODELS,
} from '@shared/pi/codex-models'

import type { BrowserShellRuntimeProvider } from '../host/browser-shell-chat-host'

export type RuntimeProviderModel = {
  id: string
  label: string
  description?: string
  thinking?: boolean
  rank?: string
  provider?: string
  disabled?: boolean
}

export type RuntimeProviderDataEntry = {
  label: string
  shortLabel: string
  defaultModel: string
  models: RuntimeProviderModel[]
}

export const RUNTIME_PROVIDER_DATA: Record<BrowserShellRuntimeProvider, RuntimeProviderDataEntry> = {
  pi: {
    label: 'Inference Provider',
    shortLabel: 'Provider',
    defaultModel: PI_CODEX_DEFAULT_RUNTIME_MODEL_ID,
    models: PI_CODEX_MODELS.map((model) => ({
      id: model.runtimeModelId,
      label: model.label,
      description: model.description,
      thinking: model.thinking,
      rank: model.rank,
      provider: 'pi',
    })),
  },
}

export const ENABLED_RUNTIME_PROVIDERS: readonly BrowserShellRuntimeProvider[] = [
  'pi',
]

const DEFAULT_CHAT_AGENT_PROVIDER: Record<DefaultChatAgent, BrowserShellRuntimeProvider> = {
  Pi: 'pi',
}

export function isRuntimeProvider(value: string): value is BrowserShellRuntimeProvider {
  return value in RUNTIME_PROVIDER_DATA
}

export function isEnabledRuntimeProvider(provider?: BrowserShellRuntimeProvider): provider is BrowserShellRuntimeProvider {
  return Boolean(provider && ENABLED_RUNTIME_PROVIDERS.includes(provider))
}

export function defaultModelForProvider(provider: BrowserShellRuntimeProvider): string {
  return RUNTIME_PROVIDER_DATA[provider].defaultModel
}

export function modelsForProvider(provider: BrowserShellRuntimeProvider): RuntimeProviderModel[] {
  return RUNTIME_PROVIDER_DATA[provider].models
}

export function providerForDefaultChatAgent(agent: DefaultChatAgent): BrowserShellRuntimeProvider {
  return DEFAULT_CHAT_AGENT_PROVIDER[agent]
}

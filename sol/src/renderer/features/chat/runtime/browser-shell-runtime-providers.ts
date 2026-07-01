import { createElement, type ReactNode } from 'react'
import type { ChatInputModelGroup, ChatInputModelOption, ChatInputProviderOption } from '@inspector/chat-ui'
import { Infinity as InfinityIcon, ListTodo } from 'lucide-react'
import { Claude, OpenAI, ZLM } from '@renderer/shared/inspector-stubs/ui'
import type {
  BrowserShellChatMode,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import { isPiCodexRuntimeModel, parsePiRuntimeModel } from '@shared/pi/codex-models'
import {
  getPiInferenceProviderDefinition,
  type PiInferenceProviderLogo,
} from '@shared/pi/inference-providers'
import {
  CODEX_BRIDGE_PROVIDER_ID,
  isCodexBridgeRuntimeModel,
} from '@shared/codex/codex-bridge-runtime'
import {
  CLAUDE_CODE_PROVIDER_ID,
  isClaudeCodeRuntimeModel,
} from '@shared/claude-code/claude-code-runtime'

import {
  ENABLED_RUNTIME_PROVIDERS,
  RUNTIME_PROVIDER_DATA,
  runtimeModelGroupsForModel,
} from './browser-shell-runtime-provider-data'

export {
  applyRuntimeProviderModelsFromSettingsPreferences,
  defaultModelForPiInferenceProvider,
  defaultModelForProvider,
  ENABLED_RUNTIME_PROVIDERS,
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  intelligenceOptionsForRuntimeModel,
  isEnabledRuntimeProvider,
  isRuntimeProvider,
  modelForDefaultPiInferenceProvider,
  modelsForPiInferenceProvider,
  modelsForProvider,
  modelsForRuntimeModel,
  providerForRuntimeModel,
  runtimeModelGroupsForModel,
  shouldShowIntelligenceControlForRuntimeModel,
  speedOptionsForRuntimeModel,
  providerForDefaultChatAgent,
} from './browser-shell-runtime-provider-data'
export {
  DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION,
  normalizeBrowserShellChatMode,
  normalizeBrowserShellRuntimeProvider,
  resolveBrowserShellRuntimeSelection,
  resolveRuntimeModelForDefaultInferenceProvider,
  type BrowserShellRuntimeSelectionPatch,
} from './browser-shell-runtime-selection'

export type RuntimeProviderEntry = {
  label: string
  shortLabel: string
  icon: ReactNode
  defaultModel: string
  models: ChatInputModelOption[]
}

const providerIcon = (provider: BrowserShellRuntimeProvider): ReactNode => {
  if (provider === CODEX_BRIDGE_PROVIDER_ID) return createElement(OpenAI, { className: 'size-3.5' })
  if (provider === CLAUDE_CODE_PROVIDER_ID) return createElement(Claude, { className: 'size-3.5' })
  return undefined
}

const piInferenceProviderIcon = (logo: PiInferenceProviderLogo): ReactNode => {
  if (logo === 'claude' || logo === 'anthropic') return createElement(Claude, { className: 'size-3.5' })
  if (logo === 'codex' || logo === 'openai' || logo === 'azureai') return createElement(OpenAI, { className: 'size-3.5' })
  if (logo === 'zai') return createElement(ZLM, { className: 'size-3.5' })
  return undefined
}

export const RUNTIME_PROVIDER_CATALOG: Record<BrowserShellRuntimeProvider, RuntimeProviderEntry> = {
  pi: {
    ...RUNTIME_PROVIDER_DATA.pi,
    icon: undefined,
  },
  [CODEX_BRIDGE_PROVIDER_ID]: {
    ...RUNTIME_PROVIDER_DATA[CODEX_BRIDGE_PROVIDER_ID],
    icon: providerIcon(CODEX_BRIDGE_PROVIDER_ID),
  },
  [CLAUDE_CODE_PROVIDER_ID]: {
    ...RUNTIME_PROVIDER_DATA[CLAUDE_CODE_PROVIDER_ID],
    icon: providerIcon(CLAUDE_CODE_PROVIDER_ID),
  },
}

export function isModelForProvider(provider: BrowserShellRuntimeProvider, model?: string | null): boolean {
  if (provider === CODEX_BRIDGE_PROVIDER_ID) return isCodexBridgeRuntimeModel(model)
  if (provider === CLAUDE_CODE_PROVIDER_ID) return isClaudeCodeRuntimeModel(model)
  return isPiCodexRuntimeModel(model)
}

export const PROVIDER_OPTIONS: ChatInputProviderOption[] = ENABLED_RUNTIME_PROVIDERS.map((id) => {
  const entry = RUNTIME_PROVIDER_CATALOG[id]
  return {
    id,
    label: entry.label,
    shortLabel: entry.shortLabel,
    icon: entry.icon,
  }
})

export function modelGroupsForRuntimeModel(model: string): ChatInputModelGroup[] {
  return runtimeModelGroupsForModel(model).map((group) => {
    const icon = group.provider === 'pi'
      ? piInferenceProviderIcon(getPiInferenceProviderDefinition(parsePiRuntimeModel(model).provider).logo)
      : providerIcon(group.provider)
    return {
      ...group,
      icon,
      options: group.options.map((option) => ({
        ...option,
        provider: option.provider ?? group.provider,
        credentialSource: option.credentialSource ?? group.credentialSource,
        icon,
      })),
    }
  })
}

export function isPlanModeProvider(provider: BrowserShellRuntimeProvider): boolean {
  return provider === CODEX_BRIDGE_PROVIDER_ID || provider === CLAUDE_CODE_PROVIDER_ID
}

export function chatModeOptionsForProvider(provider: BrowserShellRuntimeProvider): ChatInputProviderOption[] {
  return [
    {
      id: 'agent' satisfies BrowserShellChatMode,
      label: 'Agent',
      icon: createElement(InfinityIcon, { className: 'size-3.5' }),
    },
    {
      id: 'plan' satisfies BrowserShellChatMode,
      label: 'Plan',
      icon: createElement(ListTodo, { className: 'size-3.5' }),
      disabled: !isPlanModeProvider(provider),
    },
  ]
}

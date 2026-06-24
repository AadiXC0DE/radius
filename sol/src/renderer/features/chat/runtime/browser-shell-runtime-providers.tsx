import type * as React from 'react'
import type { ChatInputModelOption, ChatInputProviderOption } from '@inspector/chat-ui'
import { Infinity as InfinityIcon, ListTodo } from 'lucide-react'
import { Inspector } from '@renderer/shared/inspector-stubs/ui'
import type {
  BrowserShellChatMode,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import { isPiCodexRuntimeModel } from '@shared/pi/codex-models'

import {
  ENABLED_RUNTIME_PROVIDERS,
  RUNTIME_PROVIDER_DATA,
} from './browser-shell-runtime-provider-data'

export {
  applyRuntimeProviderModelsFromSettingsPreferences,
  defaultModelForPiInferenceProvider,
  defaultModelForProvider,
  ENABLED_RUNTIME_PROVIDERS,
  isEnabledRuntimeProvider,
  isRuntimeProvider,
  modelForDefaultPiInferenceProvider,
  modelsForPiInferenceProvider,
  modelsForProvider,
  modelsForRuntimeModel,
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
  icon: React.ReactNode
  defaultModel: string
  models: ChatInputModelOption[]
}

export const RUNTIME_PROVIDER_CATALOG: Record<BrowserShellRuntimeProvider, RuntimeProviderEntry> = {
  pi: {
    ...RUNTIME_PROVIDER_DATA.pi,
    icon: <Inspector className="size-4" />,
  },
}

export function isModelForProvider(provider: BrowserShellRuntimeProvider, model?: string | null): boolean {
  void provider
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

export function isPlanModeProvider(provider: BrowserShellRuntimeProvider): boolean {
  return provider === 'pi'
}

export function chatModeOptionsForProvider(provider: BrowserShellRuntimeProvider): ChatInputProviderOption[] {
  return [
    {
      id: 'agent' satisfies BrowserShellChatMode,
      label: 'Agent',
      icon: <InfinityIcon className="size-3.5" />,
    },
    {
      id: 'plan' satisfies BrowserShellChatMode,
      label: 'Plan',
      icon: <ListTodo className="size-3.5" />,
      disabled: !isPlanModeProvider(provider),
    },
  ]
}

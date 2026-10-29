import { createElement, useSyncExternalStore, type ReactNode } from 'react'
import type {
  ChatInputModelGroup,
  ChatInputModelOption,
  ChatInputProviderOption,
  ChatInputProviderStatusMap,
} from '@inspector/chat-ui'
import { Infinity as InfinityIcon, ListTodo } from 'lucide-react'
import { Claude, Cursor, OpenAI, ZLM } from '@renderer/shared/inspector-stubs/ui'
import type {
  BrowserShellChatMode,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import { PI_RUNTIME_PROVIDER_ID } from '@shared/chat/contracts'
import { parsePiRuntimeModel } from '@shared/pi/codex-models'
import {
  getPiInferenceProviderDefinition,
  type PiInferenceProviderLogo,
} from '@shared/pi/inference-providers'
import {
  CODEX_BRIDGE_PROVIDER_ID,
} from '@shared/codex/codex-bridge-runtime'
import {
  CLAUDE_CODE_PROVIDER_ID,
} from '@shared/claude-code/claude-code-runtime'
import {
  CURSOR_AGENT_PROVIDER_ID,
} from '@shared/cursor/cursor-agent-runtime'

import {
  getRuntimeProviderCatalogsVersion,
  isRuntimeModelForProvider,
  modelsForProvider,
  runtimeCatalogForProvider,
  runtimeModelGroupsForModel,
  subscribeToRuntimeProviderCatalogs,
} from './browser-shell-runtime-provider-data'

export {
  applyRuntimeProviderModelsFromSettingsPreferences,
  applyRuntimeProviderPresentationSeed,
  capabilitiesForRuntimeProvider,
  defaultModelForPiInferenceProvider,
  defaultModelForProvider,
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  credentialSourceForRuntimeModel,
  intelligenceOptionsForRuntimeModel,
  isEnabledRuntimeProvider,
  isRuntimeProvider,
  isRuntimeModelForProvider,
  modelForDefaultPiInferenceProvider,
  modelsForPiInferenceProvider,
  modelsForProvider,
  modelsForRuntimeModel,
  providerForRuntimeModel,
  runtimeModelGroupsForModel,
  runtimeModelForProvider,
  shouldShowIntelligenceControlForRuntimeModel,
  speedOptionsForRuntimeModel,
} from './browser-shell-runtime-provider-data'
export {
  DEFAULT_BROWSER_SHELL_RUNTIME_SELECTION,
  normalizeBrowserShellChatMode,
  normalizeBrowserShellRuntimeProvider,
  resolveBrowserShellRuntimeSelection,
  resolveBrowserShellRuntimeSelectionForModelSelection,
  resolveInitialRuntimeSelection,
  resolveRuntimeSelectionForConversation,
  runtimeSelectionForProviderExecution,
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
  if (provider === CURSOR_AGENT_PROVIDER_ID) return createElement(Cursor, { className: 'size-3.5' })
  return undefined
}

const piInferenceProviderIcon = (logo: PiInferenceProviderLogo): ReactNode => {
  if (logo === 'claude' || logo === 'anthropic') return createElement(Claude, { className: 'size-3.5' })
  if (logo === 'codex' || logo === 'openai' || logo === 'azureai') return createElement(OpenAI, { className: 'size-3.5' })
  if (logo === 'zai') return createElement(ZLM, { className: 'size-3.5' })
  return undefined
}

export function runtimeProviderEntry(provider: BrowserShellRuntimeProvider): RuntimeProviderEntry | undefined {
  const catalog = runtimeCatalogForProvider(provider)
  if (!catalog) return undefined
  const icon = providerIcon(provider)
  return {
    label: catalog.label,
    shortLabel: catalog.shortLabel,
    defaultModel: catalog.defaultModel,
    models: modelsForProvider(provider).map((model) => ({
      ...model,
      provider,
      icon,
    })),
    icon,
  }
}

export function isModelForProvider(provider: BrowserShellRuntimeProvider, model?: string | null): boolean {
  return isRuntimeModelForProvider(provider, model)
}

export function providerOptionsForRuntimeCatalog(): ChatInputProviderOption[] {
  return runtimeModelGroupsForModel('').map((group) => ({
    id: group.provider,
    label: group.label,
    shortLabel: group.shortLabel,
    icon: providerIcon(group.provider),
  }))
}

export function modelGroupsForRuntimeModel(
  model: string,
  provider?: BrowserShellRuntimeProvider | null,
): ChatInputModelGroup[] {
  return runtimeModelGroupsForModel(model, provider).map((group) => {
    const icon = group.provider === PI_RUNTIME_PROVIDER_ID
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

/**
 * Mark model groups and options whose provider is explicitly disconnected. Only an
 * explicit `false` disables — a missing status stays optimistic so the menu
 * doesn't flash disconnected before the first auth payload arrives. The T3
 * picker uses group connection state for its Connect view; disabled options
 * also protect legacy pickers. Keep the group navigable in both cases.
 */
export function modelGroupsWithProviderConnectionStatus(
  groups: ChatInputModelGroup[],
  connectionStatus: ChatInputProviderStatusMap | null | undefined,
): ChatInputModelGroup[] {
  if (!connectionStatus) return groups
  return groups.map((group) => {
    const providers = group.options.length ? group.options.map(option => option.provider ?? group.id) : [group.id]
    if (!providers.some(provider => connectionStatus[provider] === false)) {
      return group
    }
    return {
      ...group,
      connected: providers.every(provider => connectionStatus[provider] === false) ? false : group.connected,
      options: group.options.map((option) =>
        connectionStatus[option.provider ?? group.id] === false
          ? { ...option, disabled: true }
          : option,
      ),
    }
  })
}

/**
 * Flat-list variant of {@link modelGroupsWithProviderConnectionStatus} for
 * single-provider option lists (composer flat picker, user-message edit
 * picker), whose options may not carry their own `provider` field.
 */
export function modelOptionsWithProviderConnectionStatus(
  options: ChatInputModelOption[],
  provider: BrowserShellRuntimeProvider | null | undefined,
  connectionStatus: ChatInputProviderStatusMap | null | undefined,
): ChatInputModelOption[] {
  if (!connectionStatus) return options
  if (!options.some((option) => connectionStatus[option.provider ?? provider ?? ''] === false)) {
    return options
  }
  return options.map((option) =>
    connectionStatus[option.provider ?? provider ?? ''] === false
      ? { ...option, disabled: true }
      : option,
  )
}

/**
 * Re-render subscription for the module-level runtime catalog registry.
 * Include the returned version in the deps of any memo that calls the
 * catalog-reading helpers (modelGroupsForRuntimeModel, modelsForRuntimeModel,
 * intelligence/speed options…) — the registry mutates when host catalogs
 * arrive asynchronously, which model/provider deps alone never observe.
 */
export function useRuntimeProviderCatalogsVersion(): number {
  return useSyncExternalStore(
    subscribeToRuntimeProviderCatalogs,
    getRuntimeProviderCatalogsVersion,
    getRuntimeProviderCatalogsVersion,
  )
}

export function isPlanModeProvider(provider: BrowserShellRuntimeProvider): boolean {
  return runtimeCatalogForProvider(provider)?.chatModes?.includes('plan') === true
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

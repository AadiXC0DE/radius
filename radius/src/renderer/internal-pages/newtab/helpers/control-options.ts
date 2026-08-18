import type {
  BrowserShellChatMode,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider,
} from '@shared/chat/contracts'
import { permissionModeFromAgentPermissionSetting } from '@shared/chat/agent-permission-settings'
import {
  PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL,
  PI_CODEX_DEFAULT_SPEED,
  PI_CODEX_INTELLIGENCE_OPTIONS,
  PI_CODEX_SPEED_OPTIONS,
  type PiCodexIntelligenceLevel,
  type PiCodexSpeed,
} from '@shared/pi/codex-runtime-settings'
import {
  DEFAULT_AGENT_RUNTIME_PROVIDER,
  clampRuntimeIntelligenceLevelForRuntimeModel,
  clampRuntimeSpeedForRuntimeModel,
  defaultModelForProvider,
  enabledProviderForModel,
  intelligenceOptionsForRuntimeModel,
  modelsForProvider,
  providerForRuntimeModel,
  runtimeCatalogForProvider,
  shouldShowIntelligenceControlForRuntimeModel,
  speedOptionsForRuntimeModel,
} from '@renderer/features/chat/runtime/browser-shell-runtime-provider-data'

export type NewtabMenu = 'permissions' | 'model' | 'branch' | 'project' | null

export const PERMISSION_OPTIONS = [
  'Default permissions',
  'Ask every time',
  'Auto approve',
  'Bypass permissions',
] as const

export type PermissionOption = typeof PERMISSION_OPTIONS[number]
export type ModeOption = 'Agent' | 'Plan'

const PERMISSION_OPTION_TO_MODE: Record<PermissionOption, BrowserShellPermissionMode> = {
  'Default permissions': 'default',
  'Ask every time': 'ask',
  'Auto approve': 'auto-approve',
  'Bypass permissions': 'bypass',
}

export function permissionModeForLabel(label: PermissionOption): BrowserShellPermissionMode {
  return PERMISSION_OPTION_TO_MODE[label]
}

export function permissionLabelForMode(
  mode?: BrowserShellPermissionMode | null,
): PermissionOption {
  for (const option of PERMISSION_OPTIONS) {
    if (PERMISSION_OPTION_TO_MODE[option] === mode) return option
  }
  return PERMISSION_OPTIONS[0]
}

/**
 * The permission label a provider's new chat starts with: the declared
 * `[agents.<provider>] permissions` setting from ~/.radius/settings.toml when
 * present, otherwise the default option.
 */
export function declaredPermissionLabelForProvider(
  agentPermissions: Record<string, string> | undefined,
  provider: BrowserShellRuntimeProvider,
): PermissionOption {
  return permissionLabelForMode(
    permissionModeFromAgentPermissionSetting(agentPermissions?.[provider]) ?? 'default',
  )
}

const MODE_OPTION_TO_CHAT_MODE: Record<ModeOption, BrowserShellChatMode> = {
  Agent: 'agent',
  Plan: 'plan',
}

export function chatModeForLabel(label: ModeOption): BrowserShellChatMode {
  return MODE_OPTION_TO_CHAT_MODE[label]
}

/**
 * Resolve the runtime provider for a send from the *selected model*, not a
 * hardcoded default. The model id is the single source of truth, so a Claude
 * model routes to the Claude Code harness even from the newtab surface.
 */
export function providerForRuntimeModelId(runtimeModelId?: string | null): BrowserShellRuntimeProvider {
  return providerForRuntimeModel(runtimeModelId) ?? DEFAULT_AGENT_RUNTIME_PROVIDER
}

/**
 * The provider whose catalog the newtab model menu lists: the user's pick when
 * it belongs to a registered catalog, else the host-declared seed's provider
 * (~/.radius/settings.toml), else the bundled default. This is what lets a
 * declared non-Claude default (e.g. a codex-bridge model) drive the newtab
 * surface instead of being silently rejected against a hardcoded catalog.
 */
export function newtabProviderForSelection(
  selectedRuntimeModelId?: string | null,
  seedRuntimeModelId?: string | null,
): BrowserShellRuntimeProvider {
  return enabledProviderForModel(selectedRuntimeModelId)
    ?? enabledProviderForModel(seedRuntimeModelId)
    ?? DEFAULT_AGENT_RUNTIME_PROVIDER
}

export function isPlanModeAvailableForRuntimeModel(runtimeModelId?: string | null): boolean {
  const provider = providerForRuntimeModelId(runtimeModelId)
  return runtimeCatalogForProvider(provider)?.chatModes?.includes('plan') === true
}

export type ModelOption = {
  modelId: string
  runtimeModelId: string
  label: string
  description?: string
  thinking?: boolean
  supportsImages?: boolean
  supportsPrioritySpeed?: boolean
  rank?: string
  disabled?: boolean
}
export type IntelligenceOption = PiCodexIntelligenceLevel
export type SpeedOption = PiCodexSpeed

export const INTELLIGENCE_OPTIONS = PI_CODEX_INTELLIGENCE_OPTIONS
export const SPEED_OPTIONS = PI_CODEX_SPEED_OPTIONS
export const DEFAULT_INTELLIGENCE_OPTION = PI_CODEX_DEFAULT_INTELLIGENCE_LEVEL
export const DEFAULT_SPEED_OPTION = PI_CODEX_DEFAULT_SPEED

function modelIdFromRuntimeModelId(runtimeModelId: string): string {
  return runtimeModelId.split('/').pop() ?? runtimeModelId
}

export function newtabModelOptions(provider: BrowserShellRuntimeProvider): readonly ModelOption[] {
  return modelsForProvider(provider).map((model) => ({
    modelId: modelIdFromRuntimeModelId(model.id),
    runtimeModelId: model.id,
    label: model.label,
    description: model.description ?? '',
    thinking: model.thinking,
    supportsImages: true,
    supportsPrioritySpeed: model.supportsPrioritySpeed,
    rank: model.rank,
    disabled: model.disabled,
  }))
}

function fallbackNewtabModelOption(provider: BrowserShellRuntimeProvider): ModelOption {
  const runtimeModelId = defaultModelForProvider(provider)
  return {
    modelId: modelIdFromRuntimeModelId(runtimeModelId),
    runtimeModelId,
    label: runtimeModelId,
    description: '',
    thinking: true,
    supportsImages: true,
  }
}

export function newtabModelOptionForRuntimeModelId(
  provider: BrowserShellRuntimeProvider,
  runtimeModelId: string,
): ModelOption | undefined {
  return newtabModelOptions(provider)
    .find((model) => model.runtimeModelId === runtimeModelId)
}

export function defaultNewtabModelOption(provider: BrowserShellRuntimeProvider): ModelOption {
  const runtimeModelId = defaultModelForProvider(provider)
  const models = newtabModelOptions(provider)
  return models.find((model) => model.runtimeModelId === runtimeModelId)
    ?? models[0]
    ?? fallbackNewtabModelOption(provider)
}

/**
 * The runtime model id a newtab send should use: the picked model when it is
 * still offered by the provider's current catalog, else the seed, else the
 * catalog default. Membership is re-checked against the live catalog so a
 * stale pick (e.g. a model removed by a settings-driven catalog update)
 * falls back.
 */
export function newtabRuntimeModelId(
  provider: BrowserShellRuntimeProvider,
  selectedRuntimeModelId?: string | null,
  seedRuntimeModelId?: string | null,
): string {
  const models = newtabModelOptions(provider)
  const isOffered = (candidate?: string | null): candidate is string =>
    Boolean(candidate && models.some((model) => model.runtimeModelId === candidate))
  if (isOffered(selectedRuntimeModelId)) return selectedRuntimeModelId
  if (isOffered(seedRuntimeModelId)) return seedRuntimeModelId
  return defaultModelForProvider(provider)
}

export function primaryNewtabModelOptions(provider: BrowserShellRuntimeProvider): readonly ModelOption[] {
  const models = newtabModelOptions(provider)
  const defaultRuntimeModelId = defaultModelForProvider(provider)
  const defaultModel = models.find((model) => model.runtimeModelId === defaultRuntimeModelId)
  const featured = models
    .filter((model) => model.rank === 'Default' || model.rank === 'Featured')
  const primary = featured.length > 0 ? featured : models.slice(0, 2)
  return defaultModel
    ? [defaultModel, ...primary.filter((model) => model.runtimeModelId !== defaultModel.runtimeModelId)]
    : primary
}

export function otherNewtabModelOptions(provider: BrowserShellRuntimeProvider): readonly ModelOption[] {
  const primaryModels = new Set(
    primaryNewtabModelOptions(provider).map((model) => model.runtimeModelId),
  )
  return newtabModelOptions(provider)
    .filter((model) => !primaryModels.has(model.runtimeModelId))
}

export function fastNewtabModelOptions(provider: BrowserShellRuntimeProvider): readonly ModelOption[] {
  return newtabModelOptions(provider)
    .filter((model) => model.supportsPrioritySpeed === true)
}

export function compactModelLabel(label: string): string {
  return label.replace(/^GPT[-\s]*/i, '')
}

export function intelligenceLabelForId(id: IntelligenceOption): string {
  if (id === 'max') return 'Max'
  return INTELLIGENCE_OPTIONS.find((option) => option.id === id)?.label ?? 'Extra High'
}

export function intelligenceOptionsForModelId(runtimeModelId: string) {
  return intelligenceOptionsForRuntimeModel(runtimeModelId)
}

export function speedOptionsForModelId(runtimeModelId: string) {
  return speedOptionsForRuntimeModel(runtimeModelId)
}

export function shouldShowIntelligenceForModelId(runtimeModelId: string): boolean {
  return shouldShowIntelligenceControlForRuntimeModel(runtimeModelId)
}

export function clampIntelligenceForModelId(
  runtimeModelId: string,
  level?: string | null,
): IntelligenceOption {
  return clampRuntimeIntelligenceLevelForRuntimeModel(runtimeModelId, level)
}

export function clampSpeedForModelId(
  runtimeModelId: string,
  speed?: string | null,
): SpeedOption {
  return clampRuntimeSpeedForRuntimeModel(runtimeModelId, speed)
}

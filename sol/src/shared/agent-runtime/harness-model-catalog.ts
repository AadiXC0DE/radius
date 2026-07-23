import type {
  BrowserShellChatMode,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider,
} from '../chat/contracts.ts'
import type { BrowserShellChatCapabilities } from '../chat/capabilities.ts'
import type { PiCodexIntelligenceLevel } from '../pi/codex-runtime-settings.ts'
import {
  normalizeAgentHarnessSlashCommands,
  type AgentHarnessSlashCommand,
} from './harness-slash-commands.ts'

/**
 * Composer fallback levels for harness thinking models that don't declare an
 * explicit `supportedThinkingLevels` list. Shared so the main-process
 * settings pane and the renderer composer always offer the same option set.
 */
export const DEFAULT_AGENT_HARNESS_INTELLIGENCE_LEVELS: readonly PiCodexIntelligenceLevel[] = [
  'off',
  'low',
  'medium',
  'high',
  'xhigh',
]

/** Display label for a harness thinking/effort level id. */
export function intelligenceLabelForLevel(level: string): string {
  return level === 'xhigh'
    ? 'Extra High'
    : level.slice(0, 1).toUpperCase() + level.slice(1)
}

export type AgentHarnessRuntimeModelOption = {
  id: string
  label: string
  description?: string
  thinking?: boolean
  supportedThinkingLevels?: readonly string[]
  supportsPrioritySpeed?: boolean
  rank?: string
  credentialSource?: string
  disabled?: boolean
}

export type AgentHarnessRuntimeComposerControls = {
  intelligence?: boolean
  speed?: boolean
}

export type AgentHarnessRuntimeChatCapabilities = Partial<BrowserShellChatCapabilities>

/**
 * Permission-mode support a harness declares on its catalog. Modes listed in
 * `unsupportedModes` render disabled in the composer permission selector —
 * e.g. cursor lists 'ask' because its SDK has no interactive approval
 * round-trip (escalations are denied headlessly, never prompted). The host
 * branches only on this declaration; there are no per-provider special cases.
 */
export type AgentHarnessRuntimePermissionCapabilities = {
  unsupportedModes?: readonly BrowserShellPermissionMode[]
}

export type AgentHarnessRuntimeProviderRuntimeCatalog = {
  provider: BrowserShellRuntimeProvider
  harnessId?: string
  label: string
  shortLabel: string
  /**
   * Brand mark id the transcript uses for this harness's rows (subagents,
   * questions) — resolved against the shared brand-icon registry in chat-ui,
   * with a generic glyph fallback for ids/providers it doesn't know.
   */
  brand?: string
  defaultModel: string
  chatModes?: readonly BrowserShellChatMode[]
  composerControls?: AgentHarnessRuntimeComposerControls
  capabilities?: AgentHarnessRuntimeChatCapabilities
  permissions?: AgentHarnessRuntimePermissionCapabilities
  /** Slash commands the harness elevates into the composer `/` popup. */
  commands?: readonly AgentHarnessSlashCommand[]
  models: readonly AgentHarnessRuntimeModelOption[]
}

export type AgentHarnessRuntimeProviderModelCatalog = AgentHarnessRuntimeProviderRuntimeCatalog

export type AgentHarnessRuntimeCatalogsByProvider = Partial<
  Record<BrowserShellRuntimeProvider, AgentHarnessRuntimeProviderRuntimeCatalog>
>

export type AgentHarnessModelCatalogsByProvider = Partial<
  Record<BrowserShellRuntimeProvider, AgentHarnessRuntimeProviderModelCatalog>
>

export type AgentHarnessModelCatalogListInput = {
  preferences?: Record<string, unknown> | null | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

function optionalStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const entries = value
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map((entry) => entry.trim())
  return entries.length > 0 ? entries : undefined
}

function normalizeChatModes(value: unknown): readonly BrowserShellChatMode[] | undefined {
  if (!Array.isArray(value)) return undefined
  const entries = value.filter((entry): entry is BrowserShellChatMode =>
    entry === 'agent' || entry === 'plan',
  )
  return entries.length > 0 ? [...new Set(entries)] : undefined
}

function normalizeComposerControls(value: unknown): AgentHarnessRuntimeComposerControls | undefined {
  if (!isRecord(value)) return undefined
  const intelligence = optionalBoolean(value.intelligence)
  const speed = optionalBoolean(value.speed)
  if (intelligence === undefined && speed === undefined) return undefined
  return {
    ...(intelligence !== undefined ? { intelligence } : {}),
    ...(speed !== undefined ? { speed } : {}),
  }
}

function normalizeCapabilities(value: unknown): AgentHarnessRuntimeChatCapabilities | undefined {
  if (!isRecord(value)) return undefined
  const capabilities: AgentHarnessRuntimeChatCapabilities = {}
  for (const key of ['images', 'attachments', 'pdfs', 'mcp', 'skills', 'checkpoints'] as const) {
    const normalized = optionalBoolean(value[key])
    if (normalized !== undefined) capabilities[key] = normalized
  }
  return Object.keys(capabilities).length > 0 ? capabilities : undefined
}

function normalizePermissions(value: unknown): AgentHarnessRuntimePermissionCapabilities | undefined {
  if (!isRecord(value)) return undefined
  const raw = value.unsupportedModes
  if (!Array.isArray(raw)) return undefined
  const unsupportedModes = raw.filter((entry): entry is BrowserShellPermissionMode =>
    entry === 'default' || entry === 'ask' || entry === 'auto-approve' || entry === 'bypass',
  )
  return unsupportedModes.length > 0 ? { unsupportedModes: [...new Set(unsupportedModes)] } : undefined
}

function normalizeModelOption(value: unknown): AgentHarnessRuntimeModelOption | null {
  if (!isRecord(value)) return null
  const id = optionalString(value.id)
  const label = optionalString(value.label)
  if (!id || !label) return null
  const description = optionalString(value.description)
  const thinking = optionalBoolean(value.thinking)
  const supportedThinkingLevels = optionalStringArray(value.supportedThinkingLevels)
  const supportsPrioritySpeed = optionalBoolean(value.supportsPrioritySpeed)
  const rank = optionalString(value.rank)
  const credentialSource = optionalString(value.credentialSource)
  const disabled = optionalBoolean(value.disabled)

  return {
    id,
    label,
    ...(description ? { description } : {}),
    ...(thinking !== undefined ? { thinking } : {}),
    ...(supportedThinkingLevels ? { supportedThinkingLevels } : {}),
    ...(supportsPrioritySpeed !== undefined ? { supportsPrioritySpeed } : {}),
    ...(rank ? { rank } : {}),
    ...(credentialSource ? { credentialSource } : {}),
    ...(disabled !== undefined ? { disabled } : {}),
  }
}

function normalizeCatalog(
  key: string,
  value: unknown,
): AgentHarnessRuntimeProviderRuntimeCatalog | null {
  if (!isRecord(value)) return null
  const provider = optionalString(value.provider) ?? key
  const harnessId = optionalString(value.harnessId)
  const label = optionalString(value.label) ?? provider
  const shortLabel = optionalString(value.shortLabel) ?? label
  const brand = optionalString(value.brand)
  const defaultModel = optionalString(value.defaultModel)
  const rawModels = value.models
  if (!defaultModel || !Array.isArray(rawModels)) return null
  const composerControls = normalizeComposerControls(value.composerControls)
  const chatModes = normalizeChatModes(value.chatModes)
  const capabilities = normalizeCapabilities(value.capabilities)
  const permissions = normalizePermissions(value.permissions)
  const commands = normalizeAgentHarnessSlashCommands(value.commands)
  const models = rawModels
    .map(normalizeModelOption)
    .filter((model): model is AgentHarnessRuntimeModelOption => Boolean(model))
  if (models.length === 0) return null

  return {
    provider: provider as BrowserShellRuntimeProvider,
    ...(harnessId ? { harnessId } : {}),
    label,
    shortLabel,
    ...(brand ? { brand } : {}),
    defaultModel,
    ...(chatModes ? { chatModes } : {}),
    ...(composerControls ? { composerControls } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(permissions ? { permissions } : {}),
    ...(commands ? { commands } : {}),
    models,
  }
}

export function normalizeAgentHarnessRuntimeCatalogs(
  value: unknown,
): AgentHarnessRuntimeCatalogsByProvider {
  if (!isRecord(value)) return {}
  const catalogs: AgentHarnessRuntimeCatalogsByProvider = {}
  for (const [key, rawCatalog] of Object.entries(value)) {
    const catalog = normalizeCatalog(key, rawCatalog)
    if (catalog) catalogs[catalog.provider] = catalog
  }
  return catalogs
}

export function agentHarnessModelCatalogsFromRuntimeCatalogs(
  catalogs: AgentHarnessRuntimeCatalogsByProvider,
): AgentHarnessModelCatalogsByProvider {
  return { ...catalogs }
}

export function normalizeAgentHarnessModelCatalogs(
  value: unknown,
): AgentHarnessModelCatalogsByProvider {
  return agentHarnessModelCatalogsFromRuntimeCatalogs(
    normalizeAgentHarnessRuntimeCatalogs(value),
  )
}

export function agentHarnessRuntimeCatalogsFromSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): AgentHarnessRuntimeCatalogsByProvider {
  const runtimeCatalogs = normalizeAgentHarnessRuntimeCatalogs(preferences?.agentHarnessRuntimeCatalogs)
  if (Object.keys(runtimeCatalogs).length > 0) return runtimeCatalogs
  return normalizeAgentHarnessRuntimeCatalogs(preferences?.agentHarnessModelCatalogs)
}

export function agentHarnessModelCatalogsFromSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): AgentHarnessModelCatalogsByProvider {
  return agentHarnessModelCatalogsFromRuntimeCatalogs(
    agentHarnessRuntimeCatalogsFromSettingsPreferences(preferences),
  )
}

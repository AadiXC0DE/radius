import type { BrowserShellRuntimeProvider } from '../chat/contracts.ts'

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

export type AgentHarnessRuntimeProviderModelCatalog = {
  provider: BrowserShellRuntimeProvider
  defaultModel: string
  models: readonly AgentHarnessRuntimeModelOption[]
}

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
): AgentHarnessRuntimeProviderModelCatalog | null {
  if (!isRecord(value)) return null
  const provider = optionalString(value.provider) ?? key
  const defaultModel = optionalString(value.defaultModel)
  const rawModels = value.models
  if (!defaultModel || !Array.isArray(rawModels)) return null
  const models = rawModels
    .map(normalizeModelOption)
    .filter((model): model is AgentHarnessRuntimeModelOption => Boolean(model))
  if (models.length === 0) return null

  return {
    provider: provider as BrowserShellRuntimeProvider,
    defaultModel,
    models,
  }
}

export function normalizeAgentHarnessModelCatalogs(
  value: unknown,
): AgentHarnessModelCatalogsByProvider {
  if (!isRecord(value)) return {}
  const catalogs: AgentHarnessModelCatalogsByProvider = {}
  for (const [key, rawCatalog] of Object.entries(value)) {
    const catalog = normalizeCatalog(key, rawCatalog)
    if (catalog) catalogs[catalog.provider] = catalog
  }
  return catalogs
}

export function agentHarnessModelCatalogsFromSettingsPreferences(
  preferences: Record<string, unknown> | null | undefined,
): AgentHarnessModelCatalogsByProvider {
  return normalizeAgentHarnessModelCatalogs(preferences?.agentHarnessModelCatalogs)
}

import type {
  BrowserShellChatMode,
  BrowserShellPermissionMode,
  BrowserShellRuntimeProvider,
  BrowserShellRuntimeSelection,
} from '@shared/chat/contracts'
import type { PiCodexIntelligenceLevel, PiCodexSpeed } from '@shared/pi/codex-runtime-settings'

export const NEWTAB_PRESENTATION_SEED_QUERY_PARAM = 'radiusPresentationSeed'
export const NEWTAB_PRESENTATION_SEED_STORAGE_KEY = 'radius:newtab-presentation-seed:v1'
export const NEWTAB_PRESENTATION_COLOR_QUERY_PARAM = 'radiusColorHex'
export const NEWTAB_PRESENTATION_PRIVATE_QUERY_PARAM = 'radiusOffTheRecord'

export interface NewtabPresentationSeed {
  schemaVersion: 1
  generation: string
  profile: {
    id: string
    colorId: string
    colorHex: string
    offTheRecord: boolean
  }
  runtime: {
    selection: BrowserShellRuntimeSelection
    modelLabel: string
    intelligenceLabel: string
    intelligenceBars: number
    showIntelligence: boolean
  }
}

export type NewtabPresentationSeedInput = Omit<NewtabPresentationSeed, 'schemaVersion' | 'generation'>

export interface NewtabPresentationSeedStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isColorHex(value: string): boolean {
  return /^#[\da-f]{6}$/iu.test(value)
}

function stablePermissionModes(value: unknown): Record<string, BrowserShellPermissionMode> | undefined {
  if (!isRecord(value)) return undefined
  const entries = Object.entries(value)
    .flatMap(([provider, mode]) => {
      const normalizedProvider = provider.trim()
      if (!normalizedProvider || !isPermissionMode(mode)) return []
      return [[normalizedProvider, mode] as const]
    })
    .sort(([left], [right]) => left.localeCompare(right))
  return entries.length > 0 ? Object.fromEntries(entries) : undefined
}

function isPermissionMode(value: unknown): value is BrowserShellPermissionMode {
  return value === 'auto-approve' || value === 'ask' || value === 'default' || value === 'bypass'
}

function normalizeRuntimeSelection(value: unknown): BrowserShellRuntimeSelection | null {
  if (!isRecord(value)) return null
  const provider = readString(value.provider)
  const model = readString(value.model)
  const intelligenceLevel = readString(value.intelligenceLevel)
  const speed = readString(value.speed)
  const agentExecutionMode = value.agentExecutionMode
  if (
    !provider ||
    !model ||
    !intelligenceLevel ||
    !speed ||
    (agentExecutionMode !== 'project' && agentExecutionMode !== 'no-project-browsing')
  ) {
    return null
  }

  const credentialSource = readString(value.credentialSource)
  const chatMode: BrowserShellChatMode | undefined =
    value.chatMode === 'agent' || value.chatMode === 'plan' ? value.chatMode : undefined
  const permissionMode = isPermissionMode(value.permissionMode) ? value.permissionMode : undefined
  const permissionModeByProvider = stablePermissionModes(value.permissionModeByProvider)

  return {
    provider: provider as BrowserShellRuntimeProvider,
    model,
    ...(credentialSource ? { credentialSource } : {}),
    intelligenceLevel: intelligenceLevel as PiCodexIntelligenceLevel,
    speed: speed as PiCodexSpeed,
    agentExecutionMode,
    ...(chatMode ? { chatMode } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(permissionModeByProvider ? { permissionModeByProvider } : {}),
  }
}

function normalizedSeedInput(value: unknown): NewtabPresentationSeedInput | null {
  if (!isRecord(value) || !isRecord(value.profile) || !isRecord(value.runtime)) return null
  const profileId = readString(value.profile.id)
  const colorId = readString(value.profile.colorId)
  const colorHex = readString(value.profile.colorHex)
  const selection = normalizeRuntimeSelection(value.runtime.selection)
  const modelLabel = readString(value.runtime.modelLabel)
  const intelligenceLabel = readString(value.runtime.intelligenceLabel)
  const intelligenceBars = Number(value.runtime.intelligenceBars)
  if (
    !profileId ||
    !colorId ||
    !isColorHex(colorHex) ||
    !selection ||
    !modelLabel ||
    !intelligenceLabel ||
    !Number.isInteger(intelligenceBars)
  ) {
    return null
  }

  return {
    profile: {
      id: profileId,
      colorId,
      colorHex,
      offTheRecord: value.profile.offTheRecord === true,
    },
    runtime: {
      selection,
      modelLabel,
      intelligenceLabel,
      intelligenceBars: Math.max(0, Math.min(4, intelligenceBars)),
      showIntelligence: value.runtime.showIntelligence !== false,
    },
  }
}

function generationForSeed(input: NewtabPresentationSeedInput): string {
  const serialized = JSON.stringify(input)
  let hash = 0x811c9dc5
  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= serialized.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `presentation:${(hash >>> 0).toString(16).padStart(8, '0')}`
}

export function createNewtabPresentationSeed(
  input: NewtabPresentationSeedInput,
): NewtabPresentationSeed {
  const normalized = normalizedSeedInput(input)
  if (!normalized) throw new Error('Invalid new-tab presentation seed input')
  return {
    schemaVersion: 1,
    generation: generationForSeed(normalized),
    ...normalized,
  }
}

export function parseNewtabPresentationSeed(value: unknown): NewtabPresentationSeed | null {
  if (!isRecord(value) || value.schemaVersion !== 1) return null
  const normalized = normalizedSeedInput(value)
  if (!normalized) return null
  const expectedGeneration = generationForSeed(normalized)
  if (readString(value.generation) !== expectedGeneration) return null
  return {
    schemaVersion: 1,
    generation: expectedGeneration,
    ...normalized,
  }
}

export function withNewtabPresentationSeed(
  rawUrl: string,
  seed: NewtabPresentationSeed | null | undefined,
): string {
  if (!seed) return rawUrl
  try {
    const url = new URL(rawUrl)
    url.searchParams.set(NEWTAB_PRESENTATION_SEED_QUERY_PARAM, JSON.stringify(seed))
    url.searchParams.set(NEWTAB_PRESENTATION_COLOR_QUERY_PARAM, seed.profile.colorHex)
    url.searchParams.set(
      NEWTAB_PRESENTATION_PRIVATE_QUERY_PARAM,
      seed.profile.offTheRecord ? '1' : '0',
    )
    return url.toString()
  } catch {
    return rawUrl
  }
}

export function readNewtabPresentationSeedFromUrl(rawUrl: string): NewtabPresentationSeed | null {
  try {
    const encoded = new URL(rawUrl).searchParams.get(NEWTAB_PRESENTATION_SEED_QUERY_PARAM)
    if (!encoded) return null
    return parseNewtabPresentationSeed(JSON.parse(encoded) as unknown)
  } catch {
    return null
  }
}

export function stripNewtabPresentationSeedFromUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl)
    url.searchParams.delete(NEWTAB_PRESENTATION_SEED_QUERY_PARAM)
    url.searchParams.delete(NEWTAB_PRESENTATION_COLOR_QUERY_PARAM)
    url.searchParams.delete(NEWTAB_PRESENTATION_PRIVATE_QUERY_PARAM)
    return url.toString()
  } catch {
    return rawUrl
  }
}

export function cacheNewtabPresentationSeed(
  storage: NewtabPresentationSeedStorage | null | undefined,
  seed: NewtabPresentationSeed,
): void {
  if (!storage) return
  try {
    storage.setItem(NEWTAB_PRESENTATION_SEED_STORAGE_KEY, JSON.stringify(seed))
  } catch {
    // Private/locked-down contexts may reject storage; the URL seed still works.
  }
}

export function readCachedNewtabPresentationSeed(
  storage: NewtabPresentationSeedStorage | null | undefined,
): NewtabPresentationSeed | null {
  if (!storage) return null
  try {
    const raw = storage.getItem(NEWTAB_PRESENTATION_SEED_STORAGE_KEY)
    return raw ? parseNewtabPresentationSeed(JSON.parse(raw) as unknown) : null
  } catch {
    return null
  }
}

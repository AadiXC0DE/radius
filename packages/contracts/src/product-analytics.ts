export const SOL_PRODUCT_ANALYTICS_EVENT_NAMES = [
  'sol_message_sent',
  'sol_search_executed',
  'sol_active_interval',
] as const

export type SolProductAnalyticsEventName = typeof SOL_PRODUCT_ANALYTICS_EVENT_NAMES[number]

export type SolAnalyticsProviderCategory = 'anthropic' | 'openai' | 'other' | 'unknown'
export type SolSearchProviderCategory = 'google' | 'duckduckgo' | 'bing' | 'custom' | 'agent'

export type SolProductAnalyticsCapture =
  | {
      event: 'sol_message_sent'
      properties: {
        provider: SolAnalyticsProviderCategory
        hasAttachments: boolean
        hasMentions: boolean
      }
    }
  | {
      event: 'sol_search_executed'
      properties: {
        kind: 'browser' | 'agent'
        entryPoint: 'typed' | 'suggestion' | 'agent_tool'
        provider: SolSearchProviderCategory
      }
    }
  | {
      event: 'sol_active_interval'
      properties: {
        activeSeconds: number
      }
    }

export type SolProductAnalyticsBatchEvent = SolProductAnalyticsCapture & {
  eventId: string
  occurredAt: string
  appVersion: string
  releaseChannel: string
  platform: 'darwin' | 'linux' | 'win32' | 'other'
  arch: 'arm64' | 'x64' | 'other'
}

const ANALYTICS_PROVIDERS = new Set<SolAnalyticsProviderCategory>([
  'anthropic',
  'openai',
  'other',
  'unknown',
])
const SEARCH_PROVIDERS = new Set<SolSearchProviderCategory>([
  'google',
  'duckduckgo',
  'bing',
  'custom',
  'agent',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function normalizeSolAnalyticsProvider(value: unknown): SolAnalyticsProviderCategory {
  if (typeof value !== 'string') return 'unknown'
  const normalized = value.trim().toLowerCase()
  if (normalized.includes('anthropic') || normalized.includes('claude')) return 'anthropic'
  if (normalized.includes('openai') || normalized.includes('codex')) return 'openai'
  return normalized ? 'other' : 'unknown'
}

export function normalizeSolSearchProvider(value: unknown): SolSearchProviderCategory {
  if (typeof value !== 'string') return 'custom'
  const normalized = value.trim().toLowerCase()
  if (normalized === 'google') return 'google'
  if (normalized === 'duckduckgo') return 'duckduckgo'
  if (normalized === 'bing') return 'bing'
  if (normalized === 'agent') return 'agent'
  return 'custom'
}

export function isSolAgentWebSearchTool(toolName: unknown): boolean {
  if (typeof toolName !== 'string') return false
  const normalized = toolName.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  return normalized === 'websearch' || normalized === 'codexwebsearch'
}

export function normalizeSolProductAnalyticsCapture(
  value: unknown,
): SolProductAnalyticsCapture | null {
  if (!isRecord(value) || typeof value.event !== 'string' || !isRecord(value.properties)) {
    return null
  }

  const properties = value.properties
  switch (value.event) {
    case 'sol_message_sent': {
      if (
        typeof properties.provider !== 'string' ||
        !ANALYTICS_PROVIDERS.has(properties.provider as SolAnalyticsProviderCategory) ||
        typeof properties.hasAttachments !== 'boolean' ||
        typeof properties.hasMentions !== 'boolean'
      ) {
        return null
      }
      return {
        event: 'sol_message_sent',
        properties: {
          provider: properties.provider as SolAnalyticsProviderCategory,
          hasAttachments: properties.hasAttachments,
          hasMentions: properties.hasMentions,
        },
      }
    }
    case 'sol_search_executed': {
      if (
        (properties.kind !== 'browser' && properties.kind !== 'agent') ||
        (properties.entryPoint !== 'typed' &&
          properties.entryPoint !== 'suggestion' &&
          properties.entryPoint !== 'agent_tool') ||
        typeof properties.provider !== 'string' ||
        !SEARCH_PROVIDERS.has(properties.provider as SolSearchProviderCategory)
      ) {
        return null
      }
      return {
        event: 'sol_search_executed',
        properties: {
          kind: properties.kind,
          entryPoint: properties.entryPoint,
          provider: properties.provider as SolSearchProviderCategory,
        },
      }
    }
    case 'sol_active_interval': {
      const activeSeconds = Number(properties.activeSeconds)
      if (!Number.isInteger(activeSeconds) || activeSeconds < 1 || activeSeconds > 300) {
        return null
      }
      return {
        event: 'sol_active_interval',
        properties: { activeSeconds },
      }
    }
    default:
      return null
  }
}

function normalizePlatform(value: unknown): SolProductAnalyticsBatchEvent['platform'] {
  return value === 'darwin' || value === 'linux' || value === 'win32' ? value : 'other'
}

function normalizeArch(value: unknown): SolProductAnalyticsBatchEvent['arch'] {
  return value === 'arm64' || value === 'x64' ? value : 'other'
}

export function normalizeSolProductAnalyticsBatchEvent(
  value: unknown,
): SolProductAnalyticsBatchEvent | null {
  if (!isRecord(value)) return null
  const capture = normalizeSolProductAnalyticsCapture(value)
  if (!capture) return null

  const eventId = typeof value.eventId === 'string' ? value.eventId.trim() : ''
  const occurredAt = typeof value.occurredAt === 'string' ? value.occurredAt.trim() : ''
  const appVersion = typeof value.appVersion === 'string' ? value.appVersion.trim() : ''
  const releaseChannel = typeof value.releaseChannel === 'string' ? value.releaseChannel.trim() : ''
  const occurredAtMs = Date.parse(occurredAt)
  if (
    eventId.length < 8 || eventId.length > 128 ||
    !Number.isFinite(occurredAtMs) ||
    !appVersion || appVersion.length > 64 ||
    !releaseChannel || releaseChannel.length > 64
  ) {
    return null
  }

  return {
    ...capture,
    eventId,
    occurredAt: new Date(occurredAtMs).toISOString(),
    appVersion,
    releaseChannel,
    platform: normalizePlatform(value.platform),
    arch: normalizeArch(value.arch),
  }
}

import type {
  CloudEnvironmentDecisionSource,
  CloudEnvironmentRisk,
  CloudEnvironmentVarShape,
} from '@inspector/contracts/cloud-agents'
import type { SafeEnvVarDescriptor } from './local-env-scanner.ts'

export interface ClassifiedEnvItem {
  name: string
  defaultPlacement: 'on_machine' | 'on_proxy'
  category: 'plain_config' | 'http_api_key' | 'local_secret' | 'high_risk_secret'
  risk: CloudEnvironmentRisk
  recommendOmit: boolean
  needsReview: boolean
  suggestedHosts: string[]
  reason: string
  source: CloudEnvironmentDecisionSource
  confidence: number | null
}

export interface ClassifyEnvBatchResult {
  degraded: boolean
  jevCalls: number
  byName: Map<string, ClassifiedEnvItem>
}

const CLASSIFY_TIMEOUT_MS = 12_000
export const MAX_CLASSIFY_VARS_PER_REQUEST = 150
const SHAPE_STRICTNESS: Record<CloudEnvironmentVarShape, number> = {
  empty: 0,
  boolean_or_number: 1,
  plain_string: 2,
  public_url: 3,
  db_uri: 4,
  high_entropy_token: 5,
  webhook_url: 6,
  pem_or_cert: 7,
}

function localFallbackItem(descriptor: SafeEnvVarDescriptor): ClassifiedEnvItem {
  const isCert = descriptor.shape === 'pem_or_cert'
    || /(?:^|_)(?:CERTIFICATE|CERT|PRIVATE_KEY|KEYCHAIN_PASSWORD)(?:$|_)/i.test(descriptor.name)
  if (isCert) {
    return {
      name: descriptor.name,
      defaultPlacement: 'on_machine',
      category: 'high_risk_secret',
      risk: 'high',
      recommendOmit: true,
      needsReview: true,
      suggestedHosts: [],
      reason: 'Local fallback: signing or keychain credential (recommend omitting)',
      source: 'fallback',
      confidence: null,
    }
  }
  if (descriptor.shape === 'db_uri') {
    return {
      name: descriptor.name,
      defaultPlacement: 'on_machine',
      category: 'local_secret',
      risk: 'medium',
      recommendOmit: false,
      needsReview: true,
      suggestedHosts: [],
      reason: 'Local fallback: non-HTTP database URI',
      source: 'fallback',
      confidence: null,
    }
  }
  if (
    descriptor.shape === 'empty'
    || descriptor.shape === 'boolean_or_number'
    || descriptor.shape === 'public_url'
  ) {
    return {
      name: descriptor.name,
      defaultPlacement: 'on_machine',
      category: 'plain_config',
      risk: 'low',
      recommendOmit: false,
      needsReview: false,
      suggestedHosts: [],
      reason: 'Local fallback: non-secret configuration value',
      source: 'fallback',
      confidence: null,
    }
  }
  const looksHttpSecret = descriptor.shape === 'high_entropy_token'
    || descriptor.shape === 'webhook_url'
    || /(?:_API_KEY|_TOKEN|_SECRET|_KEY)$/i.test(descriptor.name)
  return {
    name: descriptor.name,
    defaultPlacement: looksHttpSecret ? 'on_proxy' : 'on_machine',
    category: looksHttpSecret ? 'http_api_key' : 'local_secret',
    risk: descriptor.shape === 'webhook_url' ? 'high' : 'medium',
    recommendOmit: descriptor.shape === 'webhook_url',
    needsReview: true,
    suggestedHosts: [],
    reason: 'Local fallback while classifier was unavailable; review placement',
    source: 'fallback',
    confidence: null,
  }
}

/**
 * Deduplicates descriptors by `name` (picking the strictest shape across monorepo `.env*` files)
 * and classifies them via `POST /api/cloud-agents/classify-env`. Strictly sends ONLY metadata
 * (`name`, `shape`, `prefixHint`, `fileHint`) — never raw secret values.
 */
export async function classifyEnvDescriptors(args: {
  backendBaseUrl: string | null
  accessToken: string | null
  descriptors: readonly SafeEnvVarDescriptor[]
  fetchImpl?: typeof fetch
}): Promise<ClassifyEnvBatchResult> {
  const deduped = new Map<string, SafeEnvVarDescriptor>()
  for (const desc of args.descriptors) {
    const existing = deduped.get(desc.name)
    if (!existing || SHAPE_STRICTNESS[desc.shape] > SHAPE_STRICTNESS[existing.shape]) {
      deduped.set(desc.name, {
        name: desc.name,
        shape: desc.shape,
        ...(desc.prefixHint ? { prefixHint: desc.prefixHint } : {}),
        ...(desc.fileHint ? { fileHint: desc.fileHint } : {}),
      })
    }
  }

  const uniqueList = [...deduped.values()]
  if (uniqueList.length === 0) {
    return { degraded: false, jevCalls: 0, byName: new Map() }
  }

  const fallbackResult = (): ClassifyEnvBatchResult => ({
    degraded: true,
    jevCalls: 0,
    byName: new Map(uniqueList.map((d) => [d.name, localFallbackItem(d)])),
  })

  if (!args.backendBaseUrl || !args.accessToken) {
    return fallbackResult()
  }

  const fetchImpl = args.fetchImpl ?? fetch
  const url = new URL('/api/cloud-agents/classify-env', `${args.backendBaseUrl.replace(/\/$/, '')}/`).toString()

  const byName = new Map<string, ClassifiedEnvItem>()
  let degraded = false
  let jevCalls = 0

  for (let offset = 0; offset < uniqueList.length; offset += MAX_CLASSIFY_VARS_PER_REQUEST) {
    const chunk = uniqueList.slice(offset, offset + MAX_CLASSIFY_VARS_PER_REQUEST)
    const applyChunkFallback = () => {
      degraded = true
      for (const desc of chunk) {
        if (!byName.has(desc.name)) {
          byName.set(desc.name, localFallbackItem(desc))
        }
      }
    }

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${args.accessToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ vars: chunk }),
        signal: AbortSignal.timeout(CLASSIFY_TIMEOUT_MS),
      })

      if (!response.ok) {
        applyChunkFallback()
        continue
      }

      const payload = (await response.json()) as {
        degraded?: unknown
        usage?: { jevCalls?: unknown }
        items?: unknown
      }
      if (!Array.isArray(payload.items)) {
        applyChunkFallback()
        continue
      }

      if (payload.degraded === true) degraded = true
      if (typeof payload.usage?.jevCalls === 'number') {
        jevCalls += payload.usage.jevCalls
      }

      for (const raw of payload.items) {
        if (!raw || typeof raw !== 'object') continue
        const item = raw as Partial<ClassifiedEnvItem>
        if (typeof item.name !== 'string') continue
        if (item.defaultPlacement !== 'on_machine' && item.defaultPlacement !== 'on_proxy') continue
        byName.set(item.name, {
          name: item.name,
          defaultPlacement: item.defaultPlacement,
          category: item.category ?? 'http_api_key',
          risk: item.risk ?? 'medium',
          recommendOmit: item.recommendOmit === true,
          needsReview: item.needsReview !== false,
          suggestedHosts: Array.isArray(item.suggestedHosts)
            ? item.suggestedHosts.filter((h): h is string => typeof h === 'string')
            : [],
          reason: typeof item.reason === 'string' ? item.reason : '',
          source: item.source === 'rule' || item.source === 'jev' || item.source === 'fallback'
            ? item.source
            : 'jev',
          confidence: typeof item.confidence === 'number' ? item.confidence : null,
        })
      }

      for (const desc of chunk) {
        if (!byName.has(desc.name)) {
          degraded = true
          byName.set(desc.name, localFallbackItem(desc))
        }
      }
    } catch {
      applyChunkFallback()
    }
  }

  return {
    degraded,
    jevCalls,
    byName,
  }
}

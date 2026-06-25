const PUBLIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'proton.me',
  'protonmail.com',
])

const PROVIDER_ALIASES = {
  'azure-openai': 'azure-openai-responses',
}

export function compactTccString(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

export function stringifyTccMetadataValue(value) {
  if (typeof value === 'string') return compactTccString(value)
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return String(value)
  return undefined
}

export function sanitizeTccAgentSegment(value) {
  const compact = compactTccString(value)
  if (!compact) return undefined
  const sanitized = compact
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return sanitized || undefined
}

export function normalizeTccProvider(provider) {
  const compact = compactTccString(provider)
  if (!compact) return undefined
  return PROVIDER_ALIASES[compact] ?? compact
}

export function parseTccRuntimeModel(value, options = {}) {
  const compact = compactTccString(value) ?? ''
  const slash = compact.indexOf('/')
  const rawProvider = slash > 0 ? compact.slice(0, slash) : options.defaultProvider
  const provider = normalizeTccProvider(rawProvider)
  const modelId = slash > 0 ? compact.slice(slash + 1) : compact
  const runtimeModel = provider && modelId ? `${provider}/${modelId}` : compact
  return {
    provider: provider ?? '',
    modelId,
    runtimeModel,
  }
}

export function buildTccAgentName(prefix, provider) {
  const compactPrefix = compactTccString(prefix)
  if (!compactPrefix) return undefined
  const providerSegment = sanitizeTccAgentSegment(normalizeTccProvider(provider))
  return providerSegment ? `${compactPrefix}-${providerSegment}` : compactPrefix
}

export function tccEnvironmentFromApiKey(apiKey) {
  const compact = compactTccString(apiKey)
  if (!compact) return undefined
  if (compact.startsWith('dev_')) return 'development'
  if (compact.startsWith('tcc_prod') || compact.startsWith('tcc_key_')) return 'production'
  return undefined
}

export function tccEmailDomain(email) {
  const compact = compactTccString(email)?.toLowerCase()
  if (!compact) return undefined
  const at = compact.lastIndexOf('@')
  if (at < 0) return undefined
  const domain = compact.slice(at + 1).replace(/\.+$/g, '')
  return domain && !PUBLIC_EMAIL_DOMAINS.has(domain) ? domain : undefined
}

export function stringTccMetadata(record) {
  const result = {}
  for (const [key, value] of Object.entries(record ?? {})) {
    const next = stringifyTccMetadataValue(value)
    if (next) result[key] = next
  }
  return result
}

export function buildTccIdentityMetadata(identity = {}) {
  const userId = compactTccString(identity.userId)
  const userEmail = compactTccString(identity.userEmail)?.toLowerCase()
  const userName = compactTccString(identity.userName) ?? userEmail
  const domain = tccEmailDomain(userEmail)
  const orgId = compactTccString(identity.orgId) ?? (domain ? `domain:${domain}` : undefined)
  const orgName = compactTccString(identity.orgName) ?? domain

  return Object.fromEntries(
    Object.entries({
      userId,
      userEmail,
      authProvider: compactTccString(identity.authProvider),
      'tcc.userId': userId,
      'tcc.userName': userId ? userName : undefined,
      orgId,
      orgName,
      'tcc.orgId': orgId,
      'tcc.orgName': orgId ? orgName : undefined,
    }).filter((entry) => typeof entry[1] === 'string' && entry[1].trim().length > 0),
  )
}

export function buildTccModelMetadata(options = {}) {
  return Object.fromEntries(
    Object.entries({
      provider: normalizeTccProvider(options.provider),
      model: options.model,
      modelId: options.modelId,
      runtimeModel: options.runtimeModel ?? options.runtimeModelId,
      reasoningEffort: options.reasoningEffort,
      intelligenceLevel: options.intelligenceLevel,
      speed: options.speed,
      chatMode: options.chatMode,
      purpose: options.purpose,
    })
      .map(([key, value]) => [key, stringifyTccMetadataValue(value)])
      .filter((entry) => typeof entry[1] === 'string' && entry[1].length > 0),
  )
}

export function buildTccRunMetadata(metadata, identity, options = {}) {
  const result = stringTccMetadata(metadata)
  const provider = normalizeTccProvider(result.provider ?? options.provider)
  if (provider) result.provider = provider

  const agent = compactTccString(result['tcc.agent'])
    ?? buildTccAgentName(options.agentPrefix, provider)
    ?? compactTccString(options.defaultAgent)
  if (agent) result['tcc.agent'] = agent

  const environment = tccEnvironmentFromApiKey(options.apiKey)
  if (environment && !result.environment) result.environment = environment

  return {
    ...result,
    ...buildTccIdentityMetadata(identity),
  }
}

export function tccMetadataFingerprint(metadata) {
  return JSON.stringify(
    Object.keys(metadata)
      .sort()
      .map((key) => [key, metadata[key]]),
  )
}

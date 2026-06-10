import {
  instrumentPiSession,
  type PiInstrumentation,
} from '@contextcompany/pi'

type PiTelemetryEvent = {
  type: string
  [key: string]: unknown
}

type PiTelemetryListener = (event: PiTelemetryEvent) => void
type InstrumentPiSession = typeof instrumentPiSession
type PiTccTelemetryEnv = Record<string, string | undefined>
type PiTccTelemetrySettings = {
  apiKey: string
  debug: boolean
  agentHarness: boolean
  worker?: string
  environment?: 'development' | 'production'
}

export type PiTccTelemetryUser = {
  userId?: string
  userName?: string
  userEmail?: string
  orgId?: string
  orgName?: string
}

export type PiTccTelemetryMetadataContext = {
  selectedModel?: {
    provider: string
    modelId: string
    runtimeModelId: string
  }
  runtimeSettings?: {
    intelligenceLevel?: string
    speed?: string
    chatMode?: string
    purpose?: string
  }
  user?: PiTccTelemetryUser
}

export type PiTccTelemetrySession = {
  metadataFingerprint: string
  emit(event: PiTelemetryEvent): void
  setRunId(runId: string): void
  dispose(): void
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i
const SOL_PI_AGENT_PREFIX = 'sol-browser-pi'
const SOL_AGENT_HARNESS_AGENT_PREFIX = 'sol-browser-agent-harness'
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

function extractUuid(value: string): string {
  return value.match(UUID_PATTERN)?.[0] ?? value
}

function readPiTccTelemetrySettings(env: PiTccTelemetryEnv = process.env): PiTccTelemetrySettings {
  const apiKey = env.TCC_API_KEY?.trim() ?? ''
  const worker = env.INSPECTOR_AGENT_HARNESS_WORKER?.trim()
  return {
    apiKey,
    debug: env.TCC_PI_DEBUG === '1' || env.TCC_DEBUG === '1',
    agentHarness: env.INSPECTOR_AGENT_HARNESS === '1',
    worker: worker || undefined,
    environment: tccEnvironmentFromApiKey(apiKey),
  }
}

function tccEnvironmentFromApiKey(apiKey: string): PiTccTelemetrySettings['environment'] {
  if (apiKey.startsWith('dev_')) return 'development'
  if (apiKey.startsWith('tcc_prod')) return 'production'
  return undefined
}

function hasTccDevApiKey(settings: PiTccTelemetrySettings): boolean {
  return settings.apiKey.startsWith('dev_')
}

function shouldExportPiTccTelemetry(settings: PiTccTelemetrySettings): boolean {
  if (!settings.apiKey) return false
  return !settings.agentHarness || hasTccDevApiKey(settings)
}

function compactString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed || undefined
}

function sanitizeTccAgentSegment(value: string | undefined): string | undefined {
  const compact = compactString(value)
  if (!compact) return undefined
  const sanitized = compact
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return sanitized || undefined
}

function emailDomain(email: string | undefined): string | undefined {
  const compact = compactString(email)?.toLowerCase()
  if (!compact) return undefined
  const at = compact.lastIndexOf('@')
  if (at < 0) return undefined
  const domain = compact.slice(at + 1).replace(/\.+$/g, '')
  return domain && !PUBLIC_EMAIL_DOMAINS.has(domain) ? domain : undefined
}

function tccAgentName(
  settings: PiTccTelemetrySettings,
  context: PiTccTelemetryMetadataContext,
): string {
  const prefix = settings.agentHarness ? SOL_AGENT_HARNESS_AGENT_PREFIX : SOL_PI_AGENT_PREFIX
  const provider = sanitizeTccAgentSegment(context.selectedModel?.provider)
  return provider ? `${prefix}-${provider}` : prefix
}

function addStringMetadata(
  metadata: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  const compact = compactString(value)
  if (compact) metadata[key] = compact
}

function addUserAndOrganizationMetadata(
  metadata: Record<string, unknown>,
  user: PiTccTelemetryUser | undefined,
): void {
  const userId = compactString(user?.userId)
  const userEmail = compactString(user?.userEmail)?.toLowerCase()
  const userName = compactString(user?.userName) ?? userEmail
  if (userId) {
    metadata['tcc.userId'] = userId
    metadata.userId = userId
    if (userName) metadata['tcc.userName'] = userName
  }
  if (userEmail) metadata.userEmail = userEmail

  const domain = emailDomain(userEmail)
  const orgId = compactString(user?.orgId) ?? (domain ? `domain:${domain}` : undefined)
  const orgName = compactString(user?.orgName) ?? domain
  if (orgId) {
    metadata['tcc.orgId'] = orgId
    metadata.orgId = orgId
    if (orgName) {
      metadata['tcc.orgName'] = orgName
      metadata.orgName = orgName
    }
  }
}

function metadataFingerprint(metadata: Record<string, unknown>): string {
  return JSON.stringify(
    Object.keys(metadata)
      .sort()
      .map((key) => [key, metadata[key]]),
  )
}

export function shouldEnablePiTccTelemetry(
  userPreference: boolean,
  env: PiTccTelemetryEnv = process.env,
): boolean {
  if (userPreference) return true
  const settings = readPiTccTelemetrySettings(env)
  return settings.agentHarness && hasTccDevApiKey(settings)
}

export function buildPiTccTelemetryMetadata(
  env: PiTccTelemetryEnv = process.env,
  context: PiTccTelemetryMetadataContext = {},
): Record<string, unknown> {
  const settings = readPiTccTelemetrySettings(env)
  const metadata: Record<string, unknown> = {
    'tcc.agent': tccAgentName(settings, context),
    product: 'sol',
    agent: 'pi',
    feature: settings.agentHarness ? 'browser-harness' : 'chat',
  }
  if (settings.environment) metadata.environment = settings.environment
  if (settings.agentHarness && settings.worker) metadata.worker = settings.worker
  addStringMetadata(metadata, 'provider', context.selectedModel?.provider)
  addStringMetadata(metadata, 'model', context.selectedModel?.modelId)
  addStringMetadata(metadata, 'runtimeModel', context.selectedModel?.runtimeModelId)
  addStringMetadata(metadata, 'reasoningEffort', context.runtimeSettings?.intelligenceLevel)
  addStringMetadata(metadata, 'intelligenceLevel', context.runtimeSettings?.intelligenceLevel)
  addStringMetadata(metadata, 'speed', context.runtimeSettings?.speed)
  addStringMetadata(metadata, 'chatMode', context.runtimeSettings?.chatMode)
  addStringMetadata(metadata, 'purpose', context.runtimeSettings?.purpose)
  addUserAndOrganizationMetadata(metadata, context.user)
  return metadata
}

export function buildPiTccTelemetryFingerprint(
  env: PiTccTelemetryEnv = process.env,
  context: PiTccTelemetryMetadataContext = {},
): string {
  return metadataFingerprint(buildPiTccTelemetryMetadata(env, context))
}

function isInstrumentPiSession(value: unknown): value is InstrumentPiSession {
  return typeof value === 'function'
}

export function createPiTccTelemetrySession(
  sessionId: string,
  contextOrInstrument: PiTccTelemetryMetadataContext | InstrumentPiSession = {},
  instrumentOrEnv: InstrumentPiSession | PiTccTelemetryEnv = instrumentPiSession,
  envMaybe: PiTccTelemetryEnv = process.env,
): PiTccTelemetrySession | null {
  const context = isInstrumentPiSession(contextOrInstrument) ? {} : contextOrInstrument
  const instrument = isInstrumentPiSession(contextOrInstrument)
    ? contextOrInstrument
    : isInstrumentPiSession(instrumentOrEnv)
      ? instrumentOrEnv
      : instrumentPiSession
  const env = isInstrumentPiSession(contextOrInstrument)
    ? isInstrumentPiSession(instrumentOrEnv)
      ? envMaybe
      : instrumentOrEnv
    : isInstrumentPiSession(instrumentOrEnv)
      ? envMaybe
      : instrumentOrEnv
  const settings = readPiTccTelemetrySettings(env)
  if (!shouldExportPiTccTelemetry(settings)) return null

  const listeners = new Set<PiTelemetryListener>()
  const metadata = buildPiTccTelemetryMetadata(env, context)
  const instrumentation: PiInstrumentation = instrument({
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }, {
    sessionId,
    conversational: true,
    metadata,
    debug: settings.debug,
  })

  let disposed = false
  return {
    metadataFingerprint: metadataFingerprint(metadata),
    emit(event) {
      for (const listener of listeners) {
        try {
          listener(event)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.warn('[sol-agent-host:pi] TCC telemetry listener failed:', message)
        }
      }
    },
    setRunId(runId) {
      instrumentation.setRunId(extractUuid(runId))
    },
    dispose() {
      if (disposed) return
      disposed = true
      instrumentation.unsubscribe()
      listeners.clear()
    },
  }
}

export function ensurePiTccTelemetrySession(
  current: PiTccTelemetrySession | undefined,
  sessionId: string,
  context: PiTccTelemetryMetadataContext = {},
): PiTccTelemetrySession | undefined {
  const nextFingerprint = buildPiTccTelemetryFingerprint(process.env, context)
  if (current?.metadataFingerprint === nextFingerprint) return current
  current?.dispose()
  return createPiTccTelemetrySession(sessionId, context) ?? undefined
}

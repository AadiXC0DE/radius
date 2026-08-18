import {
  instrumentPiSession,
  type PiInstrumentation,
} from '@contextcompany/pi'
import {
  buildTccAgentName,
  buildTccIdentityMetadata,
  buildTccModelMetadata,
  tccEnvironmentFromApiKey,
  tccMetadataFingerprint,
} from '@inspector/contracts'

type PiTelemetryEvent = {
  type: string
  [key: string]: unknown
}

type PiTelemetryListener = (event: PiTelemetryEvent) => void
type InstrumentPiSession = typeof instrumentPiSession
export type PiTccTelemetryEnv = Record<string, string | undefined>
type PiTccTelemetrySettings = {
  apiKey: string
  endpoint?: string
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

export type CreatePiTccTelemetrySessionOptions = {
  context?: PiTccTelemetryMetadataContext
  instrument?: InstrumentPiSession
  env?: PiTccTelemetryEnv
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i
const RADIUS_PI_AGENT_PREFIX = 'radius-browser-pi'
const RADIUS_AGENT_HARNESS_AGENT_PREFIX = 'radius-browser-agent-harness'

export function extractTccRunUuid(value: string): string {
  return value.match(UUID_PATTERN)?.[0] ?? value
}

function compactEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed || undefined
}

function readMainBuildEnv(name: string): string | undefined {
  const env = (import.meta as ImportMeta & {
    env?: Record<string, string | undefined>
  }).env
  return compactEnv(env?.[name])
}

function readPiTccTelemetryEnv(env: PiTccTelemetryEnv = process.env): PiTccTelemetryEnv {
  return {
    ...env,
    TCC_API_KEY: compactEnv(env.TCC_API_KEY) ?? readMainBuildEnv('MAIN_VITE_TCC_API_KEY'),
    TCC_BASE_URL: compactEnv(env.TCC_BASE_URL) ?? readMainBuildEnv('MAIN_VITE_TCC_BASE_URL'),
    TCC_PI_ENDPOINT: compactEnv(env.TCC_PI_ENDPOINT) ?? readMainBuildEnv('MAIN_VITE_TCC_PI_ENDPOINT'),
    TCC_CUSTOM_ENDPOINT: compactEnv(env.TCC_CUSTOM_ENDPOINT)
      ?? readMainBuildEnv('MAIN_VITE_TCC_CUSTOM_ENDPOINT'),
    TCC_URL: compactEnv(env.TCC_URL) ?? readMainBuildEnv('MAIN_VITE_TCC_URL'),
    TCC_DEBUG: compactEnv(env.TCC_DEBUG) ?? readMainBuildEnv('MAIN_VITE_TCC_DEBUG'),
  }
}

function appendPath(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}${path}`
}

function readPiTccEndpoint(env: PiTccTelemetryEnv): string | undefined {
  const explicitEndpoint = compactEnv(env.TCC_PI_ENDPOINT)
  if (explicitEndpoint) return explicitEndpoint

  const baseUrl = compactEnv(env.TCC_BASE_URL)
  if (baseUrl) return appendPath(baseUrl, '/v1/pi')

  const legacyUrl = compactEnv(env.TCC_URL)
  if (legacyUrl?.endsWith('/v1/pi')) return legacyUrl

  return undefined
}

export function readPiTccCustomEndpoint(env: PiTccTelemetryEnv = process.env): string | undefined {
  const resolvedEnv = readPiTccTelemetryEnv(env)
  const explicitEndpoint = compactEnv(resolvedEnv.TCC_CUSTOM_ENDPOINT)
  if (explicitEndpoint) return explicitEndpoint

  const baseUrl = compactEnv(resolvedEnv.TCC_BASE_URL)
  if (baseUrl) return appendPath(baseUrl, '/v1/custom')

  const legacyUrl = compactEnv(resolvedEnv.TCC_URL)
  if (legacyUrl?.endsWith('/v1/custom')) return legacyUrl

  return undefined
}

function isTruthyEnv(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

export function readPiTccTelemetryApiKey(env: PiTccTelemetryEnv = process.env): string {
  return compactEnv(readPiTccTelemetryEnv(env).TCC_API_KEY) ?? ''
}

export function readPiTccDebugEnabled(env: PiTccTelemetryEnv = process.env): boolean {
  const resolvedEnv = readPiTccTelemetryEnv(env)
  return isTruthyEnv(resolvedEnv.TCC_PI_DEBUG) || isTruthyEnv(resolvedEnv.TCC_DEBUG)
}

function readPiTccTelemetrySettings(env: PiTccTelemetryEnv = process.env): PiTccTelemetrySettings {
  const resolvedEnv = readPiTccTelemetryEnv(env)
  const apiKey = readPiTccTelemetryApiKey(resolvedEnv)
  const worker = compactEnv(resolvedEnv.INSPECTOR_AGENT_HARNESS_WORKER)
  return {
    apiKey,
    endpoint: readPiTccEndpoint(resolvedEnv),
    debug: readPiTccDebugEnabled(resolvedEnv),
    agentHarness: resolvedEnv.INSPECTOR_AGENT_HARNESS === '1',
    worker: worker || undefined,
    environment: tccEnvironmentFromApiKey(apiKey),
  }
}

function hasTccDevApiKey(settings: PiTccTelemetrySettings): boolean {
  return settings.apiKey.startsWith('dev_')
}

function shouldExportPiTccTelemetry(settings: PiTccTelemetrySettings): boolean {
  if (!settings.apiKey) return false
  return !settings.agentHarness || hasTccDevApiKey(settings)
}

function piTccAgentPrefix(settings: PiTccTelemetrySettings): string {
  return settings.agentHarness ? RADIUS_AGENT_HARNESS_AGENT_PREFIX : RADIUS_PI_AGENT_PREFIX
}

export function shouldEnablePiTccTelemetry(
  userPreference: boolean,
  env: PiTccTelemetryEnv = process.env,
): boolean {
  if (userPreference) return true
  const settings = readPiTccTelemetrySettings(env)
  return settings.agentHarness && hasTccDevApiKey(settings)
}

export function shouldCreatePiTccTelemetrySession(
  userPreference: boolean,
  env: PiTccTelemetryEnv = process.env,
): boolean {
  const settings = readPiTccTelemetrySettings(env)
  return shouldEnablePiTccTelemetry(userPreference, env) && shouldExportPiTccTelemetry(settings)
}

export function buildPiTccTelemetryMetadata(
  env: PiTccTelemetryEnv = process.env,
  context: PiTccTelemetryMetadataContext = {},
): Record<string, unknown> {
  const settings = readPiTccTelemetrySettings(env)
  const selectedModel = context.selectedModel
  const runtimeSettings = context.runtimeSettings
  return {
    'tcc.agent': buildTccAgentName(piTccAgentPrefix(settings), selectedModel?.provider)
      ?? piTccAgentPrefix(settings),
    product: 'radius',
    agent: 'pi',
    feature: settings.agentHarness ? 'browser-harness' : 'chat',
    ...(settings.environment ? { environment: settings.environment } : {}),
    ...(settings.agentHarness && settings.worker ? { worker: settings.worker } : {}),
    ...buildTccModelMetadata({
      provider: selectedModel?.provider,
      model: selectedModel?.runtimeModelId,
      modelId: selectedModel?.modelId,
      runtimeModel: selectedModel?.runtimeModelId,
      reasoningEffort: runtimeSettings?.intelligenceLevel,
      intelligenceLevel: runtimeSettings?.intelligenceLevel,
      speed: runtimeSettings?.speed,
      chatMode: runtimeSettings?.chatMode,
      purpose: runtimeSettings?.purpose,
    }),
    ...buildTccIdentityMetadata(context.user),
  }
}

export function buildPiTccTelemetryFingerprint(
  env: PiTccTelemetryEnv = process.env,
  context: PiTccTelemetryMetadataContext = {},
): string {
  return tccMetadataFingerprint(buildPiTccTelemetryMetadata(env, context))
}

function buildPiTccTelemetrySessionFingerprint(
  env: PiTccTelemetryEnv = process.env,
  context: PiTccTelemetryMetadataContext = {},
): string {
  const settings = readPiTccTelemetrySettings(env)
  return tccMetadataFingerprint({
    ...buildPiTccTelemetryMetadata(env, context),
    __tccApiKeyConfigured: settings.apiKey ? 'true' : undefined,
    __tccEndpoint: settings.endpoint,
  })
}

export function createPiTccTelemetrySession(
  sessionId: string,
  options: CreatePiTccTelemetrySessionOptions = {},
): PiTccTelemetrySession | null {
  const {
    context = {},
    instrument = instrumentPiSession,
    env = process.env,
  } = options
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
    apiKey: settings.apiKey,
    ...(settings.endpoint ? { endpoint: settings.endpoint } : {}),
    sessionId,
    conversational: true,
    metadata,
    debug: settings.debug,
  })

  let disposed = false
  return {
    metadataFingerprint: buildPiTccTelemetrySessionFingerprint(env, context),
    emit(event) {
      for (const listener of listeners) {
        try {
          listener(event)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          console.warn('[radius-agent-host:pi] TCC telemetry listener failed:', message)
        }
      }
    },
    setRunId(runId) {
      instrumentation.setRunId(extractTccRunUuid(runId))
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
  env: PiTccTelemetryEnv = process.env,
): PiTccTelemetrySession | undefined {
  const nextFingerprint = buildPiTccTelemetrySessionFingerprint(env, context)
  if (current?.metadataFingerprint === nextFingerprint) return current
  current?.dispose()
  return createPiTccTelemetrySession(sessionId, { context, env }) ?? undefined
}

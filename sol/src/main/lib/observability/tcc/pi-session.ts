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

export type CreatePiTccTelemetrySessionOptions = {
  context?: PiTccTelemetryMetadataContext
  instrument?: InstrumentPiSession
  env?: PiTccTelemetryEnv
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i
const SOL_PI_AGENT_PREFIX = 'sol-browser-pi'
const SOL_AGENT_HARNESS_AGENT_PREFIX = 'sol-browser-agent-harness'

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

function hasTccDevApiKey(settings: PiTccTelemetrySettings): boolean {
  return settings.apiKey.startsWith('dev_')
}

function shouldExportPiTccTelemetry(settings: PiTccTelemetrySettings): boolean {
  if (!settings.apiKey) return false
  return !settings.agentHarness || hasTccDevApiKey(settings)
}

function piTccAgentPrefix(settings: PiTccTelemetrySettings): string {
  return settings.agentHarness ? SOL_AGENT_HARNESS_AGENT_PREFIX : SOL_PI_AGENT_PREFIX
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
    product: 'sol',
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
    sessionId,
    conversational: true,
    metadata,
    debug: settings.debug,
  })

  let disposed = false
  return {
    metadataFingerprint: tccMetadataFingerprint(metadata),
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
  return createPiTccTelemetrySession(sessionId, { context }) ?? undefined
}

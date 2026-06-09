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

export type PiTccTelemetrySession = {
  emit(event: PiTelemetryEvent): void
  setRunId(runId: string): void
  dispose(): void
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i
const SOL_PI_AGENT_NAME = 'sol-browser-pi'
const SOL_AGENT_HARNESS_AGENT_NAME = 'sol-browser-agent-harness'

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
): Record<string, unknown> {
  const settings = readPiTccTelemetrySettings(env)
  const metadata: Record<string, unknown> = {
    'tcc.agent': settings.agentHarness ? SOL_AGENT_HARNESS_AGENT_NAME : SOL_PI_AGENT_NAME,
    product: 'sol',
    agent: 'pi',
    feature: settings.agentHarness ? 'browser-harness' : 'chat',
  }
  if (settings.environment) metadata.environment = settings.environment
  if (settings.agentHarness && settings.worker) metadata.worker = settings.worker
  return metadata
}

export function createPiTccTelemetrySession(
  sessionId: string,
  instrument: InstrumentPiSession = instrumentPiSession,
  env: PiTccTelemetryEnv = process.env,
): PiTccTelemetrySession | null {
  const settings = readPiTccTelemetrySettings(env)
  if (!shouldExportPiTccTelemetry(settings)) return null

  const listeners = new Set<PiTelemetryListener>()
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
    metadata: buildPiTccTelemetryMetadata(env),
    debug: settings.debug,
  })

  let disposed = false
  return {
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
): PiTccTelemetrySession | undefined {
  return current ?? createPiTccTelemetrySession(sessionId) ?? undefined
}

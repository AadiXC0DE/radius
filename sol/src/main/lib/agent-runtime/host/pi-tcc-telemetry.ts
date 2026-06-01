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

export type PiTccTelemetrySession = {
  emit(event: PiTelemetryEvent): void
  setRunId(runId: string): void
  dispose(): void
}

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i

function extractUuid(value: string): string {
  return value.match(UUID_PATTERN)?.[0] ?? value
}

function isTccPiDebugEnabled(): boolean {
  return process.env.TCC_PI_DEBUG === '1' || process.env.TCC_DEBUG === '1'
}

export function createPiTccTelemetrySession(
  sessionId: string,
  instrument: InstrumentPiSession = instrumentPiSession,
): PiTccTelemetrySession | null {
  if (!process.env.TCC_API_KEY?.trim()) return null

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
    metadata: {
      product: 'sol',
      agent: 'pi',
    },
    debug: isTccPiDebugEnabled(),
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

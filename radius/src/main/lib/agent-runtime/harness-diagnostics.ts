/**
 * Structured diagnostics from harness processes (the external agent-harness
 * worker, the Codex app-server it spawns) to the main process, over the
 * worker's stderr. Main parses `[radius-diagnostic] {json}` lines and turns
 * them into Sentry breadcrumbs so a stalled turn's Sentry event carries what
 * the provider stream was doing. Pure module: no electron imports, usable from
 * the worker bundle.
 */
export const HARNESS_DIAGNOSTIC_PREFIX = '[radius-diagnostic] '

export type HarnessDiagnosticLevel = 'debug' | 'info' | 'warning' | 'error'

export interface HarnessDiagnostic {
  /** Who produced it: 'codex-app-server', 'codex-bridge', 'agent-harness-worker', … */
  source: string
  /** Short stable category, e.g. 'stream.idle-timeout', 'stream.disconnected'. */
  category: string
  level: HarnessDiagnosticLevel
  message: string
  requestId?: string
  at?: string
  data?: Record<string, unknown>
}

export function emitHarnessDiagnostic(diagnostic: HarnessDiagnostic): void {
  try {
    process.stderr.write(`${HARNESS_DIAGNOSTIC_PREFIX}${JSON.stringify({ at: new Date().toISOString(), ...diagnostic })}\n`)
  } catch {
    // Diagnostics never affect the turn.
  }
}

export function parseHarnessDiagnosticLine(line: string): HarnessDiagnostic | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith(HARNESS_DIAGNOSTIC_PREFIX)) return null
  try {
    const parsed = JSON.parse(trimmed.slice(HARNESS_DIAGNOSTIC_PREFIX.length)) as Partial<HarnessDiagnostic>
    if (!parsed || typeof parsed !== 'object' || typeof parsed.message !== 'string') return null
    return {
      source: typeof parsed.source === 'string' ? parsed.source : 'harness',
      category: typeof parsed.category === 'string' ? parsed.category : 'unknown',
      level: parsed.level === 'debug' || parsed.level === 'warning' || parsed.level === 'error' ? parsed.level : 'info',
      message: parsed.message,
      ...(typeof parsed.requestId === 'string' ? { requestId: parsed.requestId } : {}),
      ...(typeof parsed.at === 'string' ? { at: parsed.at } : {}),
      ...(parsed.data && typeof parsed.data === 'object' ? { data: parsed.data as Record<string, unknown> } : {}),
    }
  } catch {
    return null
  }
}

/**
 * Codex app-server stderr lines that describe the health of the model stream.
 * Messages come from codex_core / codex_api (see the binary's tracing strings);
 * matching is by substring so a version bump that reorders fields still hits.
 */
const CODEX_STREAM_HEALTH_PATTERNS: Array<{ category: string; level: HarnessDiagnosticLevel; test: RegExp }> = [
  { category: 'stream.idle-timeout', level: 'warning', test: /idle timeout waiting for SSE/i },
  { category: 'stream.disconnected', level: 'warning', test: /stream disconnected|response stream dropped|stream closed before response\.completed|sse stream (ended|terminated)|empty sse stream/i },
  { category: 'stream.retry', level: 'warning', test: /retrying sampling request|retrying request|reconnecting/i },
  { category: 'provider.error', level: 'error', test: /\b(429|500|502|503|504)\b|rate limit|Too Many Requests|unauthorized|Missing environment variable/i },
  { category: 'stream.request-started', level: 'debug', test: /codex_core::client: new$/ },
  { category: 'stream.response-completed', level: 'debug', test: /response\.completed|responses\.stream_request.*close/i },
]

/** Tracing span lifecycle noise (`enter`/`exit`/`new`/`close time.busy=…`). */
export function isCodexTracingSpanNoise(line: string): boolean {
  return /: (enter|exit|new)\s*$/.test(line) || /close time\.busy=/.test(line) || /app_server\.request\{/.test(line) || /remote_control/.test(line)
}

export function classifyCodexAppServerLogLine(line: string): Omit<HarnessDiagnostic, 'source'> | null {
  for (const pattern of CODEX_STREAM_HEALTH_PATTERNS) {
    if (pattern.test.test(line)) {
      return { category: pattern.category, level: pattern.level, message: line.slice(0, 600) }
    }
  }
  const level = /\sERROR\s/.test(line) ? 'error' : /\sWARN\s/.test(line) ? 'warning' : null
  if (level && !isCodexTracingSpanNoise(line)) return { category: `log.${level}`, level, message: line.slice(0, 600) }
  return null
}

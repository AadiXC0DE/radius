/**
 * Structured diagnostics from harness processes (the external agent-harness
 * worker, the Codex app-server it spawns) to the main process, over the
 * worker's stderr. Main parses `[radius-diagnostic] {json}` lines and turns
 * them into Sentry breadcrumbs so a stalled turn's Sentry event carries what
 * the provider stream was doing. Pure module: no electron imports, usable from
 * the worker bundle.
 */
import { summarizeCodexDiagnostic } from './harness-diagnostic-summary.ts'
import { isCodexSqliteInitializationFailure } from '../codex/app-server-failure.ts'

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
// Matched against the message tail (after the tracing span chain), so the
// ids and numbers inside span fields never trigger a category.
const CODEX_STREAM_HEALTH_PATTERNS: Array<{ category: string; level: HarnessDiagnosticLevel; test: RegExp; targets?: RegExp }> = [
  { category: 'stream.idle-timeout', level: 'warning', test: /idle timeout waiting for SSE/i },
  { category: 'stream.disconnected', level: 'warning', test: /stream disconnected|response stream dropped|stream closed before response\.completed|sse stream (ended|terminated)|empty sse stream/i },
  { category: 'stream.retry', level: 'warning', test: /retrying sampling request|retrying request|reconnecting/i },
  { category: 'provider.error', level: 'error', test: /status (429|5\d\d)|HTTP (429|5\d\d)|rate.?limit|Too Many Requests|Missing environment variable/i, targets: /codex_core::client|codex_api|codex_core::session/ },
  { category: 'stream.request-started', level: 'debug', test: /^codex_core::client: new$/ },
]

// One scan instead of four: an alternation matches iff any branch would match.
const CODEX_TRACING_SPAN_NOISE_PATTERN = /: (?:enter|exit|new)\s*$|close time\.busy=|app_server\.request\{|remote_control/

/** Tracing span lifecycle noise (`enter`/`exit`/`new`/`close time.busy=…`). */
export function isCodexTracingSpanNoise(line: string): boolean {
  return CODEX_TRACING_SPAN_NOISE_PATTERN.test(line)
}

/** `<ts> LEVEL span{..}:span{..}: target: message` → { level, tail: 'target: message' }. */
export function splitCodexLogLine(line: string): { level: string | null; tail: string } {
  const levelMatch = /^\S*\s*(TRACE|DEBUG|INFO|WARN|ERROR)\s+(.*)$/s.exec(line.trim())
  if (!levelMatch) return { level: null, tail: line.trim() }
  let tail = levelMatch[2]
  // Drop the span chain: everything up to the last "}: " that closes a span.
  const lastSpanEnd = tail.lastIndexOf('}: ')
  if (lastSpanEnd !== -1 && tail.slice(0, lastSpanEnd).includes('{')) tail = tail.slice(lastSpanEnd + 3)
  return { level: levelMatch[1], tail }
}

/** `SSE event: {"type":"response.output_text.delta",…}` → the event type. */
export function codexSseEventType(tail: string): string | null {
  const match = /^codex_api::sse::responses: SSE event: \{"type":"([a-z_.]+)"/.exec(tail)
  return match ? match[1] : null
}

/** `spanNoise` lets a caller that already ran isCodexTracingSpanNoise(line) skip the rescan. */
export function classifyCodexAppServerLogLine(line: string, spanNoise?: boolean): Omit<HarnessDiagnostic, 'source'> | null {
  if (isCodexSqliteInitializationFailure(line)) {
    return {
      category: 'state.sqlite-init-failed',
      level: 'error',
      message: 'Codex could not initialize its local SQLite state.',
    }
  }
  const { level, tail } = splitCodexLogLine(line)
  const sseType = codexSseEventType(tail)
  if (sseType) {
    // One compact breadcrumb per stream event: the type only. The full JSON
    // still reaches the process log through the stderr forwarder.
    return { category: `sse.${sseType}`, level: 'debug', message: `SSE ${sseType}` }
  }
  if ((spanNoise ?? isCodexTracingSpanNoise(line)) && !/: new$/.test(tail)) return null
  for (const pattern of CODEX_STREAM_HEALTH_PATTERNS) {
    if (pattern.targets && !pattern.targets.test(tail)) continue
    if (pattern.test.test(tail)) {
      return { category: pattern.category, level: pattern.level, message: tail.slice(0, 600), data: { ...summarizeCodexDiagnostic(tail) } }
    }
  }
  if ((level === 'ERROR' || level === 'WARN') && !/^codex_core_plugins::/.test(tail)) {
    return { category: `log.${level.toLowerCase()}`, level: level === 'ERROR' ? 'error' : 'warning', message: tail.slice(0, 600), data: { ...summarizeCodexDiagnostic(tail) } }
  }
  return null
}

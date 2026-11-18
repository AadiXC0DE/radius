import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import {
  BROWSER_TELEMETRY_COUNTERS, BROWSER_TELEMETRY_COUNT_LIMIT,
  type BrowserTelemetryCounter, type BrowserTelemetryCounters, type BrowserTelemetryError,
  type BrowserTelemetryEvent, type BrowserTelemetryProperties, type BrowserTelemetryTimeoutPending,
} from '@inspector/contracts'

type Emit = (event: BrowserTelemetryEvent, properties: BrowserTelemetryProperties) => void
type Scope = {
  counts: BrowserTelemetryCounters
  saturated: boolean
  closed: boolean
  lateReported: boolean
  late: NonNullable<BrowserTelemetryProperties['late_completion']>
  error?: BrowserTelemetryError
  // Set with `error` when it is a timeout: which kind of wait gave up.
  timeoutSource?: 'navigation' | 'operation'
  // browser_run only: what the cell was waiting on when its own deadline passed.
  deadline?: { pending: BrowserTelemetryTimeoutPending; pendingMs: number }
  apiError?: unknown
  base: BrowserTelemetryProperties
  emit: Emit
}
const active = new AsyncLocalStorage<Scope>()
const DIRECT_ACTION_TOOLS = new Set([
  'browser_navigate', 'browser_click', 'browser_double_click', 'browser_copy', 'browser_paste',
  'browser_move', 'browser_drag', 'browser_type', 'browser_keypress', 'browser_scroll',
  'browser_clipboard_write', 'browser_clipboard_write_text', 'browser_dom_click',
  'browser_dom_double_click', 'browser_dom_scroll', 'browser_dom_keypress', 'browser_dom_type',
])

// Only enum categories leave the process. Never retain the supplied message.
export function browserErrorCategory(error: unknown, fallback: BrowserTelemetryError = 'unexpected'): BrowserTelemetryError {
  try {
    const e = error as { name?: string; message?: string }
    const message = typeof error === 'string' ? error : typeof e?.message === 'string' ? e.message : ''
    if (/active visible chat connection/.test(message)) return 'lease'
    if (e?.name === 'AbortError' || /cell ended|input (?:was |is )canceled|operation.*cancelled/i.test(message) && !/timed out/i.test(message)) return 'cancelled'
    if (e?.name === 'AgentPageNavigationTimeoutError' || /timed out|timeout/i.test(message)) return 'timeout'
    if (/expects (?:an? |a non)|unsupported option|must be (?:a |an |one of)|invalid.*(?:input|argument)/i.test(message)) return 'invalid_input'
    if (/Unsupported browser harness method/.test(message)) return 'unsupported'
    if (/target.*(?:gone|destroyed)|no (?:active )?(?:browser )?target|claim.*tab|session has been disposed/i.test(message)) return 'target'
    if (/No elements?|No matching|element.*not found|could not resolve|locator|not.*accessibility tree|does not receive pointer|not.*(?:visible|checked)|strict mode/i.test(message)) return 'locator'
    if (/Protocol error|Target closed|Session closed|debugger.*(?:attach|detach)|WebContents.*destroyed|CDP.*(?:disconnect|closed)/i.test(message)) return 'transport'
  } catch { /* An opaque user throw must not break telemetry. */ }
  return fallback
}

/** Classify a failure once, at the point the error is in hand. Only the two
 * enums are kept; the error and its message are not. */
function noteFailure(scope: Scope, error: unknown, fallback?: BrowserTelemetryError): void {
  scope.error = browserErrorCategory(error, fallback)
  scope.timeoutSource = undefined
  if (scope.error !== 'timeout') return
  let navigation = false
  try {
    const e = error as { name?: string; message?: string }
    const message = typeof error === 'string' ? error : typeof e?.message === 'string' ? e.message : ''
    navigation = e?.name === 'AgentPageNavigationTimeoutError'
      || /\b(?:goto|reload|goBack|goForward|loadURL|waitForLoadState|waitForURL|waitForNavigation|navigat\w*)\b[^.]*timed out/i.test(message)
  } catch { /* An opaque user throw must not break telemetry. */ }
  scope.timeoutSource = navigation ? 'navigation' : 'operation'
}

function safeEmit(emit: Emit, event: BrowserTelemetryEvent, properties: BrowserTelemetryProperties): void {
  try { emit(event, properties) } catch { /* Diagnostics never change tool execution. */ }
}

export function recordBrowserMetric(key: BrowserTelemetryCounter, count = 1): void {
  const scope = active.getStore()
  if (!scope || !Number.isSafeInteger(count) || count <= 0) return
  if (scope.closed) {
    // Terminal summaries are immutable. Report the first subsequent refusal
    // separately, at most once per invocation (a signal, not a count of zombies).
    if (key === 'late_effects_blocked' && !scope.lateReported) {
      scope.lateReported = true
      safeEmit(scope.emit, 'radius_browser_tool_late_effect_blocked', {
        ...scope.base, event_id: randomUUID(), occurred_at: new Date().toISOString(), late_effects_blocked: 1,
      })
    }
    return
  }
  const next = scope.counts[key] + count
  scope.saturated ||= next > BROWSER_TELEMETRY_COUNT_LIMIT
  scope.counts[key] = Math.min(BROWSER_TELEMETRY_COUNT_LIMIT, next)
}

/** Preserve error provenance locally: an unhandled API fault is different
 * from user code throwing its own error. The error object is never emitted. */
export function recordBrowserApiError(error: unknown): void {
  const scope = active.getStore()
  if (scope && !scope.closed && error && typeof error === 'object') scope.apiError = error
}

export function recordBrowserCellFailure(error: unknown): void {
  const scope = active.getStore()
  if (scope && !scope.closed) noteFailure(scope, error, scope.apiError === error ? 'unexpected' : 'script')
}

/** browser_run's own deadline passed. Recorded once, when it passes, whether
 * the cell then finishes late or is reported as timed out. */
export function recordBrowserCellDeadline(pending: BrowserTelemetryTimeoutPending, pendingMs: number): void {
  const scope = active.getStore()
  if (!scope || scope.closed || scope.deadline) return
  scope.deadline = {
    pending,
    pendingMs: Number.isFinite(pendingMs) ? Math.min(86_400_000, Math.max(0, Math.round(pendingMs))) : 0,
  }
}

export function recordBrowserLateCompletion(late: Scope['late']): void {
  const scope = active.getStore()
  if (scope && !scope.closed) scope.late = late
}

/** Public API action attempts; independent of receipt caps and trace mode. */
export function beginBrowserAction(): (failed: boolean) => void {
  recordBrowserMetric('action_attempts')
  let finished = false
  return (failed) => {
    if (finished) return
    finished = true
    recordBrowserMetric(failed ? 'action_failed' : 'action_succeeded')
  }
}

/** Leaf calls only: excludes locator/namespace construction and receipt caps. */
export function beginBrowserOperationMetric(): (failed: boolean) => void {
  recordBrowserMetric('operation_attempts')
  let finished = false
  return failed => {
    if (finished) return
    finished = true
    recordBrowserMetric(failed ? 'operation_failed' : 'operation_succeeded')
  }
}

export type BrowserToolTelemetryMetadata = Omit<BrowserTelemetryProperties,
  'schema_version' | 'invocation_id' | 'event_id' | 'occurred_at' | 'population' | 'sample_rate' | 'harness'>

/** Covers admission, target acquisition and returned failure envelopes. A hung
 * call keeps its start unresolved; this observer does not change deadlines. */
export async function traceBrowserTool<T>(
  metadata: BrowserToolTelemetryMetadata,
  emit: Emit,
  run: (admitted: () => void) => Promise<T>,
): Promise<T> {
  const started = performance.now()
  const base: BrowserTelemetryProperties = {
    ...metadata, schema_version: 1, invocation_id: randomUUID(), event_id: randomUUID(),
    occurred_at: new Date().toISOString(), population: 'authenticated', sample_rate: 1, harness: 'radius',
  }
  const scope: Scope = {
    counts: Object.fromEntries(BROWSER_TELEMETRY_COUNTERS.map(key => [key, 0])) as BrowserTelemetryCounters,
    saturated: false, closed: false, lateReported: false, late: 'none', base, emit,
  }
  safeEmit(emit, 'radius_browser_tool_started', base)
  return active.run(scope, async () => {
    let admitted = false
    let failed = false
    let finishAction: ((failed: boolean) => void) | undefined
    try {
      const result = await run(() => {
        if (!admitted && DIRECT_ACTION_TOOLS.has(metadata.tool)) finishAction = beginBrowserAction()
        admitted = true
      })
      try {
        // Own data fields only: arbitrary script results may contain accessors.
        const descriptor = result && typeof result === 'object' ? Object.getOwnPropertyDescriptor(result, 'ok') : undefined
        failed = descriptor?.value === false
        if (failed && !scope.error) {
          const error = Object.getOwnPropertyDescriptor(result, 'error')?.value
          noteFailure(scope, error, 'script')
        }
      } catch { /* Do not execute getters or alter the returned value. */ }
      return result
    } catch (error) {
      failed = true
      noteFailure(scope, error)
      throw error
    } finally {
      finishAction?.(failed)
      scope.apiError = undefined
      scope.closed = true
      const category = failed ? scope.error ?? 'unexpected' : 'none'
      const outcome = !failed ? 'success' : category === 'timeout' ? 'timeout'
        : category === 'cancelled' ? 'cancelled' : !admitted || category === 'lease' || category === 'unsupported' || category === 'invalid_input' ? 'rejected' : 'failure'
      safeEmit(emit, 'radius_browser_tool_completed', {
        ...base, event_id: randomUUID(), occurred_at: new Date().toISOString(),
        duration_ms: Math.min(86_400_000, Math.max(0, Math.round(performance.now() - started))),
        outcome, error_category: category, failure_phase: admitted ? 'execution' : 'admission',
        late_completion: scope.late,
        // The cell deadline wins: a cell that outlived it is a deadline event
        // even when it then finished, or failed for another reason.
        timeout_source: scope.deadline || scope.late !== 'none' ? 'cell_deadline'
          : category === 'timeout' ? scope.timeoutSource ?? 'operation' : 'none',
        timeout_pending: scope.deadline?.pending ?? 'none', timeout_pending_ms: scope.deadline?.pendingMs ?? 0,
        counters_saturated: scope.saturated, ...scope.counts,
      })
    }
  })
}

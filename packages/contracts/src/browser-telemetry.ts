// Shared by the Electron producer and the authenticated ingestion route. Keep
// this contract closed: no page content, arbitrary strings, or error messages.
export const BROWSER_TELEMETRY_EVENTS = [
  'radius_browser_tool_started',
  'radius_browser_tool_completed',
  'radius_browser_tool_late_effect_blocked',
] as const
export type BrowserTelemetryEvent = typeof BROWSER_TELEMETRY_EVENTS[number]

export const BROWSER_TELEMETRY_TOOLS = [
  'browser_active_target', 'browser_content_blocking_diagnostics', 'browser_observe',
  'browser_state', 'browser_navigate', 'browser_screenshot', 'browser_visible_dom',
  'browser_tabs', 'browser_claim_tab', 'browser_click', 'browser_double_click',
  'browser_copy', 'browser_paste', 'browser_move', 'browser_drag', 'browser_type',
  'browser_keypress', 'browser_scroll', 'browser_clipboard_read', 'browser_clipboard_write',
  'browser_clipboard_read_text', 'browser_clipboard_write_text', 'browser_dom_click',
  'browser_dom_double_click', 'browser_dom_scroll', 'browser_dom_keypress',
  'browser_dom_type', 'browser_wait', 'browser_run', 'browser_save_skill', 'figma_copy_svg',
  'unknown',
] as const
export type BrowserTelemetryTool = typeof BROWSER_TELEMETRY_TOOLS[number]
export const BROWSER_TELEMETRY_PROVIDERS = ['codex', 'claude-code', 'cursor', 'pi', 'custom', 'unknown'] as const
export type BrowserTelemetryProvider = typeof BROWSER_TELEMETRY_PROVIDERS[number]
export const BROWSER_TELEMETRY_OUTCOMES = ['success', 'failure', 'rejected', 'cancelled', 'timeout'] as const
export type BrowserTelemetryOutcome = typeof BROWSER_TELEMETRY_OUTCOMES[number]
export const BROWSER_TELEMETRY_ERRORS = ['none', 'lease', 'target', 'locator', 'timeout', 'cancelled', 'transport', 'script', 'unsupported', 'invalid_input', 'unexpected'] as const
export type BrowserTelemetryError = typeof BROWSER_TELEMETRY_ERRORS[number]

// Which deadline ended (or outlived) the call. `cell_deadline` is browser_run's
// own timeoutMs; the other two are a timeout thrown by something the call was
// waiting on, which a script may also catch and survive.
export const BROWSER_TELEMETRY_TIMEOUT_SOURCES = ['none', 'cell_deadline', 'navigation', 'operation'] as const
export type BrowserTelemetryTimeoutSource = typeof BROWSER_TELEMETRY_TIMEOUT_SOURCES[number]
// What a browser_run cell was waiting on when its deadline passed. `script`
// means no harness call was in flight: the cell's own code was still running.
// `none` also covers a cell that finished before the deadline could be sampled.
export const BROWSER_TELEMETRY_TIMEOUT_PENDING = ['none', 'script', 'navigation', 'wait', 'action', 'observation', 'other'] as const
export type BrowserTelemetryTimeoutPending = typeof BROWSER_TELEMETRY_TIMEOUT_PENDING[number]

export const BROWSER_TELEMETRY_COUNTERS = [
  'operation_attempts', 'operation_succeeded', 'operation_failed',
  'action_attempts', 'action_succeeded', 'action_failed',
  'input_dispatches', 'late_input_blocked', 'late_effects_blocked',
  'target_attempts', 'target_selected', 'target_refused',
  'native_target_lookup_miss', 'native_target_refused', 'native_target_selected',
  'navigation_attempts', 'navigation_succeeded', 'navigation_failed',
  'navigation_committed', 'navigation_wait_commit', 'navigation_wait_domcontentloaded', 'navigation_wait_load',
  'ax_recovery_attempts', 'ax_recovery_succeeded', 'ax_recovery_rejected',
  'overlay_recovery_attempts', 'overlay_recovery_succeeded', 'overlay_recovery_failed',
  'constraint_total', 'constraint_unmet',
  'checkpoint_passed', 'checkpoint_failed', 'decisive_checkpoint_failed',
] as const
export type BrowserTelemetryCounter = typeof BROWSER_TELEMETRY_COUNTERS[number]
export type BrowserTelemetryCounters = Record<BrowserTelemetryCounter, number>

export type BrowserTelemetryProperties = {
  schema_version: 1
  invocation_id: string
  event_id: string
  occurred_at: string
  tool: BrowserTelemetryTool
  provider: BrowserTelemetryProvider
  harness: 'radius'
  app_version: string
  build_sha: string
  release_channel: 'stable' | 'nightly' | 'beta' | 'dev' | 'unknown'
  environment: 'production' | 'development' | 'eval'
  population: 'authenticated'
  sample_rate: 1
  timeout_ms: number
  // Watch threshold, not a second execution timeout; includes setup/grace.
  unresolved_after_ms: number
  duration_ms?: number
  outcome?: BrowserTelemetryOutcome
  error_category?: BrowserTelemetryError
  failure_phase?: 'admission' | 'execution'
  late_completion?: 'none' | 'after-deadline' | 'after-abort'
  // Optional on the wire: builds older than these fields do not send them.
  timeout_source?: BrowserTelemetryTimeoutSource
  timeout_pending?: BrowserTelemetryTimeoutPending
  // How long the oldest pending harness call had been in flight at the deadline.
  timeout_pending_ms?: number
  counters_saturated?: boolean
} & Partial<BrowserTelemetryCounters>

export function isBrowserTelemetryEvent(value: unknown): value is BrowserTelemetryEvent {
  return typeof value === 'string' && (BROWSER_TELEMETRY_EVENTS as readonly string[]).includes(value)
}

export function normalizeBrowserTelemetryTool(value: unknown): BrowserTelemetryTool {
  if (typeof value !== 'string') return 'unknown'
  return BROWSER_TELEMETRY_TOOLS.find(tool => value === tool || value.endsWith(`.${tool}`) || value.endsWith(`__${tool}`)) ?? 'unknown'
}

export function normalizeBrowserTelemetryProvider(value: unknown): BrowserTelemetryProvider {
  if (value === 'codex-bridge') return 'codex'
  return (BROWSER_TELEMETRY_PROVIDERS as readonly unknown[]).includes(value) ? value as BrowserTelemetryProvider : 'unknown'
}

export const BROWSER_TELEMETRY_COUNT_LIMIT = 1_000_000
const uuid = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const integer = (value: unknown, max: number): value is number => Number.isSafeInteger(value) && Number(value) >= 0 && Number(value) <= max
const oneOf = (value: unknown, values: readonly unknown[]) => values.includes(value)

/** Invalid known fields reject the event; unknown fields are always dropped. */
export function normalizeBrowserTelemetryProperties(event: BrowserTelemetryEvent, value: unknown): BrowserTelemetryProperties | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const p = value as Record<string, unknown>
  if (p.schema_version !== 1 || !uuid(p.invocation_id) || !uuid(p.event_id)
    || typeof p.occurred_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(p.occurred_at) || !Number.isFinite(Date.parse(p.occurred_at)) || new Date(p.occurred_at).toISOString() !== p.occurred_at
    || !oneOf(p.tool, BROWSER_TELEMETRY_TOOLS) || !oneOf(p.provider, BROWSER_TELEMETRY_PROVIDERS)
    || p.harness !== 'radius' || p.population !== 'authenticated' || p.sample_rate !== 1
    || typeof p.app_version !== 'string' || !/^(?:unknown|\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9.-]{1,64})?)$/.test(p.app_version)
    || typeof p.build_sha !== 'string' || !/^(?:unknown|[0-9a-f]{7,40})$/.test(p.build_sha)
    || !oneOf(p.release_channel, ['stable', 'nightly', 'beta', 'dev', 'unknown'])
    || !oneOf(p.environment, ['production', 'development', 'eval'])
    || !integer(p.timeout_ms, 86_400_000) || !integer(p.unresolved_after_ms, 86_400_000)
    || p.unresolved_after_ms < p.timeout_ms) return undefined
  const result: BrowserTelemetryProperties = {
    schema_version: 1, invocation_id: p.invocation_id, event_id: p.event_id, occurred_at: p.occurred_at,
    tool: p.tool as BrowserTelemetryTool, provider: p.provider as BrowserTelemetryProvider,
    harness: 'radius', app_version: p.app_version, build_sha: p.build_sha,
    release_channel: p.release_channel as BrowserTelemetryProperties['release_channel'],
    environment: p.environment as BrowserTelemetryProperties['environment'],
    population: 'authenticated', sample_rate: 1, timeout_ms: p.timeout_ms, unresolved_after_ms: p.unresolved_after_ms,
  }
  if (event === 'radius_browser_tool_completed') {
    if (!integer(p.duration_ms, 86_400_000) || !oneOf(p.outcome, BROWSER_TELEMETRY_OUTCOMES)
      || !oneOf(p.error_category, BROWSER_TELEMETRY_ERRORS) || !oneOf(p.failure_phase, ['admission', 'execution'])
      || !oneOf(p.late_completion, ['none', 'after-deadline', 'after-abort']) || typeof p.counters_saturated !== 'boolean') return undefined
    Object.assign(result, { duration_ms: p.duration_ms, outcome: p.outcome, error_category: p.error_category,
      failure_phase: p.failure_phase, late_completion: p.late_completion, counters_saturated: p.counters_saturated })
    if (p.timeout_source !== undefined || p.timeout_pending !== undefined || p.timeout_pending_ms !== undefined) {
      if (!oneOf(p.timeout_source, BROWSER_TELEMETRY_TIMEOUT_SOURCES) || !oneOf(p.timeout_pending, BROWSER_TELEMETRY_TIMEOUT_PENDING)
        || !integer(p.timeout_pending_ms, 86_400_000)) return undefined
      Object.assign(result, { timeout_source: p.timeout_source, timeout_pending: p.timeout_pending, timeout_pending_ms: p.timeout_pending_ms })
    }
    for (const key of BROWSER_TELEMETRY_COUNTERS) {
      if (!integer(p[key], BROWSER_TELEMETRY_COUNT_LIMIT)) return undefined
      result[key] = p[key]
    }
  } else if (event === 'radius_browser_tool_late_effect_blocked') {
    if (p.late_effects_blocked !== 1) return undefined
    result.late_effects_blocked = 1
  }
  return result
}

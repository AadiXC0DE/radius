// `off`: no trace. `metadata`: one entry per recorded action (what/where/ok).
// `evidence`: metadata plus a post-action observation + screenshot (heavy).
// `full`: metadata plus `error`/timing on every entry and, on the first
// failure in a cell (or a cell-level throw), a failure snapshot of the page
// (MHTML + viewport/scroll/focus) written as a sidecar file for the eval
// harness to turn into a deterministic replay case. Never model-visible.
export type BrowserRunActionTraceMode = 'off' | 'metadata' | 'evidence' | 'full'

export type BrowserRunActionTraceEntry = {
  action: string
  source: string
  ok?: boolean
  // Failure text exactly as thrown to the agent (full mode). The locator layer
  // records the entry before it throws, so without this the trace only ever
  // said `ok: false`.
  error?: string
  startedAtMs?: number
  elapsedMs?: number
  target?: string
  elementHtml?: string
  node_id?: string
  x?: number
  y?: number
  button?: string
  clickCount?: number
  charCount?: number
  value?: string
  option?: string
  key?: string
  modifiers?: string[]
  valueCharCount?: number
  optionValueCharCount?: number
  deltaX?: number
  deltaY?: number
  pointCount?: number
  mode?: string
  url?: string
  title?: string
  observation?: Record<string, unknown>
  screenshot?: Record<string, unknown>
  image?: Record<string, unknown>
  evidenceError?: string
  // Path of the failure snapshot sidecar (full mode, failed entries only).
  snapshotPath?: string
}

export type BrowserRunActionTraceRecorder = (entry: BrowserRunActionTraceEntry) => void | Promise<void>

export function isBrowserRunActionTraceMode(value: unknown): value is BrowserRunActionTraceMode {
  return value === 'off' || value === 'metadata' || value === 'evidence' || value === 'full'
}

export function descriptorTargetSummary(descriptor: unknown): string | undefined {
  if (!descriptor || typeof descriptor !== 'object') return undefined
  const record = descriptor as Record<string, unknown>
  const kind = typeof record.kind === 'string' ? record.kind : 'locator'
  const parts = [kind]
  if (typeof record.value === 'string' && record.value) parts.push(JSON.stringify(record.value.slice(0, 160)))
  if (typeof record.name === 'string' && record.name) parts.push(`name=${JSON.stringify(record.name.slice(0, 160))}`)
  if (record.namePattern && typeof record.namePattern === 'object') {
    const pattern = record.namePattern as Record<string, unknown>
    if (typeof pattern.source === 'string') parts.push(`name~/${pattern.source.slice(0, 120)}/`)
  }
  if (typeof record.index === 'number') parts.push(`nth=${record.index}`)
  if (Array.isArray(record.frameSelectors) && record.frameSelectors.length > 0) {
    parts.push(`frames=${record.frameSelectors.length}`)
  }
  return parts.join(' ')
}

export function safeStringLength(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  return String(value).length
}

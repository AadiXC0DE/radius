import type { ToolResult } from './types.ts'

// Strip large/sensitive payloads (image base64 blobs, clipboard text) from harness tool
// outputs before they are converted into a model-visible string. The canonical observation
// data still travels through `details` so callers that need the full structure get it; the
// `text` rendering and any nested image fields show only metadata.
export const AX_TREE_PLACEHOLDER = '[accessibility tree rendered below]'
// Attached to every projected observation, so it is kept short; the harness
// skill documents the full set of ways to read controls.
const MODEL_OBSERVATION_OMITTED_NOTE = 'controls/text/headings/visibleDom omitted; act on [ref=eN] via tab.ax.*, or read tab.visibleDom() / tab.radiuswright.controls()'

/**
 * A page observation the in-page helper produced with an accessibility tree.
 * Only these get projected; older/other shapes render as before.
 */
export function isModelObservation(value: unknown): value is Record<string, unknown> & { ax: { text: string } } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  const ax = record.ax
  return typeof record.observedAt === 'string'
    && Array.isArray(record.controls)
    && Boolean(ax) && typeof ax === 'object' && typeof (ax as Record<string, unknown>).text === 'string'
}

function summarizeSurface(entry: unknown): unknown {
  if (!entry || typeof entry !== 'object') return entry
  const record = entry as Record<string, unknown>
  return {
    ...(typeof record.ref === 'string' && record.ref ? { ref: record.ref } : {}),
    ...(typeof record.role === 'string' && record.role ? { role: record.role } : {}),
    ...(typeof record.name === 'string' && record.name ? { name: String(record.name).slice(0, 120) } : {}),
    ...(typeof record.text === 'string' && record.text ? { text: String(record.text).slice(0, 160) } : {}),
  }
}

// The model reads the accessibility tree, not the flat control list. A full
// observation on a dense page is 50-60k chars of which more than half restates
// the same controls and text inside `visibleDom`; the tree carries the same
// information (roles, names, states, hierarchy, reading-order text) in roughly a
// quarter of the space and gives every interactive element a short `[ref=eN]`
// handle. Everything dropped here stays in `details` for logs and UI, and is
// still reachable on demand (tab.ax.get, tab.visibleDom, tab.radiuswright.controls).
function projectObservationForModel(record: Record<string, unknown> & { ax: { text: string } }): Record<string, unknown> {
  const ax = record.ax as Record<string, unknown>
  const active = record.activeElement && typeof record.activeElement === 'object'
    ? record.activeElement as Record<string, unknown>
    : null
  const focus = active && active.tag !== 'body' ? summarizeSurface(active) : null
  const dialogs = Array.isArray(record.dialogs) ? record.dialogs.map(summarizeSurface) : []
  const popovers = Array.isArray(record.popovers) ? record.popovers.length : 0
  const toasts = Array.isArray(record.toasts) ? record.toasts.slice(0, 3).map(summarizeSurface) : []
  const output: Record<string, unknown> = {
    observedAt: record.observedAt,
    ...(record.tab ? { tab: redactedBrowserHarnessValue(record.tab) } : {}),
    url: record.url,
    title: record.title,
    ...(record.viewport ? { viewport: record.viewport } : {}),
    ...(record.screenshot ? { screenshot: redactedBrowserHarnessValue(record.screenshot) } : {}),
    ...(focus && Object.keys(focus as object).length ? { focus } : {}),
    ...(dialogs.length ? { dialogs } : {}),
    ...(popovers ? { popovers } : {}),
    ...(toasts.length ? { toasts } : {}),
    ax: AX_TREE_PLACEHOLDER,
    ...(ax.mode === 'diff' ? { axMode: 'diff since previous snapshot' } : {}),
    ...(ax.truncated === true
      ? { axTruncated: 'tree cut at the character budget; call tab.ax.get({ maxChars }) or tab.ax.get({ root: "eN" }) for more' }
      : {}),
    omitted: MODEL_OBSERVATION_OMITTED_NOTE,
  }
  return output
}

/** Collect every accessibility tree inside a tool result, in traversal order. */
export function collectAxTrees(value: unknown, out: string[] = [], depth = 0): string[] {
  if (!value || typeof value !== 'object' || depth > 12) return out
  if (isModelObservation(value)) {
    out.push(value.ax.text)
    return out
  }
  if (Array.isArray(value)) {
    for (const entry of value) collectAxTrees(entry, out, depth + 1)
    return out
  }
  const record = value as Record<string, unknown>
  for (const [key, entry] of Object.entries(record)) {
    // Per-action evidence and checkpoints are omitted from the model view entirely.
    if (key === 'actionTrace' || key === 'verificationLedger') continue
    collectAxTrees(entry, out, depth + 1)
  }
  return out
}

const TAB_IDENTITY_KEYS = ['webContentsId', 'targetId', 'browserTabId', 'tabId'] as const

/**
 * A harness tab/target record, as opposed to an arbitrary object a
 * browser_run cell returned: only the former has its favicon dropped, so a
 * cell that deliberately reads a page's icon URL still gets its value back.
 */
function isTabIdentityRecord(record: Record<string, unknown>): boolean {
  return TAB_IDENTITY_KEYS.some((key) => key in record)
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function isAssertionRecord(record: Record<string, unknown>): boolean {
  return typeof record.ok === 'boolean' && typeof record.matcher === 'string'
}

/**
 * An assertion already carries the compared text as `actual` / `expected`;
 * `textComparison` restates it three more times with offsets. A passing
 * assertion keeps only a truncation flag. A failing one keeps what explains the
 * mismatch: which text source was read, how it was normalised, and the raw or
 * normalised strings where they differ from the top-level ones.
 */
function compactTextComparison(assertion: Record<string, unknown>, comparison: unknown): Record<string, unknown> | undefined {
  const record = asRecord(comparison)
  if (!record) return undefined
  const actual = asRecord(record.actual)
  const rawActual = asRecord(record.rawActual)
  const expected = asRecord(record.expected)
  const truncated = [actual, rawActual, expected].some((part) => part?.truncated === true)
  if (assertion.ok === true) return truncated ? { truncated: true } : undefined
  return {
    ...(typeof record.source === 'string' ? { source: record.source } : {}),
    ...(typeof record.normalization === 'string' ? { normalization: record.normalization } : {}),
    ...(typeof rawActual?.value === 'string' && rawActual.value !== actual?.value ? { rawActual: rawActual.value } : {}),
    ...(typeof expected?.value === 'string' && expected.value !== assertion.expected ? { normalizedExpected: expected.value } : {}),
    ...(truncated ? { truncated: true } : {}),
  }
}

type LabelledEntry = { kind: string; label: string }

function isLabelledEntry(value: unknown): value is LabelledEntry {
  const record = asRecord(value)
  return record !== null && typeof record.kind === 'string' && typeof record.label === 'string'
    && Object.keys(record).length === 2
}

function isKeyValueEntry(value: unknown): value is { key: string; value: string } {
  const record = asRecord(value)
  return record !== null && typeof record.key === 'string' && typeof record.value === 'string'
    && Object.keys(record).length === 2
}

/** `[{kind, label}]` -> `{ kind: [labels] }`: same content, no repeated keys. */
function groupLabelsByKind(entries: unknown[]): unknown {
  if (entries.length === 0 || !entries.every(isLabelledEntry)) return redactedBrowserHarnessValue(entries)
  const grouped: Record<string, string[]> = {}
  for (const entry of entries as LabelledEntry[]) (grouped[entry.kind] ??= []).push(entry.label)
  return grouped
}

function isPageFacts(record: Record<string, unknown>): boolean {
  return Array.isArray(record.appliedFilters) || Array.isArray(record.availableFilters)
    || Array.isArray(record.urlParams) || 'resultCount' in record
}

/**
 * The per-result `observed` page facts, in a tighter rendering. Nothing the
 * skill tells the agent to read is removed: filter labels and URL params stay,
 * only their wrapping changes, and `url` / `title` are dropped just when the
 * sibling `tab` already states the same value.
 */
function compactPageFacts(facts: Record<string, unknown>, tab: Record<string, unknown> | null): Record<string, unknown> {
  const output: Record<string, unknown> = {}
  for (const [key, current] of Object.entries(facts)) {
    if ((key === 'url' || key === 'title') && tab && typeof current === 'string' && tab[key] === current) continue
    if ((key === 'appliedFilters' || key === 'availableFilters') && Array.isArray(current)) {
      output[key] = groupLabelsByKind(current)
      continue
    }
    if (key === 'urlParams' && Array.isArray(current) && current.every(isKeyValueEntry)) {
      output[key] = current.map((param) => `${param.key}=${param.value}`)
      continue
    }
    output[key] = redactedBrowserHarnessValue(current)
  }
  return output
}

function withoutAssertionEvidence(assertion: unknown): unknown {
  if (!assertion || typeof assertion !== 'object') return assertion
  const { evidence: _sourceEvidence, evidenceJson: _sourcePacket, ...result } = assertion as Record<string, unknown>
  return result
}

function assertionsKey(assertions: unknown[]): string {
  return JSON.stringify(assertions.map(withoutAssertionEvidence))
}

/** Assertion arrays the cell itself returned (`result.assertions`, or one level down). */
function assertionArraysIn(result: unknown): Set<string> {
  const keys = new Set<string>()
  const top = asRecord(result)
  if (!top) return keys
  for (const record of [top, ...Object.values(top).map(asRecord)]) {
    if (record && Array.isArray(record.assertions) && record.assertions.length > 0) keys.add(assertionsKey(record.assertions))
  }
  return keys
}

export function redactedBrowserHarnessValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(redactedBrowserHarnessValue)
  if (isModelObservation(value)) return projectObservationForModel(value)
  const record = value as Record<string, unknown>
  const output: Record<string, unknown> = {}
  const mimeType =
    typeof record.mimeType === 'string'
      ? record.mimeType
      : typeof record.mime_type === 'string'
        ? record.mime_type
        : ''
  // A browser observation serializes the same page state three ways: flattened
  // top-level fields, a `dom` object, and a `visibleDom` object — the same
  // controls/links/text/buttons arrays repeated 2–3×. On dense pages one
  // observation reaches ~160k tokens, most of it duplication. `visibleDom` is a
  // strict superset of `dom` (which is merely capped at 80 controls / 24 headings)
  // and the agent prompt only ever references `visibleDom` and the top-level
  // bundle — never `dom`. So when both are present, drop `dom` from the
  // model-visible rendering; `details` keeps the full structure for logging.
  const dropRedundantDom = 'dom' in record && ('visibleDom' in record || isModelObservation(record.observation))
  for (const [key, current] of Object.entries(record)) {
    if (key === 'dom' && dropRedundantDom) {
      output.dom = '[dom omitted from model context — the accessibility tree in observation.ax (or visibleDom) covers it; full data in artifact log]'
      continue
    }
    if (key === 'base64' && typeof current === 'string') {
      output.base64 = '[base64 data omitted]'
      continue
    }
    // Tab identity carries the favicon for the chat UI, which reads it from
    // `details`. The model never needs it, and as a data: URI it was 21% of
    // all tool-result text on fleet-250-1111-gpt61sol-900s-r1.
    if (key === 'favicon' && isTabIdentityRecord(record)) continue
    if (key === 'textComparison' && isAssertionRecord(record)) {
      const compact = compactTextComparison(record, current)
      if (compact && Object.keys(compact).length > 0) output.textComparison = compact
      continue
    }
    if (key === 'observed') {
      const facts = asRecord(current)
      if (facts && isPageFacts(facts)) {
        output.observed = compactPageFacts(facts, asRecord(record.tab))
        continue
      }
    }
    if (key === 'text' && typeof current === 'string' && mimeType) {
      output.text = '[clipboard text omitted ' + current.length + ' chars]'
      continue
    }
    if (
      key === 'text' &&
      typeof current === 'string' &&
      typeof record.charCount === 'number' &&
      !('url' in record) &&
      !('title' in record)
    ) {
      output.text = '[clipboard text omitted ' + current.length + ' chars]'
      continue
    }
    if (record.type === 'image' && key === 'data' && typeof current === 'string') {
      output.data = '[image data omitted]'
      continue
    }
    if (key === 'image' && current && typeof current === 'object') {
      const image = current as Record<string, unknown>
      output.image = {
        mimeType: typeof image.mimeType === 'string' ? image.mimeType : 'image',
        data: typeof image.data === 'string' ? '[image data omitted]' : undefined,
      }
      continue
    }
    if (key === 'data' && typeof current === 'string' && current.length > 512) {
      output.data = '[data omitted]'
      continue
    }
    if (key === 'actionTrace' && Array.isArray(current)) {
      const tab = asRecord(record.tab)
      output.actionTrace = current.map((entry) => modelVisibleActionTraceEntry(entry, tab))
      continue
    }
    // Reviewer-only record of reads (see BrowserRunReviewRecorder).
    if (key === 'reviewTrace' && Array.isArray(current)) continue
    if (key === 'reviewEvidence') continue
    if (key === 'verificationLedger' && Array.isArray(current)) {
      const returned = assertionArraysIn(record.result)
      output.verificationLedger = current.map((entry) => modelVisibleVerificationEntry(entry, returned))
      continue
    }
    output[key] = redactedBrowserHarnessValue(current)
  }
  return output
}

// Per-action evidence captured under `evidence` action-trace mode embeds a full
// page observation (and optional screenshot) after *every* action inside a single
// browser_run call. That telemetry must stay in `details` for artifact logging,
// but it must never reach the model: one browser_run can otherwise carry several
// full DOM snapshots (~150k+ tokens each), overflowing the model context window.
// Strip it from the model-visible rendering only, leaving lightweight action
// metadata (action, target, elementHtml, url, …) intact.
const MODEL_OMITTED_ACTION_TRACE_EVIDENCE_KEYS = new Set(['observation', 'screenshot', 'image'])
// Reviewer-only context (timestamps, pointer points, read geometry). Dropped
// without a placeholder: it exists for people replaying the run, and the model
// view must stay byte-identical whether or not it was recorded.
// `startedAtMs` is an absolute wall-clock stamp; `elapsedMs` stays.
const MODEL_DROPPED_ACTION_TRACE_KEYS = new Set(['review', 'startedAtMs'])

function modelVisibleActionTraceEntry(entry: unknown, tab: Record<string, unknown> | null = null): unknown {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return redactedBrowserHarnessValue(entry)
  }
  const record = entry as Record<string, unknown>
  const output: Record<string, unknown> = {}
  for (const [key, current] of Object.entries(record)) {
    if (MODEL_DROPPED_ACTION_TRACE_KEYS.has(key)) continue
    // The page the action ran on is the result's `tab` unless it navigated away.
    if ((key === 'url' || key === 'title') && tab && typeof current === 'string' && tab[key] === current) continue
    // The CSS path of the element acted on. The agent addressed it by `target`
    // already; the path only helps when the action failed and needs another route.
    if (key === 'node_id' && record.ok === true && 'target' in record) continue
    if (MODEL_OMITTED_ACTION_TRACE_EVIDENCE_KEYS.has(key) && current && typeof current === 'object') {
      output[key] = '[per-action ' + key + ' omitted from model context; retained in artifact log]'
      continue
    }
    output[key] = redactedBrowserHarnessValue(current)
  }
  return output
}

// A verification checkpoint keeps its assertions (the falsifiable, runtime-observed
// signal the agent uses to decide whether to retry) but drops the heavy decisive
// screenshot and full page observation from the model-visible rendering — both stay
// in `details` for the artifact log and the substrate-native judge.
const MODEL_OMITTED_VERIFICATION_KEYS = new Set(['observed', 'screenshot', 'image'])

function modelVisibleVerificationEntry(entry: unknown, returnedAssertions: ReadonlySet<string> = new Set()): unknown {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return redactedBrowserHarnessValue(entry)
  }
  const record = entry as Record<string, unknown>
  const output: Record<string, unknown> = {}
  for (const [key, current] of Object.entries(record)) {
    if (key === 'assertions' && Array.isArray(current)) {
      // A cell that returns its checkpoint puts the same assertions in `result`.
      output[key] = current.length > 0 && returnedAssertions.has(assertionsKey(current))
        ? `[the same ${current.length} assertion(s) as in result]`
        : current.map((assertion) => redactedBrowserHarnessValue(withoutAssertionEvidence(assertion)))
      continue
    }
    if (MODEL_OMITTED_VERIFICATION_KEYS.has(key) && current && typeof current === 'object') {
      output[key] = '[checkpoint ' + key + ' omitted from model context; retained in artifact log]'
      continue
    }
    output[key] = redactedBrowserHarnessValue(current)
  }
  return output
}

export function toolText(value: unknown): string {
  if (typeof value === 'string') return value
  try {
    // Compact on purpose: two-space indentation was 8% of all tool-result text.
    const json = JSON.stringify(redactedBrowserHarnessValue(value))
    const trees = collectAxTrees(value)
    if (!trees.length) return json
    // The tree is rendered as plain indented text after the JSON so the model
    // reads real newlines and indentation instead of an escaped string.
    const blocks = trees.map((tree, index) => (
      `${trees.length > 1 ? `Accessibility tree ${index + 1} of ${trees.length}` : 'Accessibility tree'} (act on refs with tab.ax.click("eN") etc.):\n${tree}`
    ))
    return `${json}\n\n${blocks.join('\n\n')}`
  } catch {
    return String(value)
  }
}

function imagePayloadFrom(value: unknown): { mimeType: string; data: string } | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  if (
    typeof record.mimeType === 'string' &&
    record.mimeType.startsWith('image/') &&
    typeof record.data === 'string' &&
    record.data.trim().length > 0 &&
    record.data !== '[image data omitted]'
  ) {
    return { mimeType: record.mimeType, data: record.data }
  }
  return null
}

// Find the first surfaceable screenshot so it renders as an image to the model.
// browser_observe returns the image at top level, but browser_run nests the
// user's returned screenshot under `result` (e.g. `return await tab.screenshot()`
// lands at `result.image`, or `return { shot: await tab.screenshot() }` one level
// deeper). Search the result for a real base64 image — the post-action
// `observation.screenshot` is metadata only (no `data`) so it's never matched, and
// `actionTrace` is skipped so per-action evidence never surfaces. Only the first
// image is returned to avoid re-bloating the context.
function findSurfaceableImage(value: unknown, depth = 0): { mimeType: string; data: string } | null {
  if (!value || typeof value !== 'object' || depth > 4) return null
  const self = imagePayloadFrom(value)
  if (self) return self
  const record = value as Record<string, unknown>
  const direct = imagePayloadFrom(record.image)
  if (direct) return direct
  for (const [key, current] of Object.entries(record)) {
    if (key === 'actionTrace' || key === 'verificationLedger' || key === 'image') continue
    const found = findSurfaceableImage(current, depth + 1)
    if (found) return found
  }
  return null
}

// Hard ceiling on the model-visible text of one tool result. Providers reject
// requests whose per-item output exceeds ~10MB outright, and anything near that
// size is far beyond a usable context anyway — keep the head (where structured
// status/ledger fields live) plus a tail, and tell the agent to re-query
// narrowly instead of silently losing the middle.
const MODEL_VISIBLE_TOOL_TEXT_MAX_CHARS = 200_000
const MODEL_VISIBLE_TOOL_TEXT_TAIL_CHARS = 20_000

function capModelVisibleToolText(text: string): string {
  if (text.length <= MODEL_VISIBLE_TOOL_TEXT_MAX_CHARS) return text
  const head = text.slice(0, MODEL_VISIBLE_TOOL_TEXT_MAX_CHARS - MODEL_VISIBLE_TOOL_TEXT_TAIL_CHARS)
  const tail = text.slice(-MODEL_VISIBLE_TOOL_TEXT_TAIL_CHARS)
  const omitted = text.length - head.length - tail.length
  return `${head}\n\n[tool output truncated: ${omitted.toLocaleString('en-US')} characters omitted. Re-run with a narrower query (e.g. compact observe, sliced text, or specific locators) instead of requesting this much data at once.]\n\n${tail}`
}

export function browserHarnessToolResult(value: unknown): ToolResult {
  const content: ToolResult['content'] = [{ type: 'text', text: capModelVisibleToolText(toolText(value)) }]
  const image = findSurfaceableImage(value)
  if (image) {
    content.push({ type: 'image', mimeType: image.mimeType, data: image.data })
  }
  return {
    content,
    ...(value && typeof value === 'object' && (value as { ok?: unknown }).ok === false ? { isError: true } : {}),
    details: value,
  }
}

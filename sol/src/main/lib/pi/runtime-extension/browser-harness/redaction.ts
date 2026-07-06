import type { ToolResult } from '../types.ts'

// Strip large/sensitive payloads (image base64 blobs, clipboard text) from harness tool
// outputs before they are converted into a model-visible string. The canonical observation
// data still travels through `details` so callers that need the full structure get it; the
// `text` rendering and any nested image fields show only metadata.
export function redactedBrowserHarnessValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map(redactedBrowserHarnessValue)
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
  const dropRedundantDom = 'dom' in record && 'visibleDom' in record
  for (const [key, current] of Object.entries(record)) {
    if (key === 'dom' && dropRedundantDom) {
      output.dom = '[dom omitted from model context — superset available in visibleDom; full data in artifact log]'
      continue
    }
    if (key === 'base64' && typeof current === 'string') {
      output.base64 = '[base64 data omitted]'
      continue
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
      output.actionTrace = current.map(modelVisibleActionTraceEntry)
      continue
    }
    if (key === 'verificationLedger' && Array.isArray(current)) {
      output.verificationLedger = current.map(modelVisibleVerificationEntry)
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

function modelVisibleActionTraceEntry(entry: unknown): unknown {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return redactedBrowserHarnessValue(entry)
  }
  const record = entry as Record<string, unknown>
  const output: Record<string, unknown> = {}
  for (const [key, current] of Object.entries(record)) {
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

function modelVisibleVerificationEntry(entry: unknown): unknown {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return redactedBrowserHarnessValue(entry)
  }
  const record = entry as Record<string, unknown>
  const output: Record<string, unknown> = {}
  for (const [key, current] of Object.entries(record)) {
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
    return JSON.stringify(redactedBrowserHarnessValue(value), null, 2)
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
    details: value,
  }
}

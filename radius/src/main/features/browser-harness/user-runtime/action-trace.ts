// `off`: no trace. `metadata`: one entry per recorded action (what/where/ok).
// `evidence`: metadata plus a post-action observation + screenshot (heavy).
// `full`: metadata plus `error`/timing on every entry and, on the first
// failure in a cell (or a cell-level throw), a failure snapshot of the page
// (MHTML + viewport/scroll/focus) written as a sidecar file for the eval
// harness to turn into a deterministic replay case. Never model-visible.
export type BrowserRunActionTraceMode = 'off' | 'metadata' | 'evidence' | 'full'

export type BrowserRunReviewRect = { x: number; y: number; width: number; height: number }

// Where a page read landed, for a human reviewing the run: how many nodes
// matched, where each one sat relative to the viewport when it was read, and
// whether a person looking at the page could have seen it.
//   visible   in the viewport and on top at its centre point
//   covered   in the viewport but another element is on top (modal, sticky bar,
//             a scroll container's clip)
//   offscreen laid out, outside the viewport (needs a scroll to see)
//   hidden    not rendered (display:none, visibility:hidden, zero size)
export type BrowserRunReadVisibility = 'visible' | 'covered' | 'offscreen' | 'hidden' | 'unverified'

export type BrowserRunReadMatch = {
  text?: string
  path?: string
  // Viewport-relative CSS px at read time; null when the node has no box.
  rect: BrowserRunReviewRect | null
  visibility: BrowserRunReadVisibility
}

export type BrowserRunReviewViewport = {
  width: number
  height: number
  scrollX?: number
  scrollY?: number
  documentWidth?: number
  documentHeight?: number
}

export type BrowserRunReadEvidence = {
  total: number
  // How many matches were classified; `counts` covers these (the first ones in
  // document order), `matches` lists the first few of them.
  counted: number
  counts: Partial<Record<BrowserRunReadVisibility, number>>
  matches: BrowserRunReadMatch[]
}

// Reviewer-only context on a trace entry (eval replay, human review). Dropped
// from the model-visible rendering (lib/browser-use/redaction.ts), so recording
// it never changes what the agent sees.
export type BrowserRunActionReview = {
  atMs?: number
  // Viewport point (CSS px) the action's pointer input landed on.
  point?: { x: number; y: number }
  viewport?: BrowserRunReviewViewport
  read?: BrowserRunReadEvidence
  // An accessibility-tree read: it covers the whole document (or `root`), not
  // only what is on screen.
  tree?: { mode: string; nodeCount: number; chars: number; truncated: boolean; changed?: number | null; budgetExceeded?: boolean; elapsedMs?: number }
  // A script run in the page. `reads` is what it read there (see
  // createPageReadLog); the elements themselves are in `read`.
  script?: {
    chars: number
    preview: string
    resultChars?: number
    reads?: {
      nodes: number
      wholePage: boolean
      kinds: Record<string, number>
      queries: Array<{ selector: string; count: number }>
      moreQueries: number
    }
  }
}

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
  // Obstruction recovery the engine performed inside this action (dismissing
  // an overlay, hiding an overlay iframe) before the recorded outcome, so a
  // reviewer sees that the agent's click was not what first hit the page.
  recovery?: Array<{ kind: string; cssPath?: string; elementHtml?: string; overlay?: string; detail?: string }>
  /** The ref's node had been replaced; the action landed on its re-found equivalent. */
  reanchored?: { ref: string; by: 'css-path' | 'role-name'; role: string; name: string; cssPath: string }
  // Composite widget progress: input dispatch alone does not prove typing or
  // selection completed. Keep the failed phase alongside the outcome.
  code?: string
  phase?: string
  completedPhases?: string[]
  dispatchedPhases?: string[]
  phaseErrors?: Array<{ phase: string; error: string }>
  queryEntered?: boolean
  inputDispatched?: boolean
  selectionAttempted?: boolean
  selectionDispatched?: boolean
  pageChanged?: boolean
  key?: string
  modifiers?: string[]
  // What a modified keypress did (agent-keypress.ts): changed, handled, browser, none, unknown.
  keyEffect?: string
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
  savedFile?: Record<string, unknown>
  image?: Record<string, unknown>
  evidenceError?: string
  // Path of the failure snapshot sidecar (full mode, failed entries only).
  snapshotPath?: string
  review?: BrowserRunActionReview
}

export type BrowserRunActionTraceRecorder = (entry: BrowserRunActionTraceEntry) => void | Promise<void>

// Records reads that have no entry in the action trace (accessibility-tree
// snapshots, page scripts) into the result's `reviewTrace`. That list is for
// people replaying the run: it is dropped from the model-visible rendering and
// kept apart from `actionTrace`, which the model and the judges read.
export type BrowserRunReviewRecorder = (entry: BrowserRunActionTraceEntry) => void

const REVIEW_VIEWPORT_TIMEOUT_MS = 250

/**
 * Reviewer context for an entry about to be recorded: when it was recorded and,
 * for entries with a pointer point, the viewport size, so a replay can place
 * the point on a recording of any scale. Best-effort: a page that is
 * mid-navigation just yields no viewport.
 */
export async function reviewContextForEntry(
  entry: BrowserRunActionTraceEntry,
  getViewport: () => Promise<BrowserRunReviewViewport>,
  nowMs = Date.now(),
): Promise<BrowserRunActionReview> {
  const review: BrowserRunActionReview = { ...entry.review, atMs: entry.review?.atMs ?? nowMs }
  const hasPoint = Boolean(review.point) || (Number.isFinite(entry.x) && Number.isFinite(entry.y))
  if (!hasPoint || review.viewport) return review
  let timer: NodeJS.Timeout | undefined
  const viewport = await Promise.race([
    getViewport().catch(() => null),
    new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), REVIEW_VIEWPORT_TIMEOUT_MS)
      timer.unref?.()
    }),
  ])
  clearTimeout(timer)
  if (viewport && viewport.width > 0 && viewport.height > 0) {
    review.viewport = {
      width: viewport.width,
      height: viewport.height,
      ...(Number.isFinite(viewport.scrollX) ? { scrollX: viewport.scrollX } : {}),
      ...(Number.isFinite(viewport.scrollY) ? { scrollY: viewport.scrollY } : {}),
    }
  }
  return review
}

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

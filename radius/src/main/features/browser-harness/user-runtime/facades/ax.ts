import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import type { BrowserRunActionTraceRecorder, BrowserRunReviewRecorder } from '../action-trace.ts'
import { createBrowserRunLocator } from '../locators/builder.ts'
import type { BrowserRunCursorMove } from '../native-input.ts'

type AxFacadeOptions = {
  wc: WebContents
  frameSelectors?: string[]
  cursor?: { move: BrowserRunCursorMove }
  recordAction?: BrowserRunActionTraceRecorder
  recordReview?: BrowserRunReviewRecorder
}

type LocatorMethods = Record<string, (...args: unknown[]) => Promise<unknown>>

// Settle before re-reading an empty tree once (document replacement after a click).
const AX_EMPTY_TREE_RETRY_MS = 350

/** Accepts "e12", "[ref=e12]", 12, or { ref: "e12" }. */
export function normalizeAxRef(input: unknown, label: string): string {
  if (typeof input === 'number' && Number.isFinite(input)) return `e${Math.trunc(input)}`
  if (input && typeof input === 'object' && typeof (input as { ref?: unknown }).ref === 'string') {
    return normalizeAxRef((input as { ref: string }).ref, label)
  }
  const raw = String(input ?? '').trim().replace(/^\[?ref=/, '').replace(/\]$/, '')
  if (!/^e\d+$/.test(raw)) {
    throw new Error(`${label} expects an accessibility-tree ref like "e12" (from tab.ax.get() / browser_observe); got ${JSON.stringify(input)}.`)
  }
  return raw
}

/**
 * `tab.ax`: the accessibility-tree observation and ref-addressed actions.
 * Actions reuse the locator engine (settle-to-actionable loop, command gating,
 * action trace), so `tab.ax.click("e12")` behaves like a role locator click
 * whose target is the exact element the tree showed.
 */
export function createAxFacade(options: AxFacadeOptions): Record<string, unknown> {
  const { wc, frameSelectors } = options
  const frames = Array.isArray(frameSelectors) && frameSelectors.length > 0 ? frameSelectors : undefined
  const hasFrames = frames !== undefined
  const locatorFor = (ref: unknown, label: string): LocatorMethods => (
    createBrowserRunLocator(wc, {
      kind: 'ref',
      value: normalizeAxRef(ref, label),
      ...(hasFrames ? { frameSelectors } : {}),
    }, {
      source: hasFrames ? 'frameLocator.ax' : 'tab.ax',
      recordAction: options.recordAction,
      recordReview: options.recordReview,
      cursor: options.cursor,
    }) as LocatorMethods
  )
  type SnapshotOptions = { maxChars?: number; root?: unknown; mode?: 'full' | 'diff' | 'auto'; full?: boolean; budgetMs?: number }
  const snapshot = async (snapshotOptions: SnapshotOptions = {}, defaultMode: 'full' | 'auto' = 'auto') => {
    const root = snapshotOptions.root === undefined || snapshotOptions.root === null || snapshotOptions.root === ''
      ? undefined
      : normalizeAxRef(snapshotOptions.root, 'tab.ax.get({ root })')
    const mode = snapshotOptions.full === true ? 'full' : (snapshotOptions.mode ?? defaultMode)
    const snapOpts = {
      ...(typeof snapshotOptions.maxChars === 'number' ? { maxChars: snapshotOptions.maxChars } : {}),
      ...(typeof snapshotOptions.budgetMs === 'number' ? { budgetMs: snapshotOptions.budgetMs } : {}),
      ...(root ? { root } : {}),
      mode,
    }
    const take = () => frames
      ? getBrowserPageSession(wc).axSnapshotInFrame(frames, snapOpts)
      : getBrowserPageSession(wc).axSnapshot(snapOpts)
    let result = await take()
    // An empty walk right after an action usually means the document is mid-
    // replacement. One short settle and a re-read turns most of these into the
    // real tree; the rest come back as the explicit `[empty tree: …]` marker.
    if (result.empty === true && !root) {
      await new Promise<void>((settle) => setTimeout(settle, AX_EMPTY_TREE_RETRY_MS))
      result = await take()
    }
    options.recordReview?.({
      action: 'READ',
      source: 'tab.ax.get',
      ok: true,
      target: root ? `ref "${root}"` : 'page',
      review: {
        tree: {
          mode: result.mode,
          nodeCount: result.nodeCount,
          chars: result.text.length,
          truncated: result.truncated,
          changed: result.changed,
          budgetExceeded: result.budgetExceeded,
          elapsedMs: result.elapsedMs,
        },
      },
    })
    return result
  }
  return {
    /**
     * Tree text. The first call on a document returns the full tree; later calls
     * return only the lines that changed since the previous snapshot of the same
     * root (unchanged ancestors kept for context). `{ mode: "full" }` or
     * `{ full: true }` re-reads everything; `{ maxChars }` widens the budget;
     * `{ root: "eN" }` scopes to one element.
     */
    get: async (snapshotOptions: SnapshotOptions = {}) => (await snapshot(snapshotOptions)).text,
    /** Tree plus metadata: { text, mode, changed, truncated, nodeCount, refCount }. */
    snapshot: (snapshotOptions: SnapshotOptions = {}) => snapshot(snapshotOptions),
    locator: (ref: unknown) => locatorFor(ref, 'tab.ax.locator'),
    /** Alias of locator(ref): models write `tab.ax.ref("e12")` to get a locator for a ref. */
    ref: (ref: unknown) => locatorFor(ref, 'tab.ax.ref'),
    click: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.click').click(...args),
    dblclick: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.dblclick').dblclick(...args),
    hover: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.hover').hover(...args),
    fill: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.fill').fill(...args),
    clear: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.clear').clear(...args),
    replaceText: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.replaceText').replaceText(...args),
    type: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.type').type(...args),
    press: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.press').press(...args),
    check: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.check').check(...args),
    uncheck: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.uncheck').uncheck(...args),
    selectOption: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.selectOption').selectOption(...args),
    scrollIntoView: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.scrollIntoView').scrollIntoViewIfNeeded(...args),
    focus: (ref: unknown, ...args: unknown[]) => locatorFor(ref, 'tab.ax.focus').focus(...args),
    innerText: (ref: unknown) => locatorFor(ref, 'tab.ax.innerText').innerText(),
    textContent: (ref: unknown) => locatorFor(ref, 'tab.ax.textContent').textContent(),
    getAttribute: (ref: unknown, name: unknown) => locatorFor(ref, 'tab.ax.getAttribute').getAttribute(name),
    isVisible: (ref: unknown) => locatorFor(ref, 'tab.ax.isVisible').isVisible(),
    isEnabled: (ref: unknown) => locatorFor(ref, 'tab.ax.isEnabled').isEnabled(),
    isChecked: (ref: unknown) => locatorFor(ref, 'tab.ax.isChecked').isChecked(),
    isHidden: (ref: unknown) => locatorFor(ref, 'tab.ax.isHidden').isHidden(),
    isDisabled: (ref: unknown) => locatorFor(ref, 'tab.ax.isDisabled').isDisabled(),
    isEditable: (ref: unknown) => locatorFor(ref, 'tab.ax.isEditable').isEditable(),
    inputValue: (ref: unknown) => locatorFor(ref, 'tab.ax.inputValue').inputValue(),
    count: (ref: unknown) => locatorFor(ref, 'tab.ax.count').count(),
    boundingBox: (ref: unknown) => locatorFor(ref, 'tab.ax.boundingBox').boundingBox(),
  }
}

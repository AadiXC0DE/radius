import type { WebContents } from 'electron'

import { getBrowserPageSession } from '../../page-session/index.ts'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'
import { createBrowserRunLocator } from '../locators/builder.ts'

type AxFacadeOptions = {
  wc: WebContents
  recordAction?: BrowserRunActionTraceRecorder
}

type LocatorMethods = Record<string, (...args: unknown[]) => Promise<unknown>>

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
  const { wc } = options
  const locatorFor = (ref: unknown, label: string): LocatorMethods => (
    createBrowserRunLocator(wc, { kind: 'ref', value: normalizeAxRef(ref, label) }, {
      source: 'tab.ax',
      recordAction: options.recordAction,
    }) as LocatorMethods
  )
  type SnapshotOptions = { maxChars?: number; root?: unknown; mode?: 'full' | 'diff' | 'auto'; full?: boolean }
  const snapshot = async (snapshotOptions: SnapshotOptions = {}, defaultMode: 'full' | 'auto' = 'auto') => {
    const root = snapshotOptions.root === undefined || snapshotOptions.root === null || snapshotOptions.root === ''
      ? undefined
      : normalizeAxRef(snapshotOptions.root, 'tab.ax.get({ root })')
    const mode = snapshotOptions.full === true ? 'full' : (snapshotOptions.mode ?? defaultMode)
    return getBrowserPageSession(wc).axSnapshot({
      ...(typeof snapshotOptions.maxChars === 'number' ? { maxChars: snapshotOptions.maxChars } : {}),
      ...(root ? { root } : {}),
      mode,
    })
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
    click: (ref: unknown, clickOptions?: unknown) => locatorFor(ref, 'tab.ax.click').click(clickOptions),
    dblclick: (ref: unknown, clickOptions?: unknown) => locatorFor(ref, 'tab.ax.dblclick').dblclick(clickOptions),
    hover: (ref: unknown) => locatorFor(ref, 'tab.ax.hover').hover(),
    fill: (ref: unknown, value: unknown) => locatorFor(ref, 'tab.ax.fill').fill(value),
    clear: (ref: unknown) => locatorFor(ref, 'tab.ax.clear').clear(),
    replaceText: (ref: unknown, value: unknown) => locatorFor(ref, 'tab.ax.replaceText').replaceText(value),
    type: (ref: unknown, value: unknown) => locatorFor(ref, 'tab.ax.type').type(value),
    press: (ref: unknown, key: unknown) => locatorFor(ref, 'tab.ax.press').press(key),
    check: (ref: unknown) => locatorFor(ref, 'tab.ax.check').check(),
    uncheck: (ref: unknown) => locatorFor(ref, 'tab.ax.uncheck').uncheck(),
    selectOption: (ref: unknown, values: unknown) => locatorFor(ref, 'tab.ax.selectOption').selectOption(values),
    scrollIntoView: (ref: unknown) => locatorFor(ref, 'tab.ax.scrollIntoView').scrollIntoViewIfNeeded(),
    focus: (ref: unknown) => locatorFor(ref, 'tab.ax.focus').focus(),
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

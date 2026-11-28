import type { WebContents } from 'electron'
import { withTimeout } from '../operations/browser-harness-utils.ts'
import { runWithBrowserOperation } from '../page-session/operation-scope.ts'
import { javaScriptDialogs } from '../../dialogs/javascript-dialog-registry.ts'

import { getBrowserPageSession } from '../page-session/index.ts'
import type { BrowserRunReviewRecorder } from './action-trace.ts'
import type { OperationReceipt } from './operation-review.ts'

/**
 * Post-action observation attached to every browser_run cell that acted on
 * the page without reading it afterwards.
 *
 * Why: in the Oct 6 2026 fleet rerun (50 tasks, 804 cells) 31% of all cells
 * were observe-only — "Read CVS product results" right after the filter
 * click — and each one costs a model round trip (~4 s) that dwarfs the read
 * itself (~150 ms). Mutating locator actions already attach a compact `page`
 * delta to their own return value, but the model only sees what the script
 * returns. This runs at cell level, so the view reaches the model whatever
 * the script returned: the accessibility-tree diff since the cell's last
 * snapshot (or the full tree, bounded, after a navigation), the URL and the
 * title, shaped as a model observation so the tree renders as text.
 *
 * Skipped when the cell already read the tree after its last action (the
 * diff would be empty), when nothing acted, or with RADIUS_HARNESS_AFTER_ACTION=0.
 */
export const AFTER_ACTION_AX_MAX_CHARS = 6_000
export const AFTER_ACTION_AX_BUDGET_MS = 1_500
/**
 * The page is read only once it has stopped changing: the first live run
 * (Backcountry, Oct 7 2026) captured 9 of 17 views mid re-render — the SPA had
 * emptied its DOM after the filter click — and the "[empty tree … call
 * tab.ax.get() again]" marker then cost the model the very step this exists to
 * save. Poll cheap page signals until two consecutive readings agree, then
 * snapshot; an empty tree gets one more settle and is otherwise reported as
 * `pending` without a tree.
 */
export const AFTER_ACTION_QUIET_MS = 2_000
export const AFTER_ACTION_QUIET_POLL_MS = 200
const AFTER_ACTION_EMPTY_RETRY_MS = 500
// A diff with no changes right after an action usually means the page has not
// reacted yet (a debounced filter, a fetch), not that nothing happens: give it
// one more beat before reporting "no changes". The diff baseline is unchanged
// by the empty diff, so the re-read still shows everything since the model's
// last snapshot.
const AFTER_ACTION_NO_CHANGE_RETRY_MS = 600
// Below this, an AX walk cannot finish, so starting one only spends a CDP
// round trip after the cell's budget is gone. Node timers can fire a
// millisecond before Date.now() reaches their target, which used to leave the
// quiet wait returning with ~1 ms of budget and an AX read starting anyway.
const AFTER_ACTION_MIN_READ_MS = 10

const ACTION_VERBS = new Set([
  'click', 'dblclick', 'hover', 'fill', 'clear', 'replaceText', 'type', 'press', 'pressSequentially',
  'check', 'uncheck', 'setChecked', 'selectOption', 'setCombobox', 'setDate', 'setRange',
  'scrollIntoViewIfNeeded', 'scrollIntoView', 'focus', 'dismissConsent', 'dragAndDrop', 'expectPopup',
  'goto', 'goBack', 'goForward', 'reload', 'inspectRoutes', 'accept', 'dismiss',
  'wheel', 'move', 'down', 'up', 'keypress', 'doubleClick', 'drag', 'scroll',
])
// Reads that give the model a page-level view; a targeted read (innerText,
// count, findText) does not replace the tree after an action.
const OBSERVE_VERBS = new Set(['get', 'snapshot', 'observe', 'inspect', 'visibleDom', 'screenshot', 'controls'])
const OBSERVE_PATHS = new Set(['tab.ax.get', 'tab.ax.snapshot', 'tab.observe', 'tab.inspect', 'tab.visibleDom', 'tab.screenshot', 'radiuswright.observe', 'radiuswright.controls', 'playwright.screenshot'])

/** Method path without the `(args)` labels the receipts embed: `radiuswright.getByRole(["button"]).click` → `radiuswright.getByRole.click`. */
export function receiptMethodPath(method: string): string {
  let depth = 0
  let out = ''
  for (const ch of method) {
    if (ch === '(') depth += 1
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (depth === 0) out += ch
  }
  return out
}

export function isActionReceipt(method: string): boolean {
  const path = receiptMethodPath(method)
  const verb = path.split('.').pop() ?? ''
  return ACTION_VERBS.has(verb)
}

export function isPageObservationReceipt(method: string): boolean {
  const path = receiptMethodPath(method)
  if (OBSERVE_PATHS.has(path)) return true
  const parts = path.split('.')
  const verb = parts.pop() ?? ''
  return OBSERVE_VERBS.has(verb) && (parts[0] === 'tab' || parts[0] === 'radiuswright' || parts[0] === 'playwright')
}

/**
 * Whether the cell acted on the page and did not read it afterwards. Operates
 * on the cell's receipt list in call order; `inputDispatchCount` covers input
 * that reached the page through a path without a receipt (native cua input).
 */
export function shouldObserveAfterAction(
  operations: ReadonlyArray<Pick<OperationReceipt, 'method' | 'status' | 'inputDispatch'>>,
  inputDispatchCount = 0,
  progress?: { lastActionId: number; lastObservationId: number },
): boolean {
  if (progress) return progress.lastActionId >= 0
    ? progress.lastObservationId < progress.lastActionId
    : inputDispatchCount > 0
  let lastAction = -1
  let lastObserve = -1
  operations.forEach((op, index) => {
    if (op.status === 'pending') return
    if (isActionReceipt(op.method) || (op.inputDispatch?.count ?? 0) > 0) lastAction = index
    else if (isPageObservationReceipt(op.method) && op.status === 'returned') lastObserve = index
  })
  if (lastAction < 0 && inputDispatchCount <= 0) return false
  return lastObserve < lastAction || (lastAction < 0 && inputDispatchCount > 0)
}

export function afterActionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.RADIUS_HARNESS_AFTER_ACTION?.trim() !== '0'
}

export type AfterActionObservation = {
  observedAt: string
  url: string
  title: string
  /** Present so the redaction layer projects this as a model observation (tree rendered as text). */
  controls: never[]
  ax: { text: string; mode: 'full' | 'diff'; changed: number | null; truncated: boolean; budgetExceeded: boolean }
  note: string
} | {
  observedAt: string
  url: string
  title: string
  /** The page was still rendering when the cell ended; no tree is attached. */
  pending: string
}

type PageQuietSignal = { href: string; title: string; readyState: string; nodes: number; textLength: number }

const PAGE_QUIET_SIGNAL_SOURCE = `(() => ({
  href: String(location.href),
  title: String(document.title || ''),
  readyState: String(document.readyState || ''),
  nodes: document.body ? document.body.getElementsByTagName('*').length : 0,
  textLength: document.body ? (document.body.innerText || '').length : 0,
}))()`

function sameSignal(left: PageQuietSignal | null, right: PageQuietSignal | null): boolean {
  return left !== null && right !== null
    && left.href === right.href && left.title === right.title && left.readyState === right.readyState
    && left.nodes === right.nodes && left.textLength === right.textLength
}

/**
 * Wait until two consecutive readings of cheap page signals (URL, title,
 * readyState, element count, text length) agree, or the budget runs out.
 * Returns how long it waited; never throws.
 */
export async function waitForPageQuiet(
  wc: WebContents,
  budgetMs = AFTER_ACTION_QUIET_MS,
  pollMs = AFTER_ACTION_QUIET_POLL_MS,
): Promise<number> {
  if (javaScriptDialogs.list(wc.id).length) return 0
  const startedAt = Date.now()
  const deadline = startedAt + Math.max(0, budgetMs)
  let previous: PageQuietSignal | null = null
  const read = async (): Promise<PageQuietSignal | null> => {
    const remaining = deadline - Date.now()
    if (remaining <= 0 || wc.isDestroyed()) return null
    // A stalled renderer must not turn the evidence settle budget into an
    // unbounded tool call. Clear the timer on the usual fast path.
    let timer: ReturnType<typeof setTimeout> | undefined
    const value = await Promise.race([
      Promise.resolve().then(() => getBrowserPageSession(wc).evaluatePageFunction(PAGE_QUIET_SIGNAL_SOURCE, [])).catch(() => null),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), remaining) }),
    ]).finally(() => clearTimeout(timer))
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    return {
      href: String(record.href ?? ''), title: String(record.title ?? ''), readyState: String(record.readyState ?? ''),
      nodes: Number(record.nodes) || 0, textLength: Number(record.textLength) || 0,
    }
  }
  previous = await read()
  while (!wc.isDestroyed() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(Math.max(1, pollMs), deadline - Date.now())))
    const next = await read()
    if (next && next.readyState !== 'loading' && (next.nodes > 0 || next.textLength > 0) && sameSignal(previous, next)) break
    previous = next
  }
  return Date.now() - startedAt
}

/**
 * Bounded (≤ budget + a short settle) tree read after the cell's last action.
 * Never throws: a page mid-navigation yields `undefined` and the cell result
 * simply carries no `afterAction`.
 */
export async function collectAfterActionObservation(
  wc: WebContents,
  recordReview?: BrowserRunReviewRecorder,
  limits: { maxChars?: number; budgetMs?: number; quietMs?: number; remainingMs?: () => number; isCurrent?: () => boolean } = {},
): Promise<AfterActionObservation | undefined> {
  if (wc.isDestroyed()) return undefined
  const maxChars = limits.maxChars ?? AFTER_ACTION_AX_MAX_CHARS
  const budgetMs = limits.budgetMs ?? AFTER_ACTION_AX_BUDGET_MS
  const quietMs = limits.quietMs ?? AFTER_ACTION_QUIET_MS
  const deadline = Date.now() + quietMs + 2 * (budgetMs + 1_000) + AFTER_ACTION_NO_CHANGE_RETRY_MS
  const remaining = () => limits.isCurrent?.() === false ? 0
    : Math.max(0, Math.min(deadline - Date.now(), limits.remainingMs?.() ?? Infinity))
  if (remaining() <= 0) return undefined
  await waitForPageQuiet(wc, Math.min(quietMs, remaining()))
  const take = async () => {
    const available = Math.min(budgetMs, remaining())
    if (available < AFTER_ACTION_MIN_READ_MS || wc.isDestroyed()) return null
    let active = true
    try {
      return await withTimeout(runWithBrowserOperation({
        assertActive: () => { if (!active || remaining() <= 0) throw new Error('Post-cell evidence budget ended') },
      }, () => getBrowserPageSession(wc).axSnapshot({ mode: 'auto', maxChars, budgetMs: available })), available, 'Post-cell AX evidence')
    } catch { return null } finally { active = false }
  }
  const retryAfter = async (delay: number) => {
    if (remaining() <= delay) return null
    await new Promise((resolve) => setTimeout(resolve, delay))
    return take()
  }
  let snapshot = await take()
  if (snapshot?.empty === true && !wc.isDestroyed()) {
    snapshot = (await retryAfter(AFTER_ACTION_EMPTY_RETRY_MS)) ?? snapshot
  } else if (snapshot && snapshot.mode === 'diff' && snapshot.changed === 0 && !wc.isDestroyed()) {
    snapshot = (await retryAfter(AFTER_ACTION_NO_CHANGE_RETRY_MS)) ?? snapshot
  }
  if (!snapshot || wc.isDestroyed() || limits.isCurrent?.() === false) return undefined
  if (snapshot.empty === true) {
    return {
      observedAt: new Date().toISOString(),
      url: wc.getURL(),
      title: wc.getTitle(),
      pending: 'The page was still rendering when this cell ended (no visible elements yet). Read it in your next cell with tab.ax.get() after a short wait.',
    }
  }
  recordReview?.({
    action: 'READ',
    source: 'afterAction.ax',
    ok: true,
    target: 'page',
    review: {
      tree: {
        mode: snapshot.mode,
        nodeCount: snapshot.nodeCount,
        chars: snapshot.text.length,
        truncated: snapshot.truncated,
        changed: snapshot.changed,
        budgetExceeded: snapshot.budgetExceeded,
        elapsedMs: snapshot.elapsedMs,
      },
    },
  })
  const note = snapshot.mode === 'diff'
    ? 'Page state after this cell\'s actions: accessibility-tree changes since your last snapshot (+ added, - removed). Act on these refs directly; call tab.ax.get({ mode: "full" }) only if you need the whole tree.'
    : 'Page state after this cell\'s actions: the accessibility tree of the current document (bounded). Act on these refs directly; call tab.ax.get({ maxChars }) or { root: "eN" } for more.'
  return {
    observedAt: new Date().toISOString(),
    url: wc.getURL(),
    title: wc.getTitle(),
    controls: [],
    ax: {
      text: snapshot.text,
      mode: snapshot.mode,
      changed: snapshot.changed,
      truncated: snapshot.truncated,
      budgetExceeded: snapshot.budgetExceeded,
    },
    note,
  }
}

import type { WebContents } from 'electron'
import { Script } from 'node:vm'

import type { RadiusAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { getBrowserPageSession } from '../page-session/index.ts'
import { withTimeout } from '../operations/browser-harness-utils.ts'
import { ExtendableCellDeadline, settleWithin } from './cell-deadline.ts'
import { captureFailureSnapshot, type FailureSnapshotReason } from './failure-snapshot.ts'
import { createCellGuard, guardTabLifecycleMethods, type CellGuard } from './cell-guard.ts'
import { createConstraintStore } from './constraint-store.ts'
import {
  applyCheckpointToReleaseGuard,
  installReleaseGate,
  resetReleaseGuard,
  type ReleaseGuardState,
} from './release-gate.ts'
import { normalizeBrowserRunErrorMessage } from './run-error-message.ts'

import type {
  BrowserRunActionTraceEntry,
  BrowserRunActionTraceMode,
  BrowserRunActionTraceRecorder,
} from './action-trace.ts'
import { BROWSER_RUN_TAB_CAPABILITIES } from './capabilities.ts'
import {
  BROWSER_RUN_NAVIGATE_TIMEOUT_MS,
  BROWSER_RUN_VISIBLE_DOM_LIMIT,
  BROWSER_RUN_WAIT_TIMEOUT_MS,
} from './constants.ts'
import { createAutofillFacades } from './facades/autofill.ts'
import { createBrowserMetaFacade, type AgentTabsBridge } from './facades/browser.ts'
import { createCaptchaFacade } from './facades/captcha.ts'
import { createBrowserRunClipboardFacade } from './facades/clipboard.ts'
import { createAxFacade } from './facades/ax.ts'
import { createCuaFacade } from './facades/cua.ts'
import { publishBrowserCursorActivity } from '../cursor/activity-scope.ts'
import { createDomCuaFacade } from './facades/dom-cua.ts'
import { createBrowserRunPageFetch } from './facades/fetch.ts'
import { createNetworkFacade } from './facades/network.ts'
import { createPageFacade } from './facades/page.ts'
import { createPlaywrightFacade } from './facades/playwright.ts'
import { createBrowserRunQueryFacade } from './facades/query.ts'
import { createRadiuswrightFacade } from './facades/radiuswright.ts'
import { createBrowserRunStorageFacade } from './facades/storage.ts'
import {
  createVerifyFacade,
  type BrowserRunVerificationEntry,
  type BrowserRunVerificationRecorder,
  type ConstraintStore,
} from './facades/verify.ts'
import {
  clampTimeout,
  parseBrowserRunNavigateInput,
} from './inputs.ts'
import {
  discoverBrowserRunInspectRouteUrls,
  inspectBrowserRunPage,
  normalizeBrowserRunInspectRoutesOptions,
  resolveBrowserRunInspectRouteUrls,
} from './inspection.ts'
import type { BrowserRunCursorMove } from './native-input.ts'
import { createBrowserRunConsole } from './sandbox/console.ts'
import { serializeBrowserRunResult } from './sandbox/result.ts'
import { ensureBrowserRunCommandAllowed } from './security/command-guard.ts'
import {
  browserRunSessionKey,
  createBrowserRunTimers,
  getBrowserRunSession,
} from './sandbox/session.ts'
import { createBrowserRunWebPrimitives } from './sandbox/web-primitives.ts'

export type BrowserRunRuntimeOptions = {
  code: string
  timeoutMs: number
  wc: WebContents
  /**
   * Session-page navigation (AgentPage.goto): superseded-abort tolerant,
   * genuine load failures thrown. When provided, `tab.navigate` routes
   * through it so user-code navigation shares the harness error contract.
   */
  gotoUrl?: (url: string, timeoutMs: number, label: string) => Promise<void>
  context: RadiusAgentHostBrowserHarnessContext | undefined
  helpers: Record<string, unknown>
  getDomSummary: () => Promise<unknown>
  getVisibleDom: (maxChars: number) => Promise<Record<string, unknown>>
  getObservation: () => Promise<Record<string, unknown>>
  captureScreenshot: (input: unknown, label: string) => Promise<Record<string, unknown>>
  captureTargetDelta: (action: () => unknown | Promise<unknown>) => Promise<Record<string, unknown>>
  agentTabs?: AgentTabsBridge
  cursor?: {
    move: BrowserRunCursorMove
  }
  actionTraceMode?: BrowserRunActionTraceMode
  // `full` trace mode: directory for failure snapshots (MHTML + page state
  // sidecars written when a cell fails). Absent in every other mode.
  failureSnapshotDir?: string
}

// Timeout semantics for a cell: deadline (extendable for checkpoint work, hard
// capped) → natural settle grace → abort cooperative waiters → abort grace →
// epoch fence for whatever still refuses to die.
const CELL_DEADLINE_MAX_EXTENSION_MS = 20_000
const CELL_TIMEOUT_NATURAL_GRACE_MS = 1_500
const CELL_TIMEOUT_ABORT_GRACE_MS = 1_000

type BrowserRuntimeApiOptions = BrowserRunRuntimeOptions & {
  recordAction?: BrowserRunActionTraceRecorder
  recordCheckpoint?: BrowserRunVerificationRecorder
  releaseGuard?: ReleaseGuardState
  // Fired when the gate defers a release. User code routinely discards the
  // release call's return value, so the runtime surfaces the deferral at the
  // top of the browser_run result — the model must see the gate to act on it.
  onReleaseDeferred?: (reason: string) => void
  constraintStore?: ConstraintStore
  cellGuard?: CellGuard
}

/**
 * Builds the `tab.*`, `browser.*`, `agent.*`, `page.*`, `cdp.*` API surface
 * exposed to user code inside the vm context. Composition is the only
 * pattern here: every distinct concern lives in its own facade module.
 */
function createBrowserRuntimeApi(
  options: BrowserRuntimeApiOptions,
  sleepFn: (delayMs?: number) => Promise<void>,
): Record<string, unknown> {
  const { wc, context, helpers } = options
  const publicContext = context
    ? {
        identity: context.identity,
        currentBrowserTab: context.currentBrowserTab,
        visibleBrowserTabs: context.visibleBrowserTabs,
        browserViewContext: context.browserViewContext,
        openBrowserTabs: context.openBrowserTabs,
        browserUrl: context.browserUrl,
      }
    : undefined
  const cdp = {
    send: async (method: string, params?: Record<string, unknown>) => {
      if (typeof method !== 'string' || !method.includes('.')) {
        throw new Error('cdp.send requires a CDP method name such as Runtime.evaluate.')
      }
      return getBrowserPageSession(wc).send(method, params ?? {})
    },
  }
  const playwright = createPlaywrightFacade({
    wc,
    cursor: options.cursor,
    getVisibleDom: options.getVisibleDom,
    recordAction: options.recordAction,
    cellGuard: options.cellGuard,
  })
  const radiuswright = createRadiuswrightFacade({
    wc,
    cursor: options.cursor,
    getObservation: options.getObservation,
    getVisibleDom: options.getVisibleDom,
    captureTargetDelta: options.captureTargetDelta,
    recordAction: options.recordAction,
  })
  const cua = createCuaFacade({ wc, cursor: options.cursor, recordAction: options.recordAction })
  const ax = createAxFacade({ wc, recordAction: options.recordAction })
  const dom_cua = createDomCuaFacade({
    wc,
    cursor: options.cursor,
    getVisibleDom: options.getVisibleDom,
    recordAction: options.recordAction,
  })
  const autofillFacades = createAutofillFacades({
    wc,
    cursor: options.cursor,
  })
  const clipboardFacade = createBrowserRunClipboardFacade()
  const browserFetch = createBrowserRunPageFetch({
    wc,
    recordAction: options.recordAction,
  })
  const query = createBrowserRunQueryFacade({
    wc,
    recordAction: options.recordAction,
  })
  const network = createNetworkFacade({
    wc,
    recordAction: options.recordAction,
  })
  const storage = createBrowserRunStorageFacade({ wc })
  const captcha = createCaptchaFacade({
    wc,
    cursor: options.cursor,
    getObservation: options.getObservation,
    captureScreenshot: options.captureScreenshot,
    recordAction: options.recordAction,
  })
  const verify = options.recordCheckpoint
    ? createVerifyFacade({
        wc,
        captureScreenshot: options.captureScreenshot,
        compactObserve: () => getBrowserPageSession(wc).compactObserve(),
        recordCheckpoint: options.recordCheckpoint,
        constraintStore: options.constraintStore,
        signal: options.cellGuard?.signal,
        extendDeadline: options.cellGuard?.extendDeadline,
      })
    : undefined
  const tabCapabilities = BROWSER_RUN_TAB_CAPABILITIES
  const waitForLoad = playwright.waitForLoadState as (state?: 'load' | 'domcontentloaded', options?: { timeoutMs?: number }) => Promise<void>
  const loadUrlForRuntime = async (
    url: string,
    label: string,
    timeoutMs = BROWSER_RUN_NAVIGATE_TIMEOUT_MS,
    waitUntil: 'load' | 'domcontentloaded' = 'load',
  ) => {
    const parsed = parseBrowserRunNavigateInput({ url, timeoutMs })
    await ensureBrowserRunCommandAllowed({ kind: 'targetUrl', action: label, url: parsed.url })
    if (options.gotoUrl) {
      await options.gotoUrl(parsed.url, parsed.timeoutMs, label)
    } else {
      await withTimeout(wc.loadURL(parsed.url), parsed.timeoutMs, label)
    }
    await waitForLoad(waitUntil, { timeoutMs: parsed.timeoutMs }).catch(() => undefined)
    await options.recordAction?.({
      action: 'NAVIGATE',
      source: label,
      ok: true,
      target: parsed.url,
    })
    return { ok: true, id: wc.id, url: wc.getURL(), title: wc.getTitle() }
  }
  const navigateHistory = async (direction: 'back' | 'forward', timeoutMs: number) => {
    // Adapter for both the modern `navigationHistory` API and legacy WebContents
    // history methods; all members optional so WebContents assigns structurally.
    const historyAdapter: {
      navigationHistory?: {
        canGoBack?: () => boolean
        canGoForward?: () => boolean
        goBack?: () => void
        goForward?: () => void
      }
      canGoBack?: () => boolean
      canGoForward?: () => boolean
      goBack?: () => void
      goForward?: () => void
    } = wc
    const api = historyAdapter.navigationHistory ?? historyAdapter
    const canGo = direction === 'back' ? api.canGoBack?.() : api.canGoForward?.()
    if (canGo === false) {
      return { ok: false, reason: `no ${direction} history`, id: wc.id, url: wc.getURL(), title: wc.getTitle() }
    }
    const go = direction === 'back' ? api.goBack : api.goForward
    if (typeof go !== 'function') {
      return { ok: false, reason: `history.${direction} unavailable`, id: wc.id, url: wc.getURL(), title: wc.getTitle() }
    }
    go.call(api)
    await waitForLoad('load', { timeoutMs }).catch(() => undefined)
    await options.recordAction?.({
      action: 'NAVIGATE',
      source: `tab.go${direction === 'back' ? 'Back' : 'Forward'}`,
      ok: true,
      target: wc.getURL(),
    })
    return { ok: true, id: wc.id, url: wc.getURL(), title: wc.getTitle() }
  }
  const legacyPage = createPageFacade({
    wc,
    playwrightFacade: playwright,
    getDomSummary: options.getDomSummary,
  })
  const currentTab: Record<string, unknown> = {
    id: wc.id,
    webContentsId: wc.id,
    targetId: `wc:${wc.id}`,
    browserTabId: context?.currentBrowserTab?.tabId ?? context?.identity?.browserTabId ?? null,
    // Async so the surface is uniform with the rest of tab.* (goto/observe/
    // screenshot/cua/…). They return strings, so `await tab.url()` already
    // worked, but the sync form meant `tab.title().catch(...)` / `.then(...)`
    // threw "is not a function". getURL() stays sync as the explicit escape hatch.
    url: async () => wc.getURL(),
    getURL: () => wc.getURL(),
    title: async () => wc.getTitle(),
    goto: async (url: string, gotoOptions: { timeout?: number; timeoutMs?: number } = {}) => loadUrlForRuntime(
      url,
      'tab.goto',
      clampTimeout(gotoOptions.timeoutMs ?? gotoOptions.timeout, BROWSER_RUN_NAVIGATE_TIMEOUT_MS, BROWSER_RUN_NAVIGATE_TIMEOUT_MS),
      'load',
    ),
    reload: async (reloadOptions: { timeout?: number; timeoutMs?: number } = {}) => {
      wc.reload()
      await waitForLoad('load', {
        timeoutMs: clampTimeout(reloadOptions.timeoutMs ?? reloadOptions.timeout, BROWSER_RUN_WAIT_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS),
      }).catch(() => undefined)
      return { ok: true, id: wc.id, url: wc.getURL(), title: wc.getTitle() }
    },
    goBack: async (historyOptions: { timeout?: number; timeoutMs?: number } = {}) => navigateHistory(
      'back',
      clampTimeout(historyOptions.timeoutMs ?? historyOptions.timeout, BROWSER_RUN_WAIT_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS),
    ),
    goForward: async (historyOptions: { timeout?: number; timeoutMs?: number } = {}) => navigateHistory(
      'forward',
      clampTimeout(historyOptions.timeoutMs ?? historyOptions.timeout, BROWSER_RUN_WAIT_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS),
    ),
    inspect: (inspectOptions: unknown = {}) => inspectBrowserRunPage(wc, inspectOptions),
    inspectRoutes: async (inspectOptions: unknown = {}) => {
      const routeOptions = normalizeBrowserRunInspectRoutesOptions(inspectOptions)
      const startUrl = wc.getURL()
      let urls = resolveBrowserRunInspectRouteUrls(routeOptions.urls, startUrl, routeOptions.sameOrigin, routeOptions.limit)
      if (urls.length === 0) {
        const currentInspection = await inspectBrowserRunPage(wc, routeOptions.page)
        urls = discoverBrowserRunInspectRouteUrls(currentInspection, routeOptions.sameOrigin, routeOptions.limit)
      }

      const pages: Record<string, unknown>[] = []
      let restoreError: string | undefined
      try {
        for (const url of urls) {
          if (wc.getURL() !== url) {
            await loadUrlForRuntime(url, 'tab.inspectRoutes.goto', BROWSER_RUN_NAVIGATE_TIMEOUT_MS, routeOptions.waitUntil)
          } else {
            await waitForLoad(routeOptions.waitUntil, { timeoutMs: BROWSER_RUN_WAIT_TIMEOUT_MS }).catch(() => undefined)
          }
          pages.push(await inspectBrowserRunPage(wc, routeOptions.page))
        }
      } finally {
        if (routeOptions.restoreStartUrl && startUrl && wc.getURL() !== startUrl) {
          try {
            await loadUrlForRuntime(startUrl, 'tab.inspectRoutes.restore', BROWSER_RUN_NAVIGATE_TIMEOUT_MS, routeOptions.waitUntil)
          } catch (error) {
            restoreError = error instanceof Error ? error.message : String(error)
          }
        }
      }

      return {
        startUrl,
        pageCount: pages.length,
        pages,
        restoredUrl: wc.getURL(),
        ...(restoreError ? { restoreError } : {}),
      }
    },
    screenshot: (screenshotOptions: unknown = {}) => options.captureScreenshot(screenshotOptions, 'tab.screenshot'),
    frames: legacyPage.frames,
    fetch: browserFetch,
    state: () => options.getDomSummary(),
    observe: () => options.getObservation(),
    visibleDom: (visibleOptions: { maxChars?: number } = {}) => options.getVisibleDom(visibleOptions.maxChars ?? BROWSER_RUN_VISIBLE_DOM_LIMIT),
    query,
    network,
    storage,
    capabilities: tabCapabilities,
    ax,
    radiuswright,
    playwright,
    cdp,
    cua,
    dom_cua,
    autofill: autofillFacades.autofill,
    passwords: autofillFacades.passwords,
    clipboard: clipboardFacade,
    ...(verify ? { expect: verify.expect, checkpoint: verify.checkpoint, constraints: verify.constraints } : {}),
  }

  // Playwright-shaped history aliases so `page.goBack()` / `page.reload()` resolve.
  Object.assign(legacyPage, {
    goBack: currentTab.goBack,
    goForward: currentTab.goForward,
    reload: currentTab.reload,
    goto: currentTab.goto,
  })

  const { browser, agent } = createBrowserMetaFacade({
    wc,
    context,
    currentTab,
    agentTabs: options.agentTabs,
  })

  // Release gate: the first release of a session is always deferred once, with a
  // message keyed to the verification state. This forces the model to confront
  // the task text and its ledger at teardown — the moment it has stopped
  // re-reading the task — instead of ending the turn on "I saw the answer".
  // One-shot: the second release call goes through, so a tab is never stranded.
  const releaseGuard = options.releaseGuard
  const cellGuard = options.cellGuard
  const tabs = (browser as { tabs?: Record<string, unknown> & { release?: (input?: unknown) => Promise<unknown> } }).tabs
  if (cellGuard && tabs) {
    guardTabLifecycleMethods(tabs, cellGuard)
  }
  if (releaseGuard && tabs) {
    installReleaseGate({
      tabs,
      releaseGuard,
      cellGuard,
      constraintStore: options.constraintStore,
      onReleaseDeferred: options.onReleaseDeferred,
    })
  }

  return {
    agent,
    browser,
    fetch: browserFetch,
    tab: currentTab,
    page: legacyPage,
    cdp,
    radiuswright,
    helpers,
    context: publicContext,
    sleep: sleepFn,
    captcha,
    snapshot: () => options.getObservation(),
    annotatedScreenshot: (input?: unknown) => options.captureScreenshot(
      input ?? {},
      'annotatedScreenshot',
    ),
  }
}

/**
 * Entry point for the `browser_run` tool. Assembles the per-call API surface,
 * binds it into a persistent vm context, and runs the user-supplied async
 * body with a global timeout.
 */
export async function runBrowserHarnessCode(options: BrowserRunRuntimeOptions): Promise<Record<string, unknown>> {
  const timers = createBrowserRunTimers(options.timeoutMs)
  const logs: string[] = []
  const actionTraceMode = options.actionTraceMode ?? 'off'
  const shouldRecordActionTrace = actionTraceMode !== 'off'
  const shouldCaptureActionEvidence = actionTraceMode === 'evidence'
  const shouldSnapshotFailures = actionTraceMode === 'full' && Boolean(options.failureSnapshotDir)
  const actionTrace: BrowserRunActionTraceEntry[] = []
  // At most one failure snapshot per cell: the first failing action, or the
  // cell-level throw when no action recorded a failure first.
  let failureSnapshotTaken = false
  const snapshotFailure = async (reason: FailureSnapshotReason, error: string): Promise<string | null> => {
    if (!shouldSnapshotFailures || failureSnapshotTaken || !options.failureSnapshotDir) return null
    failureSnapshotTaken = true
    const record = await captureFailureSnapshot(options.wc, {
      method: 'browser_run',
      reason,
      error,
      conversationId: options.context?.identity?.conversationId ?? null,
      turnId: options.context?.controlLease?.turnId ?? null,
      actionTrace: actionTrace.map((traced) => ({ ...traced, observation: undefined, screenshot: undefined, image: undefined })),
    }, options.failureSnapshotDir, {
      send: (method, params) => getBrowserPageSession(options.wc).send(method, params ?? {}),
      getVisibleDom: options.getVisibleDom,
    })
    return record?.mhtml ?? null
  }
  const recordAction: BrowserRunActionTraceRecorder = async (entry) => {
    // Live info events are independent of recording/evidence collection.
    if (['QUERY', 'READ', 'OBSERVE', 'SNAPSHOT', 'EVALUATE'].includes(entry.action)) {
      publishBrowserCursorActivity(options.wc.id, { action: 'read' })
    }
    if (!shouldRecordActionTrace) return
    const traced: BrowserRunActionTraceEntry = {
      ...entry,
      url: entry.url ?? options.wc.getURL(),
      title: entry.title ?? options.wc.getTitle(),
      ...(actionTraceMode === 'full' && entry.startedAtMs !== undefined && entry.elapsedMs === undefined
        ? { elapsedMs: Math.max(0, Date.now() - entry.startedAtMs) }
        : {}),
    }
    if (actionTraceMode === 'full' && traced.ok === false) {
      const snapshotPath = await snapshotFailure('locator', traced.error ?? `${traced.action} failed`)
      if (snapshotPath) traced.snapshotPath = snapshotPath
    }
    if (shouldCaptureActionEvidence && !['MOVE'].includes(entry.action)) {
      try {
        const evidence = await options.captureScreenshot({}, `browser_run ${entry.action.toLowerCase()} evidence`)
        if (evidence.observation && typeof evidence.observation === 'object') {
          traced.observation = evidence.observation as Record<string, unknown>
        }
        if (evidence.screenshot && typeof evidence.screenshot === 'object') {
          traced.screenshot = evidence.screenshot as Record<string, unknown>
        }
        if (evidence.image && typeof evidence.image === 'object') {
          traced.image = evidence.image as Record<string, unknown>
        }
      } catch (error) {
        traced.evidenceError = error instanceof Error ? error.message : String(error)
      }
    }
    actionTrace.push(traced)
  }
  const verificationLedger: BrowserRunVerificationEntry[] = []
  const session = getBrowserRunSession(options.context)
  const sessionKey = browserRunSessionKey(options.context)
  let releaseGateNotice: string | null = null
  // Verification gate shared across all cells of this session (not per-call): a
  // failed *decisive* checkpoint means the agent's claimed end state is not
  // actually true, so we must not let it tear the page down and end the turn on
  // red — even when the release comes from a later browser_run call. A later
  // green decisive checkpoint supersedes the red and stands the guard down.
  const releaseGuard: ReleaseGuardState = session.releaseGuard
  // The session outlives turns; re-arm the gate and reset the constraint
  // checklist whenever a new turn starts so state consumed (or abandoned) in a
  // previous turn cannot leak into this one. When there is no turnId we cannot
  // scope a turn, so we reset every cell: that forfeits cross-cell gate
  // persistence (unachievable without a turn identity anyway) but is the safe
  // default — never let gateSatisfied/releaseDeferred or stale constraints from
  // an earlier task carry into an unrelated one.
  const currentTurnId = options.context?.controlLease?.turnId ?? null
  if (!currentTurnId || session.guardTurnId !== currentTurnId) {
    session.guardTurnId = currentTurnId
    resetReleaseGuard(releaseGuard)
    session.taskConstraints = []
  }
  // Fence for this cell's continuations: a newer cell's start marks this one
  // stale, and the abort signal stops its assertion polling promptly.
  const cellAbort = new AbortController()
  const cellDeadline = new ExtendableCellDeadline(options.timeoutMs, CELL_DEADLINE_MAX_EXTENSION_MS)
  const cellGuard = createCellGuard(session, cellDeadline, cellAbort.signal)
  const constraintStore = createConstraintStore(session, cellGuard)
  const recordCheckpoint: BrowserRunVerificationRecorder = (entry) => {
    if (!cellGuard.isCurrent()) {
      // A checkpoint that lands after its cell timed out must not satisfy (or
      // trip) the release gate the current cell is negotiating with.
      cellGuard.noteStale(`Blocked checkpoint "${entry.claim}" recorded by timed-out cell #${cellGuard.epoch}.`)
      return
    }
    verificationLedger.push(entry)
    applyCheckpointToReleaseGuard(releaseGuard, entry)
  }
  const api = createBrowserRuntimeApi({
    ...options,
    recordAction,
    recordCheckpoint,
    releaseGuard,
    onReleaseDeferred: (reason) => { releaseGateNotice = reason },
    constraintStore,
    cellGuard,
  }, timers.sleep)
  Object.assign(session.sandbox, {
    ...timers.sandboxTimers,
    ...createBrowserRunWebPrimitives(),
    ...api,
    console: createBrowserRunConsole(logs),
    __browserHarness: {
      sessionKey,
      cellCount: session.cellCount + 1,
      tabId: options.wc.id,
      webContentsId: options.wc.id,
      targetId: `wc:${options.wc.id}`,
    },
  })

  const script = new Script(`(async () => {
    ${options.code}
  })()`)
  let result: unknown
  let lateCompletion: 'after-deadline' | 'after-abort' | null = null
  try {
    session.cellCount += 1
    session.lastUsedAt = Date.now()
    // The vm timeout only bounds the synchronous pass; the async body races the
    // extendable deadline. `expired()` re-arms across checkpoint extensions.
    const cellPromise = Promise.resolve(script.runInContext(session.vmContext, { timeout: 1_000 }))
    // Swallow late rejections of a promise we may stop awaiting below.
    cellPromise.catch(() => undefined)
    const TIMED_OUT = Symbol('browser_run-timed-out')
    const raced = await Promise.race([
      cellPromise,
      cellDeadline.expired().then(() => TIMED_OUT),
    ])
    if (raced !== TIMED_OUT) {
      result = raced
    } else {
      // Grace 1 — natural settle: a deliberate tail (a release, a click commit)
      // usually lands within moments of the deadline. Effects that complete
      // here are applied and reported truthfully instead of blocked-and-retried.
      const natural = await settleWithin(cellPromise, CELL_TIMEOUT_NATURAL_GRACE_MS)
      if (natural.settled === 'resolved') {
        result = natural.value
        lateCompletion = 'after-deadline'
      } else if (natural.settled === 'rejected') {
        // A real cell error that lost the race by a hair — surface it as such.
        throw natural.error
      } else {
        // Still stuck: collapse cooperative waiters (assertion polling) and give
        // the unwind a beat to finish deliberate work already past its await.
        const timeoutError = new Error(
          `browser_run timed out after ${options.timeoutMs}ms. In-flight work was aborted; anything it still attempts is blocked and will surface as staleCellEffects in your next cell result.`,
        )
        cellAbort.abort(timeoutError)
        const afterAbort = await settleWithin(cellPromise, CELL_TIMEOUT_ABORT_GRACE_MS)
        if (afterAbort.settled === 'resolved') {
          result = afterAbort.value
          lateCompletion = 'after-abort'
        } else {
          // A rejection here is almost always the abort unwinding, not new
          // information — report the timeout. The epoch fence owns the rest.
          throw timeoutError
        }
      }
    }
  } catch (error) {
    // The cell's promise cannot be canceled, but its cooperative waiters can:
    // signal-aware loops (assertion polling) stop, and the epoch fence blocks
    // any state mutation it attempts from here on.
    cellAbort.abort(error instanceof Error ? error : new Error(String(error)))
    // Guarantee a textful failure so the cause always reaches the model and the
    // artifact log instead of collapsing to a generic "Tool failed". Errors
    // thrown by the locator/browser layers already carry rich messages — re-throw
    // those untouched to preserve their stack trace and type; only backfill
    // non-Error throws and empty messages.
    const thrown = error instanceof Error && (error.message || '').trim()
      ? error
      : new Error(normalizeBrowserRunErrorMessage(error))
    // Full trace mode: capture the page as the cell died (timeout or throw) so
    // the failure can be replayed offline. Bounded inside; never masks `thrown`.
    if (shouldSnapshotFailures) {
      const reason: FailureSnapshotReason = /^browser_run timed out after/.test(thrown.message) ? 'cell-timeout' : 'cell-error'
      await snapshotFailure(reason, thrown.message).catch(() => null)
    }
    throw thrown
  } finally {
    // A cell's authority ends the moment its result is delivered, on EVERY
    // path — normal completion, grace-window late completion, or error. Without
    // this, fire-and-forget work the cell launched (un-awaited checkpoints,
    // releases) stays "current" until the next cell starts and can mutate the
    // release state the model is about to reason over. No-op when the catch
    // path already aborted.
    cellAbort.abort(new Error('browser_run cell ended; post-completion work is fenced.'))
    timers.cleanup()
  }

  // Surface a failed decisive checkpoint loudly at the top of the result so the
  // model cannot miss it (the per-assertion detail lives in the ledger, which the
  // redaction layer renders compactly). A red decisive checkpoint means the task
  // is not done — the agent should keep acting, not stop here.
  const failedDecisive = verificationLedger.filter((entry) => entry.decisive && !entry.ok)
  const decisiveCheckpointFailed = failedDecisive.length > 0
    ? {
        passed: false,
        message: 'A decisive checkpoint did not pass — the claimed end state is not verified. Do NOT stop; take the next action to satisfy the failed assertions, then re-verify.',
        claims: failedDecisive.map((entry) => entry.claim),
        failedAssertions: failedDecisive.flatMap((entry) => (entry.assertions ?? [])
          .filter((assertion) => !assertion.ok)
          .map((assertion) => ({ claim: entry.claim, matcher: assertion.matcher, target: assertion.target }))),
        ...(releaseGuard.releaseDeferred ? { releaseDeferred: true } : {}),
      }
    : undefined

  const staleCellEffects = session.staleCellNotices.splice(0, session.staleCellNotices.length)

  return {
    ok: true,
    result: serializeBrowserRunResult(result),
    ...(lateCompletion
      ? {
          lateCompletion: {
            message: lateCompletion === 'after-deadline'
              ? 'This cell finished shortly AFTER its timeoutMs deadline. The result below is complete and its effects are applied — do NOT re-issue them. Budget more time or split the cell next time.'
              : 'This cell finished after its deadline, after in-flight waits were aborted. The result below is what completed and its effects are applied — do NOT re-issue them; aborted assertions read as failed and should be re-run if still needed.',
          },
        }
      : {}),
    ...(staleCellEffects.length > 0
      ? { staleCellEffects: { message: 'An earlier timed-out cell kept running and attempted the following; the runtime blocked them. Re-issue any that are still intended.', blocked: staleCellEffects } }
      : {}),
    ...(shouldRecordActionTrace ? { actionTrace } : {}),
    ...(verificationLedger.length > 0 ? { verificationLedger } : {}),
    ...(decisiveCheckpointFailed ? { decisiveCheckpointFailed } : {}),
    ...(releaseGateNotice ? { releaseGate: { released: false, message: releaseGateNotice } } : {}),
    // Echo the constraint checklist every cell so it lives in context, not in
    // the model's working memory (which demonstrably drops entries under load).
    ...((() => {
      const snapshot = constraintStore.snapshot()
      return snapshot ? { taskConstraints: snapshot } : {}
    })()),
    session: {
      key: sessionKey,
      cellCount: session.cellCount,
      persistent: true,
    },
    logs,
  }
}

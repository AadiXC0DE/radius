import type { WebContents } from 'electron'
import { Script } from 'node:vm'

import type { SolAgentHostBrowserHarnessContext } from '@shared/agent-runtime/agent-host-contracts'

import { getBrowserPageSession } from '../page-session/index.ts'
import { withTimeout } from '../operations/browser-harness-utils.ts'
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
import { createCuaFacade } from './facades/cua.ts'
import { createDomCuaFacade } from './facades/dom-cua.ts'
import { createBrowserRunPageFetch } from './facades/fetch.ts'
import { createNetworkFacade } from './facades/network.ts'
import { createPageFacade } from './facades/page.ts'
import { createPlaywrightFacade } from './facades/playwright.ts'
import { createBrowserRunQueryFacade } from './facades/query.ts'
import { createSolwrightFacade } from './facades/solwright.ts'
import { createBrowserRunStorageFacade } from './facades/storage.ts'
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
  context: SolAgentHostBrowserHarnessContext | undefined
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
}

type BrowserRuntimeApiOptions = BrowserRunRuntimeOptions & {
  recordAction?: BrowserRunActionTraceRecorder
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
  })
  const solwright = createSolwrightFacade({
    wc,
    cursor: options.cursor,
    getObservation: options.getObservation,
    getVisibleDom: options.getVisibleDom,
    captureTargetDelta: options.captureTargetDelta,
    recordAction: options.recordAction,
  })
  const cua = createCuaFacade({ wc, cursor: options.cursor, recordAction: options.recordAction })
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
    solwright,
    playwright,
    cdp,
    cua,
    dom_cua,
    autofill: autofillFacades.autofill,
    passwords: autofillFacades.passwords,
    clipboard: clipboardFacade,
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

  return {
    agent,
    browser,
    fetch: browserFetch,
    tab: currentTab,
    page: legacyPage,
    cdp,
    solwright,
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
  const actionTrace: BrowserRunActionTraceEntry[] = []
  const recordAction: BrowserRunActionTraceRecorder | undefined = shouldRecordActionTrace ? async (entry) => {
    const traced: BrowserRunActionTraceEntry = {
      ...entry,
      url: entry.url ?? options.wc.getURL(),
      title: entry.title ?? options.wc.getTitle(),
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
  } : undefined
  const session = getBrowserRunSession(options.context)
  const sessionKey = browserRunSessionKey(options.context)
  const api = createBrowserRuntimeApi({ ...options, recordAction }, timers.sleep)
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
  try {
    session.cellCount += 1
    session.lastUsedAt = Date.now()
    result = await withTimeout(
      Promise.resolve(script.runInContext(session.vmContext, { timeout: 1_000 })),
      options.timeoutMs,
      'browser_run',
    )
  } catch (error) {
    // Guarantee a textful failure so the cause always reaches the model and the
    // artifact log instead of collapsing to a generic "Tool failed". Errors
    // thrown by the locator/browser layers already carry rich messages — re-throw
    // those untouched to preserve their stack trace and type; only backfill
    // non-Error throws and empty messages.
    if (error instanceof Error && (error.message || '').trim()) throw error
    throw new Error(normalizeBrowserRunErrorMessage(error))
  } finally {
    timers.cleanup()
  }

  return {
    ok: true,
    result: serializeBrowserRunResult(result),
    ...(shouldRecordActionTrace ? { actionTrace } : {}),
    session: {
      key: sessionKey,
      cellCount: session.cellCount,
      persistent: true,
    },
    logs,
  }
}

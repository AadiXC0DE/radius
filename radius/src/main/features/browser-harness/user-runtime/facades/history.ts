import type { WebContents } from 'electron'
import type { BrowserRunActionTraceRecorder } from '../action-trace.ts'
import { BROWSER_RUN_WAIT_TIMEOUT_MS } from '../constants.ts'
import { clampTimeout } from '../inputs.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'

/** History and reload share the same lease gate as URL navigation and input. */
export function createBrowserRunHistoryFacade(
  wc: WebContents,
  waitForLoad: (timeoutMs: number) => Promise<unknown>,
  recordAction?: BrowserRunActionTraceRecorder,
) {
  const navigateHistory = async (direction: 'back' | 'forward', timeoutMs: number) => {
    await ensureBrowserRunCommandAllowed({ kind: 'currentTab', action: `tab.go${direction === 'back' ? 'Back' : 'Forward'}`, currentUrl: wc.getURL() })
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
    await waitForLoad(timeoutMs).catch(() => undefined)
    await recordAction?.({
      action: 'NAVIGATE',
      source: `tab.go${direction === 'back' ? 'Back' : 'Forward'}`,
      ok: true,
      target: wc.getURL(),
    })
    return { ok: true, id: wc.id, url: wc.getURL(), title: wc.getTitle() }
  }
  return {
    reload: async (reloadOptions: { timeout?: number; timeoutMs?: number } = {}) => {
      await ensureBrowserRunCommandAllowed({ kind: 'currentTab', action: 'tab.reload', currentUrl: wc.getURL() })
      wc.reload()
      await waitForLoad(clampTimeout(reloadOptions.timeoutMs ?? reloadOptions.timeout, BROWSER_RUN_WAIT_TIMEOUT_MS, BROWSER_RUN_WAIT_TIMEOUT_MS)).catch(() => undefined)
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
  }
}

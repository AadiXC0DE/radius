import * as electron from 'electron'
import type { BrowserWindow } from 'electron'
import {
  LIVE_BROWSER_TAB_IDS_CHANNEL,
  type LiveBrowserTabIdsResponse,
} from '@shared/tabs/live-browser-tab-ids'

type NativeTabLike = { id?: unknown; webContentsHandleId?: unknown }
type BrowserWindowWithTabs = BrowserWindow & {
  getBrowserTabs?: () => NativeTabLike[]
  getBrowserSurfaceTabs?: () => NativeTabLike[]
}

function pushId(target: Set<number>, value: unknown): void {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) target.add(value)
}

/**
 * Every live browser tab id across every window. On the unified fork a tab's
 * `id` and `webContentsHandleId` are the same number; both are included so
 * the answer is right on either side of the fork pin.
 */
export function collectLiveBrowserTabIds(
  windows: BrowserWindow[] = electron.BrowserWindow.getAllWindows(),
  persistedTabIds: Iterable<number> = [],
): LiveBrowserTabIdsResponse {
  const ids = new Set<number>()
  let windowCount = 0
  for (const window of windows) {
    if (window.isDestroyed()) continue
    const typed = window as BrowserWindowWithTabs
    if (typeof typed.getBrowserTabs !== 'function') continue
    windowCount += 1
    const tabs: NativeTabLike[] = [
      ...typed.getBrowserTabs(),
      ...(typed.getBrowserSurfaceTabs?.() ?? []),
    ]
    for (const tab of tabs) {
      pushId(ids, tab?.id)
      pushId(ids, tab?.webContentsHandleId)
    }
  }
  const persistedIds = new Set<number>()
  for (const id of persistedTabIds) pushId(persistedIds, id)
  return {
    ids: [...ids].sort((left, right) => left - right),
    persistedIds: [...persistedIds].sort((left, right) => left - right),
    windowCount,
  }
}

/** Do not authorize destructive reconciliation from a partial startup model. */
export function createLiveBrowserTabIdsQuery(collect: () => LiveBrowserTabIdsResponse) {
  let completeStartupRestore!: (succeeded: boolean) => void
  const startupRestored = new Promise<boolean>((resolve) => {
    completeStartupRestore = resolve
  })
  return {
    completeStartupRestore,
    query: async (): Promise<LiveBrowserTabIdsResponse> => {
      if (!await startupRestored) throw new Error('Initial browser window restore failed')
      // Read every window in one main-process turn. A native read failure must
      // reject the query, never masquerade as an empty window and delete state.
      return collect()
    },
  }
}

export function registerLiveBrowserTabIdsHandler(
  persistedTabIds: () => Iterable<number>,
): (succeeded: boolean) => void {
  const { query, completeStartupRestore } = createLiveBrowserTabIdsQuery(() => (
    collectLiveBrowserTabIds(electron.BrowserWindow.getAllWindows(), persistedTabIds())
  ))
  electron.ipcMain.handle(LIVE_BROWSER_TAB_IDS_CHANNEL, query)
  return completeStartupRestore
}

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
): LiveBrowserTabIdsResponse {
  const ids = new Set<number>()
  let windowCount = 0
  for (const window of windows) {
    if (window.isDestroyed()) continue
    const typed = window as BrowserWindowWithTabs
    if (typeof typed.getBrowserTabs !== 'function') continue
    windowCount += 1
    const tabs = [
      ...safeTabs(() => typed.getBrowserTabs?.() ?? []),
      ...safeTabs(() => typed.getBrowserSurfaceTabs?.() ?? []),
    ]
    for (const tab of tabs) {
      pushId(ids, tab?.id)
      pushId(ids, tab?.webContentsHandleId)
    }
  }
  return { ids: [...ids].sort((left, right) => left - right), windowCount }
}

function safeTabs(read: () => NativeTabLike[]): NativeTabLike[] {
  try {
    const tabs = read()
    return Array.isArray(tabs) ? tabs : []
  } catch {
    return []
  }
}

export function registerLiveBrowserTabIdsHandler(): void {
  electron.ipcMain.handle(LIVE_BROWSER_TAB_IDS_CHANNEL, () => collectLiveBrowserTabIds())
}

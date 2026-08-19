import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import { IMPORTED_STARTUP_WINDOW_ID } from '@shared/profiles/imported-tabs-session'
import type {
  BrowserShellProfileWindowSession,
  BrowserShellTabSessionSnapshot,
} from '@shared/tabs/tab-session'

export type BrowserImportWindowRestore = {
  browserTabSessionWindow: BrowserShellTabSessionSnapshot
  tabSessionWindowId: string
}

export function browserImportWindowRestore(
  profile: BrowserShellProfileRecord,
  windows: readonly BrowserShellProfileWindowSession[],
): BrowserImportWindowRestore | null {
  if (!profile.pendingImportedTabsSnapshot?.tabs.length) return null

  const importedWindow = windows.find((window) => window.id === IMPORTED_STARTUP_WINDOW_ID)
  if (!importedWindow?.tabs.length) return null

  return {
    browserTabSessionWindow: {
      version: 3,
      tabs: importedWindow.tabs,
      groups: importedWindow.groups,
      activeTabId: importedWindow.activeTabId,
      ...(importedWindow.layout ? { layout: importedWindow.layout } : {}),
      ...(importedWindow.window ? { window: importedWindow.window } : {}),
    },
    tabSessionWindowId: importedWindow.id,
  }
}

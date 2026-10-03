import { toUserFacingInternalPageUrl } from '@shared/internal-pages/urls'

import type { WebContentsHandle } from './tab-manager'

type NavigationHistoryCapableWebContents = WebContentsHandle & {
  readonly navigationHistory?: {
    getActiveIndex?: () => number
    getAllEntries?: () => Array<{
      url?: string
      title?: string
    }>
  }
}

export function navigationHistorySnapshotForWebContents(
  webContents: WebContentsHandle,
): BrowserShellPersistedNavigationHistory | undefined {
  const navigationHistory = (webContents as NavigationHistoryCapableWebContents).navigationHistory
  if (!navigationHistory?.getActiveIndex || !navigationHistory.getAllEntries) return undefined
  try {
    const entries = navigationHistory
      .getAllEntries()
      .map((entry) => ({
        url: typeof entry.url === 'string' ? entry.url : '',
        title: typeof entry.title === 'string' ? entry.title : '',
      }))
      .filter((entry) => entry.url.length > 0)
      .map((entry) => ({
        url: toUserFacingInternalPageUrl(entry.url),
        ...(entry.title ? { title: entry.title } : {}),
      }))
    const activeIndex = navigationHistory.getActiveIndex()
    if (!Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= entries.length) {
      return undefined
    }
    return {
      activeIndex,
      entries,
    }
  } catch {
    return undefined
  }
}

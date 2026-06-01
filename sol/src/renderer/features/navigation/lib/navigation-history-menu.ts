import type {
  NavigationHistoryDirection,
  NavigationHistoryMenuEntry,
} from '@shared/navigation/contracts'
import type { WebContentsHandle } from '@renderer/features/tabs/lib/tab-manager'

const MAX_RENDERER_HISTORY_ENTRIES = 40

type NavigationHistoryEntry = {
  index?: number
  url?: string
  title?: string
  faviconUrl?: string
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function indexForEntry(entry: NavigationHistoryEntry, position: number): number {
  const rawIndex = Number(entry.index)
  return Number.isInteger(rawIndex) && rawIndex >= 0 ? rawIndex : position
}

export function buildNavigationHistoryMenuEntries(
  webContents: WebContentsHandle | null | undefined,
  direction: NavigationHistoryDirection,
): NavigationHistoryMenuEntry[] {
  const navigationHistory = webContents?.navigationHistory
  if (
    !navigationHistory ||
    typeof navigationHistory.getActiveIndex !== 'function' ||
    typeof navigationHistory.getAllEntries !== 'function'
  ) {
    return []
  }

  try {
    const activeIndex = navigationHistory.getActiveIndex()
    if (!Number.isInteger(activeIndex) || activeIndex < 0) return []

    const entries = navigationHistory
      .getAllEntries()
      .map((entry, position) => {
        const index = indexForEntry(entry, position)
        const url = stringOrEmpty(entry.url)
        const title = stringOrEmpty(entry.title) || url || 'Untitled'
        const faviconUrl = stringOrEmpty(entry.faviconUrl)
        return {
          index,
          title,
          url,
          ...(faviconUrl ? { faviconUrl } : {}),
        }
      })
      .filter((entry) => (
        direction === 'back'
          ? entry.index < activeIndex
          : entry.index > activeIndex
      ))

    entries.sort((left, right) => (
      direction === 'back'
        ? right.index - left.index
        : left.index - right.index
    ))

    return entries.slice(0, MAX_RENDERER_HISTORY_ENTRIES)
  } catch {
    return []
  }
}

export function goToNavigationHistoryIndex(
  webContents: WebContentsHandle | null | undefined,
  index: number,
): boolean {
  if (!Number.isInteger(index) || index < 0) return false
  const navigationHistory = webContents?.navigationHistory
  if (!navigationHistory || typeof navigationHistory.goToIndex !== 'function') {
    return false
  }

  try {
    return navigationHistory.goToIndex(index) !== false
  } catch {
    return false
  }
}

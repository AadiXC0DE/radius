import {
  BrowserWindow,
  Menu,
  ipcMain,
  type MenuItemConstructorOptions,
} from 'electron'

import {
  NAVIGATION_HISTORY_MENU_SHOW_CHANNEL,
  type NavigationHistoryMenuEntry,
  type NavigationHistoryMenuShowRequest,
  type NavigationHistoryMenuShowResponse,
} from '@shared/navigation/contracts'

const MAX_MENU_LABEL_LENGTH = 90
const MAX_MENU_ENTRIES = 40

function finiteNumberOrDefault(value: unknown, fallback: number): number {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function popupMenuPosition(
  window: BrowserWindow,
  screenX: unknown,
  screenY: unknown,
): { x: number; y: number } {
  const bounds = window.getBounds()
  return {
    x: Math.round(finiteNumberOrDefault(screenX, bounds.x) - bounds.x),
    y: Math.round(finiteNumberOrDefault(screenY, bounds.y) - bounds.y),
  }
}

function normalizeMenuEntry(entry: unknown): NavigationHistoryMenuEntry | null {
  if (!entry || typeof entry !== 'object') return null
  const record = entry as Record<string, unknown>
  const index = Number(record.index)
  if (!Number.isInteger(index) || index < 0) return null
  const rawTitle = String(record.title ?? '').trim()
  const rawUrl = String(record.url ?? '').trim()
  const title = rawTitle || rawUrl || 'Untitled'
  const faviconUrl =
    typeof record.faviconUrl === 'string' && record.faviconUrl.trim()
      ? record.faviconUrl.trim()
      : null
  return {
    index,
    title,
    url: rawUrl,
    ...(faviconUrl ? { faviconUrl } : {}),
  }
}

function menuLabelForEntry(entry: NavigationHistoryMenuEntry): string {
  const label = entry.title.trim() || entry.url.trim() || 'Untitled'
  return label.length > MAX_MENU_LABEL_LENGTH
    ? `${label.slice(0, MAX_MENU_LABEL_LENGTH - 3)}...`
    : label
}

export function registerNavigationHistoryMenuHandlers(): void {
  ipcMain.handle(
    NAVIGATION_HISTORY_MENU_SHOW_CHANNEL,
    async (
      event,
      request: NavigationHistoryMenuShowRequest,
    ): Promise<NavigationHistoryMenuShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return { index: null }
      }

      const entries = (Array.isArray(request?.entries) ? request.entries : [])
        .map(normalizeMenuEntry)
        .filter((entry): entry is NavigationHistoryMenuEntry => entry !== null)
        .slice(0, MAX_MENU_ENTRIES)

      if (entries.length === 0) {
        return { index: null }
      }

      return new Promise<NavigationHistoryMenuShowResponse>((resolve) => {
        let didResolve = false
        const resolveResult = (result: NavigationHistoryMenuShowResponse) => {
          if (didResolve) return
          didResolve = true
          resolve(result)
        }
        const resolveIndex = (index: number | null) => {
          resolveResult({ index })
        }
        const items: MenuItemConstructorOptions[] = entries.map((entry) => ({
          label: menuLabelForEntry(entry),
          click: () => resolveIndex(entry.index),
        }))

        if (request?.direction === 'back') {
          items.push(
            { type: 'separator' },
            {
              label: 'Show full history',
              click: () => resolveResult({ index: null, action: 'show-full-history' }),
            },
          )
        }

        const menu = Menu.buildFromTemplate(items)
        menu.popup({
          window: sourceWindow,
          ...popupMenuPosition(sourceWindow, request?.screenX, request?.screenY),
          callback: () => resolveIndex(null),
        })
      })
    },
  )
}

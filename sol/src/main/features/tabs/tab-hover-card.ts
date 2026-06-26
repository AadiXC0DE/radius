// Browser-shell main-process glue for the native tab hover card.
//
// Wires the show / hide / update IPC channels through to the macOS
// borderless-NSPanel bridge in `native-tab-hover-card-bridge.ts`. The
// card is anchored to the tab's rect supplied by the renderer; button
// clicks flow back as one-way events so the renderer can wire actions
// without a native rebuild.

import { BrowserWindow, ipcMain } from 'electron'

import {
  TAB_HOVER_CARD_BUTTON_EVENT,
  TAB_HOVER_CARD_HIDE_CHANNEL,
  TAB_HOVER_CARD_HOVER_EVENT,
  TAB_HOVER_CARD_SHOW_CHANNEL,
  TAB_HOVER_CARD_UPDATE_CHANNEL,
  type TabHoverCardButtonEvent,
  type TabHoverCardButtonAction,
  type TabHoverCardHideRequest,
  type TabHoverCardHoverEvent,
  type TabHoverCardShowRequest,
  type TabHoverCardUpdateRequest,
} from '@shared/tab-hover-card/contracts'
import { getNativeTabHoverCardBridge } from '@main/features/tabs/native-tab-hover-card-bridge'

function normalizeDiffStats(item: NonNullable<TabHoverCardShowRequest['items']>[number]) {
  const diffStats = item?.diffStats
  if (!diffStats) return undefined
  return {
    additions: Math.max(0, Number(diffStats.additions) || 0),
    deletions: Math.max(0, Number(diffStats.deletions) || 0),
  }
}

function normalizePreviewItems(
  items: TabHoverCardShowRequest['items'] | TabHoverCardUpdateRequest['items'] | undefined,
) {
  if (!Array.isArray(items)) return undefined
  return items
    .map((item) => {
      const diffStats = normalizeDiffStats(item)
      return {
        title: String(item?.title ?? ''),
        url: String(item?.url ?? ''),
        host: typeof item?.host === 'string' ? item.host : '',
        symbolName: typeof item?.symbolName === 'string' ? item.symbolName : '',
        ...(diffStats ? { diffStats } : {}),
      }
    })
    .filter((item) => (
      item.title.length > 0 ||
      item.url.length > 0 ||
      item.host.length > 0 ||
      item.symbolName.length > 0 ||
      Boolean(item.diffStats)
    ))
}

export function registerTabHoverCardHandlers(): void {
  const bridge = getNativeTabHoverCardBridge()

  ipcMain.handle(
    TAB_HOVER_CARD_SHOW_CHANNEL,
    (event, request: TabHoverCardShowRequest): boolean => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return false
      if (!bridge.isAvailable()) return false

      const promptId = String(request?.promptId ?? '')
      if (!promptId) return false

      const sender = event.sender
      const onButtonAction = (
        buttonId: string,
        action: TabHoverCardButtonAction = 'click',
        buttonAnchorRect?: TabHoverCardButtonEvent['buttonAnchorRect'],
      ) => {
        if (sender.isDestroyed()) return
        const payload: TabHoverCardButtonEvent = {
          promptId,
          buttonId,
          action,
        }
        if (buttonAnchorRect) payload.buttonAnchorRect = buttonAnchorRect
        sender.send(TAB_HOVER_CARD_BUTTON_EVENT, payload)
      }
      const onHoverChange = (hovered: boolean) => {
        if (sender.isDestroyed()) return
        const payload: TabHoverCardHoverEvent = { promptId, hovered }
        sender.send(TAB_HOVER_CARD_HOVER_EVENT, payload)
      }

      try {
        return bridge.showTabHoverCard(
          promptId,
          sourceWindow.getNativeWindowHandle(),
          {
            anchorRect: {
              x: Number(request?.anchorRect?.x) || 0,
              y: Number(request?.anchorRect?.y) || 0,
              width: Math.max(0, Number(request?.anchorRect?.width) || 0),
              height: Math.max(0, Number(request?.anchorRect?.height) || 0),
            },
            coordinateSpace: request?.coordinateSpace === 'screen' ? 'screen' : 'view',
            title: String(request?.title ?? ''),
            url: String(request?.url ?? ''),
            host: String(request?.host ?? ''),
            faviconDataUri:
              typeof request?.faviconDataUri === 'string'
                ? request.faviconDataUri
                : null,
            items: normalizePreviewItems(request?.items),
            pinned: request?.pinned === true,
            showChatAction: request?.showChatAction !== false,
            showBookmarkAction: request?.showBookmarkAction !== false,
            bookmarkFilled: request?.bookmarkFilled === true,
            placement: request?.placement === 'right' ? 'right' : 'below',
          },
          { onButtonAction, onHoverChange },
        )
      } catch (error) {
        console.error('[browser-shell] tab hover card show failed', error)
        return false
      }
    },
  )

  ipcMain.handle(
    TAB_HOVER_CARD_UPDATE_CHANNEL,
    (_event, request: TabHoverCardUpdateRequest): boolean => {
      if (!bridge.isAvailable()) return false
      const promptId = String(request?.promptId ?? '')
      if (!promptId) return false
      try {
        const payload = {
          title: String(request?.title ?? ''),
          url: String(request?.url ?? ''),
          host: String(request?.host ?? ''),
          faviconDataUri:
            typeof request?.faviconDataUri === 'string'
              ? request.faviconDataUri
              : null,
          items: normalizePreviewItems(request?.items),
          ...(typeof request?.pinned === 'boolean'
            ? { pinned: request.pinned }
            : {}),
          ...(typeof request?.bookmarkFilled === 'boolean'
            ? { bookmarkFilled: request.bookmarkFilled }
            : {}),
        }
        return bridge.updateTabHoverCard(promptId, payload)
      } catch (error) {
        console.error('[browser-shell] tab hover card update failed', error)
        return false
      }
    },
  )

  ipcMain.handle(
    TAB_HOVER_CARD_HIDE_CHANNEL,
    (_event, request: TabHoverCardHideRequest): boolean => {
      if (!bridge.isAvailable()) return false
      return bridge.hideTabHoverCard(String(request?.promptId ?? ''))
    },
  )
}

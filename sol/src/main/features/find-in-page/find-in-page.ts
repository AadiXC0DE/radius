import { BrowserWindow, ipcMain } from 'electron'

import {
  FIND_IN_PAGE_EVENT_CHANNEL,
  FIND_IN_PAGE_HIDE_CHANNEL,
  FIND_IN_PAGE_SHOW_CHANNEL,
  FIND_IN_PAGE_UPDATE_CHANNEL,
  type FindInPageHideRequest,
  type FindInPageShowRequest,
  type FindInPageUpdateRequest,
} from '@shared/find-in-page/contracts'
import { getNativeFindInPageBridge } from '@main/features/find-in-page/native-find-in-page-bridge'
import { getNativeAppearanceForWindow } from '@main/lib/native-appearance'

export function registerFindInPageHandlers(): void {
  const bridge = getNativeFindInPageBridge()

  ipcMain.handle(FIND_IN_PAGE_SHOW_CHANNEL, (event, request: FindInPageShowRequest): boolean => {
    const sourceWindow = BrowserWindow.fromWebContents(event.sender)
    if (!sourceWindow || sourceWindow.isDestroyed() || !bridge.isAvailable()) {
      return false
    }

    const sender = event.sender
    return bridge.showFindInPage(
      sourceWindow.getNativeWindowHandle(),
      normalizeShowRequest(request, getNativeAppearanceForWindow(sourceWindow)),
      (payload) => {
        if (sender.isDestroyed()) return
        sender.send(FIND_IN_PAGE_EVENT_CHANNEL, payload)
      },
    )
  })

  ipcMain.handle(FIND_IN_PAGE_UPDATE_CHANNEL, (_event, request: FindInPageUpdateRequest): boolean => {
    if (!bridge.isAvailable()) return false
    return bridge.updateFindInPage(normalizeUpdateRequest(request))
  })

  ipcMain.handle(FIND_IN_PAGE_HIDE_CHANNEL, (_event, request: FindInPageHideRequest): boolean => {
    if (!bridge.isAvailable()) return false
    return bridge.hideFindInPage(String(request?.sessionId ?? ''))
  })
}

function normalizeShowRequest(
  request: FindInPageShowRequest,
  appearance: FindInPageShowRequest['appearance'],
): FindInPageShowRequest {
  return {
    sessionId: String(request?.sessionId ?? ''),
    viewportRect: {
      x: Number(request?.viewportRect?.x) || 0,
      y: Number(request?.viewportRect?.y) || 0,
      width: Math.max(0, Number(request?.viewportRect?.width) || 0),
      height: Math.max(0, Number(request?.viewportRect?.height) || 0),
    },
    value: String(request?.value ?? ''),
    matchCount: Math.max(0, Number(request?.matchCount) || 0),
    activeMatchOrdinal: Math.max(0, Number(request?.activeMatchOrdinal) || 0),
    appearance,
  }
}

function normalizeUpdateRequest(request: FindInPageUpdateRequest): FindInPageUpdateRequest {
  return {
    sessionId: String(request?.sessionId ?? ''),
    viewportRect: request?.viewportRect
      ? {
          x: Number(request.viewportRect.x) || 0,
          y: Number(request.viewportRect.y) || 0,
          width: Math.max(0, Number(request.viewportRect.width) || 0),
          height: Math.max(0, Number(request.viewportRect.height) || 0),
        }
      : undefined,
    value: typeof request?.value === 'string' ? request.value : undefined,
    matchCount: request?.matchCount === undefined ? undefined : Math.max(0, Number(request.matchCount) || 0),
    activeMatchOrdinal:
      request?.activeMatchOrdinal === undefined
        ? undefined
        : Math.max(0, Number(request.activeMatchOrdinal) || 0),
  }
}

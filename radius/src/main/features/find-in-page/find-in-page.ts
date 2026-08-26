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
import {
  enterNativeBrowserSurface,
  leaveNativeBrowserSurface,
} from '@main/features/browser-surfaces/native-surface-coordinator'
import { getNativeFindInPageBridge } from '@main/features/find-in-page/native-find-in-page-bridge'
import { getNativeAppearanceForWindow } from '@main/lib/native-appearance'

function getFindInPageSurfaceToken(sessionId: string): string {
  return `find-in-page:${sessionId}`
}

export function registerFindInPageHandlers(): void {
  const bridge = getNativeFindInPageBridge()

  ipcMain.handle(
    FIND_IN_PAGE_SHOW_CHANNEL,
    (event, request: FindInPageShowRequest): boolean => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed() || !bridge.isAvailable()) {
        return false
      }

      const sender = event.sender
      const normalizedRequest = normalizeShowRequest(
        request,
        getNativeAppearanceForWindow(sourceWindow),
      )
      const sourceWindowId = sourceWindow.id
      const surfaceToken = getFindInPageSurfaceToken(normalizedRequest.sessionId)
      const shown = bridge.showFindInPage(
        sourceWindow.getNativeWindowHandle(),
        normalizedRequest,
        (payload) => {
          if (sender.isDestroyed()) return
          sender.send(FIND_IN_PAGE_EVENT_CHANNEL, payload)
        },
      )
      if (!shown) return false

      enterNativeBrowserSurface(sourceWindowId, {
        kind: 'find-in-page',
        token: surfaceToken,
        close: () => {
          bridge.hideFindInPage(normalizedRequest.sessionId)
          if (!sender.isDestroyed()) {
            sender.send(FIND_IN_PAGE_EVENT_CHANNEL, {
              sessionId: normalizedRequest.sessionId,
              action: 'close',
            })
          }
        },
      })
      return true
    },
  )

  ipcMain.handle(
    FIND_IN_PAGE_UPDATE_CHANNEL,
    (_event, request: FindInPageUpdateRequest): boolean => {
      if (!bridge.isAvailable()) return false
      return bridge.updateFindInPage(normalizeUpdateRequest(request))
    },
  )

  ipcMain.handle(
    FIND_IN_PAGE_HIDE_CHANNEL,
    (event, request: FindInPageHideRequest): boolean => {
      if (!bridge.isAvailable()) return false
      const sessionId = String(request?.sessionId ?? '')
      const hidden = bridge.hideFindInPage(sessionId)
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (sourceWindow) {
        leaveNativeBrowserSurface(
          sourceWindow.id,
          'find-in-page',
          getFindInPageSurfaceToken(sessionId),
          'explicit-hide',
        )
      }
      return hidden
    },
  )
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
    matchCount: normalizeFindResultCount(request?.matchCount),
    activeMatchOrdinal: normalizeFindResultCount(request?.activeMatchOrdinal),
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
    matchCount:
      request?.matchCount === undefined
        ? undefined
        : normalizeFindResultCount(request.matchCount),
    activeMatchOrdinal:
      request?.activeMatchOrdinal === undefined
        ? undefined
        : normalizeFindResultCount(request.activeMatchOrdinal),
  }
}

function normalizeFindResultCount(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return -1
  return Math.max(-1, Math.trunc(numeric))
}

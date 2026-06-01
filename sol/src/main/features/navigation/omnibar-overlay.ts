import { BrowserWindow, ipcMain } from 'electron'

import { getNativeOmnibarOverlayBridge } from '@main/features/navigation/native-omnibar-overlay-bridge'
import {
  OMNIBAR_OVERLAY_HIDE_CHANNEL,
  OMNIBAR_OVERLAY_INPUT_EVENT,
  OMNIBAR_OVERLAY_SHOW_CHANNEL,
  OMNIBAR_OVERLAY_UPDATE_CHANNEL,
  type OmnibarOverlayHideRequest,
  type OmnibarOverlayUpdateRequest,
  type OmnibarOverlayShowRequest,
  type OmnibarOverlayShowResponse,
} from '@shared/omnibar-overlay/contracts'

const MAX_OMNIBAR_SUGGESTION_ROWS = 6

function sanitizeRequest(request: OmnibarOverlayShowRequest): OmnibarOverlayShowRequest {
  const anchor = request?.anchorRect
  return {
    promptId: String(request?.promptId ?? ''),
    initialValue: String(request?.initialValue ?? ''),
    placeholder:
      typeof request?.placeholder === 'string' && request.placeholder.length > 0
        ? request.placeholder
        : 'Search or enter URL',
    accentColor:
      typeof request?.accentColor === 'string' && request.accentColor.length > 0
        ? request.accentColor
        : undefined,
    suggestions: Array.isArray(request?.suggestions)
      ? request.suggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
      : [],
    anchorRect: {
      x: typeof anchor?.x === 'number' && Number.isFinite(anchor.x) ? anchor.x : 0,
      y: typeof anchor?.y === 'number' && Number.isFinite(anchor.y) ? anchor.y : 0,
      width:
        typeof anchor?.width === 'number' && Number.isFinite(anchor.width)
          ? Math.max(320, Math.min(1200, Math.round(anchor.width)))
          : 720,
      height:
        typeof anchor?.height === 'number' && Number.isFinite(anchor.height)
          ? Math.max(96, Math.min(520, Math.round(anchor.height)))
          : 150,
    },
  }
}

export function registerOmnibarOverlayHandlers(): void {
  const bridge = getNativeOmnibarOverlayBridge()

  ipcMain.handle(
    OMNIBAR_OVERLAY_SHOW_CHANNEL,
    async (event, rawRequest: OmnibarOverlayShowRequest): Promise<OmnibarOverlayShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return { action: 'fallback', value: null }
      }
      if (!bridge.isAvailable()) {
        return { action: 'fallback', value: null }
      }

      const request = sanitizeRequest(rawRequest)
      console.log('[browser-shell:omnibar] show', JSON.stringify({
        promptId: request.promptId,
        initialValue: request.initialValue,
        suggestions: request.suggestions?.length ?? 0,
      }))
      return bridge.showOmnibarOverlay(
        request.promptId,
        sourceWindow.getNativeWindowHandle(),
        request,
        (input) => {
          if (!sourceWindow.isDestroyed()) {
            sourceWindow.webContents.send(OMNIBAR_OVERLAY_INPUT_EVENT, input)
          }
        },
      )
    },
  )

  ipcMain.handle(OMNIBAR_OVERLAY_UPDATE_CHANNEL, (_event, request: OmnibarOverlayUpdateRequest): boolean => {
    if (!bridge.isAvailable()) return false
    const promptId = String(request?.promptId ?? '')
    const suggestions = Array.isArray(request?.suggestions)
      ? request.suggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
      : []
    console.log('[browser-shell:omnibar] update', JSON.stringify({
      promptId,
      suggestions: suggestions.length,
      titles: suggestions.map((suggestion) => suggestion.title),
    }))
    return bridge.updateOmnibarOverlay(promptId, {
      suggestions,
    })
  })

  ipcMain.handle(OMNIBAR_OVERLAY_HIDE_CHANNEL, (_event, request: OmnibarOverlayHideRequest): boolean => {
    if (!bridge.isAvailable()) return false
    return bridge.hideOmnibarOverlay(String(request?.promptId ?? ''))
  })
}

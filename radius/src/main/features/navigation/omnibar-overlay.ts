import { BrowserWindow, ipcMain } from 'electron'
import { recordMainFocusDebug } from '@main/lib/focus-debug-log'
import { getNativeOmnibarOverlayBridge } from '@main/features/navigation/native-omnibar-overlay-bridge'
import { createOmnibarPresentationController } from '@main/features/navigation/omnibar-presentation-controller'
import {
  enterNativeBrowserSurface,
  leaveNativeBrowserSurface,
} from '@main/features/browser-surfaces/native-surface-coordinator'
import {
  getNativeAppearance,
  getNativeAppearanceForWindow,
  type NativeAppearance,
} from '@main/lib/native-appearance'
import {
  OMNIBAR_OVERLAY_AVAILABILITY_CHANNEL,
  OMNIBAR_OVERLAY_HIDE_CHANNEL,
  OMNIBAR_OVERLAY_INPUT_EVENT,
  OMNIBAR_OVERLAY_SHOW_CHANNEL,
  OMNIBAR_OVERLAY_UPDATE_CHANNEL,
  type OmnibarOverlayHideRequest,
  type OmnibarOverlayScope,
  type OmnibarOverlaySelection,
  type OmnibarOverlaySuggestion,
  type OmnibarOverlayUpdateRequest,
  type OmnibarOverlayShowRequest,
  type OmnibarOverlayShowResponse,
} from '@shared/omnibar-overlay/contracts'

const MAX_OMNIBAR_SUGGESTION_ROWS = 8

function sanitizeScope(rawScope: unknown): OmnibarOverlayScope | null {
  if (!rawScope || typeof rawScope !== 'object') return null
  const scope = rawScope as Partial<OmnibarOverlayScope>
  const keyword = typeof scope.keyword === 'string' ? scope.keyword.trim() : ''
  const label = typeof scope.label === 'string' ? scope.label.trim() : ''
  if (!keyword || !label) return null
  const placeholder =
    typeof scope.placeholder === 'string' && scope.placeholder.trim().length > 0
      ? scope.placeholder.trim()
      : undefined
  return {
    keyword,
    label,
    ...(placeholder ? { placeholder } : {}),
  }
}

function sanitizeSelection(rawSelection: unknown): OmnibarOverlaySelection | null {
  if (!rawSelection || typeof rawSelection !== 'object') return null
  const selection = rawSelection as Partial<OmnibarOverlaySelection>
  const rawLine = selection.line
  if (typeof rawLine !== 'number' || !Number.isInteger(rawLine) || rawLine < 0) {
    return null
  }
  const rawState = selection.state
  const state =
    rawState === 'keyword' || rawState === 'action'
      ? rawState
      : 'normal'
  const actionIndex =
    typeof selection.actionIndex === 'number' &&
    Number.isInteger(selection.actionIndex) &&
    selection.actionIndex >= 0
      ? selection.actionIndex
      : undefined
  const matchId =
    typeof selection.matchId === 'string' && selection.matchId.length > 0
      ? selection.matchId
      : undefined
  return {
    line: rawLine,
    state,
    ...(actionIndex !== undefined ? { actionIndex } : {}),
    ...(matchId ? { matchId } : {}),
  }
}

function sanitizeDefaultIndex(rawDefaultIndex: unknown): number | null {
  if (
    typeof rawDefaultIndex !== 'number' ||
    !Number.isInteger(rawDefaultIndex) ||
    rawDefaultIndex < 0
  ) {
    return null
  }
  return rawDefaultIndex
}

function summarizeSuggestionForDebug(
  suggestion: OmnibarOverlaySuggestion,
  index: number,
): Record<string, unknown> {
  return {
    index,
    title: suggestion.title,
    subtitle: suggestion.subtitle,
    type: suggestion.type,
    provider: suggestion.provider,
    keyword: suggestion.keyword,
    keywordMode: suggestion.keywordMode,
    keywordHint: suggestion.keywordHint,
    keywordPlaceholder: suggestion.keywordPlaceholder,
    fillIntoEdit: suggestion.fillIntoEdit,
    inlineAutocompletion: suggestion.inlineAutocompletion,
    allowedToBeDefaultMatch: suggestion.allowedToBeDefaultMatch,
    nativeLineIndex: suggestion.nativeLineIndex,
  }
}

function sanitizeRequest(
  request: OmnibarOverlayShowRequest,
  maxAnchorWidth = 4096,
  appearance: NativeAppearance = getNativeAppearance(),
): OmnibarOverlayShowRequest {
  const anchor = request?.anchorRect
  const maxWidth = Number.isFinite(maxAnchorWidth)
    ? Math.max(320, Math.round(maxAnchorWidth))
    : 4096
  return {
    promptId: String(request?.promptId ?? ''),
    initialValue: String(request?.initialValue ?? ''),
    selectInitialText: request?.selectInitialText === false ? false : true,
    initialSelectionStart:
      typeof request?.initialSelectionStart === 'number' &&
      Number.isFinite(request.initialSelectionStart)
        ? Math.max(0, Math.round(request.initialSelectionStart))
        : undefined,
    placeholder:
      typeof request?.placeholder === 'string' && request.placeholder.length > 0
        ? request.placeholder
        : 'Search or enter URL',
    accentColor:
      typeof request?.accentColor === 'string' && request.accentColor.length > 0
        ? request.accentColor
        : undefined,
    appearance,
    scope: sanitizeScope(request?.scope),
    suggestions: Array.isArray(request?.suggestions)
      ? request.suggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
      : [],
    anchorRect: {
      x: typeof anchor?.x === 'number' && Number.isFinite(anchor.x) ? anchor.x : 0,
      y: typeof anchor?.y === 'number' && Number.isFinite(anchor.y) ? anchor.y : 0,
      width:
        typeof anchor?.width === 'number' && Number.isFinite(anchor.width)
          ? Math.max(320, Math.min(maxWidth, Math.round(anchor.width)))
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
  const presentationController = createOmnibarPresentationController((request) => {
    return bridge.updateOmnibarOverlay(request.promptId, {
      appearance: request.appearance,
      suggestions: request.suggestions,
      scope: request.scope,
      selection: request.selection,
      defaultIndex: request.defaultIndex,
      defaultMatchChanged: request.defaultMatchChanged,
      resultSeq: request.resultSeq,
      sessionId: request.sessionId,
      done: request.done,
    })
  })
  ipcMain.handle(OMNIBAR_OVERLAY_AVAILABILITY_CHANNEL, () => bridge.isAvailable())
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
      const request = sanitizeRequest(
        rawRequest,
        sourceWindow.getContentBounds().width,
        getNativeAppearanceForWindow(sourceWindow),
      )
      const suggestions = request.suggestions ?? []
      console.log('[browser-shell:omnibar] show', JSON.stringify({
        promptId: request.promptId,
        initialValue: request.initialValue,
        scope: request.scope?.keyword ?? null,
        scopeLabel: request.scope?.label ?? null,
        suggestions: suggestions.length,
        rows: suggestions.map((suggestion, index) =>
          summarizeSuggestionForDebug(suggestion, index)),
      }))
      const sourceWindowId = sourceWindow.id
      recordMainFocusDebug('native-omnibar.show', { promptId: request.promptId, windowId: sourceWindowId, senderWebContentsId: event.sender.id })
      const surfaceToken = `omnibar:${request.promptId}`
      let restorePageFocus = true
      let observedInput = false
      enterNativeBrowserSurface(sourceWindowId, {
        kind: 'omnibar',
        token: surfaceToken,
        close: () => {
          restorePageFocus = false
          recordMainFocusDebug('native-omnibar.preempted', { promptId: request.promptId, windowId: sourceWindowId })
          bridge.hideOmnibarOverlay(request.promptId)
        },
      })
      try {
        const response = await bridge.showOmnibarOverlay(
          request.promptId,
          sourceWindow.getNativeWindowHandle(),
          request,
          (input) => {
            if (!observedInput && (input.type ?? 'input') === 'input') {
              observedInput = true
              recordMainFocusDebug('native-omnibar.first-input', { promptId: request.promptId, windowId: sourceWindowId })
            }
            console.log('[browser-shell:omnibar] input', JSON.stringify({
              promptId: request.promptId,
              type: input.type ?? 'input',
              value: input.value,
              keywordHintActivated: input.keywordHintActivated === true,
              preventInlineAutocomplete: input.preventInlineAutocomplete === true,
              selectedSuggestion: input.selectedSuggestion ?? null,
            }))
            if (!sourceWindow.isDestroyed()) {
              sourceWindow.webContents.send(OMNIBAR_OVERLAY_INPUT_EVENT, input)
            }
          },
        )
        recordMainFocusDebug('native-omnibar.response', { promptId: request.promptId, action: response.action, restorePageFocus, windowId: sourceWindowId })
        return restorePageFocus ? response : { ...response, restorePageFocus: false }
      } finally {
        recordMainFocusDebug('native-omnibar.closed', { promptId: request.promptId, windowId: sourceWindowId })
        presentationController.cancel(request.promptId)
        leaveNativeBrowserSurface(sourceWindowId, 'omnibar', surfaceToken, 'completed')
      }
    },
  )

  ipcMain.handle(OMNIBAR_OVERLAY_UPDATE_CHANNEL, async (event, request: OmnibarOverlayUpdateRequest): Promise<boolean> => {
    if (!bridge.isAvailable()) return false
    const sourceWindow = BrowserWindow.fromWebContents(event.sender)
    const promptId = String(request?.promptId ?? '')
    const suggestions = Array.isArray(request?.suggestions)
      ? request.suggestions.slice(0, MAX_OMNIBAR_SUGGESTION_ROWS)
      : []
    const scope = sanitizeScope(request?.scope)
    const selection = sanitizeSelection(request?.selection)
    const defaultIndex = sanitizeDefaultIndex(request?.defaultIndex)
    const defaultMatchChanged = request?.defaultMatchChanged !== false
    const appearance = getNativeAppearanceForWindow(sourceWindow)
    console.log('[browser-shell:omnibar] update', JSON.stringify({
      promptId,
      scope: scope?.keyword ?? null,
      scopeLabel: scope?.label ?? null,
      suggestions: suggestions.length,
      selection: selection?.line ?? null,
      defaultIndex,
      defaultMatchChanged,
      appearance,
      titles: suggestions.map((suggestion) => suggestion.title),
      rows: suggestions.map((suggestion, index) =>
        summarizeSuggestionForDebug(suggestion, index)),
    }))
    return presentationController.submit({
      promptId,
      suggestions,
      scope,
      selection,
      defaultIndex,
      defaultMatchChanged,
      appearance,
      resultSeq:
        typeof request?.resultSeq === 'number' && Number.isInteger(request.resultSeq)
          ? request.resultSeq
          : undefined,
      sessionId:
        typeof request?.sessionId === 'string' && request.sessionId.length > 0
          ? request.sessionId
          : undefined,
      done: request?.done === true,
    })
  })

  ipcMain.handle(OMNIBAR_OVERLAY_HIDE_CHANNEL, (event, request: OmnibarOverlayHideRequest): boolean => {
    if (!bridge.isAvailable()) {
      return false
    }
    const promptId = String(request?.promptId ?? '')
    presentationController.cancel(promptId)
    const sourceWindow = BrowserWindow.fromWebContents(event.sender)
    const hidden = bridge.hideOmnibarOverlay(promptId)
    recordMainFocusDebug('native-omnibar.hide', { promptId, hidden, windowId: sourceWindow?.id ?? null })
    if (sourceWindow) {
      leaveNativeBrowserSurface(sourceWindow.id, 'omnibar', `omnibar:${promptId}`, 'explicit-hide')
    }
    return hidden
  })
}

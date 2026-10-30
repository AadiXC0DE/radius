import { rampartPreviewPolicy, onRampartPreviewPolicyChanged } from '../rampart/preview-policy-state'
// Browser-shell main-process glue for the native tab hover card.
//
// Wires the show / hide / update IPC channels to the integrated Swift shell for
// native-sidebar prompts and to the standalone Objective-C++ presenter for
// legacy/horizontal callers or fallback. The renderer supplies the tab anchor
// and receives semantic button/hover events; neither presenter owns tab state.

import { BrowserWindow, ipcMain, type WebContents } from 'electron'

import { getActiveNativeBrowserSurfaceForWindow } from '@main/features/browser-surfaces/native-surface-coordinator'
import { getNativeBrowserShellBridge } from '@main/features/native-shell/native-browser-shell-bridge'
import { getNativeBrowserShellIdForWebContents } from '@main/features/native-shell/native-browser-shell'
import {
  TAB_HOVER_CARD_BUTTON_EVENT,
  TAB_HOVER_CARD_HIDE_CHANNEL,
  TAB_HOVER_CARD_HOVER_EVENT,
  TAB_HOVER_CARD_SHOW_CHANNEL,
  TAB_HOVER_CARD_UPDATE_CHANNEL,
  normalizeTabHoverPreviewDataUri,
  normalizeTabHoverPreviewPanes,
  type TabHoverCardButtonEvent,
  type TabHoverCardButtonAction,
  type TabHoverCardHideRequest,
  type TabHoverCardHoverEvent,
  type TabHoverCardShowRequest,
  type TabHoverCardUpdateRequest,
} from '@shared/tab-hover-card/contracts'
import { getNativeTabHoverCardBridge } from '@main/features/tabs/native-tab-hover-card-bridge'
import { normalizeTabHoverCardPreviewItemsForMain } from '@main/features/tabs/tab-hover-card-preview-items'

type TabHoverCardPresenter =
  | {
      kind: 'swift'
      sender: WebContents
      senderId: number
      shellId: string
      onSenderDestroyed: () => void
    }
  | {
      kind: 'objective-c'
      sender: WebContents
      senderId: number
      onSenderDestroyed: () => void
    }

type TabHoverCardPresenterRoute =
  | { kind: 'swift'; shellId: string }
  | { kind: 'objective-c' }

function swiftTabHoverCardEnabled(): boolean {
  return process.env.RADIUS_SWIFT_TAB_HOVER_CARD !== '0'
}

export function registerTabHoverCardHandlers(): void {
  const legacyBridge = getNativeTabHoverCardBridge()
  const nativeShellBridge = getNativeBrowserShellBridge()
  const activePresenters = new Map<string, TabHoverCardPresenter>()
  onRampartPreviewPolicyChanged(() => {
    if (rampartPreviewPolicy().enabled) {
      for (const [id, presenter] of activePresenters) releasePresenter(id, presenter, true)
    }
  })

  const hidePresenter = (promptId: string, presenter: TabHoverCardPresenter): boolean => {
    try {
      return presenter.kind === 'swift'
        ? nativeShellBridge.hideTabHoverCard(presenter.shellId, promptId)
        : legacyBridge.hideTabHoverCard(promptId)
    } catch (error) {
      console.error('[browser-shell] tab hover card hide failed', error)
      return false
    }
  }

  const releasePresenter = (
    promptId: string,
    presenter: TabHoverCardPresenter,
    hide: boolean,
  ): boolean => {
    if (activePresenters.get(promptId) !== presenter) return false
    activePresenters.delete(promptId)
    presenter.sender.removeListener('destroyed', presenter.onSenderDestroyed)
    return hide ? hidePresenter(promptId, presenter) : true
  }

  const routeMatches = (
    presenter: TabHoverCardPresenter,
    sender: WebContents,
    route: TabHoverCardPresenterRoute,
  ): boolean => (
    presenter.senderId === sender.id &&
    presenter.kind === route.kind &&
    (presenter.kind !== 'swift' || (route.kind === 'swift' && presenter.shellId === route.shellId))
  )

  const trackPresenter = (
    promptId: string,
    sender: WebContents,
    route: TabHoverCardPresenterRoute,
  ): void => {
    const existing = activePresenters.get(promptId)
    if (existing && routeMatches(existing, sender, route)) return
    if (existing) releasePresenter(promptId, existing, true)

    let presenter: TabHoverCardPresenter
    const onSenderDestroyed = () => {
      releasePresenter(promptId, presenter, true)
    }
    presenter = route.kind === 'swift'
      ? {
          kind: 'swift',
          sender,
          senderId: sender.id,
          shellId: route.shellId,
          onSenderDestroyed,
        }
      : {
          kind: 'objective-c',
          sender,
          senderId: sender.id,
          onSenderDestroyed,
        }
    sender.once('destroyed', onSenderDestroyed)
    activePresenters.set(promptId, presenter)
  }

  ipcMain.handle(
    TAB_HOVER_CARD_SHOW_CHANNEL,
    (event, request: TabHoverCardShowRequest): boolean => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return false
      // Fence queued requests before choosing Swift or the legacy fallback.
      if (getActiveNativeBrowserSurfaceForWindow(sourceWindow.id)?.kind === 'omnibar') return false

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

      const payload: TabHoverCardShowRequest = {
        promptId,
        anchorRect: {
          x: Number(request?.anchorRect?.x) || 0,
          y: Number(request?.anchorRect?.y) || 0,
          width: Math.max(0, Number(request?.anchorRect?.width) || 0),
          height: Math.max(0, Number(request?.anchorRect?.height) || 0),
        },
        coordinateSpace: request?.coordinateSpace === 'screen' ? 'screen' : 'view',
        title: String(request?.title ?? '').slice(0, 1_000),
        url: String(request?.url ?? '').slice(0, 4_000),
        host: String(request?.host ?? '').slice(0, 1_000),
        faviconDataUri:
          typeof request?.faviconDataUri === 'string'
            ? request.faviconDataUri.slice(0, 1_500_000)
            : null,
        items: normalizeTabHoverCardPreviewItemsForMain(rampartPreviewPolicy().enabled ? [] : request?.items),
        previewDataUri: rampartPreviewPolicy().enabled ? null : normalizeTabHoverPreviewDataUri(request?.previewDataUri),
        ...(request?.previewPanes !== undefined ? { previewPanes: normalizeTabHoverPreviewPanes(rampartPreviewPolicy().enabled ? [] : request.previewPanes) } : {}),
        pinned: request?.pinned === true,
        showBookmarkAction: request?.showBookmarkAction !== false,
        bookmarkFilled: request?.bookmarkFilled === true,
        placement: request?.placement === 'right' ? 'right' : 'below',
        presentationTarget: request?.presentationTarget === 'native-shell-sidebar'
          ? 'native-shell-sidebar'
          : undefined,
      }
      const nativeShellId = payload.presentationTarget === 'native-shell-sidebar'
        ? getNativeBrowserShellIdForWebContents(sender)
        : null
      const useSwift = Boolean(
        swiftTabHoverCardEnabled() &&
        nativeShellId &&
        nativeShellBridge.isTabHoverCardAvailable()
      )
      const desiredRoute: TabHoverCardPresenterRoute = useSwift && nativeShellId
        ? { kind: 'swift', shellId: nativeShellId }
        : { kind: 'objective-c' }
      const existing = activePresenters.get(promptId)
      if (existing && !routeMatches(existing, sender, desiredRoute)) {
        releasePresenter(promptId, existing, true)
      }

      try {
        if (useSwift && nativeShellId) {
          const shown = nativeShellBridge.showTabHoverCard(
            nativeShellId,
            payload,
            { onButtonAction, onHoverChange },
          )
          if (shown) {
            trackPresenter(promptId, sender, { kind: 'swift', shellId: nativeShellId })
            return true
          }
          const current = activePresenters.get(promptId)
          if (current?.kind === 'swift') releasePresenter(promptId, current, true)
        }
        if (!legacyBridge.isAvailable()) return false
        const shown = legacyBridge.showTabHoverCard(
          promptId,
          sourceWindow.getNativeWindowHandle(),
          payload,
          { onButtonAction, onHoverChange },
        )
        if (shown) {
          trackPresenter(promptId, sender, { kind: 'objective-c' })
        } else {
          const current = activePresenters.get(promptId)
          if (current?.kind === 'objective-c') releasePresenter(promptId, current, true)
        }
        return shown
      } catch (error) {
        console.error('[browser-shell] tab hover card show failed', error)
        return false
      }
    },
  )

  ipcMain.handle(
    TAB_HOVER_CARD_UPDATE_CHANNEL,
    (event, request: TabHoverCardUpdateRequest): boolean => {
      const promptId = String(request?.promptId ?? '')
      if (!promptId) return false
      const presenter = activePresenters.get(promptId)
      if (!presenter || presenter.senderId !== event.sender.id) return false
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed() ||
        getActiveNativeBrowserSurfaceForWindow(sourceWindow.id)?.kind === 'omnibar') {
        releasePresenter(promptId, presenter, true)
        return false
      }
      try {
        const payload: TabHoverCardUpdateRequest = {
          promptId,
          title: String(request?.title ?? '').slice(0, 1_000),
          url: String(request?.url ?? '').slice(0, 4_000),
          host: String(request?.host ?? '').slice(0, 1_000),
          faviconDataUri:
            typeof request?.faviconDataUri === 'string'
              ? request.faviconDataUri.slice(0, 1_500_000)
              : null,
          items: normalizeTabHoverCardPreviewItemsForMain(rampartPreviewPolicy().enabled ? [] : request?.items),
          ...(request?.previewDataUri !== undefined
            ? { previewDataUri: rampartPreviewPolicy().enabled ? null : normalizeTabHoverPreviewDataUri(request.previewDataUri) }
            : {}),
          ...(request?.previewPanes !== undefined
            ? { previewPanes: normalizeTabHoverPreviewPanes(rampartPreviewPolicy().enabled ? [] : request.previewPanes) } : {}),
          ...(typeof request?.pinned === 'boolean'
            ? { pinned: request.pinned }
            : {}),
          ...(typeof request?.bookmarkFilled === 'boolean'
            ? { bookmarkFilled: request.bookmarkFilled }
            : {}),
        }
        return presenter.kind === 'swift'
          ? nativeShellBridge.updateTabHoverCard(presenter.shellId, payload)
          : legacyBridge.updateTabHoverCard(promptId, payload)
      } catch (error) {
        console.error('[browser-shell] tab hover card update failed', error)
        return false
      }
    },
  )

  ipcMain.handle(
    TAB_HOVER_CARD_HIDE_CHANNEL,
    (event, request: TabHoverCardHideRequest): boolean => {
      const promptId = String(request?.promptId ?? '')
      const presenter = activePresenters.get(promptId)
      if (!presenter || presenter.senderId !== event.sender.id) return false
      return releasePresenter(promptId, presenter, true)
    },
  )
}

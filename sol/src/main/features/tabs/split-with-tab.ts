// Browser-shell main-process glue for the native "Split with tab" menu.

import { BrowserWindow, ipcMain } from 'electron'

import { getNativeAppearanceForWindow } from '@main/lib/native-appearance'
import {
  SPLIT_WITH_TAB_HIDE_MENU_CHANNEL,
  SPLIT_WITH_TAB_SHOW_MENU_CHANNEL,
  type SplitWithTabMenuHideRequest,
  type SplitWithTabMenuShowRequest,
  type SplitWithTabMenuShowResponse,
} from '@shared/split-with-tab/contracts'
import {
  TAB_SEARCH_HOVER_PREVIEW_EVENT,
  type TabSearchHoverPreviewEvent,
} from '@shared/tab-search/contracts'
import { getNativeTabSearchPopoverBridge } from '@main/features/tabs/native-tab-search-popover-bridge'

const DISMISSED_RESPONSE: SplitWithTabMenuShowResponse = {
  action: 'dismiss',
  tabId: null,
}

export function registerSplitWithTabHandlers(): void {
  const bridge = getNativeTabSearchPopoverBridge()

  ipcMain.handle(
    SPLIT_WITH_TAB_SHOW_MENU_CHANNEL,
    async (
      event,
      request: SplitWithTabMenuShowRequest,
    ): Promise<SplitWithTabMenuShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed() || !bridge.isAvailable()) {
        return DISMISSED_RESPONSE
      }

      try {
        const promptId = String(request?.promptId ?? '')
        const sender = event.sender
        const onPreview = (tabId: number | null) => {
          if (sender.isDestroyed()) return
          const payload: TabSearchHoverPreviewEvent = { promptId, tabId }
          sender.send(TAB_SEARCH_HOVER_PREVIEW_EVENT, payload)
        }
        const intent = await bridge.showTabSearchPopover(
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
            tabs: Array.isArray(request?.tabs)
              ? request.tabs.map((tab) => ({
                  tabId: Number(tab?.tabId) || 0,
                  title: String(tab?.title ?? ''),
                  url: String(tab?.url ?? ''),
                  faviconDataUri:
                    typeof tab?.faviconDataUri === 'string'
                      ? tab.faviconDataUri
                      : null,
                  active: Boolean(tab?.active),
                }))
              : [],
            placement: request?.placement === 'left' ? 'left' : 'below',
            menuKind: 'split-with-tab',
            sectionTitle: 'SPLIT WITH TAB',
            includeNewTabItem: !Array.isArray(request?.commands) || request.commands.length === 0,
            commands: Array.isArray(request?.commands)
              ? request.commands.map((command) => ({
                  action: String(command?.action ?? ''),
                  label: String(command?.label ?? ''),
                  enabled: command?.enabled !== false,
                  separatorBefore: Boolean(command?.separatorBefore),
                }))
              : [],
            appearance: getNativeAppearanceForWindow(sourceWindow),
          },
          onPreview,
        )
        if (
          intent.action === 'select' ||
          intent.action === 'new-tab' ||
          intent.action === 'move-tab-left' ||
          intent.action === 'move-tab-right' ||
          intent.action === 'add-left-split' ||
          intent.action === 'add-right-split' ||
          intent.action === 'separate-tab-from-split' ||
          intent.action === 'cancel' ||
          intent.action === 'dismiss'
        ) {
          return intent
        }
        return DISMISSED_RESPONSE
      } catch (error) {
        console.error('[browser-shell] split-with-tab menu bridge error', error)
        return DISMISSED_RESPONSE
      }
    },
  )

  ipcMain.handle(
    SPLIT_WITH_TAB_HIDE_MENU_CHANNEL,
    (_event, request: SplitWithTabMenuHideRequest): boolean => {
      if (!bridge.isAvailable()) return false
      return bridge.hideTabSearchPopover(String(request?.promptId ?? ''))
    },
  )
}

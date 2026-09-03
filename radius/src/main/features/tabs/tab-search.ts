// Browser-shell main-process glue for the native tab-search popover.
//
// Wires `browser-shell:tab-search:show-popover` / `:hide-popover` IPC
// from the renderer through to the macOS NSPopover bridge in
// `native-tab-search-popover-bridge.ts`. The native popover is anchored
// to the chevron's rect supplied by the renderer; the resolved intent
// (selected tab id, or cancel/dismiss) flows back as the IPC return
// value, which the renderer translates into a `setActiveTab` call.

import { BrowserWindow, ipcMain } from 'electron'

import { getNativeAppearanceForWindow } from '@main/lib/native-appearance'
import {
  TAB_SEARCH_HIDE_POPOVER_CHANNEL,
  TAB_SEARCH_HOVER_PREVIEW_EVENT,
  TAB_SEARCH_SHOW_POPOVER_CHANNEL,
  type TabSearchHoverPreviewEvent,
  type TabSearchPopoverHideRequest,
  type TabSearchPopoverShowRequest,
  type TabSearchPopoverShowResponse,
} from '@shared/tab-search/contracts'
import { getNativeTabSearchPopoverBridge } from '@main/features/tabs/native-tab-search-popover-bridge'

const DISMISSED_RESPONSE: TabSearchPopoverShowResponse = {
  action: 'dismiss',
  tabId: null,
}

export function registerTabSearchHandlers(): void {
  const bridge = getNativeTabSearchPopoverBridge()

  ipcMain.handle(
    TAB_SEARCH_SHOW_POPOVER_CHANNEL,
    async (
      event,
      request: TabSearchPopoverShowRequest,
    ): Promise<TabSearchPopoverShowResponse> => {
      // Resolve the source BrowserWindow from the IPC sender so we can
      // anchor the popover to its content NSView. If the sender is gone
      // by the time we run, treat that as a dismissal.
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return DISMISSED_RESPONSE
      }
      if (!bridge.isAvailable()) {
        return DISMISSED_RESPONSE
      }

      const sourceWindowHandle = sourceWindow.getNativeWindowHandle()

      try {
        const promptId = String(request?.promptId ?? '')
        const sender = event.sender
        // Forward each highlight change as a one-way event back to the
        // calling renderer. The TabSearchButton subscribes to this and
        // mirrors the highlighted tab onto the React tab strip's hover
        // styling.
        const onPreview = (tabId: number | null) => {
          if (sender.isDestroyed()) return
          const payload: TabSearchHoverPreviewEvent = { promptId, tabId }
          sender.send(TAB_SEARCH_HOVER_PREVIEW_EVENT, payload)
        }
        const intent = await bridge.showTabSearchPopover(
          promptId,
          sourceWindowHandle,
          {
            anchorRect: {
              x: Number(request?.anchorRect?.x) || 0,
              y: Number(request?.anchorRect?.y) || 0,
              width: Math.max(0, Number(request?.anchorRect?.width) || 0),
              height: Math.max(0, Number(request?.anchorRect?.height) || 0),
            },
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
            recentlyClosedEntries: Array.isArray(request?.recentlyClosedEntries)
              ? request.recentlyClosedEntries.map((entry) => ({
                  id: String(entry?.id ?? ''),
                  type:
                    entry?.type === 'tabGroup' ||
                    entry?.type === 'window'
                      ? entry.type
                      : 'tab',
                  title: String(entry?.title ?? ''),
                  url: String(entry?.url ?? ''),
                  faviconDataUri:
                    typeof entry?.faviconDataUri === 'string'
                      ? entry.faviconDataUri
                      : null,
                  tabCount: Math.max(0, Number(entry?.tabCount) || 0),
                }))
              : [],
            // Forward the renderer's placement hint to the native
            // bridge. The handler reconstructs the payload from
            // sanitised primitives instead of spreading `request`
            // wholesale, so any new field added to
            // `TabSearchPopoverShowRequest` must be added here too —
            // dropping `placement` here is what made the sidebar
            // popover always open with the default right-edge
            // alignment regardless of what the renderer requested.
            placement: request?.placement === 'left' ? 'left' : 'below',
            appearance: getNativeAppearanceForWindow(sourceWindow),
          },
          onPreview,
        )
        // The native menu can be opened while an embedded contentview owns
        // first responder. When keyboard selection closes the menu, AppKit
        // may restore that now-hidden guest view as the responder; subsequent
        // mouse movement over browser chrome is then routed inconsistently.
        // Return focus to the chrome renderer before it applies the tab switch.
        // TabSearchButton requests `focus: 'preserve'` so the new guest does
        // not immediately take ownership back.
        if (intent.action === 'select' && !sender.isDestroyed()) {
          sender.focus()
        }
        return intent
      } catch (error) {
        console.error('[browser-shell] tab-search popover bridge error', error)
        return DISMISSED_RESPONSE
      }
    },
  )

  ipcMain.handle(
    TAB_SEARCH_HIDE_POPOVER_CHANNEL,
    (_event, request: TabSearchPopoverHideRequest): boolean => {
      if (!bridge.isAvailable()) return false
      return bridge.hideTabSearchPopover(String(request?.promptId ?? ''))
    },
  )
}

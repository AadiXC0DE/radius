// Browser-shell main-process glue for the native bookmark popover.
//
// Wires `browser-shell:bookmarks:show-popover` / `:hide-popover` IPC
// from the renderer through to the macOS NSPopover bridge in
// `native-bookmark-popover-bridge.ts`. The native popover is anchored
// to the bookmark icon's rect supplied by the renderer; the resolved
// intent flows back as the IPC return value, which the renderer
// translates into `cv.bookmarks.{update,move,create,remove}` calls.

import { BrowserWindow, Menu, ipcMain, type MenuItemConstructorOptions } from 'electron'

import {
  BOOKMARKS_CONTEXT_MENU_SHOW_CHANNEL,
  BOOKMARKS_HIDE_POPOVER_CHANNEL,
  BOOKMARKS_SHOW_POPOVER_CHANNEL,
  type BookmarkContextMenuAction,
  type BookmarkContextMenuShowRequest,
  type BookmarkContextMenuShowResponse,
  type BookmarkPopoverHideRequest,
  type BookmarkPopoverShowRequest,
  type BookmarkPopoverShowResponse,
} from '@shared/bookmarks/contracts'
import { getNativeBookmarkPopoverBridge } from '@main/features/bookmarks/native-bookmark-popover-bridge'

const DISMISSED_RESPONSE: BookmarkPopoverShowResponse = {
  action: 'dismiss',
  name: '',
  folderId: null,
  newFolderName: null,
}

export function registerBookmarkHandlers(): void {
  const bridge = getNativeBookmarkPopoverBridge()

  ipcMain.handle(
    BOOKMARKS_CONTEXT_MENU_SHOW_CHANNEL,
    async (
      event,
      request: BookmarkContextMenuShowRequest,
    ): Promise<BookmarkContextMenuShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return { action: null }
      }

      return new Promise<BookmarkContextMenuShowResponse>((resolve) => {
        const resolveAction = (action: BookmarkContextMenuAction) => resolve({ action })
        const items: MenuItemConstructorOptions[] = [
          {
            label: 'Rename...',
            click: () => resolveAction('rename'),
          },
          {
            label: 'Edit Address...',
            click: () => resolveAction('edit-address'),
          },
          { type: 'separator' },
          {
            label: 'Delete',
            click: () => resolveAction('delete'),
          },
        ]
        const menu = Menu.buildFromTemplate(items)

        menu.popup({
          window: sourceWindow,
          x: Math.round(Number(request?.screenX ?? 0) - sourceWindow.getBounds().x),
          y: Math.round(Number(request?.screenY ?? 0) - sourceWindow.getBounds().y),
          callback: () => resolve({ action: null }),
        })
      })
    },
  )

  ipcMain.handle(
    BOOKMARKS_SHOW_POPOVER_CHANNEL,
    async (
      event,
      request: BookmarkPopoverShowRequest,
    ): Promise<BookmarkPopoverShowResponse> => {
      // Resolve the source BrowserWindow from the IPC sender so we can
      // attach the popover to its content NSView. If the sender is gone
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
        const intent = await bridge.showBookmarkPopover(
          String(request?.promptId ?? ''),
          sourceWindowHandle,
          {
            anchorRect: {
              x: Number(request?.anchorRect?.x) || 0,
              y: Number(request?.anchorRect?.y) || 0,
              width: Math.max(0, Number(request?.anchorRect?.width) || 0),
              height: Math.max(0, Number(request?.anchorRect?.height) || 0),
            },
            title: String(request?.title ?? 'Edit bookmark'),
            name: String(request?.name ?? ''),
            folders: Array.isArray(request?.folders)
              ? request.folders.map((folder) => ({
                  id: String(folder?.id ?? ''),
                  title: String(folder?.title ?? ''),
                }))
              : [],
            currentFolderId: String(request?.currentFolderId ?? ''),
          },
        )
        return intent
      } catch (error) {
        console.error('[browser-shell] bookmark popover bridge error', error)
        return DISMISSED_RESPONSE
      }
    },
  )

  ipcMain.handle(
    BOOKMARKS_HIDE_POPOVER_CHANNEL,
    (_event, request: BookmarkPopoverHideRequest): boolean => {
      if (!bridge.isAvailable()) return false
      return bridge.hideBookmarkPopover(String(request?.promptId ?? ''))
    },
  )
}

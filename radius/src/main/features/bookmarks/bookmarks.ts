// Browser-shell main-process glue for the native bookmark popover.
//
// Wires `browser-shell:bookmarks:show-popover` / `:hide-popover` IPC
// from the renderer through to the macOS NSPopover bridge in
// `native-bookmark-popover-bridge.ts`. The native popover is anchored
// to the bookmark icon's rect supplied by the renderer; the resolved
// intent flows back as the IPC return value, which the renderer
// translates into `cv.bookmarks.{update,move,create,remove}` calls.

import { BrowserWindow, ipcMain, nativeTheme } from 'electron'

import {
  BOOKMARKS_ADDRESS_DIALOG_SHOW_CHANNEL,
  BOOKMARKS_BAR_CONTEXT_MENU_SHOW_CHANNEL,
  BOOKMARKS_CONTEXT_MENU_SHOW_CHANNEL,
  BOOKMARKS_FOLDER_MENU_SHOW_CHANNEL,
  BOOKMARKS_HIDE_POPOVER_CHANNEL,
  BOOKMARKS_NEW_FOLDER_DIALOG_SHOW_CHANNEL,
  BOOKMARKS_OVERFLOW_MENU_HIDE_CHANNEL,
  BOOKMARKS_OVERFLOW_MENU_SHOW_CHANNEL,
  BOOKMARKS_SHOW_POPOVER_CHANNEL,
  type BookmarkAddressDialogShowRequest,
  type BookmarkAddressDialogShowResponse,
  type BookmarkBarContextMenuShowRequest,
  type BookmarkBarContextMenuShowResponse,
  type BookmarkContextMenuShowRequest,
  type BookmarkContextMenuShowResponse,
  type BookmarkFolderMenuShowRequest,
  type BookmarkFolderMenuShowResponse,
  type BookmarkNewFolderDialogShowResponse,
  type BookmarkOverflowMenuShowRequest,
  type BookmarkOverflowMenuShowResponse,
  type BookmarkPopoverHideRequest,
  type BookmarkPopoverShowRequest,
  type BookmarkPopoverShowResponse,
} from '@shared/bookmarks/contracts'
import { showBookmarkFolderMenu } from '@main/features/bookmarks/bookmark-folder-menu'
import { getNativeWorktreeDeleteDialogBridge } from '@main/features/worktrees/native-worktree-delete-dialog-bridge'
import {
  popupMenuPositionFromScreen,
  hideBookmarkOverflowMenu,
  showBookmarkBarContextMenuAt,
  showBookmarkContextMenuAt,
  showBookmarkOverflowMenu,
} from '@main/features/bookmarks/bookmark-overflow-menu'
import { getNativeBookmarkPopoverBridge } from '@main/features/bookmarks/native-bookmark-popover-bridge'
import { getNativeBrowserShellBridge } from '@main/features/native-shell/native-browser-shell-bridge'
import { getNativeBrowserShellIdForWebContents } from '@main/features/native-shell/native-browser-shell'

const DISMISSED_RESPONSE: BookmarkPopoverShowResponse = {
  action: 'dismiss',
  name: '',
  folderId: null,
  newFolderName: null,
}

export function registerBookmarkHandlers(): void {
  const bridge = getNativeBookmarkPopoverBridge()
  const nativeShellBridge = getNativeBrowserShellBridge()
  const dialogBridge = getNativeWorktreeDeleteDialogBridge()

  ipcMain.handle(
    BOOKMARKS_ADDRESS_DIALOG_SHOW_CHANNEL,
    async (
      event,
      request: BookmarkAddressDialogShowRequest,
    ): Promise<BookmarkAddressDialogShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      const url = typeof request?.url === 'string' ? request.url.trim() : ''
      if (!sourceWindow || sourceWindow.isDestroyed() || !url || !dialogBridge.isAvailable()) {
        return { action: 'cancel' }
      }

      const result = await dialogBridge.showWorktreeCreateDialogWithShowFailure(
        `bookmark-address-dialog:${Date.now()}:${Math.random().toString(36).slice(2)}`,
        sourceWindow.getNativeWindowHandle(),
        {
          title: 'Edit Bookmark Address',
          detail: '',
          defaultValue: url,
          validationMessage: 'Bookmark address is required.',
          placeholder: 'https://example.com',
          primaryLabel: 'Okay',
          primaryKind: 'primary',
          cancelLabel: 'Cancel',
          appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
          dialogStyle: 'bookmark-address',
        },
      )
      if (result.decision !== 'accept') return { action: 'cancel' }
      const nextUrl = result.value.trim()
      return nextUrl ? { action: 'save', url: nextUrl } : { action: 'cancel' }
    },
  )

  ipcMain.handle(
    BOOKMARKS_NEW_FOLDER_DIALOG_SHOW_CHANNEL,
    async (event): Promise<BookmarkNewFolderDialogShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed() || !dialogBridge.isAvailable()) {
        return { action: 'cancel' }
      }

      const result = await dialogBridge.showWorktreeCreateDialogWithShowFailure(
        `bookmark-new-folder-dialog:${Date.now()}:${Math.random().toString(36).slice(2)}`,
        sourceWindow.getNativeWindowHandle(),
        {
          title: 'New Folder',
          detail: '',
          defaultValue: '',
          validationMessage: 'Folder title is required.',
          placeholder: 'Enter a title...',
          primaryLabel: 'Okay',
          primaryKind: 'primary',
          cancelLabel: 'Cancel',
          appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
          dialogStyle: 'bookmark-address',
        },
      )
      if (result.decision !== 'accept') return { action: 'cancel' }
      const title = result.value.trim()
      return title ? { action: 'create', title } : { action: 'cancel' }
    },
  )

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

      const position = popupMenuPositionFromScreen(sourceWindow, request?.screenX, request?.screenY)
      return showBookmarkContextMenuAt(
        sourceWindow,
        position.x,
        position.y,
        request?.kind === 'folder' ? 'folder' : 'bookmark',
      )
    },
  )

  ipcMain.handle(
    BOOKMARKS_FOLDER_MENU_SHOW_CHANNEL,
    async (
      event,
      request: BookmarkFolderMenuShowRequest,
    ): Promise<BookmarkFolderMenuShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: null, id: null }
      return showBookmarkFolderMenu(sourceWindow, request)
    },
  )

  ipcMain.handle(
    BOOKMARKS_BAR_CONTEXT_MENU_SHOW_CHANNEL,
    async (
      event,
      request: BookmarkBarContextMenuShowRequest,
    ): Promise<BookmarkBarContextMenuShowResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) {
        return { action: null, visibility: null }
      }

      const position = popupMenuPositionFromScreen(sourceWindow, request?.screenX, request?.screenY)
      return showBookmarkBarContextMenuAt(sourceWindow, position.x, position.y, request?.visibility)
    },
  )

  ipcMain.handle(
    BOOKMARKS_OVERFLOW_MENU_SHOW_CHANNEL,
    async (
      event,
      request: BookmarkOverflowMenuShowRequest,
    ): Promise<BookmarkOverflowMenuShowResponse> => {
      return showBookmarkOverflowMenu(event, request)
    },
  )

  ipcMain.handle(
    BOOKMARKS_OVERFLOW_MENU_HIDE_CHANNEL,
    (event): boolean => {
      return hideBookmarkOverflowMenu(event)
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

      const normalizedRequest: BookmarkPopoverShowRequest = {
        promptId: String(request?.promptId ?? ''),
        sourceTabId: Number.isInteger(request?.sourceTabId) && Number(request.sourceTabId) > 0
          ? Number(request.sourceTabId)
          : undefined,
        sourceCellId: request?.sourceCellId === null
          ? null
          : typeof request?.sourceCellId === 'string'
            ? request.sourceCellId.slice(0, 256)
            : undefined,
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
      }

      const nativeShellId = getNativeBrowserShellIdForWebContents(event.sender)
      if (
        process.env.RADIUS_SWIFT_BOOKMARK_POPOVER !== '0' &&
        nativeShellId &&
        nativeShellBridge.isBookmarkPopoverAvailable()
      ) {
        const result = await nativeShellBridge.showBookmarkPopover(
          nativeShellId,
          normalizedRequest,
        )
        if (result) return result
      }

      if (!bridge.isAvailable()) return DISMISSED_RESPONSE
      const sourceWindowHandle = sourceWindow.getNativeWindowHandle()

      try {
        const intent = await bridge.showBookmarkPopover(
          normalizedRequest.promptId,
          sourceWindowHandle,
          {
            anchorRect: normalizedRequest.anchorRect,
            title: normalizedRequest.title,
            name: normalizedRequest.name,
            folders: normalizedRequest.folders,
            currentFolderId: normalizedRequest.currentFolderId,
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
    (event, request: BookmarkPopoverHideRequest): boolean => {
      const promptId = String(request?.promptId ?? '')
      const nativeShellId = getNativeBrowserShellIdForWebContents(event.sender)
      if (nativeShellId && nativeShellBridge.hideBookmarkPopover(nativeShellId, promptId)) {
        return true
      }
      return bridge.isAvailable() && bridge.hideBookmarkPopover(promptId)
    },
  )
}

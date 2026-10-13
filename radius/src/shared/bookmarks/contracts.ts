// Renderer ↔ main IPC contract for the native bookmark add/edit popover.
//
// The renderer fires this when the user clicks the address-bar bookmark
// button. The main process pops a real macOS NSPopover anchored to the
// icon's rect; the user's edits flow back as a single intent payload
// which the renderer translates into `cv.bookmarks.{update,move,create,
// remove}` calls.

import type { BookmarkBarVisibilityPreference } from '@shared/settings/contracts'

export const BOOKMARKS_SHOW_POPOVER_CHANNEL = 'browser-shell:bookmarks:show-popover'
export const BOOKMARKS_HIDE_POPOVER_CHANNEL = 'browser-shell:bookmarks:hide-popover'
export const BOOKMARKS_CONTEXT_MENU_SHOW_CHANNEL = 'browser-shell:bookmarks:context-menu:show'
export const BOOKMARKS_BAR_CONTEXT_MENU_SHOW_CHANNEL = 'browser-shell:bookmarks:bar-context-menu:show'
export const BOOKMARKS_ADDRESS_DIALOG_SHOW_CHANNEL = 'browser-shell:bookmarks:address-dialog:show'
export const BOOKMARKS_NEW_FOLDER_DIALOG_SHOW_CHANNEL = 'browser-shell:bookmarks:new-folder-dialog:show'
export const BOOKMARKS_FOLDER_MENU_SHOW_CHANNEL = 'browser-shell:bookmarks:folder-menu:show'
export const BOOKMARKS_OVERFLOW_MENU_SHOW_CHANNEL = 'browser-shell:bookmarks:overflow-menu:show'
export const BOOKMARKS_OVERFLOW_MENU_HIDE_CHANNEL = 'browser-shell:bookmarks:overflow-menu:hide'

export type BookmarkPopoverFolderEntry = {
  /** Stable bookmark-node id from cv.bookmarks. */
  id: string
  /** Display title shown in the folder picker. */
  title: string
}

export interface BookmarkPopoverShowRequest {
  /**
   * Caller-supplied id used to pair show / hide calls. The renderer
   * generates one per popover open and discards it on resolve.
   */
  promptId: string
  /** Exact native-shell source identity; omitted by legacy DOM callers. */
  sourceTabId?: number
  sourceCellId?: string | null
  /**
   * Anchor rect in the embedder window's content-view-local coordinate
   * space, with origin top-left (DOM coords). The renderer computes this
   * from the bookmark icon's `getBoundingClientRect()` — no screen-space
   * conversion needed. The native side handles the y-flip when the
   * source NSView isn't flipped.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  /** Header text — "Bookmark added" or "Edit bookmark". */
  title: string
  /** Initial name field value (typically the page title). */
  name: string
  /** Folders the user can move the bookmark into. */
  folders: BookmarkPopoverFolderEntry[]
  /** Currently-selected folder id. */
  currentFolderId: string
}

export type BookmarkPopoverAction = 'done' | 'remove' | 'dismiss' | 'cancel'

export interface BookmarkPopoverShowResponse {
  /**
   * - 'done'    user pressed Done (or Enter): commit name + folder.
   * - 'remove'  user pressed Remove: delete the bookmark.
   * - 'dismiss' popover closed by outside click / focus loss: commit
   *             name + folder (matches Dia/Safari "auto-save" behavior).
   * - 'cancel'  user pressed Esc: discard edits, leave the bookmark as-is.
   */
  action: BookmarkPopoverAction
  /** Final name field value. Empty when action is 'remove' or 'cancel'. */
  name: string
  /**
   * Existing folder id, or null when newFolderName is set (the user
   * created a new folder via "New Folder...").
   */
  folderId: string | null
  /** Set when the user typed a new folder name in the inline editor. */
  newFolderName: string | null
}

export interface BookmarkPopoverHideRequest {
  promptId: string
}

export type BookmarkContextMenuAction =
  | 'rename'
  | 'edit-address'
  | 'move-to-other-bookmarks'
  | 'new-folder'
  | 'delete'
  | 'manage-bookmarks'

export interface BookmarkContextMenuShowRequest {
  screenX: number
  screenY: number
  kind?: 'bookmark' | 'folder'
}

export interface BookmarkContextMenuShowResponse {
  action: BookmarkContextMenuAction | null
}

export interface BookmarkBarContextMenuShowRequest {
  screenX: number
  screenY: number
  visibility: BookmarkBarVisibilityPreference
}

export interface BookmarkBarContextMenuShowResponse {
  action: 'new-folder' | 'manage-bookmarks' | null
  visibility: BookmarkBarVisibilityPreference | null
}

export interface BookmarkAddressDialogShowRequest {
  url: string
}

export type BookmarkAddressDialogShowResponse =
  | { action: 'save'; url: string }
  | { action: 'cancel' }

export type BookmarkNewFolderDialogShowResponse =
  | { action: 'create'; title: string }
  | { action: 'cancel' }

export type BookmarkFolderMenuItem = {
  id: string
  title: string
  url?: string
  faviconUrl?: string | null
  children?: BookmarkFolderMenuItem[]
}

export interface BookmarkFolderMenuShowRequest {
  anchorRect: { x: number; y: number; width: number; height: number }
  items: BookmarkFolderMenuItem[]
}

export interface BookmarkFolderMenuShowResponse {
  action: 'open' | 'manage-bookmarks' | null
  id: string | null
}

export interface BookmarkOverflowMenuItem {
  id: string
  title: string
  url: string
  faviconUrl?: string | null
}

export interface BookmarkOverflowMenuShowRequest {
  anchorRect: { x: number; y: number; width: number; height: number }
  items: BookmarkOverflowMenuItem[]
}

export type BookmarkOverflowMenuAction = 'open' | BookmarkContextMenuAction

export interface BookmarkOverflowMenuShowResponse {
  action: BookmarkOverflowMenuAction | null
  id: string | null
}

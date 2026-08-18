// macOS NSPopover bridge for the bookmark add/edit popover.
//
// The renderer asks the main process to surface a real NSPopover when
// the user clicks the address-bar bookmark button. The popover collects
// the final name + folder selection (or a request to remove); browser-
// shell's renderer applies those mutations to `cv.bookmarks` after the
// popover resolves.
//
// JavaScript surface (mirrors macos-permission-popover):
//
//   showBookmarkPopover(promptId, sourceWindowHandle, payload)
//     - promptId            unique per-prompt id (used by hide())
//     - sourceWindowHandle  Buffer from BrowserWindow.getNativeWindowHandle()
//     - payload             { anchorRect, title, name, folders, currentFolderId }
//   hideBookmarkPopover(promptId): boolean
//     - programmatic dismissal (e.g. tab navigation or new popover requested)
//
// The same native addon also exposes the bookmark-bar overflow dropdown as an
// AppKit overlay view. It is intentionally not an NSPopover: it inserts a
// transparent root view above Electron content views and draws the Radius-styled
// menu card + scrollable rows in AppKit.

import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

export type BookmarkPopoverFolder = {
  id: string
  title: string
}

export type BookmarkPopoverPayload = {
  /**
   * Anchor rect in the source view's local coordinate space (DOM coords:
   * origin top-left). The renderer computes this by taking the bookmark
   * icon's getBoundingClientRect and reporting it directly — the native
   * side handles the y-flip when the source view isn't flipped.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  /** Header text — "Bookmark added" for fresh bookmarks, "Edit bookmark" otherwise. */
  title: string
  /** Initial name field value (typically the page title). */
  name: string
  /** Flat list of folders the user can move the bookmark into. */
  folders: BookmarkPopoverFolder[]
  /** Currently-selected folder id (matched against folders[].id). */
  currentFolderId: string
}

export type BookmarkPopoverIntent = {
  /**
   * - 'done'    user pressed Done (or Enter): commit name + folder.
   * - 'remove'  user pressed Remove: delete the bookmark.
   * - 'dismiss' popover closed by outside click / focus loss: commit
   *             name + folder (Dia/Safari behavior).
   * - 'cancel'  user pressed Esc: discard pending edits.
   */
  action: 'done' | 'remove' | 'dismiss' | 'cancel'
  /** Final name field value. Empty string when action === 'remove' or 'cancel'. */
  name: string
  /** Existing folder id, or null when newFolderName is set. */
  folderId: string | null
  /** Set when the user picked "New Folder..." and typed a name. */
  newFolderName: string | null
}

export type NativeBookmarkOverflowItem = {
  id: string
  title: string
  url: string
  faviconUrl?: string | null
}

export type BookmarkOverflowPayload = {
  anchorRect: { x: number; y: number; width: number; height: number }
  items: NativeBookmarkOverflowItem[]
  appearance: 'light' | 'dark'
}

export type BookmarkOverflowIntent = {
  action: 'open' | 'rename' | 'edit-address' | 'delete' | 'dismiss' | 'show-failed'
  id: string | null
}

type NativeBookmarkPopoverModule = {
  showBookmarkPopover: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
  ) => boolean
  hideBookmarkPopover: (promptId: string) => boolean
  showBookmarkOverflowMenu?: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
  ) => boolean
  hideBookmarkOverflowMenu?: (promptId: string) => boolean
}

export type NativeBookmarkPopoverBridge = {
  isAvailable: () => boolean
  showBookmarkPopover: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: BookmarkPopoverPayload,
  ) => Promise<BookmarkPopoverIntent>
  hideBookmarkPopover: (promptId: string) => boolean
  isBookmarkOverflowAvailable: () => boolean
  showBookmarkOverflowMenu: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: BookmarkOverflowPayload,
  ) => Promise<BookmarkOverflowIntent>
  hideBookmarkOverflowMenu: (promptId: string) => boolean
}

let cachedBridgeModule: NativeBookmarkPopoverModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-bookmark-popover',
    'build',
    'Release',
    'bookmark_popover_bridge.node',
  )

  const packagedCandidate = app?.isPackaged
    ? join(process.resourcesPath, moduleRelativePath)
    : null

  const appPath =
    typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const devCandidate = join(appPath, moduleRelativePath)

  return [packagedCandidate, devCandidate].filter(
    (value): value is string => Boolean(value),
  )
}

function loadBridgeModule(): NativeBookmarkPopoverModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeBookmarkPopoverModule
      return cachedBridgeModule
    } catch (error) {
      console.error(
        '[browser-shell] failed to load bookmark popover bridge',
        error,
      )
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

const DISMISS_INTENT: BookmarkPopoverIntent = {
  action: 'dismiss',
  name: '',
  folderId: null,
  newFolderName: null,
}

const CANCEL_INTENT: BookmarkPopoverIntent = {
  action: 'cancel',
  name: '',
  folderId: null,
  newFolderName: null,
}

function parseIntent(json: string): BookmarkPopoverIntent {
  try {
    const parsed = JSON.parse(json) as Partial<BookmarkPopoverIntent>
    const action =
      parsed?.action === 'done' ||
      parsed?.action === 'remove' ||
      parsed?.action === 'dismiss' ||
      parsed?.action === 'cancel'
        ? parsed.action
        : 'dismiss'
    return {
      action,
      name: typeof parsed?.name === 'string' ? parsed.name : '',
      folderId: typeof parsed?.folderId === 'string' ? parsed.folderId : null,
      newFolderName:
        typeof parsed?.newFolderName === 'string' ? parsed.newFolderName : null,
    }
  } catch (error) {
    console.error('[browser-shell] bookmark popover intent parse failed', error)
    return DISMISS_INTENT
  }
}

const OVERFLOW_SHOW_FAILED_INTENT: BookmarkOverflowIntent = {
  action: 'show-failed',
  id: null,
}

const OVERFLOW_DISMISS_INTENT: BookmarkOverflowIntent = {
  action: 'dismiss',
  id: null,
}

function parseOverflowIntent(json: string): BookmarkOverflowIntent {
  try {
    const parsed = JSON.parse(json) as Partial<BookmarkOverflowIntent>
    const action =
      parsed?.action === 'open' ||
      parsed?.action === 'rename' ||
      parsed?.action === 'edit-address' ||
      parsed?.action === 'delete' ||
      parsed?.action === 'dismiss' ||
      parsed?.action === 'show-failed'
        ? parsed.action
        : 'dismiss'
    return {
      action,
      id: typeof parsed?.id === 'string' ? parsed.id : null,
    }
  } catch (error) {
    console.error('[browser-shell] bookmark overflow intent parse failed', error)
    return OVERFLOW_DISMISS_INTENT
  }
}

export function getNativeBookmarkPopoverBridge(): NativeBookmarkPopoverBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    showBookmarkPopover: async (promptId, sourceWindowHandle, payload) => {
      if (!moduleRef) return DISMISS_INTENT
      return await new Promise<BookmarkPopoverIntent>((resolve) => {
        let resolved = false
        const settle = (value: BookmarkPopoverIntent) => {
          if (resolved) return
          resolved = true
          resolve(value)
        }
        const ok = moduleRef.showBookmarkPopover(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (resultJson: string) => {
            settle(parseIntent(resultJson))
          },
        )
        if (!ok) settle(CANCEL_INTENT)
      })
    },
    hideBookmarkPopover: (promptId) =>
      Boolean(moduleRef?.hideBookmarkPopover(promptId)),
    isBookmarkOverflowAvailable: () =>
      typeof moduleRef?.showBookmarkOverflowMenu === 'function' &&
      typeof moduleRef?.hideBookmarkOverflowMenu === 'function',
    showBookmarkOverflowMenu: async (promptId, sourceWindowHandle, payload) => {
      if (
        typeof moduleRef?.showBookmarkOverflowMenu !== 'function' ||
        typeof moduleRef?.hideBookmarkOverflowMenu !== 'function'
      ) {
        return OVERFLOW_SHOW_FAILED_INTENT
      }
      return await new Promise<BookmarkOverflowIntent>((resolve) => {
        let resolved = false
        const settle = (value: BookmarkOverflowIntent) => {
          if (resolved) return
          resolved = true
          resolve(value)
        }
        const ok = moduleRef.showBookmarkOverflowMenu(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (resultJson: string) => {
            settle(parseOverflowIntent(resultJson))
          },
        )
        if (!ok) settle(OVERFLOW_SHOW_FAILED_INTENT)
      })
    },
    hideBookmarkOverflowMenu: (promptId) =>
      Boolean(moduleRef?.hideBookmarkOverflowMenu?.(promptId)),
  }
}

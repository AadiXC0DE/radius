// macOS NSPopover bridge for the tab-search popover.
//
// The renderer asks the main process to surface a real NSPopover when
// the user clicks the chevron pinned to the right of the tabs bar.
// The normal popover hosts a search field, open tabs, recently closed
// entries, and browser footer actions; the resolved intent flows back
// to the renderer, which dispatches the matching tab action.
//
// JavaScript surface (mirrors macos-bookmark-popover):
//
//   showTabSearchPopover(promptId, sourceWindowHandle, payload)
//     - promptId            unique per-prompt id (used by hide())
//     - sourceWindowHandle  Buffer from BrowserWindow.getNativeWindowHandle()
//     - payload             { anchorRect, coordinateSpace?, tabs }
//   hideTabSearchPopover(promptId): boolean
//     - programmatic dismissal (e.g. window blur / explicit cancel)

import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'

export type TabSearchPopoverEntry = {
  tabId: number
  title: string
  url: string
  faviconDataUri?: string | null
  active?: boolean
}

export type TabSearchRecentlyClosedEntryType = 'tab' | 'tabGroup' | 'window'

export type TabSearchRecentlyClosedEntry = {
  id: string
  type: TabSearchRecentlyClosedEntryType
  title: string
  url?: string
  faviconDataUri?: string | null
  tabCount?: number
}

/**
 * `below` (default) → popover hangs down from the anchor, right edge
 * aligned. `left` → popover sits to the left of the anchor, vertically
 * top-aligned. The native side reads this from the JSON payload and
 * positions the menu accordingly.
 */
export type TabSearchPopoverPlacement = 'below' | 'left'

export type TabSearchPopoverPayload = {
  /**
   * Anchor rect in the source view's local coordinate space (DOM
   * coords: origin top-left). The renderer reports the chevron's
   * `getBoundingClientRect()` directly — the native side handles the
   * y-flip when the source view isn't flipped.
   *
   * When `coordinateSpace` is `screen`, this rect is in Electron screen
   * coordinates. The tab hover-card split button uses that path because
   * the button itself lives in a separate native panel.
   */
  anchorRect: { x: number; y: number; width: number; height: number }
  coordinateSpace?: 'view' | 'screen'
  tabs: TabSearchPopoverEntry[]
  recentlyClosedEntries?: TabSearchRecentlyClosedEntry[]
  placement?: TabSearchPopoverPlacement
  menuKind?: 'tab-search' | 'split-with-tab'
  sectionTitle?: string
  includeNewTabItem?: boolean
  commands?: Array<{
    action: string
    label: string
    enabled?: boolean
    separatorBefore?: boolean
  }>
  appearance?: 'light' | 'dark'
}

export type TabSearchPopoverIntent = {
  /**
   * - 'select'   user picked a tab (Enter or click): tabId is set.
   * - 'cancel'   user pressed Esc: tabId is null.
   * - 'dismiss'  popover closed by outside click / focus loss.
   * - 'new-tab'  user picked the split menu's New Tab row.
   * - 'restore-recently-closed' user picked a recently closed row.
   * - 'open-history' / 'open-bookmarks' user picked a footer row.
   */
  action:
    | 'select'
    | 'cancel'
    | 'dismiss'
    | 'new-tab'
    | 'move-tab-left'
    | 'move-tab-right'
    | 'add-left-split'
    | 'add-right-split'
    | 'separate-tab-from-split'
    | 'restore-recently-closed'
    | 'open-history'
    | 'open-bookmarks'
  tabId: number | null
  recentlyClosedEntryId?: string | null
  recentlyClosedEntryType?: TabSearchRecentlyClosedEntryType | null
}

type NativeTabSearchPopoverModule = {
  showTabSearchPopover: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payloadJson: string,
    onResolve: (resultJson: string) => void,
    onPreview?: (resultJson: string) => void,
  ) => boolean
  hideTabSearchPopover: (promptId: string) => boolean
}

export type NativeTabSearchPopoverBridge = {
  isAvailable: () => boolean
  showTabSearchPopover: (
    promptId: string,
    sourceWindowHandle: Buffer,
    payload: TabSearchPopoverPayload,
    onPreview?: (tabId: number | null) => void,
  ) => Promise<TabSearchPopoverIntent>
  hideTabSearchPopover: (promptId: string) => boolean
}

let cachedBridgeModule: NativeTabSearchPopoverModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join(
    'native',
    'macos-tab-search-popover',
    'build',
    'Release',
    'tab_search_popover_bridge.node',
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

function loadBridgeModule(): NativeTabSearchPopoverModule | null {
  if (process.platform !== 'darwin') return null
  if (cachedBridgeModule !== undefined) return cachedBridgeModule

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) continue
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeTabSearchPopoverModule
      return cachedBridgeModule
    } catch (error) {
      console.error(
        '[browser-shell] failed to load tab-search popover bridge',
        error,
      )
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

const DISMISS_INTENT: TabSearchPopoverIntent = {
  action: 'dismiss',
  tabId: null,
}

const CANCEL_INTENT: TabSearchPopoverIntent = {
  action: 'cancel',
  tabId: null,
}

function parseIntent(json: string): TabSearchPopoverIntent {
  try {
    const parsed = JSON.parse(json) as Partial<TabSearchPopoverIntent>
    const action =
      parsed?.action === 'select' ||
      parsed?.action === 'cancel' ||
      parsed?.action === 'dismiss' ||
      parsed?.action === 'new-tab' ||
      parsed?.action === 'move-tab-left' ||
      parsed?.action === 'move-tab-right' ||
      parsed?.action === 'add-left-split' ||
      parsed?.action === 'add-right-split' ||
      parsed?.action === 'separate-tab-from-split' ||
      parsed?.action === 'restore-recently-closed' ||
      parsed?.action === 'open-history' ||
      parsed?.action === 'open-bookmarks'
        ? parsed.action
        : 'dismiss'
    const rawTabId = parsed?.tabId
    const tabId =
      typeof rawTabId === 'number' && Number.isFinite(rawTabId)
        ? rawTabId
        : null
    const recentlyClosedEntryType =
      parsed?.recentlyClosedEntryType === 'tab' ||
      parsed?.recentlyClosedEntryType === 'tabGroup' ||
      parsed?.recentlyClosedEntryType === 'window'
        ? parsed.recentlyClosedEntryType
        : null
    const recentlyClosedEntryId =
      typeof parsed?.recentlyClosedEntryId === 'string' &&
      parsed.recentlyClosedEntryId.length > 0
        ? parsed.recentlyClosedEntryId
        : null
    return {
      action,
      tabId,
      ...(recentlyClosedEntryId ? { recentlyClosedEntryId } : {}),
      ...(recentlyClosedEntryType ? { recentlyClosedEntryType } : {}),
    }
  } catch (error) {
    console.error(
      '[browser-shell] tab-search popover intent parse failed',
      error,
    )
    return DISMISS_INTENT
  }
}

export function getNativeTabSearchPopoverBridge(): NativeTabSearchPopoverBridge {
  const moduleRef = loadBridgeModule()
  return {
    isAvailable: () => Boolean(moduleRef),
    showTabSearchPopover: async (promptId, sourceWindowHandle, payload, onPreview) => {
      if (!moduleRef) return DISMISS_INTENT
      return await new Promise<TabSearchPopoverIntent>((resolve) => {
        let resolved = false
        const settle = (value: TabSearchPopoverIntent) => {
          if (resolved) return
          resolved = true
          resolve(value)
        }
        const previewHandler = onPreview
          ? (resultJson: string) => {
              try {
                const parsed = JSON.parse(resultJson) as { tabId?: unknown }
                const raw = parsed?.tabId
                const tabId =
                  typeof raw === 'number' && Number.isFinite(raw) ? raw : null
                onPreview(tabId)
              } catch {
                // Best-effort — preview is purely visual feedback;
                // a malformed payload should not break the menu.
              }
            }
          : undefined
        const ok = moduleRef.showTabSearchPopover(
          promptId,
          sourceWindowHandle,
          JSON.stringify(payload),
          (resultJson: string) => {
            settle(parseIntent(resultJson))
          },
          previewHandler,
        )
        if (!ok) settle(CANCEL_INTENT)
      })
    },
    hideTabSearchPopover: (promptId) =>
      Boolean(moduleRef?.hideTabSearchPopover(promptId)),
  }
}

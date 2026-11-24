import type { BrowserShellRecentlyClosedEntryType } from './recently-closed'

export const TAB_CONTEXT_MENU_SHOW_CHANNEL = 'browser-shell:tab-context-menu:show'

export const TAB_CONTEXT_MENU_ACTIONS = [
  'new-tab',
  'new-group',
  'enter-focus-mode',
  'new-tab-to-right',
  'open-as-split',
  'reload-tab',
  'duplicate-tab',
  'rename-tab',
  'bookmark-tab',
  'bookmark-tab-in-folder',
  'mute-tab',
  'unmute-tab',
  'stop-media-capture',
  'move-tab-left',
  'move-tab-right',
  'add-left-split',
  'add-right-split',
  'separate-tab-from-split',
  'unsplit-tabs',
  'pin-tab',
  'unpin-tab',
  'close-tab',
  'close-other-tabs',
  'close-tabs-to-right',
  'copy-tab-url',
  'move-tab-to-new-window',
  'move-tab-to-space',
  'move-group-to-space',
  'reopen-closed-tab',
  'add-tab-to-group',
  'new-tab-in-group',
  'copy-group-links',
  'new-group-with-tab',
  'open-in-finder',
  'pin-group',
  'unpin-group',
  'rename-group',
  'save-group',
  'remove-saved-group',
  'mute-group',
  'unmute-group',
  'move-group-left',
  'move-group-right',
  'toggle-group-collapsed',
  'ungroup-tab',
  'ungroup-group',
  'close-group',
  'delete-group',
  'create-worktree',
  'delete-worktree',
  'open-project-settings',
  'toggle-section-collapsed',
  'close-project-section',
] as const

export type TabContextMenuAction = (typeof TAB_CONTEXT_MENU_ACTIONS)[number]

export type TabContextMenuGroupOption = {
  id: string
  name?: string
  color?: string
}

export type TabContextMenuBookmarkFolderOption = {
  id: string
  name?: string
}

export type TabContextMenuShowRequest = {
  context?: 'sidebar-background'
  tabId?: number
  tabPinned?: boolean
  tabMuted?: boolean
  tabMediaCapture?: boolean
  tabBookmarkable?: boolean
  tabBookmarked?: boolean
  /** Whether a tab can receive a custom chrome title override. */
  canRenameTab?: boolean
  canPinTab?: boolean
  canMoveTabLeft?: boolean
  canMoveTabRight?: boolean
  canSeparateTabFromSplit?: boolean
  canReopenClosedEntry?: boolean
  recentlyClosedEntryType?: BrowserShellRecentlyClosedEntryType
  canCloseTabsOutsideGroup?: boolean
  canCloseTabsToRightOfGroup?: boolean
  groupId?: string
  groupCollapsed?: boolean
  groupPinned?: boolean
  groupMuted?: boolean
  groupMediaCapture?: boolean
  groupTabIds?: number[]
  savedGroupId?: string
  canSaveGroup?: boolean
  canMoveGroupLeft?: boolean
  canMoveGroupRight?: boolean
  currentSpaceId?: string
  spaces?: { id: string; name: string }[]
  groups?: TabContextMenuGroupOption[]
  bookmarkFolders?: TabContextMenuBookmarkFolderOption[]
  canDeleteGroup?: boolean
  canOpenInFinder?: boolean
  canPinGroup?: boolean
  canRenameGroup?: boolean
  canCreateWorktree?: boolean
  canDeleteWorktree?: boolean
  canUngroupTab?: boolean
  sectionId?: string
  sectionCollapsed?: boolean
  sectionTitle?: string | null
  canCloseProjectSection?: boolean
  finderTargetPath?: string | null
  screenX: number
  screenY: number
  /** Selects direct AppKit anchoring for native-sidebar tab/group/project requests. */
  presentationTarget?: 'native-shell-tab' | 'native-shell-group' | 'native-shell-section'
  /** Context-click point in the native shell root view's coordinate space. */
  nativeAnchorPoint?: { x: number; y: number }
}

export type TabContextMenuShowResponse = {
  action: TabContextMenuAction | null
  handledInMain?: boolean
  handledInNative?: boolean
  targetSpaceId?: string
  targetGroupId?: string
  targetSavedGroupId?: string
  targetBookmarkFolderId?: string
}

export type TabContextMenuActionItem = {
  kind: 'action'
  identifier: string
  label: string
  enabled: boolean
  action: TabContextMenuAction
  accelerator?: string
  symbolName?: string
  color?: string
  targetSpaceId?: string
  targetGroupId?: string
  targetSavedGroupId?: string
  targetBookmarkFolderId?: string
}

export type TabContextMenuSubmenuItem = {
  kind: 'submenu'
  identifier: string
  label: string
  enabled: boolean
  symbolName?: string
  items: TabContextMenuActionItem[]
}

export type TabContextMenuItem =
  | { kind: 'separator' }
  | TabContextMenuActionItem
  | TabContextMenuSubmenuItem

export type TabContextMenuModel = {
  items: TabContextMenuItem[]
}

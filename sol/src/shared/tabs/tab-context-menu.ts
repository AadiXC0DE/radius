import type { BrowserShellRecentlyClosedEntryType } from './recently-closed'

export const TAB_CONTEXT_MENU_SHOW_CHANNEL = 'browser-shell:tab-context-menu:show'

export type TabContextMenuAction =
  | 'new-tab'
  | 'new-tab-to-right'
  | 'reload-tab'
  | 'duplicate-tab'
  | 'rename-tab'
  | 'bookmark-tab'
  | 'mute-tab'
  | 'unmute-tab'
  | 'stop-media-capture'
  | 'move-tab-left'
  | 'move-tab-right'
  | 'add-left-split'
  | 'add-right-split'
  | 'separate-tab-from-split'
  | 'pin-tab'
  | 'unpin-tab'
  | 'close-tab'
  | 'close-other-tabs'
  | 'close-tabs-to-right'
  | 'copy-tab-url'
  | 'reopen-closed-tab'
  | 'add-tab-to-group'
  | 'new-tab-in-group'
  | 'new-group-with-tab'
  | 'open-in-finder'
  | 'pin-group'
  | 'unpin-group'
  | 'rename-group'
  | 'save-group'
  | 'remove-saved-group'
  | 'mute-group'
  | 'unmute-group'
  | 'move-group-left'
  | 'move-group-right'
  | 'toggle-group-collapsed'
  | 'ungroup-tab'
  | 'ungroup-group'
  | 'close-group'
  | 'delete-group'
  | 'create-worktree'
  | 'delete-worktree'
  | 'toggle-section-collapsed'
  | 'close-project-section'

export type TabContextMenuGroupOption = {
  id: string
  name?: string
}

export type TabContextMenuShowRequest = {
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
  groups?: TabContextMenuGroupOption[]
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
}

export type TabContextMenuShowResponse = {
  action: TabContextMenuAction | null
  handledInMain?: boolean
  targetGroupId?: string
  targetSavedGroupId?: string
}

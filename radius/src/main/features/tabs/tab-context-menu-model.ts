import type {
  TabContextMenuAction,
  TabContextMenuActionItem,
  TabContextMenuItem,
  TabContextMenuModel,
  TabContextMenuShowRequest,
  TabContextMenuShowResponse,
} from '@shared/tabs/tab-context-menu'
import { getDefaultShortcutAccelerator } from '@shared/shortcuts/contracts'

const TAB_ACTION_SYMBOLS: Partial<Record<TabContextMenuAction, string>> = {
  'pin-tab': 'pin',
  'unpin-tab': 'pin.slash',
  'open-as-split': 'rectangle.split.2x1',
  'unsplit-tabs': 'rectangle.split.2x1.slash',
  'new-group-with-tab': 'folder.badge.plus',
  'bookmark-tab': 'bookmark',
  'copy-tab-url': 'link',
  'rename-tab': 'pencil',
  'mute-tab': 'speaker.slash',
  'unmute-tab': 'speaker.wave.2',
  'close-tab': 'xmark',
}

function actionItem(
  action: TabContextMenuAction,
  label: string,
  options: Partial<Omit<TabContextMenuActionItem, 'kind' | 'identifier' | 'label' | 'action'>> = {},
): TabContextMenuActionItem {
  return {
    kind: 'action',
    identifier: `radius.context-menu.action.${action}`,
    label,
    enabled: true,
    action,
    ...(TAB_ACTION_SYMBOLS[action] ? { symbolName: TAB_ACTION_SYMBOLS[action] } : {}),
    ...options,
  }
}

function pushSeparatorIfNeeded(items: TabContextMenuItem[]): void {
  if (items.length === 0 || items.at(-1)?.kind === 'separator') return
  items.push({ kind: 'separator' })
}

export function tabContextMenuResponseForItem(
  item: TabContextMenuActionItem,
): TabContextMenuShowResponse {
  return {
    action: item.action,
    ...(item.targetSpaceId ? { targetSpaceId: item.targetSpaceId } : {}),
    ...(item.targetGroupId ? { targetGroupId: item.targetGroupId } : {}),
    ...(item.targetSavedGroupId ? { targetSavedGroupId: item.targetSavedGroupId } : {}),
    ...(item.targetBookmarkFolderId
      ? { targetBookmarkFolderId: item.targetBookmarkFolderId }
      : {}),
  }
}

export function buildTabContextMenuModel(
  request: TabContextMenuShowRequest,
): TabContextMenuModel {
  const items: TabContextMenuItem[] = []
  const availableGroups = (request.groups ?? []).filter((group) => {
    return group.id && group.id !== request.groupId
  })

  const moveToSpace = (action: 'move-tab-to-space' | 'move-group-to-space'): TabContextMenuItem => {
    const spaces = (request.spaces ?? []).filter(space => space.id && space.id !== request.currentSpaceId)
    return {
      kind: 'submenu',
      identifier: 'radius.context-menu.submenu.move-to-space',
      label: 'Move to Space',
      symbolName: 'square.grid.2x2',
      enabled: spaces.length > 0 && (action === 'move-tab-to-space' || Boolean(request.groupTabIds?.length)),
      items: spaces.map(space => ({
        ...actionItem(action, space.name, { targetSpaceId: space.id }),
        identifier: `radius.context-menu.space.${space.id}`,
      })),
    }
  }

  if (request.sectionId) {
    items.push(actionItem('create-worktree', 'New Worktree', {
      enabled: request.canCreateWorktree !== false,
    }))
    items.push(actionItem('open-project-settings', 'Settings'))
    // Project sections no longer collapse: the native sidebar has no section
    // header row. Each project folder row still collapses its own group.
    pushSeparatorIfNeeded(items)
    items.push(actionItem('close-project-section', 'Close Project', {
      enabled: request.canCloseProjectSection !== false,
    }))
  } else if (request.context === 'sidebar-background') {
    items.push(actionItem('new-tab', 'New tab', { accelerator: 'CommandOrControl+T' }))
    items.push(actionItem('reopen-closed-tab', 'Reopen closed tab', {
      accelerator: 'CommandOrControl+Shift+T',
      enabled: request.canReopenClosedEntry === true,
    }))
    items.push(actionItem('new-group', 'New group'))
    pushSeparatorIfNeeded(items)
    items.push(actionItem('enter-focus-mode', 'Enter focus mode', {
      accelerator: 'CommandOrControl+S',
    }))
  } else if (request.tabId !== undefined) {
    items.push(actionItem(
      request.tabPinned ? 'unpin-tab' : 'pin-tab',
      request.tabPinned ? 'Unpin' : 'Pin',
      { enabled: request.canPinTab !== false },
    ))
    pushSeparatorIfNeeded(items)
    items.push(actionItem('open-as-split', 'Open as Split'))
    if (request.canSeparateTabFromSplit === true && !request.tabPinned) {
      items.push(actionItem('unsplit-tabs', 'Unsplit Tabs'))
    }
    pushSeparatorIfNeeded(items)
    items.push(actionItem('new-group-with-tab', 'New Group with Tab'))
    if (availableGroups.length > 0) {
      items.push({
        kind: 'submenu',
        identifier: 'radius.context-menu.submenu.move-to-group',
        symbolName: 'folder',
        label: 'Move to Group',
        enabled: true,
        items: availableGroups.map((group) => ({
          ...actionItem('add-tab-to-group', group.name?.trim() || 'Untitled Group', {
            color: group.color,
            targetGroupId: group.id,
          }),
          identifier: `radius.context-menu.group.${group.id}`,
        })),
      })
    }
    items.push(moveToSpace('move-tab-to-space'))
    items.push({
      kind: 'submenu',
      identifier: 'radius.context-menu.submenu.move-to-window',
      symbolName: 'macwindow',
      label: 'Move to Window',
      enabled: true,
      items: [actionItem('move-tab-to-new-window', 'New Window')],
    })
    pushSeparatorIfNeeded(items)
    items.push(actionItem('bookmark-tab', 'Add to Bookmarks...', {
      accelerator: getDefaultShortcutAccelerator('bookmark.toggle') ?? undefined,
      enabled: request.tabBookmarkable === true,
    }))
    const bookmarkFolders = request.bookmarkFolders ?? []
    items.push({
      kind: 'submenu',
      identifier: 'radius.context-menu.submenu.bookmark-folder',
      label: 'Add Bookmark to Folder',
      enabled: request.tabBookmarkable === true && bookmarkFolders.length > 0,
      items: bookmarkFolders.map((folder) => ({
        ...actionItem(
          'bookmark-tab-in-folder',
          folder.name?.trim() || 'Untitled Folder',
          { targetBookmarkFolderId: folder.id },
        ),
        identifier: `radius.context-menu.bookmark-folder.${folder.id}`,
      })),
    })
    pushSeparatorIfNeeded(items)
    items.push(actionItem('copy-tab-url', 'Copy Link', {
      accelerator: 'CommandOrControl+Shift+C',
    }))
    pushSeparatorIfNeeded(items)
    items.push(actionItem('rename-tab', 'Rename...', {
      enabled: request.canRenameTab !== false,
    }))
    items.push(actionItem(
      request.tabMuted ? 'unmute-tab' : 'mute-tab',
      request.tabMuted ? 'Unmute' : 'Mute',
    ))
  }

  if (request.groupId && request.tabId === undefined) {
    items.push(actionItem('new-tab-in-group', 'New Tab in Group', {
      accelerator: 'CommandOrControl+N',
    }))
    items.push(actionItem('copy-group-links', 'Copy All Links', {
      enabled: Boolean(request.groupTabIds?.length),
    }))
    pushSeparatorIfNeeded(items)
    if (request.canRenameGroup) {
      items.push(actionItem('rename-group', 'Rename Group'))
    }
    if (request.canPinGroup) {
      items.push(actionItem(
        request.groupPinned ? 'unpin-group' : 'pin-group',
        request.groupPinned ? 'Unpin Group' : 'Pin Group',
      ))
    }
    items.push(moveToSpace('move-group-to-space'))
    if (request.groupTabIds?.length) {
      items.push(actionItem('ungroup-group', 'Ungroup'))
    }
    if (request.canOpenInFinder || request.canCreateWorktree || request.canDeleteWorktree) {
      pushSeparatorIfNeeded(items)
    }
    if (request.canOpenInFinder) {
      items.push(actionItem('open-in-finder', 'Open in Finder'))
    }
    if (request.canCreateWorktree) {
      items.push(actionItem('create-worktree', 'Create Worktree'))
    }
    if (request.canDeleteWorktree) {
      items.push(actionItem('delete-worktree', 'Delete Worktree...'))
    }
    if (request.groupMediaCapture === true) {
      pushSeparatorIfNeeded(items)
      items.push(actionItem('stop-media-capture', 'Stop Sharing'))
    }
    if (request.canDeleteGroup) {
      pushSeparatorIfNeeded(items)
      items.push(actionItem('close-group', 'Close Group'))
    }
  }

  if (request.tabId !== undefined) {
    pushSeparatorIfNeeded(items)
    items.push(actionItem('close-tab', 'Close', { accelerator: 'CommandOrControl+W' }))
    items.push(actionItem('close-other-tabs', 'Close Other Tabs'))
    items.push(actionItem('close-tabs-to-right', 'Close Tabs Below'))
  }

  while (items.at(-1)?.kind === 'separator') items.pop()
  return { items }
}

import type { TabContextMenuShowRequest } from '@shared/tabs/tab-context-menu'

import {
  resolveFinderTargetForGroup,
  resolveFinderTargetForTab,
  type TabFinderTargetState,
} from './tab-finder-target'
import { logSidebarDragDebug } from './sidebar-drag-debug-log'
import type { TabGroup } from '../groups/tab-groups'

type FinderTargetTabLike = {
  tabId: number
  url: string
  pinned?: boolean
  muted?: boolean
  mediaCapture?: {
    capturingAudio?: boolean
    capturingVideo?: boolean
    capturingTab?: boolean
    capturingWindow?: boolean
    capturingDisplay?: boolean
    beingCaptured?: boolean
    beingMirrored?: boolean
  }
}

type ScreenPoint = {
  screenX: number
  screenY: number
}

function hasMediaCapture(tab: FinderTargetTabLike | null): boolean {
  const media = tab?.mediaCapture
  return Boolean(
    media?.capturingAudio ||
      media?.capturingVideo ||
      media?.capturingTab ||
      media?.capturingWindow ||
      media?.capturingDisplay ||
      media?.beingCaptured ||
      media?.beingMirrored,
  )
}

function canRenameTab(tab: FinderTargetTabLike | null, pinned: boolean): boolean {
  return Boolean(tab && !pinned)
}

function canCreateWorktreeFromGroup(group: TabGroup | null): boolean {
  return group?.kind === 'project-chat' && typeof group.projectId === 'string' && group.projectId.length > 0
}

/**
 * Whether the group projects a Sol-managed worktree workspace, in which case the
 * menu offers an explicit "Delete Worktree" action (with renderer-side confirm).
 */
function canDeleteWorktreeFromGroup(group: TabGroup | null): boolean {
  return canCreateWorktreeFromGroup(group) && group?.workspaceKind === 'worktree'
}

/**
 * Build the show-request payload for a single-tab context menu invocation.
 *
 * Centralises the `can*` flag derivation so the renderer call sites (the
 * horizontal tabs bar and the sidebar row actions) share one source of truth
 * for which menu items the main process is allowed to render.
 */
export function buildTabContextMenuShowRequest({
  tabId,
  tab,
  group,
  finderTargetState,
  screenX,
  screenY,
}: {
  tabId: number
  tab: FinderTargetTabLike | null
  group: TabGroup | null
  finderTargetState: TabFinderTargetState
} & ScreenPoint): TabContextMenuShowRequest {
  const finderTargetPath = resolveFinderTargetForTab(tab, finderTargetState)
  const groupIsEditable = Boolean(group && !group.managed)
  const tabIsPinnedByGroup = group?.pinned === true
  const tabPinned = tab?.pinned === true || tabIsPinnedByGroup
  const request: TabContextMenuShowRequest = {
    tabId,
    tabPinned,
    tabMuted: tab?.muted === true,
    tabMediaCapture: hasMediaCapture(tab),
    tabBookmarkable: true,
    canRenameTab: canRenameTab(tab, tabPinned),
    canPinTab: !tabIsPinnedByGroup || groupIsEditable,
    groupId: group?.id,
    groupCollapsed: group?.collapsed,
    groupPinned: group?.pinned,
    groupTabIds: group?.tabIds,
    groupMuted: false,
    groupMediaCapture: group ? hasMediaCapture(tab) : false,
    canDeleteGroup: groupIsEditable,
    canOpenInFinder: Boolean(finderTargetPath),
    canPinGroup: groupIsEditable,
    canRenameGroup: groupIsEditable,
    canCreateWorktree: canCreateWorktreeFromGroup(group),
    canDeleteWorktree: canDeleteWorktreeFromGroup(group),
    canUngroupTab: groupIsEditable,
    finderTargetPath,
    screenX,
    screenY,
  }
  logSidebarDragDebug('context-menu:build-tab-request', {
    canPinTab: request.canPinTab ?? null,
    groupId: group?.id ?? null,
    groupManaged: group?.managed ?? false,
    groupPinned: group?.pinned ?? false,
    tabId,
    tabOwnPinned: tab?.pinned === true,
    tabPinned: request.tabPinned ?? false,
  })
  return request
}

/**
 * Build the show-request payload for a group-header context menu invocation.
 *
 * Group menus never offer "Ungroup Tab", and `groupIsEditable` is determined
 * by the group's `managed` flag alone (no parent tab to inspect).
 */
export function buildGroupContextMenuShowRequest({
  group,
  finderTargetState,
  screenX,
  screenY,
}: {
  group: TabGroup
  finderTargetState: TabFinderTargetState
} & ScreenPoint): TabContextMenuShowRequest {
  const finderTargetPath = resolveFinderTargetForGroup(group, finderTargetState)
  const groupIsEditable = !group.managed
  return {
    groupId: group.id,
    groupCollapsed: group.collapsed,
    groupPinned: group.pinned,
    groupTabIds: group.tabIds,
    groupMuted: false,
    groupMediaCapture: false,
    canDeleteGroup: groupIsEditable,
    canOpenInFinder: Boolean(finderTargetPath),
    canPinGroup: groupIsEditable,
    canRenameGroup: groupIsEditable,
    canCreateWorktree: canCreateWorktreeFromGroup(group),
    canDeleteWorktree: canDeleteWorktreeFromGroup(group),
    canUngroupTab: false,
    finderTargetPath,
    screenX,
    screenY,
  }
}

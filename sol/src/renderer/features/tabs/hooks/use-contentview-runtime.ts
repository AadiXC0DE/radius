import * as React from 'react'
import { flushSync, unstable_batchedUpdates } from 'react-dom'
import { agentTabsOwnershipStore } from '@renderer/features/tabs/agent-tabs/agent-tabs-ownership-store'
import {
  closeDevToolsForWebContents,
  openDevToolsForPreference,
} from '@renderer/features/contentview/lib/devtools-mode'
import { isValidAddressBarUrl, normalizeAddressBarInput } from '@renderer/features/navigation/lib/url'
import {
  buildSolCoreTerminalPopoutPageUrl,
  isNewtabUrl,
  isPrintPreviewUrl,
  metadataWithSolCoreSurfaceInstanceForInternalPageUrl,
  parseTerminalPopoutPageUrl,
  resolveInternalPageAlias,
  toUserFacingInternalPageUrl,
} from '@shared/internal-pages/urls'
import {
  parseSolCoreExtensionSurfaceUrl,
} from '@shared/sol-core-surfaces'
import { isChatPageUrl } from '@shared/chat/chat-url'
import {
  captureActiveTabThumbnail,
  pruneTabThumbnails,
} from '@renderer/features/tabs/lib/tab-thumbnails'
import { adoptPendingTearOutTab } from '@renderer/features/tabs/lib/tab-tearout-handoff'
import {
  createNewtabCommandHandlers,
  type NewtabCommandHandlerState,
} from '@renderer/features/tabs/internal-pages/newtab-command-handlers'
import {
  setTerminalTabCommandRunning,
  TERMINAL_INTERRUPT_COMMAND_EVENT,
} from '@renderer/features/terminal/terminal-tab-command-store'
import { setTerminalTabDisplayState } from '@renderer/features/terminal/terminal-tab-display-store'
import { pruneProjectGitDiffTabStats } from '@renderer/features/tabs/state/project-git-diff-tab-stats-store'
import {
  postAuthCompletedToNewtabPage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge'
import {
  dispatchNewtabAttachFiles,
  dispatchNewtabAttachProject,
  dispatchNewtabReady,
  dispatchNewtabRemoveProject,
  dispatchNewtabSelectRecentProject,
  dispatchNewtabStartChat,
} from '@renderer/features/tabs/internal-pages/newtab-events'
import {
  ensureTabPreviewSource,
  getCachedTabPreviewSource,
  hasRealTabPreviewSource,
  pruneTabPreviewSources,
} from '@renderer/features/tabs/lib/web-contents-preview'
import { useTabManagerSnapshot } from './use-tab-manager-snapshot'
import { useDevToolsModePreference } from './use-devtools-mode-preference'
import {
  SOL_CONTENT_WEB_PREFERENCES,
  TabManager,
  type TabManagerSnapshot,
  type WebContentsHandle,
  type WebContentsObservedState,
} from '@renderer/features/tabs/lib/tab-manager'
import { syncNativeHighlightedTab } from '@renderer/features/tabs/lib/native-tab-highlight'
import {
  createActiveContentViewRegistry,
  type ActiveContentViewRegistry,
} from '@renderer/features/tabs/state/active-contentview-registry'
import {
  EMPTY_TAB_SLOTS,
  cloneTabSlotsState,
  detachTabsPreservingSplitSlots,
  tabSlotsStateEqual,
  expandTabIdsToContainingSplitSlots,
  flattenLeaves,
  focusedLeaf as getFocusedLeaf,
  findLeaf,
  findSlotContainingTab,
  findSlotContainingCell,
  moveSlotContainingTab,
  removeTabFromSlots,
  setActiveCell,
  setActiveTab as setActiveTabSlot,
  splitFocusedCellPlacingFocusedTab,
  splitTabWithAnchorTab,
  tabSlotViews,
  tabSlotsFromTabIds,
  tabToActivateAfterClosingTabSlot,
  visibleTabIds,
  type SplitDirection,
  type TabSlotsState,
} from '@renderer/features/tabs/lib/tab-slots'
import { syncSplitViewportRectsForLayout } from '@renderer/features/tabs/lib/split-viewport-sync'
import {
  targetActiveTabIdForPendingIntent,
  type PendingActiveTabIntent,
} from '@renderer/features/tabs/lib/pending-active-tab-intent'
import {
  evaluateNativeTabLayoutEvent,
  getNativeTabLayout as readNativeTabLayout,
  getNativeTabLayoutSnapshot as readNativeTabLayoutSnapshot,
  setNativeTabLayoutSnapshot as writeNativeTabLayoutSnapshot,
  type NativeTabLayoutSnapshot,
} from '@renderer/features/tabs/lib/native-tab-layout'
import {
  addTabToGroup as addTabToGroupModel,
  buildTabGroupsFromNativeSnapshots,
  chatRestoreMetadataFromNativeMetadata,
  createGroupWithTab as createGroupWithTabModel,
  createTabGroupId,
  defaultTabGroupName,
  deleteTabGroup as deleteTabGroupModel,
  emptyProjectFolderOrderIndexForClosingLastTab,
  isProjectFolderTabGroup,
  mergeNativeAndProductTabGroups,
  nativeMetadataForGroup,
  nativeIdFromTabGroupId,
  parseTabGroupsSnapshot,
  preserveEmptyProjectFolderOrderAfterRemovingTabs,
  pruneTabGroups,
  pruneTabGroupsAfterRemovingTabs,
  renameTabGroup as renameTabGroupModel,
  reorderPinnedTabGroupOrder,
  resolveEmptyProjectFolderGroupGlobalInsertionIndex,
  restorePinnedTabIdsFromSnapshot,
  restoreTabGroupsFromSnapshot,
  serializeTabGroupsSnapshot,
  setTabGroupPinned as setTabGroupPinnedModel,
  TAB_GROUPS_STORAGE_KEY,
  tabMetadataWithChatRestore,
  type PersistedTabChatRestoreMetadata,
  type PersistedTabEntry,
  type PersistedTabGroupsSnapshot,
  tabToActivateAfterClosingTabGroup,
  tabToActivateAfterTabGroupCollapse,
  tabGroupIdFromNativeId,
  toggleTabGroupCollapsed as toggleTabGroupCollapsedModel,
  ungroupTab as ungroupTabModel,
  moveTabGroupMembershipBlock,
  orderTabIdsForGroupMembershipInsertion,
  orderTabIdsForGroupTabIndex,
  orderTabIdsWithPinnedGroups,
  type ReorderTabGroupOptions,
  type TabGroupMembershipTarget,
  type TabGroup,
  type NativeTabGroupSnapshot,
} from '@renderer/features/tabs/groups/tab-groups'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  getBrowserTabFaviconsForUrl,
  type BrowserTabFaviconTheme,
} from '@renderer/features/tabs/lib/chat-page-favicon'
import {
  metadataWithTabTitleOverride,
  tabTitleOverrideFromMetadata,
} from '@renderer/features/tabs/lib/tab-title-override-metadata'
import {
  ensureFaviconDataUri,
  ensureSavedPageFaviconDataUri,
  registerFaviconSourceForWebContents,
} from '@renderer/shared/lib/favicon-cache'
import {
  benchmarkTime,
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'
import {
  focusContentViewGuest,
  shouldFocusActiveGuest,
  type ActiveGuestFocusMode,
  type ActiveGuestFocusReason,
} from '@renderer/features/tabs/lib/active-guest-focus'
import { focusTerminalContentView } from '@renderer/features/tabs/lib/terminal-contentview-focus'
import type { BrowserPopupOpenEvent } from '@renderer/features/tabs/popups/popup-events'
import type {
  BrowserTabDisplayMetadata,
  BrowserTabDisplayTitleSource,
  BrowserTabFaviconStatus,
} from '@renderer/features/tabs/lib/browser-tab-display-metadata'
import type {
  BeginTearOutPreviewResponse,
  ScreenPoint,
  ScreenRect,
  TabsOrientation,
  TearOutGroupSnapshot,
  TearOutTabSnapshot,
} from '@shared/tabs/tab-tearout'
import {
  WORKOS_AUTH_LOGIN_COMPLETED_EVENT,
  WORKOS_AUTH_LOGIN_COMPLETED_STORAGE_KEY,
} from '@shared/workos-auth/contracts'
import type {
  BrowserShellRecentlyClosedTabGroupRecordRequest,
  BrowserShellRecentlyClosedTabRecordRequest,
} from '@shared/tabs/recently-closed'
import {
  isSidebarDragDebugEnabled,
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import { logTabFlickerDebug } from '@renderer/features/tabs/lib/tab-flicker-debug-log'
// #region DEBUG
import {
  isTabCloseGroupDebugEnabled,
  logTabCloseGroupDebug,
} from '@renderer/features/tabs/lib/tab-close-group-debug-log'
// #endregion DEBUG
import {
  findBrowserShellRecentlyClosedEntry,
  newestBrowserShellRecentlyClosedEntry,
  tabSessionSnapshotForRecentlyClosedTab,
  tabSessionSnapshotForRecentlyClosedTabGroup,
} from '@shared/tabs/recently-closed'
import type {
  BrowserShellPersistedNavigationHistory,
  BrowserShellPersistedTabLayoutNode,
} from '@shared/tabs/tab-session'
import { createTerminalInstanceId } from '@renderer/features/terminal/terminal-tabs-state'

const PRINT_PREVIEW_SURFACE_WAIT_MS = 2500
const PRINT_PREVIEW_SURFACE_POLL_MS = 50
const PRINT_PREVIEW_NATIVE_SURFACE_POLL_MS = 250
const TAB_PREVIEW_WARM_START_DELAY_MS = 600
const NEWTAB_COMMAND_SUBSCRIBE_RETRY_DELAY_MS = 250
const TAB_PREVIEW_WARM_BETWEEN_TABS_MS = 80
const TAB_PREVIEW_WARM_MAX_TABS = 16
const BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS = 250
const TAB_SESSION_SAVE_DEBOUNCE_MS = 350
const IMPORTED_TABS_RESTORE_PROBE_MS = 10000
const IMPORTED_TABS_RESTORE_LOG_PREFIX = '[browser-shell:imported-tabs]'
const ACTIVE_SWITCH_SYNC_QUIET_MS = 500
const ACTIVE_SWITCH_NATIVE_HIGHLIGHT_QUIET_MS = 1500
const PENDING_ACTIVE_TAB_INTENT_MS =
  ACTIVE_SWITCH_NATIVE_HIGHLIGHT_QUIET_MS + BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS
const SPLIT_LAYOUT_MUTATION_SYNC_QUIET_MS = 500
const SPLIT_MOVE_VIEWPORT_DEBUG_RUN_ID = 'split-tab-move-viewport-white-r1'
const SPLIT_MOVE_VIEWPORT_DEBUG_ENDPOINT = 'http://127.0.0.1:3334/debug'

let splitMoveViewportDebugSeq = 0

type SplitMoveDebugWindow = Window & {
  browserShell?: Window['browserShell']
}

type SplitTabWithTabOptions = {
  createNewTabForSameSplitDrop?: boolean
  createNewTabOnSelfDrop?: boolean
  targetClientPoint?: {
    x: number
    y: number
  } | null
}

function elementRectForSplitMoveDebug(element: Element | null | undefined): Record<string, number> | null {
  if (!element) return null
  try {
    const rect = element.getBoundingClientRect()
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
  } catch {
    return null
  }
}

function summarizeSplitLayoutForMoveDebug(layout: TabSlotsState): Record<string, unknown> {
  return {
    activeSlotId: layout.activeSlotId,
    focusedCellId: layout.focusedCellId,
    slots: layout.slots.map((slot, slotIndex) => ({
      slotId: slot.id,
      slotIndex,
      leaves: flattenLeaves(slot.root).map((leaf, leafIndex) => ({
        cellId: leaf.id,
        leafIndex,
        tabId: leaf.tabId,
      })),
    })),
  }
}

function summarizeSplitViewportCellsForMoveDebug(
  layout: TabSlotsState,
  resolveCell: (cellId: string) => ContentViewElement | null | undefined,
): Record<string, unknown>[] {
  return layout.slots.flatMap((slot, slotIndex) =>
    flattenLeaves(slot.root).map((leaf, leafIndex) => {
      const element = resolveCell(leaf.id)
      return {
        cellId: leaf.id,
        connected: Boolean(element?.isConnected),
        hasSyncViewportRect: typeof element?.syncViewportRect === 'function',
        leafIndex,
        rect: elementRectForSplitMoveDebug(element as Element | null | undefined),
        slotId: slot.id,
        slotIndex,
        tabId: leaf.tabId,
        webContentsId:
          typeof element?.getBoundWebContentsId === 'function'
            ? element.getBoundWebContentsId()
            : null,
      }
    }),
  )
}

function logSplitMoveViewportDebug(
  hypothesisId: 'H1' | 'H2' | 'H3',
  event: string,
  data: Record<string, unknown> = {},
): void {
  const payload = {
    data,
    event,
    href: typeof window === 'undefined' ? null : window.location.href,
    seq: ++splitMoveViewportDebugSeq,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
  }
  try {
    console.info(`[CV][${hypothesisId}] split-tab-move`, JSON.stringify(payload))
  } catch {
    // Debug logging must not affect split movement.
  }
  if (typeof window === 'undefined') return

  const browserShell = (window as SplitMoveDebugWindow).browserShell
  void browserShell?.debugLog?.({
    runId: SPLIT_MOVE_VIEWPORT_DEBUG_RUN_ID,
    hypothesisId,
    location: `tabs.split.move.${event}`,
    message: 'Split tab move viewport debug event',
    data: payload,
  }).catch(() => undefined)

  if (typeof fetch === 'function') {
    void fetch(SPLIT_MOVE_VIEWPORT_DEBUG_ENDPOINT, {
      body: JSON.stringify({
        label: `[CV][${hypothesisId}] tabs.split.move.${event}`,
        data: payload,
      }),
      headers: { 'content-type': 'application/json' },
      keepalive: true,
      method: 'POST',
    }).catch(() => undefined)
  }
}

function areTabGroupsEqual(left: readonly TabGroup[], right: readonly TabGroup[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function buildSplitTabUrl(rawValue: string): string {
  const terminalPayload = parseTerminalPopoutPageUrl(rawValue)
  if (!terminalPayload || terminalPayload.transferTerminalTabs) return rawValue
  return buildSolCoreTerminalPopoutPageUrl({
    ...terminalPayload,
    terminalInstanceId: createTerminalInstanceId(),
  })
}

function resolveSiblingAnchorForSplitDrop(
  layout: TabSlotsState,
  tabId: number,
  direction: SplitDirection,
): number | null {
  const slot = findSlotContainingTab(layout, tabId)
  if (!slot) return null
  const siblingTabIds = visibleTabIds(slot.root).filter((candidate) => candidate !== tabId)
  if (siblingTabIds.length === 0) return null
  return direction === 'right' || direction === 'down'
    ? siblingTabIds[siblingTabIds.length - 1] ?? null
    : siblingTabIds[0] ?? null
}

function tabIdForCellId(layout: TabSlotsState, cellId: string | null): number | null {
  if (!cellId) return null
  const slot = findSlotContainingCell(layout, cellId)
  const leaf = slot ? findLeaf(slot.root, cellId) : null
  return leaf?.tabId ?? null
}

function terminalTransferUrlWithOwner(rawValue: string, ownerBrowserTabId: number): string | null {
  const terminalPayload = parseTerminalPopoutPageUrl(rawValue)
  if (!terminalPayload?.transferTerminalTabs) return null
  return buildSolCoreTerminalPopoutPageUrl({
    ...terminalPayload,
    ownerBrowserTabId,
  })
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function summarizeRuntimeTabIds(ids: readonly number[], limit = 10) {
  return {
    count: ids.length,
    first: ids.slice(0, limit),
    last: ids.length > limit ? ids.slice(-limit) : [],
  }
}


function summarizeRuntimeTabGroupsDetailed(groups: readonly TabGroup[]) {
  return groups.map((group, index) => ({
    collapsed: group.collapsed,
    id: group.id,
    index,
    kind: group.kind ?? null,
    managed: group.managed ?? false,
    name: group.name,
    nativeGroupId: group.nativeGroupId ?? null,
    nativeOrderIndex: group.nativeOrderIndex ?? null,
    emptyGroupOrderIndex: group.emptyGroupOrderIndex ?? null,
    pinned: group.pinned ?? false,
    projectId: group.projectId ?? null,
    workspaceKind: group.workspaceKind ?? null,
    tabIds: group.tabIds,
  }))
}

function summarizeRuntimeTabGroups(groups: readonly TabGroup[], limit = 8) {
  return groups.slice(0, limit).map((group) => ({
    collapsed: group.collapsed,
    id: group.id,
    nativeGroupId: group.nativeGroupId ?? null,
    pinned: Boolean(group.pinned),
    tabIds: summarizeRuntimeTabIds(group.tabIds, 6),
  }))
}

function hasRestorablePersistedSnapshot(
  snapshot: PersistedTabGroupsSnapshot | null | undefined,
): snapshot is PersistedTabGroupsSnapshot {
  return Boolean(snapshot && (snapshot.tabs.length > 0 || snapshot.groups.length > 0))
}

function getNativeTabGroups(anchor?: WebContentsHandle | null) {
  if (typeof window === 'undefined' || !window.webContents) {
    return []
  }
  try {
    return getWebContentsNamespace().getTabGroups(anchor ?? undefined)
  } catch (error) {
    console.warn('[browser-shell] failed to read native tab groups', error)
    return []
  }
}

function summarizeNativeTabGroupsForDebug(anchor?: WebContentsHandle | null) {
  return getNativeTabGroups(anchor).map((group, index) => ({
    color: group.color ?? null,
    collapsed: group.collapsed ?? false,
    groupId: Number(group.groupId ?? group.id),
    index: group.index ?? index,
    title: group.title ?? null,
  }))
}

function summarizeTabHandlesForGroupDebug(manager: TabManager, focusTabIds: readonly number[] = []) {
  const focusTabIdSet = new Set(focusTabIds)
  return manager.list().map((handle, index) => {
    const observed = manager.observedState(handle)
    return {
      groupId: observed?.groupId ?? null,
      highlighted: observed?.highlighted ?? false,
      id: handle.id,
      index,
      inFocusSet: focusTabIdSet.has(handle.id),
      pinned: observed?.pinned ?? false,
      url: observed?.url ?? '',
    }
  })
}

function summarizeTabPlacementForGroupDebug(
  placement: BrowserShellElectronWebContentsPlacement | undefined,
): Record<string, unknown> | null {
  if (!placement) return null
  if (typeof placement === 'number' || typeof placement === 'string') return { value: placement }
  if ('after' in placement) return { afterId: webContentsRefIdForDebug(placement.after) }
  if ('before' in placement) return { beforeId: webContentsRefIdForDebug(placement.before) }
  if ('index' in placement) return { index: placement.index ?? null }
  return { kind: 'unknown' }
}

function webContentsRefIdForDebug(
  ref: BrowserShellElectronWebContentsRef | null | undefined,
): number | null {
  return typeof ref === 'number' ? ref : ref?.id ?? null
}

function getCurrentWindowWebContentsHandles(
  knownHandles: readonly WebContentsHandle[] = [],
): WebContentsHandle[] | null {
  if (typeof window === 'undefined' || !window.webContents) {
    return null
  }
  try {
    const handles = getWebContentsNamespace().getAll({ adopt: true })
    if (knownHandles.length === 0) return handles

    const knownById = new Map(knownHandles.map((handle) => [handle.id, handle]))
    return handles.map((handle) => {
      const known = knownById.get(handle.id)
      return known && !known.isDestroyed ? known : handle
    })
  } catch (error) {
    console.warn('[browser-shell] failed to enumerate current-window WebContents handles', error)
    return null
  }
}

function getCurrentWindowWebContentsHandlesById(
  webContentsIds: readonly number[],
  knownHandles: readonly WebContentsHandle[],
): WebContentsHandle[] | null {
  if (typeof window === 'undefined' || !window.webContents) {
    return null
  }
  const knownById = new Map(knownHandles.map((handle) => [handle.id, handle]))
  const handles: WebContentsHandle[] = []
  const seen = new Set<number>()
  for (const id of webContentsIds) {
    if (!Number.isFinite(id) || seen.has(id)) continue
    seen.add(id)
    const known = knownById.get(id)
    if (known && !known.isDestroyed) {
      handles.push(known)
      continue
    }
    const adopted = getWebContentsNamespace().fromId(id, { adopt: true })
    if (adopted && !adopted.isDestroyed) {
      handles.push(adopted)
    }
  }
  return handles
}

function findPrintPreviewHandle(
  handles: readonly WebContentsHandle[],
  existingIds: ReadonlySet<number>,
): WebContentsHandle | null {
  return handles.find((handle) =>
    !existingIds.has(handle.id) &&
    !handle.isDestroyed &&
    isPrintPreviewUrl(handle.url)) ?? null
}

async function waitForPrintPreviewSurfaceHandle(
  existingIds: ReadonlySet<number>,
): Promise<WebContentsHandle | null> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < PRINT_PREVIEW_SURFACE_WAIT_MS) {
    const handles = getCurrentWindowWebContentsHandles()
    if (handles) {
      const preview = findPrintPreviewHandle(handles, existingIds)
      if (preview) return preview
    }
    await wait(PRINT_PREVIEW_SURFACE_POLL_MS)
  }
  return findPrintPreviewHandle(getCurrentWindowWebContentsHandles() ?? [], existingIds)
}

async function waitForPrintPreviewUrl(handle: WebContentsHandle): Promise<boolean> {
  const startedAt = Date.now()
  while (Date.now() - startedAt < PRINT_PREVIEW_SURFACE_WAIT_MS) {
    if (!handle.isDestroyed && isPrintPreviewUrl(handle.url)) return true
    await wait(PRINT_PREVIEW_SURFACE_POLL_MS)
  }
  return !handle.isDestroyed && isPrintPreviewUrl(handle.url)
}

function browserTabIdForHandle(handle: WebContentsHandle | null | undefined): number | null {
  if (!handle) return null
  const typed = handle as BrowserWebContentsHandle
  if (
    typeof typed.browserTabId === 'number' &&
    Number.isFinite(typed.browserTabId) &&
    typed.browserTabId > 0
  ) {
    return typed.browserTabId
  }
  try {
    const identity = typed.getBrowserIdentity?.()
    return typeof identity?.browserTabId === 'number' &&
      Number.isFinite(identity.browserTabId) &&
      identity.browserTabId > 0
      ? identity.browserTabId
      : null
  } catch {
    return null
  }
}

function nativeGroupIdForHandle(handle: WebContentsHandle | null | undefined): number {
  if (!handle) return -1
  try {
    const groupId = (handle as BrowserWebContentsHandle).groupId
    return typeof groupId === 'number' && Number.isFinite(groupId) ? groupId : -1
  } catch {
    return -1
  }
}

function restoredNativeTabGroupsFromSession(
  handles: readonly WebContentsHandle[],
  nativeGroups: readonly NativeTabGroupSnapshot[],
  previousGroups: readonly TabGroup[] = [],
): TabGroup[] {
  if (nativeGroups.length === 0) return []
  return buildTabGroupsFromNativeSnapshots(
    handles.map((handle) => ({
      tabId: handle.id,
      groupId: nativeGroupIdForHandle(handle),
    })),
    nativeGroups,
    previousGroups,
  )
}

function extensionIdFromChromeExtensionUrl(url: string | undefined): string | null {
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'chrome-extension:' && parsed.hostname
      ? parsed.hostname
      : null
  } catch {
    return null
  }
}

function resolveNativeTabGroupId(group: TabGroup | string | null | undefined): number | null {
  if (!group) return null
  if (typeof group !== 'string' && typeof group.nativeGroupId === 'number') {
    return group.nativeGroupId
  }
  return nativeIdFromTabGroupId(typeof group === 'string' ? group : group.id)
}

function nativeTabGroupColorFor(group: TabGroup): string | undefined {
  return group.color && group.color !== 'grey' ? group.color : undefined
}

function nativeTabGroupTitleProperties(group: TabGroup) {
  return {
    metadata: nativeMetadataForGroup(group),
    title: group.name,
  }
}

function nativeTabGroupModelWithoutEmptyOrder(group: TabGroup, tabIds: readonly number[]): TabGroup {
  const nextGroup = {
    ...group,
    tabIds: [...tabIds],
  }
  if (nextGroup.tabIds.length > 0) delete nextGroup.emptyGroupOrderIndex
  return nextGroup
}

function createNativeTabGroupForExistingGroup(
  group: TabGroup,
  tabIds: readonly number[] = group.tabIds,
): number | null {
  if (tabIds.length === 0) return null
  const color = nativeTabGroupColorFor(group)
  try {
    const nativeGroupId = getWebContentsNamespace().groupTabs(tabIds, {
      collapsed: group.collapsed,
      ...nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(group, tabIds)),
      ...(color ? { color } : {}),
    })
    return nativeGroupId > 0 ? nativeGroupId : null
  } catch (error) {
    console.warn('[browser-shell] failed to create native tab group', error)
    return null
  }
}

function deleteNativeTabGroupForGroup(group: TabGroup | string | null | undefined): boolean {
  const nativeGroupId = resolveNativeTabGroupId(group)
  if (nativeGroupId === null || nativeGroupId <= 0) return false
  try {
    getWebContentsNamespace().deleteTabGroup(nativeGroupId)
    return true
  } catch (error) {
    console.warn('[browser-shell] failed to delete native tab group', error)
    return false
  }
}

function restoreNativeTabGroupModels(restoredGroups: readonly TabGroup[]): TabGroup[] {
  return restoredGroups.map((group) => {
    if (group.managed === true) {
      return group
    }
    try {
      const restoredNativeGroupId =
        group.nativeGroupId ?? nativeIdFromTabGroupId(group.id) ?? undefined
      const nativeGroupId = getWebContentsNamespace().groupTabs(
        group.tabIds,
        restoredNativeGroupId ? { groupId: restoredNativeGroupId } : undefined,
      )
      if (nativeGroupId <= 0) return group

      const restoredGroup = {
        ...group,
        id: tabGroupIdFromNativeId(nativeGroupId),
        nativeGroupId,
      }
      getWebContentsNamespace().updateTabGroup(nativeGroupId, {
        collapsed: group.collapsed,
        ...nativeTabGroupTitleProperties(restoredGroup),
        ...(nativeTabGroupColorFor(group) ? { color: nativeTabGroupColorFor(group) } : {}),
      })
      return restoredGroup
    } catch (error) {
      console.warn('[browser-shell] failed to restore native tab group', error)
      return group
    }
  })
}

function moveTabIdBlockInOrder(
  orderedTabIds: readonly number[],
  blockTabIds: readonly number[],
  toIndex: number,
): number[] {
  const blockSet = new Set(blockTabIds)
  const liveBlockTabIds = orderedTabIds.filter((tabId) => blockSet.has(tabId))
  if (liveBlockTabIds.length === 0) return [...orderedTabIds]

  const remainingTabIds = orderedTabIds.filter((tabId) => !blockSet.has(tabId))
  const targetIndex = Math.max(0, Math.min(remainingTabIds.length, Math.floor(toIndex)))
  return [
    ...remainingTabIds.slice(0, targetIndex),
    ...liveBlockTabIds,
    ...remainingTabIds.slice(targetIndex),
  ]
}

function orderTabSlotsByTabIds(
  state: TabSlotsState,
  orderedTabIds: readonly number[],
): TabSlotsState {
  const orderRank = new Map(orderedTabIds.map((tabId, index) => [tabId, index]))
  const rankedSlots = state.slots.map((slot, originalIndex) => {
    const slotRank = Math.min(
      ...visibleTabIds(slot.root).map((tabId) => orderRank.get(tabId) ?? Number.MAX_SAFE_INTEGER),
    )
    return { slot, originalIndex, slotRank }
  })
  return {
    ...state,
    slots: rankedSlots
      .sort((left, right) => left.slotRank - right.slotRank || left.originalIndex - right.originalIndex)
      .map((entry) => entry.slot),
  }
}

function summarizeTabSlotsForFlickerDebug(state: TabSlotsState) {
  return {
    activeSlotId: state.activeSlotId,
    focusedCellId: state.focusedCellId,
    slots: state.slots.map((slot, index) => ({
      id: slot.id,
      index,
      tabIds: visibleTabIds(slot.root),
    })),
  }
}

// #region DEBUG
function summarizeTabSlotForCloseGroupDebug(state: TabSlotsState, tabId: number) {
  const slot = findSlotContainingTab(state, tabId)
  if (!slot) return null
  const tabIds = visibleTabIds(slot.root)
  return {
    id: slot.id,
    split: tabIds.length > 1,
    tabIds,
  }
}

function summarizeTabGroupsForCloseGroupDebug(
  groups: readonly TabGroup[],
  focusTabIds: readonly number[],
) {
  if (focusTabIds.length === 0) return summarizeRuntimeTabGroupsDetailed(groups)
  const focusTabIdSet = new Set(focusTabIds)
  return summarizeRuntimeTabGroupsDetailed(
    groups.filter((group) => group.tabIds.some((tabId) => focusTabIdSet.has(tabId))),
  )
}

function summarizeBrowserTabsForCloseGroupDebug(
  tabs: readonly BrowserTab[],
  focusTabIds: readonly number[] = [],
) {
  const focusTabIdSet = new Set(focusTabIds)
  return tabs.map((tab, index) => ({
    active: tab.active,
    groupId: tab.groupId,
    highlighted: tab.highlighted,
    inFocusSet: focusTabIdSet.has(tab.tabId),
    index,
    pinned: tab.pinned,
    tabId: tab.tabId,
    url: tab.url,
  }))
}
// #endregion DEBUG

function tabSnapshotOrderEqual(
  left: readonly WebContentsHandle[],
  right: readonly WebContentsHandle[],
): boolean {
  return left.length === right.length &&
    left.every((handle, index) => handle === right[index])
}

function shouldSyncManagerSnapshotImmediately(
  previous: TabManagerSnapshot | null,
  next: TabManagerSnapshot,
  activeTabId: number | null,
): boolean {
  if (!previous) return true
  if (!tabSnapshotOrderEqual(previous.tabs, next.tabs)) return true
  if (activeTabId === null) return false

  const activeHandle = next.tabs.find((handle) => handle.id === activeTabId)
  if (!activeHandle) return true

  return previous.observedStates.get(activeHandle) !== next.observedStates.get(activeHandle)
}

function managerSnapshotHasStructuralSyncChange(
  previous: TabManagerSnapshot | null,
  next: TabManagerSnapshot,
  activeTabId: number | null,
): boolean {
  if (!previous) return true
  if (!tabSnapshotOrderEqual(previous.tabs, next.tabs)) return true
  if (activeTabId === null) return false
  return !next.tabs.some((handle) => handle.id === activeTabId)
}

type BrowserWebContentsHandle = WebContentsHandle & {
  readonly loadProgress?: number
  readonly devToolsOpened?: boolean
  readonly browserTabId?: number
  readonly browserWindowId?: number
  readonly openerTabId?: number
  getBrowserIdentity?: () => { browserTabId: number; browserWindowId: number }
  readonly pinned?: boolean
  readonly highlighted?: boolean
  readonly groupId?: number
  readonly muted?: boolean
  readonly frozen?: boolean
  readonly discarded?: boolean
  readonly needsAttention?: boolean
  readonly autoDiscardable?: boolean
  readonly audible?: boolean
  readonly mediaCapture?: BrowserTabMediaCaptureState
  readonly topEdgeColor?: string | null
  readonly metadata?: unknown
  setMetadata?: (metadata: unknown) => boolean
  stashForRestore?: (restoreToken: string) => boolean
  setHighlighted?: (highlighted: boolean) => boolean
  setAudioMuted?: (muted: boolean) => void
  printOpenPreview?: (options?: { saveAsPdfPath?: string; selectionOnly?: boolean }) => Promise<boolean>
  stopMediaCapture?: (options?: { userMedia?: boolean; displayMedia?: boolean }) => boolean
  setFrozen?: (frozen: boolean) => boolean
  discard?: () => boolean
  setNeedsAttention?: (needsAttention: boolean) => boolean
  setAutoDiscardable?: (autoDiscardable: boolean) => boolean
  setOpener?: (opener: WebContentsHandle | number | null) => boolean
  readonly navigationHistory?: {
    getActiveIndex?: () => number
    getAllEntries?: () => Array<{
      url?: string
      title?: string
    }>
  }
  readonly favicons?: string[]
  readonly favicon?: string
  openDevTools?: (options?: { mode?: 'right' | 'bottom' | 'detach' | 'undocked'; activate?: boolean; title?: string }) => void
  closeDevTools?: () => void
  setDevToolsWebContents?: (devToolsWebContentsId: number) => void
  cookies?: { clear: (details: { url: string }) => Promise<void> }
  storage?: { clearAll: () => Promise<void> }
  contentSettings?: {
    get: (type: string, url: string) => Promise<string>
    set: (type: string, pattern: string, value: string) => Promise<void>
  }
  executeJavaScript?: <T = unknown>(code: string, userGesture?: boolean) => Promise<T>
  internalPages?: {
    onMessage?: (channel: string, handler: (payload: unknown) => void) => () => void
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
    getInfo?: () => unknown
    refreshInfo?: () => Promise<unknown>
    whenReady?: () => Promise<unknown>
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

function createLiveRestoreToken(wcId: number): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  const nonce = uuid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `sol-live-restore:${wcId}:${nonce}`
}

type TerminalFocusTarget = Parameters<typeof focusTerminalContentView>[0]

function asTerminalFocusTarget(
  target: BrowserWebContentsHandle | ContentViewElement | null | undefined,
): TerminalFocusTarget {
  return target as TerminalFocusTarget
}

export type BrowserTabMediaCaptureState = {
  capturingAudio: boolean
  capturingVideo: boolean
  capturingTab: boolean
  capturingWindow: boolean
  capturingDisplay: boolean
  beingMirrored: boolean
  beingCaptured: boolean
}

const EMPTY_BROWSER_TAB_MEDIA_CAPTURE_STATE: BrowserTabMediaCaptureState = {
  capturingAudio: false,
  capturingVideo: false,
  capturingTab: false,
  capturingWindow: false,
  capturingDisplay: false,
  beingMirrored: false,
  beingCaptured: false,
}

function normalizeBrowserTabMediaCaptureState(value: unknown): BrowserTabMediaCaptureState {
  const state = value && typeof value === 'object'
    ? value as Record<string, unknown>
    : {}
  return {
    capturingAudio: Boolean(state.capturingAudio),
    capturingVideo: Boolean(state.capturingVideo),
    capturingTab: Boolean(state.capturingTab),
    capturingWindow: Boolean(state.capturingWindow),
    capturingDisplay: Boolean(state.capturingDisplay),
    beingMirrored: Boolean(state.beingMirrored),
    beingCaptured: Boolean(state.beingCaptured),
  }
}

function readNativeValue<T>(
  allowRead: boolean,
  read: () => T | undefined,
): T | undefined {
  if (!allowRead) return undefined
  try {
    return read()
  } catch {
    return undefined
  }
}

function readNativeString(
  allowRead: boolean,
  read: () => unknown,
  fallback = '',
): string {
  const value = readNativeValue(allowRead, read)
  return typeof value === 'string' ? value : fallback
}

function readNativeNumber(
  allowRead: boolean,
  read: () => unknown,
  fallback: number,
): number {
  const value = readNativeValue(allowRead, read)
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function readNativeBoolean(
  allowRead: boolean,
  read: () => unknown,
  fallback: boolean,
): boolean {
  const value = readNativeValue(allowRead, read)
  return typeof value === 'boolean' ? value : fallback
}

export type BrowserTab = {
  tabId: number
  openerTabId: number
  webContentsId: number
  browserTabId: number
  browserOpenerTabId: number
  browserWindowId: number
  url: string
  title: string
  displayTitle?: string | null
  displayTitleSource?: BrowserTabDisplayTitleSource | null
  faviconStatus?: BrowserTabFaviconStatus | null
  hoverPreviewText?: string | null
  diffStats?: {
    additions: number
    deletions: number
  } | null
  navigationHistory?: BrowserShellPersistedNavigationHistory
  active: boolean
  pinned: boolean
  highlighted: boolean
  groupId: number
  frozen: boolean
  discarded: boolean
  needsAttention: boolean
  autoDiscardable: boolean
  audible: boolean
  muted: boolean
  mediaCapture: BrowserTabMediaCaptureState
  loading: boolean
  loadProgress: number
  canGoBack: boolean
  canGoForward: boolean
  devToolsOpened: boolean
  favicons: string[]
  topEdgeColor?: string | null
  metadata?: unknown
}

type SyncTabsOptions = {
  syncNativeHighlight?: boolean
  reason?: string
}

export type RestoredTabSnapshotEntry = {
  tabId: number
  chat?: PersistedTabChatRestoreMetadata
}

export type BrowserState = {
  ready: boolean
  loading: boolean
  loadProgress: number
  canGoBack: boolean
  canGoForward: boolean
  devToolsOpened: boolean
  currentUrl: string
  title: string
  tabs: BrowserTab[]
}

function browserTabMediaCaptureEqual(
  left: BrowserTabMediaCaptureState,
  right: BrowserTabMediaCaptureState,
): boolean {
  return left.capturingAudio === right.capturingAudio &&
    left.capturingVideo === right.capturingVideo &&
    left.capturingTab === right.capturingTab &&
    left.capturingWindow === right.capturingWindow &&
    left.capturingDisplay === right.capturingDisplay &&
    left.beingMirrored === right.beingMirrored &&
    left.beingCaptured === right.beingCaptured
}

function stringArraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length &&
    left.every((value, index) => value === right[index])
}

function navigationHistoryEqual(
  left: BrowserShellPersistedNavigationHistory | undefined,
  right: BrowserShellPersistedNavigationHistory | undefined,
): boolean {
  if (left === right) return true
  if (!left || !right) return false
  return left.activeIndex === right.activeIndex &&
    left.entries.length === right.entries.length &&
    left.entries.every((entry, index) => {
      const other = right.entries[index]
      return entry.url === other.url && entry.title === other.title
    })
}

function browserTabsEqual(left: readonly BrowserTab[], right: readonly BrowserTab[]): boolean {
  return left.length === right.length &&
    left.every((tab, index) => {
      const other = right[index]
      return tab.tabId === other.tabId &&
        tab.openerTabId === other.openerTabId &&
        tab.webContentsId === other.webContentsId &&
        tab.browserTabId === other.browserTabId &&
        tab.browserOpenerTabId === other.browserOpenerTabId &&
        tab.browserWindowId === other.browserWindowId &&
        tab.url === other.url &&
        tab.title === other.title &&
        tab.displayTitle === other.displayTitle &&
        tab.displayTitleSource === other.displayTitleSource &&
        (tab.faviconStatus ?? null) === (other.faviconStatus ?? null) &&
        (tab.hoverPreviewText ?? null) === (other.hoverPreviewText ?? null) &&
        (tab.diffStats?.additions ?? null) === (other.diffStats?.additions ?? null) &&
        (tab.diffStats?.deletions ?? null) === (other.diffStats?.deletions ?? null) &&
        navigationHistoryEqual(tab.navigationHistory, other.navigationHistory) &&
        tab.active === other.active &&
        tab.pinned === other.pinned &&
        tab.highlighted === other.highlighted &&
        tab.groupId === other.groupId &&
        tab.frozen === other.frozen &&
        tab.discarded === other.discarded &&
        tab.needsAttention === other.needsAttention &&
        tab.autoDiscardable === other.autoDiscardable &&
        tab.audible === other.audible &&
        tab.muted === other.muted &&
        browserTabMediaCaptureEqual(tab.mediaCapture, other.mediaCapture) &&
        tab.loading === other.loading &&
        tab.loadProgress === other.loadProgress &&
        tab.canGoBack === other.canGoBack &&
        tab.canGoForward === other.canGoForward &&
        tab.devToolsOpened === other.devToolsOpened &&
        stringArraysEqual(tab.favicons, other.favicons)
    })
}

function browserStatesEqual(left: BrowserState, right: BrowserState): boolean {
  return left.ready === right.ready &&
    left.loading === right.loading &&
    left.loadProgress === right.loadProgress &&
    left.canGoBack === right.canGoBack &&
    left.canGoForward === right.canGoForward &&
    left.devToolsOpened === right.devToolsOpened &&
    left.currentUrl === right.currentUrl &&
    left.title === right.title &&
    browserTabsEqual(left.tabs, right.tabs)
}

export type BrowserTabNavigationMode = 'push' | 'replace'

export type BrowserTabActionOptions = {
  focus?: ActiveGuestFocusMode
  tabId?: number | null
  navigationMode?: BrowserTabNavigationMode
}

export type BrowserTabSelectionOptions = {
  focus?: ActiveGuestFocusMode
  forceFocus?: boolean
  focusedCellId?: string | null
}

const SITE_DETAILS_SETTINGS_URL = 'sol://settings/content/siteDetails?site='
const LOG_NEWTAB_COMMANDS = import.meta.env.DEV
const ACTIVE_GUEST_FOCUS_RETRY_DELAYS_MS = [0, 50, 150] as const
const BLANK_TAB_ADDRESS_BAR_FOCUS_RETRY_DELAYS_MS = [0, 50, 150] as const

function createInitialBrowserState(initialUrl: string): BrowserState {
  return {
    ready: false,
    loading: false,
    loadProgress: 0,
    canGoBack: false,
    canGoForward: false,
    devToolsOpened: false,
    currentUrl: initialUrl,
    title: 'New Tab',
    tabs: [],
  }
}

function restoredObservedStateForTab(
  tab: PersistedTabEntry,
  webContentsId: number,
  active: boolean,
  groupId = -1,
): WebContentsObservedState {
  const activeHistoryIndex = tab.navigationHistory?.activeIndex
  const historyLength = tab.navigationHistory?.entries.length ?? 0
  return {
    url: tab.url,
    title: tab.title ?? '',
    ...(tab.favicons?.length
      ? {
          favicons: tab.favicons,
          favicon: tab.favicons[0],
        }
      : {}),
    loading: false,
    loadProgress: 1,
    canGoBack: typeof activeHistoryIndex === 'number' && activeHistoryIndex > 0,
    canGoForward:
      typeof activeHistoryIndex === 'number' &&
      activeHistoryIndex >= 0 &&
      activeHistoryIndex < historyLength - 1,
    devToolsOpened: false,
    browserTabId: webContentsId,
    browserWindowId: -1,
    openerTabId: -1,
    pinned: tab.pinned === true,
    highlighted: active,
    groupId,
    frozen: tab.frozen === true,
    discarded: tab.discarded === true,
    needsAttention: false,
    autoDiscardable: tab.autoDiscardable !== false,
    audible: false,
    muted: tab.muted === true,
    mediaCapture: EMPTY_BROWSER_TAB_MEDIA_CAPTURE_STATE,
    metadata: tab.metadata,
  }
}

function warmRestoredTabFavicons(
  tabs: readonly PersistedTabEntry[],
  handles: readonly WebContentsHandle[],
): void {
  for (const [index, handle] of handles.entries()) {
    const tab = tabs[index]
    if (!tab || handle.isDestroyed) continue
    const favicons = tab.favicons?.filter((favicon) => favicon.length > 0) ?? []
    for (const favicon of favicons) {
      registerFaviconSourceForWebContents(favicon, handle)
      void ensureFaviconDataUri(favicon)
    }
    void ensureSavedPageFaviconDataUri(tab.url, handle, undefined, favicons)
  }
}

function isImportedRestoreSnapshot(
  snapshot: PersistedTabGroupsSnapshot | null | undefined,
): snapshot is PersistedTabGroupsSnapshot {
  return Boolean(snapshot?.tabs.some((tab) => tab.id.startsWith('imported-tab-')))
}

function importedRestoreTabDebugState(
  tab: PersistedTabEntry,
  handle: WebContentsHandle,
  options: {
    active: boolean
    index: number
    observedState?: WebContentsObservedState
    source: string
    state?: WebContentsObservedState
  },
): Record<string, unknown> {
  const typed = handle as BrowserWebContentsHandle
  const loading = options.state?.loading ??
    options.observedState?.loading ??
    typed.loading ??
    false
  const frozen = options.state?.frozen ??
    options.observedState?.frozen ??
    typed.frozen ??
    false
  const discarded = options.state?.discarded ??
    options.observedState?.discarded ??
    typed.discarded ??
    false
  const autoDiscardable = options.state?.autoDiscardable ??
    options.observedState?.autoDiscardable ??
    typed.autoDiscardable ??
    true
  const loadProgress = options.state?.loadProgress ??
    options.observedState?.loadProgress ??
    typed.loadProgress ??
    null
  const url = options.state?.url ??
    options.observedState?.url ??
    typed.url ??
    tab.url
  return {
    source: options.source,
    index: options.index,
    persistedTabId: tab.id,
    webContentsId: handle.id,
    active: options.active,
    expectedCold: !options.active,
    pinned: tab.pinned === true,
    title: options.state?.title ?? options.observedState?.title ?? typed.title ?? tab.title ?? '',
    url,
    nativeUrl: typed.url ?? '',
    loading: Boolean(loading),
    loadProgress,
    frozen: Boolean(frozen),
    discarded: Boolean(discarded),
    autoDiscardable: Boolean(autoDiscardable),
    backgroundStartedLoading: !options.active && Boolean(loading),
    backgroundBecameWarm: !options.active && (frozen === false || discarded === false),
  }
}

function importedRestoreTabDebugSignature(detail: Record<string, unknown>): string {
  return [
    detail.url,
    detail.nativeUrl,
    detail.loading,
    detail.loadProgress,
    detail.frozen,
    detail.discarded,
    detail.autoDiscardable,
  ].join('|')
}

function logImportedTabsRestoreProbe(event: string, detail: Record<string, unknown>): void {
  try {
    console.info(`${IMPORTED_TABS_RESTORE_LOG_PREFIX} ${event} ${JSON.stringify(detail)}`)
  } catch (error) {
    console.info(`${IMPORTED_TABS_RESTORE_LOG_PREFIX} ${event}`, {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

function startImportedTabsRestoreProbe(
  snapshot: PersistedTabGroupsSnapshot | null | undefined,
  handles: readonly WebContentsHandle[],
  activeTabId: number | null,
  source: string,
  observedStateForHandle: (handle: WebContentsHandle) => WebContentsObservedState | undefined,
): void {
  if (!import.meta.env.DEV || !isImportedRestoreSnapshot(snapshot)) return
  const entries = snapshot.tabs
    .map((tab, index) => ({ tab, index, handle: handles[index] }))
    .filter((entry): entry is { tab: PersistedTabEntry; index: number; handle: WebContentsHandle } =>
      entry.tab.id.startsWith('imported-tab-') && Boolean(entry.handle))
  if (entries.length === 0) return

  logImportedTabsRestoreProbe('restore-start', {
    source,
    activeTabId,
    activePersistedTabId: snapshot.activeTabId,
    observedMs: IMPORTED_TABS_RESTORE_PROBE_MS,
    tabCount: entries.length,
    tabs: entries.map(({ tab, index, handle }) =>
      importedRestoreTabDebugState(tab, handle, {
        active: handle.id === activeTabId,
        index,
        observedState: observedStateForHandle(handle),
        source,
      })),
  })

  const cleanups: Array<() => void> = []
  let completed = false
  const complete = (): void => {
    if (completed) return
    completed = true
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup()
      } catch {
        // Best-effort debug cleanup only.
      }
    }
    logImportedTabsRestoreProbe('probe-complete', {
      source,
      observedMs: IMPORTED_TABS_RESTORE_PROBE_MS,
    })
  }
  window.setTimeout(complete, IMPORTED_TABS_RESTORE_PROBE_MS)

  for (const { tab, index, handle } of entries) {
    let lastSignature = ''
    const emit = (event: string, state?: WebContentsObservedState): void => {
      if (handle.isDestroyed) return
      const detail = importedRestoreTabDebugState(tab, handle, {
        active: handle.id === activeTabId,
        index,
        observedState: observedStateForHandle(handle),
        source,
        state,
      })
      const signature = importedRestoreTabDebugSignature(detail)
      if (event === 'tab-state' && signature === lastSignature) return
      lastSignature = signature
      logImportedTabsRestoreProbe(event, detail)
    }

    emit('tab-initial')
    cleanups.push(handle.observeState((state) => emit('tab-state', state)))

    const handleLoadingStateChanged = (): void => emit('loading-state-changed')
    handle.addEventListener('loading-state-changed', handleLoadingStateChanged)
    cleanups.push(() => handle.removeEventListener('loading-state-changed', handleLoadingStateChanged))

    const handleWillNavigate = (): void => emit('will-navigate')
    handle.addEventListener('will-navigate', handleWillNavigate)
    cleanups.push(() => handle.removeEventListener('will-navigate', handleWillNavigate))
  }
}

function debugNewtabCommand(message: string, detail?: unknown): void {
  if (!LOG_NEWTAB_COMMANDS) return
  if (detail === undefined) {
    console.debug(`[browser-shell:newtab-command] ${message}`)
  } else {
    console.debug(`[browser-shell:newtab-command] ${message}`, detail)
  }
}

function bindNewtabCommandListeners(
  activeContentView: ContentViewElement,
  newtabCommands: ReturnType<typeof createNewtabCommandHandlers>,
): () => void {
  const handleInternalPageMessage = (event: Event) => {
    const typedEvent = event as Event & {
      channel?: string
      args?: unknown
      detail?: { channel?: string; args?: unknown; payload?: unknown }
    }
    const channel = typedEvent.channel ?? typedEvent.detail?.channel ?? ''
    const payload = typedEvent.args ?? typedEvent.detail?.args ?? typedEvent.detail?.payload
    if (!channel) return
    const handled = newtabCommands.handlePageMessage(channel, payload)
    if (handled) {
      debugNewtabCommand('contentview message handled', { channel, payload })
    }
  }
  const handleWillNavigate = (event: Event) => {
    const typedEvent = event as Event & {
      url?: string
      detail?: { url?: string }
      preventDefault?: () => void
      stopPropagation?: () => void
    }
    const rawUrl = typedEvent.url ?? typedEvent.detail?.url ?? ''
    if (!newtabCommands.observeStateUrl(rawUrl, { source: 'navigation' })) return
    debugNewtabCommand('command navigation intercepted', { url: rawUrl })
    typedEvent.preventDefault?.()
    typedEvent.stopPropagation?.()
  }

  activeContentView.addEventListener('internal-page-message', handleInternalPageMessage)
  activeContentView.addEventListener('will-navigate', handleWillNavigate)
  return () => {
    activeContentView.removeEventListener('internal-page-message', handleInternalPageMessage)
    activeContentView.removeEventListener('will-navigate', handleWillNavigate)
  }
}

function resolveTargetUrl(
  rawValue: string,
  fallbackUrl: string,
): string | null {
  const query = rawValue.trim()
  if (!query) return fallbackUrl

  return normalizeAddressBarInput(query, isValidAddressBarUrl)
}

function canReplaceHistoryInPlace(
  currentRawUrl: string | undefined,
  targetRawUrl: string,
): boolean {
  if (!currentRawUrl) return false
  try {
    const currentUrl = new URL(currentRawUrl)
    const targetUrl = new URL(targetRawUrl)
    return currentUrl.protocol === targetUrl.protocol && currentUrl.host === targetUrl.host
  } catch {
    return false
  }
}

function isSolCoreChatInPlaceRouteTransition(
  currentRawUrl: string | undefined,
  targetRawUrl: string,
): boolean {
  const currentSurface = parseSolCoreExtensionSurfaceUrl(currentRawUrl)
  const targetSurface = parseSolCoreExtensionSurfaceUrl(targetRawUrl)
  return currentSurface?.surfaceName === 'chat' && targetSurface?.surfaceName === 'chat'
}

function isNewtabCommandSubscriptionSurface(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  return isNewtabUrl(rawUrl) || isChatPageUrl(rawUrl) || Boolean(parseSolCoreExtensionSurfaceUrl(rawUrl))
}

function isNewtabCommandBridgeWaitTimeout(error: unknown): boolean {
  return error instanceof Error && /internal-page message bridge wait timed out/.test(error.message)
}

type LoadedPersistedSnapshot = {
  snapshot: PersistedTabGroupsSnapshot | null
  consumedExplicitRestoreSnapshot: boolean
}

function parsePersistedSnapshotValue(value: unknown): PersistedTabGroupsSnapshot | null {
  if (!value) return null
  try {
    return parseTabGroupsSnapshot(JSON.stringify(value))
  } catch {
    return null
  }
}

function runtimeTabIdForPersistedActiveTab(
  snapshot: PersistedTabGroupsSnapshot | null | undefined,
  runtimeTabIds: readonly number[],
): number | null {
  if (!snapshot?.tabs.length) return null
  const activeIndex = snapshot.tabs.findIndex((tab) => tab.id === snapshot.activeTabId)
  return runtimeTabIds[activeIndex >= 0 ? activeIndex : 0] ?? runtimeTabIds[0] ?? null
}

function runtimeTabSlotNodeFromPersistedLayout(
  node: BrowserShellPersistedTabLayoutNode,
  runtimeTabIdByPersistedId: ReadonlyMap<string, number>,
  emittedRuntimeTabIds: Set<number>,
): TabSlotsState['slots'][number]['root'] | null {
  if (node.kind === 'leaf') {
    const tabId = runtimeTabIdByPersistedId.get(node.tabId)
    if (typeof tabId !== 'number' || emittedRuntimeTabIds.has(tabId)) return null
    emittedRuntimeTabIds.add(tabId)
    return {
      kind: 'leaf',
      id: node.id,
      tabId,
    }
  }

  const children = node.children
    .map((child) => runtimeTabSlotNodeFromPersistedLayout(child, runtimeTabIdByPersistedId, emittedRuntimeTabIds))
    .filter((child): child is TabSlotsState['slots'][number]['root'] => Boolean(child))
  if (children.length === 0) return null
  if (children.length === 1) return children[0]
  return {
    kind: 'split',
    id: node.id,
    axis: node.axis,
    children,
    ...(node.sizes?.length === children.length ? { sizes: [...node.sizes] } : {}),
  }
}

function tabSlotsFromPersistedLayout(
  snapshot: PersistedTabGroupsSnapshot,
  runtimeTabIds: readonly number[],
  activeTabId: number | null,
): TabSlotsState | null {
  const layout = snapshot.layout
  if (!layout) return null
  const runtimeTabIdByPersistedId = new Map(
    snapshot.tabs
      .map((tab, index) => [tab.id, runtimeTabIds[index]] as const)
      .filter((entry): entry is readonly [string, number] => typeof entry[1] === 'number'),
  )
  const emittedRuntimeTabIds = new Set<number>()
  const slots = layout.slots
    .map((slot) => {
      const root = runtimeTabSlotNodeFromPersistedLayout(slot.root, runtimeTabIdByPersistedId, emittedRuntimeTabIds)
      return root ? { id: slot.id, root } : null
    })
    .filter((slot): slot is TabSlotsState['slots'][number] => Boolean(slot))
  if (slots.length === 0) return null
  return tabSlotsFromTabIds(runtimeTabIds, activeTabId, {
    slots,
    activeSlotId: layout.activeSlotId,
    focusedCellId: layout.focusedCellId,
  })
}

function toUserFacingNavigationHistory(
  navigationHistory: BrowserShellPersistedNavigationHistory | undefined,
): BrowserShellPersistedNavigationHistory | undefined {
  if (!navigationHistory) return undefined
  let changed = false
  const entries = navigationHistory.entries.map((entry) => {
    const url = toUserFacingInternalPageUrl(entry.url)
    if (url === entry.url) return entry
    changed = true
    return { ...entry, url }
  })
  return changed ? { ...navigationHistory, entries } : navigationHistory
}

function resolveNavigationHistoryLoadUrls(
  navigationHistory: BrowserShellPersistedNavigationHistory | undefined,
): BrowserShellPersistedNavigationHistory | undefined {
  if (!navigationHistory) return undefined
  let changed = false
  const entries = navigationHistory.entries.map((entry) => {
    const url = resolveInternalPageAlias(entry.url)
    if (url === entry.url) return entry
    changed = true
    return { ...entry, url }
  })
  return changed ? { ...navigationHistory, entries } : navigationHistory
}

function resolvePersistedSnapshotLoadUrls(
  snapshot: PersistedTabGroupsSnapshot,
): PersistedTabGroupsSnapshot {
  let changed = false
  const tabs = snapshot.tabs.map((tab) => {
    const url = resolveInternalPageAlias(tab.url)
    const navigationHistory = resolveNavigationHistoryLoadUrls(tab.navigationHistory)
    const metadata = metadataWithSolCoreSurfaceInstanceForInternalPageUrl(tab.metadata, url)
    const tabChanged = url !== tab.url ||
      navigationHistory !== tab.navigationHistory ||
      metadata !== tab.metadata
    if (!tabChanged) return tab
    changed = true
    const nextTab: PersistedTabEntry = {
      ...tab,
      url,
      ...(navigationHistory ? { navigationHistory } : {}),
    }
    if (metadata !== undefined) {
      nextTab.metadata = metadata
    } else {
      delete nextTab.metadata
    }
    return nextTab
  })
  return changed ? { ...snapshot, tabs } : snapshot
}

function writeLocalTabGroupsSnapshot(snapshot: PersistedTabGroupsSnapshot): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(TAB_GROUPS_STORAGE_KEY, JSON.stringify(snapshot))
  } catch (error) {
    console.warn('[browser-shell] failed to persist tab groups', error)
  }
}

function consumeInitialTabSessionSnapshot(): PersistedTabGroupsSnapshot | null {
  if (typeof window === 'undefined') return null
  if (typeof window.browserShell?.consumeInitialTabSession !== 'function') return null
  return parsePersistedSnapshotValue(window.browserShell.consumeInitialTabSession())
}

async function loadPersistedTabGroupsSnapshot(
  explicitRestoreSnapshot: PersistedTabGroupsSnapshot | null,
): Promise<LoadedPersistedSnapshot> {
  if (typeof window === 'undefined') {
    return { snapshot: null, consumedExplicitRestoreSnapshot: false }
  }

  const initialSnapshot = consumeInitialTabSessionSnapshot()
  if (hasRestorablePersistedSnapshot(initialSnapshot)) {
    return { snapshot: initialSnapshot, consumedExplicitRestoreSnapshot: false }
  }

  const explicitSnapshot = parsePersistedSnapshotValue(explicitRestoreSnapshot)
  if (hasRestorablePersistedSnapshot(explicitSnapshot)) {
    return { snapshot: explicitSnapshot, consumedExplicitRestoreSnapshot: true }
  }

  if (typeof window.browserShell?.loadTabSession === 'function') {
    try {
      const snapshot = parsePersistedSnapshotValue(await window.browserShell.loadTabSession())
      if (hasRestorablePersistedSnapshot(snapshot)) {
        return { snapshot, consumedExplicitRestoreSnapshot: false }
      }
    } catch (error) {
      console.warn('[browser-shell] failed to load tab session snapshot', error)
    }
  }

  let rawSnapshot: string | null = null
  try {
    rawSnapshot = window.localStorage.getItem(TAB_GROUPS_STORAGE_KEY)
  } catch {
    rawSnapshot = null
  }
  const snapshot = parseTabGroupsSnapshot(rawSnapshot)
  if (hasRestorablePersistedSnapshot(snapshot) && typeof window.browserShell?.saveTabSession === 'function') {
    void savePersistedTabGroupsSnapshot(snapshot).catch((error) => {
      console.warn('[browser-shell] failed to migrate tab session snapshot', error)
    })
  }
  return { snapshot, consumedExplicitRestoreSnapshot: false }
}

async function savePersistedTabGroupsSnapshot(snapshot: PersistedTabGroupsSnapshot): Promise<boolean> {
  if (typeof window === 'undefined') return false
  if (typeof window.browserShell?.saveTabSession === 'function') {
    try {
      const ok = await window.browserShell.saveTabSession(snapshot)
      return ok
    } catch (error) {
      console.warn('[browser-shell] failed to persist tab session snapshot', error)
      writeLocalTabGroupsSnapshot(snapshot)
      return false
    }
  }
  writeLocalTabGroupsSnapshot(snapshot)
  return true
}

function navigationHistorySnapshotForWebContents(
  webContents: WebContentsHandle,
): BrowserShellPersistedNavigationHistory | undefined {
  const navigationHistory = (webContents as BrowserWebContentsHandle).navigationHistory
  if (!navigationHistory?.getActiveIndex || !navigationHistory.getAllEntries) return undefined
  try {
    const entries = navigationHistory
      .getAllEntries()
      .map((entry) => ({
        url: typeof entry.url === 'string' ? entry.url : '',
        title: typeof entry.title === 'string' ? entry.title : '',
      }))
      .filter((entry) => entry.url.length > 0)
      .map((entry) => ({
        url: toUserFacingInternalPageUrl(entry.url),
        ...(entry.title ? { title: entry.title } : {}),
      }))
    const activeIndex = navigationHistory.getActiveIndex()
    if (!Number.isInteger(activeIndex) || activeIndex < 0 || activeIndex >= entries.length) {
      return undefined
    }
    return {
      activeIndex,
      entries,
    }
  } catch {
    return undefined
  }
}

function getWebContentsFavicons(
  webContents: WebContentsHandle,
  observedState: WebContentsObservedState | undefined,
  observedUrl: string,
  faviconStatus?: BrowserTabFaviconStatus | null,
  faviconBadgeColor?: string | null,
  faviconOverride?: string | null,
  faviconTheme?: BrowserTabFaviconTheme | null,
  allowNativeFallback = true,
): string[] {
  const typed = webContents as BrowserWebContentsHandle
  const nativeFavicons = readNativeValue(allowNativeFallback, () => typed.favicons)
  const nativeFavicon = readNativeValue(allowNativeFallback, () => typed.favicon)
  const favicons = getBrowserTabFaviconsForUrl(
    observedUrl,
    observedState?.favicons ?? nativeFavicons,
    observedState?.favicon ?? nativeFavicon,
    faviconStatus,
    faviconBadgeColor,
    faviconOverride,
    faviconTheme,
  )
  if (favicons.length > 0) return favicons

  const extensionId = extensionIdFromChromeExtensionUrl(observedUrl)
  const extensionIconUrl = extensionId
    ? window.__browserShellExtensionActionIconUrls?.get(extensionId)
    : undefined
  return extensionIconUrl ? [extensionIconUrl] : []
}

function tabFromWebContents(
  webContents: WebContentsHandle,
  activeTabId: number | null,
  observedState: WebContentsObservedState | undefined,
  fallbackPinned: boolean,
  displayMetadata?: BrowserTabDisplayMetadata,
  options: { allowNativeFallback?: boolean } = {},
): BrowserTab {
  const typed = webContents as BrowserWebContentsHandle
  const active = webContents.id === activeTabId
  const allowNativeRead = active && options.allowNativeFallback !== false
  const browserTabId =
    typeof observedState?.browserTabId === 'number'
      ? observedState.browserTabId
      : allowNativeRead
        ? browserTabIdForHandle(webContents) ?? webContents.id
        : webContents.id
  const browserWindowId =
    typeof observedState?.browserWindowId === 'number'
      ? observedState.browserWindowId
      : readNativeNumber(allowNativeRead, () => typed.browserWindowId, -1)
  const openerTabId =
    typeof observedState?.openerTabId === 'number'
      ? observedState.openerTabId
      : readNativeNumber(allowNativeRead, () => typed.openerTabId, -1)
  const pinned =
    typeof observedState?.pinned === 'boolean'
      ? observedState.pinned
      : readNativeBoolean(allowNativeRead, () => typed.pinned, fallbackPinned)
  const highlighted =
    typeof observedState?.highlighted === 'boolean'
      ? observedState.highlighted
      : readNativeBoolean(allowNativeRead, () => typed.highlighted, active)
  const groupId =
    typeof observedState?.groupId === 'number'
      ? observedState.groupId
      : readNativeNumber(allowNativeRead, () => typed.groupId, -1)
  const frozen =
    typeof observedState?.frozen === 'boolean'
      ? observedState.frozen
      : readNativeBoolean(allowNativeRead, () => typed.frozen, false)
  const discarded =
    typeof observedState?.discarded === 'boolean'
      ? observedState.discarded
      : readNativeBoolean(allowNativeRead, () => typed.discarded, false)
  const needsAttention =
    typeof observedState?.needsAttention === 'boolean'
      ? observedState.needsAttention
      : readNativeBoolean(allowNativeRead, () => typed.needsAttention, false)
  const autoDiscardable =
    typeof observedState?.autoDiscardable === 'boolean'
      ? observedState.autoDiscardable
      : readNativeBoolean(allowNativeRead, () => typed.autoDiscardable, true)
  const audible =
    typeof observedState?.audible === 'boolean'
      ? observedState.audible
      : readNativeBoolean(allowNativeRead, () => typed.audible, false)
  const muted =
    typeof observedState?.muted === 'boolean'
      ? observedState.muted
      : readNativeBoolean(allowNativeRead, () => typed.muted, false)
  const mediaCapture = normalizeBrowserTabMediaCaptureState(
    observedState?.mediaCapture ?? readNativeValue(allowNativeRead, () => typed.mediaCapture),
  )
  const topEdgeColor =
    observedState?.topEdgeColor !== undefined
      ? observedState.topEdgeColor
      : readNativeString(allowNativeRead, () => typed.topEdgeColor, '') || null
  const metadata = observedState?.metadata ?? readNativeValue(allowNativeRead, () => typed.metadata)
  const titleOverride = tabTitleOverrideFromMetadata(metadata)
  const displayMetadataTitle = displayMetadata?.displayTitle?.trim() || null
  const displayTitle = titleOverride ?? displayMetadataTitle
  const displayTitleSource: BrowserTabDisplayTitleSource | null = titleOverride
    ? 'user'
    : displayMetadata?.displayTitleSource ?? null
  const url = observedState?.url ?? readNativeString(allowNativeRead, () => webContents.url)
  const title = observedState?.title ?? readNativeString(allowNativeRead, () => webContents.title)
  const loading = observedState?.loading ?? readNativeBoolean(allowNativeRead, () => webContents.loading, false)
  const loadProgress =
    typeof observedState?.loadProgress === 'number'
      ? Number(observedState.loadProgress)
      : readNativeNumber(allowNativeRead, () => typed.loadProgress, loading ? 0.1 : 1)
  const favicons = getWebContentsFavicons(
    webContents,
    observedState,
    url,
    displayMetadata?.faviconStatus,
    displayMetadata?.faviconBadgeColor,
    displayMetadata?.faviconOverride,
    displayMetadata?.faviconTheme,
    allowNativeRead,
  )
  for (const favicon of favicons) {
    registerFaviconSourceForWebContents(favicon, webContents)
  }
  return {
    tabId: webContents.id,
    openerTabId,
    webContentsId: webContents.id,
    browserTabId,
    browserOpenerTabId: openerTabId,
    browserWindowId,
    url: toUserFacingInternalPageUrl(url),
    title,
    ...(displayTitle
      ? {
          displayTitle,
          displayTitleSource,
        }
      : {}),
    ...(displayMetadata?.faviconStatus ? { faviconStatus: displayMetadata.faviconStatus } : {}),
    ...(displayMetadata?.hoverPreviewText ? { hoverPreviewText: displayMetadata.hoverPreviewText } : {}),
    ...(displayMetadata?.diffStats ? { diffStats: displayMetadata.diffStats } : {}),
    navigationHistory: allowNativeRead ? navigationHistorySnapshotForWebContents(webContents) : undefined,
    active,
    pinned,
    highlighted,
    groupId,
    frozen,
    discarded,
    needsAttention,
    autoDiscardable,
    audible,
    muted,
    mediaCapture,
    loading: Boolean(loading),
    loadProgress,
    canGoBack: Boolean(observedState?.canGoBack ?? readNativeBoolean(allowNativeRead, () => webContents.canGoBack, false)),
    canGoForward: Boolean(observedState?.canGoForward ?? readNativeBoolean(allowNativeRead, () => webContents.canGoForward, false)),
    devToolsOpened: Boolean(observedState?.devToolsOpened ?? readNativeBoolean(allowNativeRead, () => typed.devToolsOpened, false)),
    favicons,
    topEdgeColor,
    metadata,
  }
}

function hasWebContentsNamespace(): boolean {
  const namespace = typeof window !== 'undefined' ? window.webContents : undefined
  return (
    !!namespace &&
    typeof namespace.createTab === 'function' &&
    typeof namespace.moveTabs === 'function' &&
    typeof namespace.duplicateTab === 'function' &&
    typeof namespace.setTabPinned === 'function' &&
    typeof namespace.groupTabs === 'function' &&
    typeof namespace.ungroupTabs === 'function' &&
    typeof namespace.getAll === 'function' &&
    typeof namespace.fromId === 'function' &&
    typeof namespace.restoreWindowSession === 'function' &&
    typeof namespace.onCurrentWindowChanged === 'function' &&
    typeof namespace.getCurrentWindowSnapshot === 'function' &&
    typeof namespace.onCurrentWindowSnapshotChanged === 'function' &&
    typeof namespace.validateCurrentWindowTabModel === 'function' &&
    typeof namespace.performTabTransaction === 'function' &&
    typeof namespace.applyTabTransaction === 'function' &&
    typeof namespace.onCurrentWindowLayoutChanged === 'function' &&
    typeof namespace.getTabLayoutSnapshot === 'function' &&
    typeof namespace.setTabLayoutSnapshot === 'function' &&
    typeof namespace.splitTabs === 'function' &&
    typeof namespace.splitTabWithNewTab === 'function' &&
    typeof namespace.unsplitTab === 'function' &&
    typeof namespace.setSplitSizes === 'function' &&
    typeof namespace.getTabGroups === 'function' &&
    typeof namespace.updateTabGroup === 'function' &&
    typeof namespace.moveTabGroup === 'function'
  )
}

function getWebContentsNamespace(): ElectronWebContentsNamespace {
  const namespace = typeof window !== 'undefined' ? window.webContents : undefined
  if (!namespace || !hasWebContentsNamespace()) {
    throw new Error('[browser-shell] required fork tab APIs are not available')
  }
  return namespace
}

function getNativeTabLayout(anchor?: BrowserShellElectronWebContentsRef | null): TabSlotsState {
  return readNativeTabLayout(getWebContentsNamespace(), anchor)
}

function getNativeTabLayoutSnapshot(
  anchor?: BrowserShellElectronWebContentsRef | null,
): NativeTabLayoutSnapshot {
  return readNativeTabLayoutSnapshot(getWebContentsNamespace(), anchor)
}

function setNativeTabLayoutSnapshot(
  layout: TabSlotsState,
  anchor?: BrowserShellElectronWebContentsRef | null,
): NativeTabLayoutSnapshot {
  return writeNativeTabLayoutSnapshot(getWebContentsNamespace(), layout, anchor)
}

function syncRestoredPinnedStateToHandles(
  handles: readonly WebContentsHandle[],
  pinnedTabIds: readonly number[],
  manager: TabManager,
): void {
  const pinnedTabIdSet = new Set(pinnedTabIds)
  for (const handle of handles) {
    const pinned = pinnedTabIdSet.has(handle.id)
    const typed = handle as BrowserWebContentsHandle
    if (typed.pinned !== pinned) {
      getWebContentsNamespace().setTabPinned(handle, pinned, { preserveOrder: true })
    }
    manager.updateObservedState(handle, { pinned })
  }
}

function siteDetailsSettingsUrlFor(currentUrl: string | undefined): string {
  const value = currentUrl?.trim() ?? ''
  if (!value) return SITE_DETAILS_SETTINGS_URL

  try {
    const parsed = new URL(value)
    const site = parsed.origin !== 'null' ? parsed.origin : value
    return `${SITE_DETAILS_SETTINGS_URL}${encodeURIComponent(site)}`
  } catch {
    return `${SITE_DETAILS_SETTINGS_URL}${encodeURIComponent(value)}`
  }
}

export function useContentViewRuntime(options: {
  initialUrl: string
  partition?: string
  profileId?: string
  enabled?: boolean
  offTheRecord?: boolean
  allowChromeHistory?: boolean
  allowChromeSettings?: boolean
  allowChromeWebUI?: boolean
  closeWindowOnLastTab?: boolean
  restoreSnapshot?: PersistedTabGroupsSnapshot | null
  onRestoreSnapshotConsumed?: () => void
  getTabChatRestoreMetadata?: (tab: BrowserTab) => PersistedTabChatRestoreMetadata | null | undefined
  onRestoredTabSnapshotEntries?: (entries: RestoredTabSnapshotEntry[]) => void
}) {
  const {
    initialUrl,
    partition,
    enabled = true,
    offTheRecord = false,
    allowChromeHistory = true,
    allowChromeSettings = true,
    allowChromeWebUI = true,
    closeWindowOnLastTab = false,
    restoreSnapshot = null,
    onRestoreSnapshotConsumed,
    getTabChatRestoreMetadata,
    onRestoredTabSnapshotEntries,
  } = options
  const managerRef = React.useRef<TabManager | null>(null)
  const devToolsModePreference = useDevToolsModePreference()
  const managerConfigRef = React.useRef<{
    allowChromeHistory: boolean
    allowChromeSettings: boolean
    allowChromeWebUI: boolean
    partition?: string
  } | null>(null)
  const activeContentViewRegistryRef = React.useRef<ActiveContentViewRegistry | null>(null)
  if (!activeContentViewRegistryRef.current) {
    activeContentViewRegistryRef.current = createActiveContentViewRegistry()
  }
  const activeContentViewRegistry = activeContentViewRegistryRef.current
  const previousActiveTabIdRef = React.useRef<number | null>(null)
  const previousLoadingRef = React.useRef<boolean>(false)
  const activeContentViewCommandCleanupRef = React.useRef<(() => void) | null>(null)
  const tearOutSourceClosePendingRef = React.useRef(false)
  const popupOpenListenersRef = React.useRef(new Set<(event: BrowserPopupOpenEvent) => void>())
  const newtabCommandStateRef = React.useRef<NewtabCommandHandlerState>({
    lastInternalPageMessage: null,
    handledCommandUrls: new Set(),
    handledDefaultBrowserRequestIds: new Set(),
    handledStartChatClientMessageIds: new Set(),
  })
  const closeBrowserTabFromInternalPageRef = React.useRef<((tabId: number) => void) | null>(null)
  const readyNewtabIdsRef = React.useRef<Set<number>>(new Set())
  const closingTabIdsRef = React.useRef<Set<number>>(new Set())
  const lastTabReplacementOwnerRef = React.useRef<number | null>(null)
  const lastTabWindowCloseInFlightRef = React.useRef(false)
  const autoLastTabReplacementIdRef = React.useRef<number | null>(null)
  const [terminalShortcutFocusTabId, setTerminalShortcutFocusTabId] = React.useState<number | null>(null)
  const terminalShortcutFocusTabIdRef = React.useRef<number | null>(null)
  terminalShortcutFocusTabIdRef.current = terminalShortcutFocusTabId
  const openUrlInSplitRef = React.useRef<(
    (url: string, options?: { anchorTabId?: number | null }) => Promise<number | null>
  ) | null>(null)
  const openUrlInTabRef = React.useRef<((url: string) => Promise<number | null>) | null>(null)
  const didAttemptRestoreRef = React.useRef(false)
  const restoreInFlightRef = React.useRef(false)
  const hostedPrintPreviewIdsRef = React.useRef<Set<number>>(new Set())
  const [managerVersion] = React.useState(0)
  const [activeTabId, setActiveTabId] = React.useState<number | null>(null)
  const activeTabIdStateDebugRef = React.useRef<number | null>(null)
  activeTabIdStateDebugRef.current = activeTabId
  const activeTabIdRef = React.useRef<number | null>(null)
  activeTabIdRef.current = activeTabId
  const pendingActiveTabIntentRef = React.useRef<PendingActiveTabIntent | null>(null)
  const tabSlotsRef = React.useRef<TabSlotsState>(EMPTY_TAB_SLOTS)
  const [tabSlots, setTabSlots] = React.useState<TabSlotsState>(EMPTY_TAB_SLOTS)
  tabSlotsRef.current = tabSlots
  const [tabGroups, setTabGroups] = React.useState<TabGroup[]>([])
  const [pinnedTabIds, setPinnedTabIds] = React.useState<number[]>([])
  const pinnedTabIdSetRef = React.useRef<ReadonlySet<number>>(new Set())
  const [editingTabGroupId, setEditingTabGroupId] = React.useState<string | null>(null)
  const [webContentsReady, setWebContentsReady] = React.useState(hasWebContentsNamespace)
  const [browser, setBrowser] = React.useState<BrowserState>(() => createInitialBrowserState(initialUrl))
  const browserDebugRef = React.useRef<BrowserState>(browser)
  browserDebugRef.current = browser
  const tabDisplayMetadataRef = React.useRef<Record<number, BrowserTabDisplayMetadata>>({})
  const [tabDisplayMetadataVersion, setTabDisplayMetadataVersion] = React.useState(0)
  const previousManagerSnapshotRef = React.useRef<TabManagerSnapshot | null>(null)
  const backgroundManagerSnapshotSyncTimerRef = React.useRef<number | null>(null)
  const nativeLayoutChangeSyncTimerRef = React.useRef<number | null>(null)
  const nativeHighlightSyncTimerRef = React.useRef<number | null>(null)
  const tabSessionSaveTimerRef = React.useRef<number | null>(null)
  const activeSwitchSyncQuietUntilMsRef = React.useRef(0)
  const splitLayoutMutationQuietUntilMsRef = React.useRef(0)
  const acceptedNativeLayoutRevisionRef = React.useRef(0)
  const activeGuestFocusRequestIdRef = React.useRef(0)
  const activeGuestFocusTimerIdsRef = React.useRef<number[]>([])
  const observedActiveTabUrlByIdRef = React.useRef(new Map<number, string>())

  const clearPendingActiveTabIntent = React.useCallback((targetTabId: number) => {
    if (pendingActiveTabIntentRef.current?.targetTabId === targetTabId) {
      pendingActiveTabIntentRef.current = null
    }
  }, [])

  const clearScheduledActiveGuestFocus = React.useCallback(() => {
    for (const timerId of activeGuestFocusTimerIdsRef.current) {
      window.clearTimeout(timerId)
    }
    activeGuestFocusTimerIdsRef.current = []
  }, [])

  const tryFocusActiveContentView = React.useCallback(
    (request: {
      reason: ActiveGuestFocusReason
      requestId: number
      targetTabId?: number | null
      targetUrl?: string | null
    }) => {
      if (request.requestId !== activeGuestFocusRequestIdRef.current) return false

      const activeTabIdNow = activeTabIdRef.current
      if (
        typeof request.targetTabId === 'number' &&
        activeTabIdNow !== request.targetTabId
      ) {
        recordBenchmarkEvent('activeGuestFocus.cancelled', {
          activeTabId: activeTabIdNow,
          reason: request.reason,
          targetTabId: request.targetTabId,
          targetUrl: request.targetUrl ?? null,
        })
        return true
      }

      const activeContentView = activeContentViewRegistry.getActive()
      const focusedGuest = focusTerminalContentView(
        asTerminalFocusTarget(activeContentView),
        request.targetUrl,
        { expectedWebContentsId: request.targetTabId ?? activeTabIdNow },
      ) || focusContentViewGuest(activeContentView)
      recordBenchmarkEvent('activeGuestFocus.attempt', {
        activeTabId: activeTabIdNow,
        focusedGuest,
        hasContentView: Boolean(activeContentView),
        reason: request.reason,
        targetTabId: request.targetTabId ?? null,
        targetUrl: request.targetUrl ?? null,
      })
      return focusedGuest
    },
    [activeContentViewRegistry],
  )

  const scheduleActiveContentViewFocus = React.useCallback(
    (request: {
      focusMode?: ActiveGuestFocusMode
      reason: ActiveGuestFocusReason
      targetTabId?: number | null
      targetUrl?: string | null
    }) => {
      const activeTabIdNow = activeTabIdRef.current
      activeGuestFocusRequestIdRef.current += 1
      const requestId = activeGuestFocusRequestIdRef.current
      clearScheduledActiveGuestFocus()

      if (!shouldFocusActiveGuest({
        activeTabId: activeTabIdNow,
        focusMode: request.focusMode,
        targetTabId: request.targetTabId,
        targetUrl: request.targetUrl,
      })) {
        recordBenchmarkEvent('activeGuestFocus.skipped', {
          activeTabId: activeTabIdNow,
          focusMode: request.focusMode ?? null,
          reason: request.reason,
          targetTabId: request.targetTabId ?? null,
          targetUrl: request.targetUrl ?? null,
        })
        return
      }

      for (const delayMs of ACTIVE_GUEST_FOCUS_RETRY_DELAYS_MS) {
        const timerId = window.setTimeout(() => {
          const completed = tryFocusActiveContentView({
            reason: request.reason,
            requestId,
            targetTabId: request.targetTabId,
            targetUrl: request.targetUrl,
          })
          if (completed) {
            clearScheduledActiveGuestFocus()
          }
        }, delayMs)
        activeGuestFocusTimerIdsRef.current.push(timerId)
      }
    },
    [clearScheduledActiveGuestFocus, tryFocusActiveContentView],
  )

  React.useEffect(() => clearScheduledActiveGuestFocus, [clearScheduledActiveGuestFocus])

  const scheduleBlankTabAddressBarFocus = React.useCallback((targetTabId: number) => {
    for (const delayMs of BLANK_TAB_ADDRESS_BAR_FOCUS_RETRY_DELAYS_MS) {
      window.setTimeout(() => {
        if (activeTabIdRef.current !== targetTabId) return
        window.dispatchEvent(new CustomEvent('browser-shell:focus-active-address-bar', {
          detail: { targetTabId },
        }))
      }, delayMs)
    }
  }, [])

  const managerConfig = {
    allowChromeHistory,
    allowChromeSettings,
    allowChromeWebUI,
    partition,
  }
  if (
    !managerRef.current ||
    !managerConfigRef.current ||
    managerConfigRef.current.partition !== managerConfig.partition ||
    managerConfigRef.current.allowChromeHistory !== managerConfig.allowChromeHistory ||
    managerConfigRef.current.allowChromeSettings !== managerConfig.allowChromeSettings ||
    managerConfigRef.current.allowChromeWebUI !== managerConfig.allowChromeWebUI
  ) {
    managerRef.current = new TabManager({ defaultUrl: initialUrl, ...managerConfig })
    managerConfigRef.current = managerConfig
  }

  const manager = managerRef.current
  React.useLayoutEffect(() => {
    manager.setDefaultUrl(initialUrl)
  }, [initialUrl, manager])

  const managerSnapshot = useTabManagerSnapshot(manager)
  const hasManagedAnyTabRef = React.useRef(false)

  React.useEffect(() => {
    if (!closeWindowOnLastTab) return
    if (managerSnapshot.tabs.length > 0) {
      hasManagedAnyTabRef.current = true
      return
    }
    if (!hasManagedAnyTabRef.current) return
    window.close()
  }, [closeWindowOnLastTab, managerSnapshot.tabs.length])

  React.useEffect(() => {
    const liveTabIds = new Set(managerSnapshot.tabs.map((handle) => handle.id))
    for (const tabId of readyNewtabIdsRef.current) {
      if (!liveTabIds.has(tabId)) readyNewtabIdsRef.current.delete(tabId)
    }
  }, [managerSnapshot.tabs])

  const getActiveWebContents = React.useCallback(() => {
    const id = activeTabId
    if (id === null) return null
    return manager.list().find((wc) => wc.id === id) ?? null
  }, [activeTabId, manager])

  const getWebContentsById = React.useCallback(
    (tabId: number | null | undefined) => {
      if (typeof tabId !== 'number') return null
      return manager.list().find((wc) => wc.id === tabId) ?? null
    },
    [manager],
  )

  React.useEffect(() => {
    const handleTerminalInterruptCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ browserTabId?: unknown }>).detail
      const browserTabId = typeof detail?.browserTabId === 'number' ? detail.browserTabId : null
      const wc = getWebContentsById(browserTabId) as BrowserWebContentsHandle | null
      if (!wc) return

      wc.sendToInternalPage?.('terminal:interrupt-command', {})
      wc.internalPages?.postMessage?.('terminal:interrupt-command', {})
      wc.internalPages?.send?.('terminal:interrupt-command', {})
    }

    window.addEventListener(TERMINAL_INTERRUPT_COMMAND_EVENT, handleTerminalInterruptCommand)
    return () => {
      window.removeEventListener(TERMINAL_INTERRUPT_COMMAND_EVENT, handleTerminalInterruptCommand)
    }
  }, [getWebContentsById])

  const getTargetWebContents = React.useCallback(
    (options?: BrowserTabActionOptions) => {
      return getWebContentsById(options?.tabId) ?? getActiveWebContents()
    },
    [getActiveWebContents, getWebContentsById],
  )

  const runNativeHighlightSync = React.useCallback((reason: string) => {
    const handles = manager.list()
    const currentActiveId = activeTabIdRef.current
    benchmarkTime(
      'nativeHighlight.idleSync',
      () => syncNativeHighlightedTab(handles, currentActiveId, (handle) => manager.observedState(handle)),
      { activeTabId: currentActiveId, tabCount: handles.length, reason },
    )
  }, [manager])

  const schedulePostInteractionNativeHighlightSync = React.useCallback((reason: string) => {
    if (nativeHighlightSyncTimerRef.current !== null) {
      window.clearTimeout(nativeHighlightSyncTimerRef.current)
    }
    nativeHighlightSyncTimerRef.current = window.setTimeout(() => {
      nativeHighlightSyncTimerRef.current = null
      runNativeHighlightSync(reason)
    }, ACTIVE_SWITCH_NATIVE_HIGHLIGHT_QUIET_MS)
  }, [runNativeHighlightSync])

  const logTabSelectionDebug = React.useCallback((event: string, detail: Record<string, unknown> = {}) => {
    const nowMs = window.performance.now()
    const pending = pendingActiveTabIntentRef.current
    const handles = manager.list()
    const browserSnapshot = browserDebugRef.current

    logTabFlickerDebug(event, {
      ...detail,
      activeSwitchQuietRemainingMs: Math.max(0, Math.round(activeSwitchSyncQuietUntilMsRef.current - nowMs)),
      activeTabIdRef: activeTabIdRef.current,
      activeTabIdState: activeTabIdStateDebugRef.current,
      browserActiveTabIds: browserSnapshot.tabs.filter((tab) => tab.active).map((tab) => tab.tabId),
      browserHighlightedTabIds: browserSnapshot.tabs.filter((tab) => tab.highlighted).map((tab) => tab.tabId),
      browserTabIds: browserSnapshot.tabs.map((tab) => tab.tabId),
      handles: handles.map((handle, index) => {
        const typed = handle as BrowserWebContentsHandle
        const observed = manager.observedState(handle)
        return {
          id: handle.id,
          index,
          nativeHighlighted: typed.highlighted ?? null,
          observedHighlighted: observed?.highlighted ?? null,
          pinned: observed?.pinned ?? typed.pinned ?? false,
          title: observed?.title ?? typed.title ?? '',
          url: observed?.url ?? typed.url ?? '',
        }
      }),
      nativeHighlightSyncPending: nativeHighlightSyncTimerRef.current !== null,
      pendingActiveIntent: pending
        ? {
            expiresInMs: Math.round(pending.expiresAtMs - nowMs),
            targetTabId: pending.targetTabId,
          }
        : null,
      tabSlots: summarizeTabSlotsForFlickerDebug(tabSlotsRef.current),
    })
  }, [manager])

  const clearAutoLastTabReplacement = React.useCallback((reason: string, tabId?: number | null) => {
    const replacementTabId = autoLastTabReplacementIdRef.current
    if (replacementTabId === null) return
    if (typeof tabId === 'number' && tabId !== replacementTabId) {
      return
    }
    autoLastTabReplacementIdRef.current = null
    logTabSelectionDebug('auto-last-tab-replacement.clear', {
      reason,
      replacementTabId,
    })
  }, [logTabSelectionDebug])

  React.useEffect(() => {
    const replacementTabId = autoLastTabReplacementIdRef.current
    if (replacementTabId === null) return
    const tabs = managerSnapshot.tabs
    if (tabs.length > 1) {
      clearAutoLastTabReplacement('tab-count-increased', replacementTabId)
      return
    }
    if (tabs.length === 1 && tabs[0]?.id !== replacementTabId) {
      clearAutoLastTabReplacement('replacement-tab-missing', replacementTabId)
    }
  }, [clearAutoLastTabReplacement, managerSnapshot.tabs])

  React.useEffect(() => {
    const replacementTabId = autoLastTabReplacementIdRef.current
    if (replacementTabId === null) return
    const replacementHandle = managerSnapshot.tabs.find((handle) => handle.id === replacementTabId)
    if (!replacementHandle) return

    const observed = managerSnapshot.observedStates.get(replacementHandle)
    const currentUrl = observed?.url ?? toUserFacingInternalPageUrl(replacementHandle.url)
    const replacementUrl = toUserFacingInternalPageUrl(resolveInternalPageAlias(initialUrl))
    if (!currentUrl || currentUrl === 'about:blank' || currentUrl === 'about:srcdoc') return
    if (currentUrl !== replacementUrl) {
      clearAutoLastTabReplacement('replacement-tab-navigated', replacementTabId)
    }
  }, [clearAutoLastTabReplacement, initialUrl, managerSnapshot])

  const markPendingActiveTabIntent = React.useCallback((targetTabId: number) => {
    const nowMs = window.performance.now()
    const quietUntilMs = nowMs + ACTIVE_SWITCH_SYNC_QUIET_MS
    pendingActiveTabIntentRef.current = {
      targetTabId,
      expiresAtMs: nowMs + PENDING_ACTIVE_TAB_INTENT_MS,
    }
    activeSwitchSyncQuietUntilMsRef.current = Math.max(
      activeSwitchSyncQuietUntilMsRef.current,
      quietUntilMs,
    )
    schedulePostInteractionNativeHighlightSync('pending-active-tab-intent-native-highlight-idle')
    logTabSelectionDebug('pending-intent.mark', {
      expiresInMs: PENDING_ACTIVE_TAB_INTENT_MS,
      quietInMs: ACTIVE_SWITCH_SYNC_QUIET_MS,
      targetTabId,
    })
  }, [logTabSelectionDebug, schedulePostInteractionNativeHighlightSync])

  const syncTabs = React.useCallback(
    (
      overrides: Partial<Pick<BrowserTab, 'loading' | 'canGoBack' | 'canGoForward'>> = {},
      activeTabIdOverride?: number | null,
      syncOptions: SyncTabsOptions = {},
    ) => {
      const syncStartedAtMs = window.performance.now()
      const handles = manager.list()
      const previousActiveTabId = activeTabIdRef.current
      const requestedActiveId =
        activeTabIdOverride !== undefined ? activeTabIdOverride : previousActiveTabId
      const handleIds = handles.map((handle) => handle.id)
      const pendingActiveTargetId = targetActiveTabIdForPendingIntent(
        pendingActiveTabIntentRef.current,
        handleIds,
        syncStartedAtMs,
      )
      const currentActiveId =
        pendingActiveTargetId ??
        (requestedActiveId !== null && handleIds.includes(requestedActiveId)
          ? requestedActiveId
          : handles[0]?.id ?? null)
      logTabSelectionDebug('syncTabs.resolve-active', {
        activeTabIdOverride: activeTabIdOverride ?? null,
        currentActiveId,
        handleIds,
        pendingActiveTargetId,
        previousActiveTabId,
        reason: syncOptions.reason ?? 'unspecified',
        requestedActiveId,
      })
      if (currentActiveId !== previousActiveTabId) {
        activeTabIdRef.current = currentActiveId
        setActiveTabId(currentActiveId)
        schedulePostInteractionNativeHighlightSync('sync-tabs-active-change-native-highlight-idle')
      }
      if (syncOptions.syncNativeHighlight === true) {
        runNativeHighlightSync(syncOptions.reason ?? 'syncTabs')
      } else {
        recordBenchmarkEvent('syncTabs.syncNativeHighlightedTab.skipped', {
          activeTabId: currentActiveId,
          tabCount: handles.length,
          reason: syncOptions.reason ?? 'unspecified',
        })
      }

      const orderedTabs = benchmarkTime(
        'syncTabs.deriveOrderedTabs',
        () => handles.map((wc) =>
          tabFromWebContents(
            wc,
            currentActiveId,
            manager.observedState(wc),
            pinnedTabIdSetRef.current.has(wc.id),
            tabDisplayMetadataRef.current[wc.id],
            { allowNativeFallback: false },
          ),
        ),
        { activeTabId: currentActiveId, tabCount: handles.length },
      )
      const forkPinnedTabIds = orderedTabs
        .filter((tab) => tab.pinned)
        .map((tab) => tab.tabId)
      const currentPinnedTabIds = Array.from(pinnedTabIdSetRef.current)
      if (
        forkPinnedTabIds.length !== currentPinnedTabIds.length ||
        forkPinnedTabIds.some((tabId, index) => tabId !== currentPinnedTabIds[index])
      ) {
        pinnedTabIdSetRef.current = new Set(forkPinnedTabIds)
          setPinnedTabIds(forkPinnedTabIds)
      }
      const orderedTabIds = orderedTabs.map((tab) => tab.tabId)
            setTabSlots((prev) =>
        benchmarkTime(
          'syncTabs.setTabSlots.reducer',
          () => {
            const next = tabSlotsFromTabIds(
              orderedTabIds,
              currentActiveId,
              prev,
            )
            return next
          },
          { activeTabId: currentActiveId, tabCount: orderedTabs.length },
        ),
      )

      setBrowser((prev) => {
        return benchmarkTime(
          'syncTabs.setBrowser.reducer',
          () => {
            const activeTab = orderedTabs.find((tab) => tab.active) ?? null
            const next = {
              ...prev,
              ready: handles.length > 0,
              loading: Boolean(activeTab ? (overrides.loading ?? activeTab.loading) : false),
              loadProgress: activeTab?.loadProgress ?? 1,
              canGoBack: Boolean(activeTab ? (overrides.canGoBack ?? activeTab.canGoBack) : false),
              canGoForward: Boolean(activeTab ? (overrides.canGoForward ?? activeTab.canGoForward) : false),
              devToolsOpened: Boolean(activeTab?.devToolsOpened),
              tabs: orderedTabs,
              currentUrl: activeTab?.url || prev.currentUrl,
              title: activeTab?.title || prev.title,
            }
            return browserStatesEqual(prev, next) ? prev : next
          },
          { activeTabId: currentActiveId, tabCount: orderedTabs.length },
        )
      })

      benchmarkTime(
        'syncTabs.pruneCaches',
        () => {
          const liveTabIds = new Set(orderedTabs.map((tab) => tab.tabId))
          const staleMetadataTabIds = Object.keys(tabDisplayMetadataRef.current)
            .map(Number)
            .filter((tabId) => !liveTabIds.has(tabId))
          if (staleMetadataTabIds.length > 0) {
            const nextMetadata = { ...tabDisplayMetadataRef.current }
            for (const tabId of staleMetadataTabIds) delete nextMetadata[tabId]
            tabDisplayMetadataRef.current = nextMetadata
          }
          pruneProjectGitDiffTabStats(liveTabIds)
          pruneTabThumbnails(liveTabIds)
          pruneTabPreviewSources(liveTabIds)
        },
        { activeTabId: currentActiveId, tabCount: orderedTabs.length },
      )
      recordBenchmarkDuration(
        'syncTabs.total',
        syncStartedAtMs,
        { activeTabId: currentActiveId, tabCount: orderedTabs.length },
      )
    },
    [logTabSelectionDebug, manager, runNativeHighlightSync, schedulePostInteractionNativeHighlightSync, setTabSlots],
  )
  const syncTabsRef = React.useRef(syncTabs)
  syncTabsRef.current = syncTabs

  const scheduleDeferredSyncTabs = React.useCallback((delayMs: number, syncOptions: SyncTabsOptions) => {
    if (backgroundManagerSnapshotSyncTimerRef.current !== null) {
      window.clearTimeout(backgroundManagerSnapshotSyncTimerRef.current)
    }
    backgroundManagerSnapshotSyncTimerRef.current = window.setTimeout(() => {
      backgroundManagerSnapshotSyncTimerRef.current = null
      syncTabsRef.current({}, undefined, syncOptions)
    }, delayMs)
  }, [])

  const scheduleDeferredNativeLayoutSync = React.useCallback((delayMs: number) => {
    if (nativeLayoutChangeSyncTimerRef.current !== null) {
      window.clearTimeout(nativeLayoutChangeSyncTimerRef.current)
    }
    nativeLayoutChangeSyncTimerRef.current = window.setTimeout(() => {
      nativeLayoutChangeSyncTimerRef.current = null
      const snapshot = getNativeTabLayoutSnapshot(activeTabIdRef.current)
      const decision = evaluateNativeTabLayoutEvent({
        currentLayout: tabSlotsRef.current,
        nextLayout: snapshot.layout,
        eventRevision: snapshot.revision,
        acceptedRevision: acceptedNativeLayoutRevisionRef.current,
      })
      if (decision.status === 'stale') {
                return
      }
      acceptedNativeLayoutRevisionRef.current = decision.nextAcceptedRevision
            if (!decision.wouldChangeState) return
      setTabSlots(snapshot.layout)
    }, delayMs)
  }, [setTabSlots])

  const hostPrintPreviewSurface = React.useCallback(
    async (
      previewHandle: WebContentsHandle,
      ownerHandle: BrowserWebContentsHandle | null,
    ): Promise<boolean> => {
      if (
        previewHandle.isDestroyed ||
        hostedPrintPreviewIdsRef.current.has(previewHandle.id) ||
        typeof window.browserShell?.showPrintPreviewSurface !== 'function'
      ) {
        return false
      }

      const becamePrintPreview = await waitForPrintPreviewUrl(previewHandle)
      if (!becamePrintPreview || previewHandle.isDestroyed) return false

      hostedPrintPreviewIdsRef.current.add(previewHandle.id)
      let cleanupHostedPreviewListeners: (() => void) | null = null
      try {
        const previewBrowserTabId = browserTabIdForHandle(previewHandle) ?? previewHandle.id
        const ownerTabId = browserTabIdForHandle(ownerHandle) ?? ownerHandle?.id ?? null
        const closeHostedPreviewSurface = () => {
          cleanupHostedPreviewListeners?.()
          hostedPrintPreviewIdsRef.current.delete(previewHandle.id)
          void window.browserShell.closePrintPreviewSurface({
            previewBrowserTabId,
            previewWebContentsId: previewHandle.id,
          }).catch((error) => {
            console.warn('[browser-shell] print preview BrowserSurface close request failed', error)
          })
        }
        const cleanupHostedPreviewListenersForHandle = () => {
          previewHandle.removeEventListener('close', closeHostedPreviewSurface)
          previewHandle.removeEventListener('destroyed', cleanupHostedPreviewListenersForHandle)
        }
        cleanupHostedPreviewListeners = cleanupHostedPreviewListenersForHandle
        previewHandle.addEventListener('close', closeHostedPreviewSurface, { once: true })
        previewHandle.addEventListener('destroyed', cleanupHostedPreviewListenersForHandle, { once: true })
        const response = await window.browserShell.showPrintPreviewSurface({
          previewBrowserTabId,
          previewWebContentsId: previewHandle.id,
          ownerTabId,
        })
        if (!response.success) {
          if (response.error) {
            console.warn('[browser-shell] print preview surface fallback to tab', response.error)
          }
          cleanupHostedPreviewListeners()
          hostedPrintPreviewIdsRef.current.delete(previewHandle.id)
          return false
        }

        manager.removeWithoutDestroy(previewHandle)
        setTabSlots((prev) => removeTabFromSlots(prev, previewHandle.id).state)
        if (ownerHandle && !ownerHandle.isDestroyed) {
          setActiveTabId(ownerHandle.id)
          syncTabs({}, ownerHandle.id)
        } else {
          syncTabs()
        }
        return true
      } catch (error) {
        cleanupHostedPreviewListeners?.()
        hostedPrintPreviewIdsRef.current.delete(previewHandle.id)
        console.error('[browser-shell] print preview surface failed', error)
        return false
      }
    },
    [manager, setTabSlots, syncTabs],
  )

  const setTabDisplayMetadata = React.useCallback((
    tabId: number,
    metadata: BrowserTabDisplayMetadata | null,
  ) => {
    const normalizedTitle = metadata?.displayTitle?.trim() || null
    const faviconOverride = metadata?.faviconOverride?.trim() || null
    const faviconStatus = metadata?.faviconStatus ?? null
    const faviconBadgeColor = metadata?.faviconBadgeColor?.trim() || null
    const faviconTheme: BrowserTabFaviconTheme | null = metadata?.faviconTheme === 'dark' ? 'dark' : null
    const hoverPreviewText = metadata?.hoverPreviewText?.trim() || null
    const rawDiffStats = metadata?.diffStats ?? null
    const diffStats = rawDiffStats
      ? {
          additions: Math.max(0, Number(rawDiffStats.additions) || 0),
          deletions: Math.max(0, Number(rawDiffStats.deletions) || 0),
        }
      : null
    const next = normalizedTitle || faviconStatus || faviconOverride || faviconTheme || hoverPreviewText || diffStats
      ? {
          ...(normalizedTitle ? { displayTitle: normalizedTitle } : {}),
          displayTitleSource: metadata?.displayTitleSource ?? null,
          faviconOverride,
          faviconStatus,
          faviconBadgeColor,
          faviconTheme,
          hoverPreviewText,
          diffStats,
        }
      : null
    const current = tabDisplayMetadataRef.current[tabId] ?? null

    if (
      (current?.displayTitle ?? null) === (next?.displayTitle ?? null) &&
      (current?.displayTitleSource ?? null) === (next?.displayTitleSource ?? null) &&
      (current?.faviconOverride ?? null) === (next?.faviconOverride ?? null) &&
      (current?.faviconStatus ?? null) === (next?.faviconStatus ?? null) &&
      (current?.faviconBadgeColor ?? null) === (next?.faviconBadgeColor ?? null) &&
      (current?.faviconTheme ?? null) === (next?.faviconTheme ?? null) &&
      (current?.hoverPreviewText ?? null) === (next?.hoverPreviewText ?? null) &&
      (current?.diffStats?.additions ?? null) === (next?.diffStats?.additions ?? null) &&
      (current?.diffStats?.deletions ?? null) === (next?.diffStats?.deletions ?? null)
    ) {
      return
    }

    if (next) {
      tabDisplayMetadataRef.current = {
        ...tabDisplayMetadataRef.current,
        [tabId]: next,
      }
    } else {
      const nextMetadata = { ...tabDisplayMetadataRef.current }
      delete nextMetadata[tabId]
      tabDisplayMetadataRef.current = nextMetadata
    }
    setTabDisplayMetadataVersion((version) => version + 1)
  }, [])

  React.useEffect(() => {
    syncTabsRef.current()
  }, [tabDisplayMetadataVersion])

  const setTabTitleOverride = React.useCallback((tabId: number, title: string | null | undefined): boolean => {
    const webContents = getWebContentsById(tabId)
    if (!webContents || webContents.isDestroyed) return false

    let nativeMetadata: unknown
    try {
      nativeMetadata = (webContents as BrowserWebContentsHandle).metadata
    } catch {
      nativeMetadata = undefined
    }
    const currentMetadata = manager.observedState(webContents)?.metadata ?? nativeMetadata
    const nextMetadata = metadataWithTabTitleOverride(currentMetadata, title)
    const setMetadata = (webContents as BrowserWebContentsHandle).setMetadata
    if (typeof setMetadata !== 'function') {
      console.warn('[browser-shell] cannot rename tab; native tab metadata API is unavailable', { tabId })
      return false
    }

    try {
      if (setMetadata.call(webContents, nextMetadata) === false) return false
    } catch (error) {
      console.warn('[browser-shell] failed to update native tab title metadata', { error, tabId })
      return false
    }

    manager.updateObservedState(webContents, { metadata: nextMetadata })
    syncTabsRef.current({}, undefined, { reason: 'tab-title-override' })
    return true
  }, [getWebContentsById, manager])

  const reorderManagerToTabIds = React.useCallback(
    (orderedTabIds: readonly number[]) => {
      const handleById = new Map(manager.list().map((handle) => [handle.id, handle]))
      const orderedHandles: WebContentsHandle[] = []
      for (const tabId of orderedTabIds) {
        const handle = handleById.get(tabId)
        if (handle) orderedHandles.push(handle)
      }
      manager.reorder(orderedHandles)
    },
    [manager],
  )

  const reorderTab = React.useCallback(
    (tabId: number, newIndex: number) => {
      const wc = manager.list().find((candidate) => candidate.id === tabId)
      if (!wc) return
      const slot = findSlotContainingTab(tabSlots, tabId)
      const slotIndex = slot ? tabSlots.slots.findIndex((candidate) => candidate.id === slot.id) : -1
      if (slot && slotIndex >= 0) {
        const nextSlots = moveSlotContainingTab(tabSlots, tabId, newIndex)
        setTabSlots(nextSlots)
        const orderedSlotTabs = nextSlots.slots.flatMap((candidate) => visibleTabIds(candidate.root))
        reorderManagerToTabIds(orderedSlotTabs)
      } else {
        manager.move(wc, newIndex)
      }
      syncTabs()
    },
    [manager, reorderManagerToTabIds, setTabSlots, syncTabs, tabSlots],
  )

  const reorderTabBlock = React.useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      const uniqueTabIds = Array.from(new Set(tabIds))
      if (uniqueTabIds.length === 0) return
      const handles = manager.list()
      const liveTabIds = handles.map((handle) => handle.id)
      const blockTabIds = liveTabIds.filter((tabId) => uniqueTabIds.includes(tabId))
      if (blockTabIds.length === 0) return

      const nextOrder = moveTabIdBlockInOrder(liveTabIds, blockTabIds, newIndex)

      reorderManagerToTabIds(nextOrder)

      setTabSlots((prev) => orderTabSlotsByTabIds(prev, nextOrder))
      setTabGroups((prev) => pruneTabGroups(prev, nextOrder))
      syncTabs()
    },
    [manager, reorderManagerToTabIds, setTabSlots, syncTabs],
  )

  const reorderTabGroup = React.useCallback(
    (groupId: string, newIndex: number, options: ReorderTabGroupOptions = {}) => {
      const group = tabGroups.find((candidate) => candidate.id === groupId)
      if (!group) {
        return
      }
      const targetPinned = options.pinned ?? group.pinned === true
      const targetGroupModel = options.pinned === undefined
        ? group
        : setTabGroupPinnedModel([group], groupId, options.pinned)[0] ?? group
      const liveTabIds = manager.list().map((handle) => handle.id)
      const groupTabIds = liveTabIds.filter((tabId) => group.tabIds.includes(tabId))
      if (groupTabIds.length === 0) {
        const nativeGroupId = resolveNativeTabGroupId(group)
        if (
          !targetPinned &&
          isProjectFolderTabGroup(group) &&
          typeof options.normalGroupOrderIndex === 'number'
        ) {
          const nextOrderIndex = Math.max(0, Math.floor(options.normalGroupOrderIndex))
          if (nativeGroupId !== null) {
            try {
              getWebContentsNamespace().moveTabGroup(nativeGroupId, newIndex)
              const nativeGroupModel = {
                ...group,
                emptyGroupOrderIndex: nextOrderIndex,
                nativeGroupId,
              }
              delete nativeGroupModel.pinned
              getWebContentsNamespace().updateTabGroup(nativeGroupId, {
                ...nativeTabGroupTitleProperties(nativeGroupModel),
              })
            } catch (error) {
              console.warn('[browser-shell] failed to move empty native tab group', error)
            }
          }
          setTabGroups((prev) => {
            const nextGroups = prev.map((candidate) => {
              if (candidate.id !== groupId) return candidate
              const nextGroup = {
                ...candidate,
                emptyGroupOrderIndex: nextOrderIndex,
                ...(nativeGroupId !== null ? { nativeGroupId } : {}),
              }
              delete nextGroup.pinned
              return nextGroup
            })
            return nextGroups
          })
          syncTabs()
          return
        }
        if (
          targetPinned &&
          isProjectFolderTabGroup(group) &&
          typeof options.pinnedGroupIndex === 'number'
        ) {
          if (nativeGroupId !== null) {
            try {
              getWebContentsNamespace().moveTabGroup(nativeGroupId, newIndex)
              getWebContentsNamespace().updateTabGroup(nativeGroupId, {
                ...nativeTabGroupTitleProperties({ ...targetGroupModel, nativeGroupId }),
              })
            } catch (error) {
              console.warn('[browser-shell] failed to move empty native tab group', error)
            }
          }
          setTabGroups((prev) => {
            const pinnedGroups = setTabGroupPinnedModel(prev, groupId, true)
            const nextGroups = reorderPinnedTabGroupOrder(pinnedGroups, groupId, options.pinnedGroupIndex ?? 0)
            return nextGroups
          })
          syncTabs()
          return
        }
        if (!targetPinned && nativeGroupId !== null) {
          try {
            const movedGroup = getWebContentsNamespace().moveTabGroup(nativeGroupId, newIndex)
            const nextOrderIndex = typeof movedGroup.index === 'number'
              ? movedGroup.index
              : Math.max(0, Math.floor(options.normalGroupOrderIndex ?? newIndex))
            const nativeGroupModel = {
              ...group,
              emptyGroupOrderIndex: nextOrderIndex,
              nativeGroupId,
            }
            delete nativeGroupModel.pinned
            getWebContentsNamespace().updateTabGroup(nativeGroupId, {
              ...nativeTabGroupTitleProperties(nativeGroupModel),
            })
            setTabGroups((prev) => prev.map((candidate) => {
              if (candidate.id !== groupId) return candidate
              const nextGroup = {
                ...candidate,
                emptyGroupOrderIndex: nextOrderIndex,
                nativeGroupId,
              }
              delete nextGroup.pinned
              return nextGroup
            }))
            syncTabs()
            return
          } catch (error) {
            console.warn('[browser-shell] failed to move empty native tab group', error)
          }
        }
        return
      }
      const nextOrder = moveTabIdBlockInOrder(liveTabIds, groupTabIds, newIndex)
      logSidebarDragDebugAlways('runtime:reorder-tab-group:start', {
        group: {
          id: group.id,
          kind: group.kind ?? null,
          managed: group.managed ?? false,
          nativeGroupId: group.nativeGroupId ?? null,
          pinned: group.pinned ?? false,
          tabIds: group.tabIds,
        },
        groupId,
        groupTabIds,
        liveTabIds,
        newIndex,
        nextOrder,
        tabGroups: summarizeRuntimeTabGroupsDetailed(tabGroups),
      })
      const nativeGroupId = resolveNativeTabGroupId(group)
      let movedNativeGroup = false
      let nextNativeOrderIndex: number | undefined
      if (nativeGroupId !== null) {
        try {
          const movedGroup = getWebContentsNamespace().moveTabGroup(nativeGroupId, newIndex)
          nextNativeOrderIndex = typeof movedGroup?.index === 'number'
            ? movedGroup.index
            : newIndex
          movedNativeGroup = true
        } catch (error) {
          console.warn('[browser-shell] failed to move native tab group', error)
        }
      }
      const handleById = new Map(manager.list().map((handle) => [handle.id, handle]))
      const orderedHandles: WebContentsHandle[] = []
      for (const tabId of nextOrder) {
        const handle = handleById.get(tabId)
        if (handle) orderedHandles.push(handle)
      }
      if (movedNativeGroup) {
        manager.reorderLocal(orderedHandles)
      } else {
        reorderManagerToTabIds(nextOrder)
      }
      logSidebarDragDebugAlways('runtime:reorder-tab-group:manager-updated', {
        groupId,
        liveTabIds,
        managerOrderAfter: manager.list().map((handle) => handle.id),
        movedNativeGroup,
        nativeGroupId,
        newIndex,
        nextOrder,
      })
      if (nativeGroupId !== null) {
        try {
          getWebContentsNamespace().updateTabGroup(nativeGroupId, {
            ...nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(
              {
                ...targetGroupModel,
                nativeGroupId,
                ...(typeof nextNativeOrderIndex === 'number' ? { nativeOrderIndex: nextNativeOrderIndex } : {}),
              },
              groupTabIds,
            )),
          })
        } catch (error) {
          console.warn('[browser-shell] failed to clear filled native tab group metadata', error)
        }
      }
      const nextSlotsState = orderTabSlotsByTabIds(tabSlotsRef.current, nextOrder)
      tabSlotsRef.current = nextSlotsState
      setTabSlots(nextSlotsState)
      setTabGroups((prev) => {
        const prunedGroups = pruneTabGroups(prev, nextOrder)
        const shouldReorderPinnedProjectGroupModel =
          targetPinned &&
          isProjectFolderTabGroup(group) &&
          typeof options.pinnedGroupIndex === 'number'
        const targetPinnedGroups = options.pinned === undefined
          ? prunedGroups
          : setTabGroupPinnedModel(prunedGroups, groupId, options.pinned)
        const nextGroups = shouldReorderPinnedProjectGroupModel
          ? reorderPinnedTabGroupOrder(targetPinnedGroups, groupId, options.pinnedGroupIndex ?? 0)
          : targetPinnedGroups
        return nextGroups.map((candidate) => {
          if (candidate.id !== groupId) return candidate
          const nextGroup = {
            ...candidate,
            ...(nativeGroupId !== null ? { nativeGroupId } : {}),
            ...(typeof nextNativeOrderIndex === 'number' ? { nativeOrderIndex: nextNativeOrderIndex } : {}),
          }
          if (nextGroup.tabIds.length > 0) delete nextGroup.emptyGroupOrderIndex
          return nextGroup
        })
      })
      syncTabs()
    },
    [manager, reorderManagerToTabIds, setTabSlots, syncTabs, tabGroups],
  )

  const moveTabToSidebarSlot = React.useCallback(
    (
      tabIds: readonly number[],
      newIndex: number,
      targetGroup: TabGroupMembershipTarget,
    ) => {
      const uniqueTabIds = Array.from(new Set(tabIds))
      const primaryTabId = uniqueTabIds[0]
      if (primaryTabId === undefined) return

      const handles = manager.list()
      const liveTabIds = handles.map((handle) => handle.id)
      const blockTabIds = liveTabIds.filter((tabId) => uniqueTabIds.includes(tabId))
      if (blockTabIds.length === 0) return

      const targetGroupRecord = targetGroup
        ? tabGroups.find((group) => group.id === targetGroup.groupId) ?? null
        : null
      const nextOrder = targetGroupRecord
        ? orderTabIdsForGroupTabIndex(
            liveTabIds,
            blockTabIds,
            targetGroupRecord.tabIds,
            targetGroup?.tabIndex,
          )
        : moveTabIdBlockInOrder(liveTabIds, blockTabIds, newIndex)

      logSidebarDragDebug('runtime:move-tab-to-sidebar-slot', {
        blockTabIds,
        liveTabIds,
        newIndex,
        nextOrder,
        targetGroup,
        targetGroupRecord: targetGroupRecord
          ? {
              id: targetGroupRecord.id,
              pinned: Boolean(targetGroupRecord.pinned),
              tabIds: targetGroupRecord.tabIds,
            }
          : null,
        uniqueTabIds,
      })

      reorderManagerToTabIds(nextOrder)

      try {
        const nativeGroupId = resolveNativeTabGroupId(targetGroupRecord ?? targetGroup?.groupId ?? null)
        if (targetGroup && nativeGroupId !== null) {
          getWebContentsNamespace().groupTabs(uniqueTabIds, {
            groupId: nativeGroupId,
            index: targetGroup.tabIndex,
          })
        } else if (!targetGroup) {
          getWebContentsNamespace().ungroupTabs(uniqueTabIds)
        }
      } catch (error) {
        console.warn('[browser-shell] failed to sync native sidebar tab grouping', error)
      }

      setTabSlots((prev) => orderTabSlotsByTabIds(prev, nextOrder))
      setTabGroups((prev) => {
        const next = pruneTabGroups(moveTabGroupMembershipBlock(prev, uniqueTabIds, targetGroup), nextOrder)
        return preserveEmptyProjectFolderOrderAfterRemovingTabs(
          prev,
          next,
          liveTabIds,
          uniqueTabIds,
        )
      })
      syncTabs()
    },
    [manager, reorderManagerToTabIds, setTabSlots, syncTabs, tabGroups],
  )

  const captureActiveTab = React.useCallback(async () => {
    if (!activeTabId) return null
    return captureActiveTabThumbnail(activeContentViewRegistry.getActive(), activeTabId)
  }, [activeContentViewRegistry, activeTabId])

  React.useEffect(() => {
    if (!enabled || browser.tabs.length <= 1) return

    let cancelled = false
    const timeoutId = window.setTimeout(() => {
      void (async () => {
        let warmed = 0
        for (const tab of browser.tabs) {
          if (cancelled || warmed >= TAB_PREVIEW_WARM_MAX_TABS) break
          if (tab.tabId === activeTabId) continue
          const cachedPreview = getCachedTabPreviewSource(tab)
          if (hasRealTabPreviewSource(cachedPreview)) continue
          const wc = getWebContentsById(tab.tabId)
          if (!wc || wc.isDestroyed) continue
          warmed += 1
          recordBenchmarkEvent('tabPreviewWarm.start', { tabId: tab.tabId })
          void ensureTabPreviewSource(wc, tab).then((preview) => {
            recordBenchmarkEvent(preview ? 'tabPreviewWarm.ready' : 'tabPreviewWarm.miss', {
              tabId: tab.tabId,
            })
          })
          await wait(TAB_PREVIEW_WARM_BETWEEN_TABS_MS)
        }
      })()
    }, TAB_PREVIEW_WARM_START_DELAY_MS)

    return () => {
      cancelled = true
      window.clearTimeout(timeoutId)
    }
  }, [activeTabId, browser.tabs, enabled, getWebContentsById])

  const updateWebContentsObservedState = React.useCallback(
    (tabId: number, state: WebContentsObservedState) => {
      const wc = getWebContentsById(tabId)
      if (!wc) return
      manager.updateObservedState(wc, state)
    },
    [getWebContentsById, manager],
  )

  React.useEffect(() => {
    if (!enabled || webContentsReady) return

    let cancelled = false
    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const check = () => {
      if (cancelled) return
      if (hasWebContentsNamespace()) {
        setWebContentsReady(true)
        return
      }
      timeoutId = setTimeout(check, 25)
    }

    void customElements.whenDefined('contentview').then(check, check)
    check()

    return () => {
      cancelled = true
      if (timeoutId !== null) clearTimeout(timeoutId)
    }
  }, [enabled, webContentsReady])

  React.useEffect(() => {
    const previousSnapshot = previousManagerSnapshotRef.current
    previousManagerSnapshotRef.current = managerSnapshot
    const syncImmediately = shouldSyncManagerSnapshotImmediately(
      previousSnapshot,
      managerSnapshot,
      activeTabId,
    )
    const structuralSyncChange = managerSnapshotHasStructuralSyncChange(
      previousSnapshot,
      managerSnapshot,
      activeTabId,
    )
    const nowMs = window.performance.now()
    const insideActiveSwitchQuietWindow =
      syncImmediately &&
      !structuralSyncChange &&
      nowMs < activeSwitchSyncQuietUntilMsRef.current
    const insideSplitLayoutMutationQuietWindow =
      syncImmediately &&
      nowMs < splitLayoutMutationQuietUntilMsRef.current
    logTabSelectionDebug('managerSnapshot.effect', {
      insideActiveSwitchQuietWindow,
      insideSplitLayoutMutationQuietWindow,
      nextIds: managerSnapshot.tabs.map((handle) => handle.id),
      previousIds: previousSnapshot?.tabs.map((handle) => handle.id) ?? null,
      structuralSyncChange,
      syncImmediately,
    })

    if (!syncImmediately || insideActiveSwitchQuietWindow || insideSplitLayoutMutationQuietWindow) {
      const quietUntilMs = insideSplitLayoutMutationQuietWindow
        ? splitLayoutMutationQuietUntilMsRef.current
        : activeSwitchSyncQuietUntilMsRef.current
      const delayMs = insideActiveSwitchQuietWindow || insideSplitLayoutMutationQuietWindow
        ? Math.max(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, quietUntilMs - nowMs)
        : BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS
      const reason = insideSplitLayoutMutationQuietWindow
        ? 'split-layout-mutation-quiet-window'
        : insideActiveSwitchQuietWindow
          ? 'active-switch-quiet-window'
          : 'background-manager-snapshot'
            scheduleDeferredSyncTabs(delayMs, {
        reason,
        syncNativeHighlight: false,
      })
      return undefined
    }

    if (backgroundManagerSnapshotSyncTimerRef.current !== null) {
      window.clearTimeout(backgroundManagerSnapshotSyncTimerRef.current)
      backgroundManagerSnapshotSyncTimerRef.current = null
    }

    const frameId = window.requestAnimationFrame(() => {
      syncTabsRef.current()
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [activeTabId, logTabSelectionDebug, managerSnapshot, scheduleDeferredSyncTabs])

  React.useEffect(() => {
    return () => {
      if (backgroundManagerSnapshotSyncTimerRef.current !== null) {
        window.clearTimeout(backgroundManagerSnapshotSyncTimerRef.current)
        backgroundManagerSnapshotSyncTimerRef.current = null
      }
      if (nativeLayoutChangeSyncTimerRef.current !== null) {
        window.clearTimeout(nativeLayoutChangeSyncTimerRef.current)
        nativeLayoutChangeSyncTimerRef.current = null
      }
      if (nativeHighlightSyncTimerRef.current !== null) {
        window.clearTimeout(nativeHighlightSyncTimerRef.current)
        nativeHighlightSyncTimerRef.current = null
      }
      if (tabSessionSaveTimerRef.current !== null) {
        window.clearTimeout(tabSessionSaveTimerRef.current)
        tabSessionSaveTimerRef.current = null
      }
    }
  }, [])

  React.useEffect(() => {
    manager.setPopupOpenHandler(({ source, webContents, disposition }) => {
      const activate = disposition !== 'background-tab'
      const activeId = activate ? webContents.id : activeTabId
      logTabSelectionDebug('popup.opened', {
        activate,
        activeId,
        disposition,
        sourceTabId: source.id,
        tabId: webContents.id,
        url: webContents.url,
      })
      if (activate) {
        markPendingActiveTabIntent(webContents.id)
        activeTabIdRef.current = webContents.id
        setActiveTabId(webContents.id)
      }
      const nextLayout = tabSlotsFromTabIds(
        manager.list().map((handle) => handle.id),
        activeId,
        tabSlotsRef.current,
      )
      const activeLayout = activate ? setActiveTabSlot(nextLayout, webContents.id) : nextLayout
      tabSlotsRef.current = activeLayout
      setTabSlots(activeLayout)
      syncTabs({}, activeId)
      for (const listener of popupOpenListenersRef.current) {
        listener({
          sourceTabId: source.id,
          tabId: webContents.id,
          url: webContents.url,
          disposition,
        })
      }
    })
    return () => {
      manager.setPopupOpenHandler(null)
    }
  }, [activeTabId, logTabSelectionDebug, manager, markPendingActiveTabIntent, setTabSlots, syncTabs])

  React.useEffect(() => {
    const maybeHostPrintPreview = (handle: WebContentsHandle) => {
      const typed = handle as BrowserWebContentsHandle
      const openerId = typeof typed.openerTabId === 'number' ? typed.openerTabId : null
      const ownerId = openerId ?? (activeTabId !== handle.id ? activeTabId : null)
      const ownerHandle = ownerId === null
        ? null
        : ((manager.list().find((candidate) => candidate.id === ownerId) as BrowserWebContentsHandle | undefined) ?? null)
      void hostPrintPreviewSurface(handle, ownerHandle)
    }

    const unsubscribe = manager.onTabAdded(maybeHostPrintPreview)
    for (const handle of manager.list()) {
      if (isPrintPreviewUrl(handle.url)) {
        maybeHostPrintPreview(handle)
      }
    }
    return unsubscribe
  }, [activeTabId, hostPrintPreviewSurface, manager])

  const hostNativePrintPreviewSurfaces = React.useCallback(() => {
    if (!enabled || !webContentsReady) return
    const nativeHandles = getCurrentWindowWebContentsHandles()
    if (!nativeHandles) return

    for (const handle of nativeHandles) {
      if (
        hostedPrintPreviewIdsRef.current.has(handle.id) ||
        !isPrintPreviewUrl(handle.url)
      ) {
        continue
      }

      const managedHandle = manager.list().find((candidate) => candidate.id === handle.id) ?? null
      const typed = handle as BrowserWebContentsHandle
      const openerId = typeof typed.openerTabId === 'number' ? typed.openerTabId : null
      const ownerId = openerId ?? (activeTabId !== handle.id ? activeTabId : null)
      const ownerHandle = ownerId === null
        ? null
        : ((manager.list().find((candidate) => candidate.id === ownerId) as BrowserWebContentsHandle | undefined) ?? null)

      if (!managedHandle) {
        manager.adopt(handle)
      }

      void hostPrintPreviewSurface(managedHandle ?? handle, ownerHandle)
    }
  }, [activeTabId, enabled, hostPrintPreviewSurface, manager, webContentsReady])

  React.useEffect(() => {
    if (!enabled || !webContentsReady) return
    const idleTimer = window.setTimeout(hostNativePrintPreviewSurfaces, 0)
    const timer = window.setInterval(
      hostNativePrintPreviewSurfaces,
      PRINT_PREVIEW_NATIVE_SURFACE_POLL_MS,
    )
    return () => {
      window.clearTimeout(idleTimer)
      window.clearInterval(timer)
    }
  }, [enabled, hostNativePrintPreviewSurfaces, webContentsReady])

  React.useEffect(() => {
    if (!enabled) {
      setBrowser(createInitialBrowserState(initialUrl))
      setActiveTabId(null)
      setTabSlots(EMPTY_TAB_SLOTS)
      setTabGroups([])
      pinnedTabIdSetRef.current = new Set()
      setPinnedTabIds([])
      setEditingTabGroupId(null)
      tearOutSourceClosePendingRef.current = false
      lastTabReplacementOwnerRef.current = null
      lastTabWindowCloseInFlightRef.current = false
      autoLastTabReplacementIdRef.current = null
      didAttemptRestoreRef.current = false
      restoreInFlightRef.current = false
      return
    }
    if (!webContentsReady) return
    if (window.browserShell.hasPendingTabTearOut()) return
    if (tearOutSourceClosePendingRef.current) return
    if (restoreInFlightRef.current) return
    if (manager.size() > 0) return
    const nativeWindowHandles = getCurrentWindowWebContentsHandles()
    if (nativeWindowHandles && nativeWindowHandles.length > 0) {
      didAttemptRestoreRef.current = true
      const initialSnapshot = consumeInitialTabSessionSnapshot()
      const rawExplicitSnapshot = initialSnapshot ?? parsePersistedSnapshotValue(restoreSnapshot)
      const explicitSnapshot = rawExplicitSnapshot
        ? resolvePersistedSnapshotLoadUrls(rawExplicitSnapshot)
        : null
      const explicitActiveIndex = explicitSnapshot?.tabs.findIndex((tab) => tab.id === explicitSnapshot.activeTabId) ?? 0
      const normalizedExplicitActiveIndex = explicitActiveIndex >= 0 ? explicitActiveIndex : 0
      logSidebarDragDebug('restore:adopt-native-handles:start', {
        explicitActiveIndex: normalizedExplicitActiveIndex,
        explicitGroupCount: explicitSnapshot?.groups.length ?? 0,
        explicitSnapshotSource: initialSnapshot ? 'initial-argument' : explicitSnapshot ? 'restore-prop' : 'none',
        explicitTabCount: explicitSnapshot?.tabs.length ?? 0,
        managerSizeBefore: manager.size(),
        nativeHandleIds: summarizeRuntimeTabIds(nativeWindowHandles.map((handle) => handle.id)),
        nativeHandles: nativeWindowHandles.slice(0, 12).map((handle) => ({
          groupId: (handle as BrowserWebContentsHandle).groupId ?? null,
          highlighted: Boolean((handle as BrowserWebContentsHandle).highlighted),
          id: handle.id,
          pinned: Boolean((handle as BrowserWebContentsHandle).pinned),
          url: handle.url,
        })),
      })
      manager.batch(() => {
        for (const [index, handle] of nativeWindowHandles.entries()) {
          const tab = explicitSnapshot?.tabs[index]
          if (tab?.metadata !== undefined) {
            try {
              const browserHandle = handle as BrowserWebContentsHandle
              browserHandle.setMetadata?.(tab.metadata)
            } catch {
              // Best-effort native metadata backfill for precreated restored tabs.
            }
          }
          manager.adopt(handle, {
            initialObservedState: tab
              ? restoredObservedStateForTab(
                  tab,
                  handle.id,
                  index === normalizedExplicitActiveIndex,
                  nativeGroupIdForHandle(handle),
                )
              : undefined,
            seedFromNative: !tab,
          })
        }
        manager.reorderLocal(nativeWindowHandles)
      })
      const restoredIds = nativeWindowHandles.map((handle) => handle.id)
      const restoredChatEntries = restoredIds.map((tabId, index): RestoredTabSnapshotEntry => {
        const handle = nativeWindowHandles[index]
        const observedState = handle ? manager.observedState(handle) : undefined
        const chat = chatRestoreMetadataFromNativeMetadata(
          explicitSnapshot?.tabs[index]?.metadata ??
          observedState?.metadata ??
          (handle as BrowserWebContentsHandle | undefined)?.metadata,
        )
        return chat ? { tabId, chat } : { tabId }
      })
      onRestoredTabSnapshotEntries?.(restoredChatEntries)
      const nativeHighlightedActiveId =
        nativeWindowHandles.find((handle) => (handle as BrowserWebContentsHandle).highlighted)?.id ??
        nativeWindowHandles[0].id
      const restoredActiveId = explicitSnapshot?.tabs.length
        ? runtimeTabIdForPersistedActiveTab(explicitSnapshot, restoredIds) ?? restoredIds[0]
        : nativeHighlightedActiveId
      startImportedTabsRestoreProbe(
        explicitSnapshot,
        nativeWindowHandles,
        restoredActiveId,
        'adopt-native-handles',
        (handle) => manager.observedState(handle),
      )
      setActiveTabId(restoredActiveId)
      const restoredLayout = explicitSnapshot
        ? tabSlotsFromPersistedLayout(explicitSnapshot, restoredIds, restoredActiveId)
        : null
      const nativeLayoutSnapshot = restoredLayout
        ? setNativeTabLayoutSnapshot(restoredLayout, nativeWindowHandles[0])
        : getNativeTabLayoutSnapshot(nativeWindowHandles[0])
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        nativeLayoutSnapshot.revision,
      )
      if (restoredLayout) {
        setTabSlots(nativeLayoutSnapshot.layout)
      } else {
        setTabSlots(nativeLayoutSnapshot.layout)
      }
      const restoredPinnedTabIds = explicitSnapshot?.tabs.length
        ? restorePinnedTabIdsFromSnapshot(explicitSnapshot, restoredIds)
        : nativeWindowHandles
          .filter((handle) =>
            manager.observedState(handle)?.pinned === true ||
            (handle as BrowserWebContentsHandle).pinned === true)
          .map((handle) => handle.id)
      syncRestoredPinnedStateToHandles(nativeWindowHandles, restoredPinnedTabIds, manager)
      pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
      setPinnedTabIds(restoredPinnedTabIds)
      const nativeGroupsForAdoptedHandles = getNativeTabGroups(nativeWindowHandles[0])
      if (nativeGroupsForAdoptedHandles.length > 0) {
        setTabGroups((prev) => {
          const nativeNext = restoredNativeTabGroupsFromSession(
            nativeWindowHandles,
            nativeGroupsForAdoptedHandles,
            prev,
          )
          logSidebarDragDebug('restore:adopt-native-handles:native-groups', {
            nativeGroupCount: nativeGroupsForAdoptedHandles.length,
            nativeNextGroups: summarizeRuntimeTabGroups(nativeNext),
            previousGroupCount: prev.length,
            restoredActiveId,
            restoredIds: summarizeRuntimeTabIds(restoredIds),
            restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
          })
          return areTabGroupsEqual(prev, nativeNext) ? prev : nativeNext
        })
      } else if (explicitSnapshot?.tabs.length && explicitSnapshot.groups.length > 0) {
        const restoredGroupsFromSnapshot = restoreTabGroupsFromSnapshot(explicitSnapshot, restoredIds)
        const restoredGroups = restoreNativeTabGroupModels(restoredGroupsFromSnapshot)
        logSidebarDragDebug('restore:adopt-native-handles:explicit-groups', {
          restoredActiveId,
          restoredGroups: summarizeRuntimeTabGroups(restoredGroups),
          restoredGroupCount: restoredGroups.length,
          restoredIds: summarizeRuntimeTabIds(restoredIds),
          restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
        })
        setTabGroups(restoredGroups)
      } else {
        setTabGroups((prev) => {
          const nativeNext = pruneTabGroups(prev, restoredIds)
          logSidebarDragDebug('restore:adopt-native-handles:native-groups', {
            nativeGroupCount: 0,
            nativeNextGroups: summarizeRuntimeTabGroups(nativeNext),
            previousGroupCount: prev.length,
            restoredActiveId,
            restoredIds: summarizeRuntimeTabIds(restoredIds),
            restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
          })
          return areTabGroupsEqual(prev, nativeNext) ? prev : nativeNext
        })
      }
      syncTabs({}, restoredActiveId)
      logSidebarDragDebug('restore:adopt-native-handles:complete', {
        restoredActiveId,
        restoredIds: summarizeRuntimeTabIds(restoredIds),
        restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
      })
      if (explicitSnapshot?.tabs.length) {
        onRestoreSnapshotConsumed?.()
      }
      return
    }
    if (!offTheRecord && !didAttemptRestoreRef.current) {
      didAttemptRestoreRef.current = true
      restoreInFlightRef.current = true
      let cancelled = false

      void loadPersistedTabGroupsSnapshot(restoreSnapshot).then((result) => {
        if (cancelled) return
        restoreInFlightRef.current = false
        if (manager.size() > 0) return
        const snapshot = result.snapshot
        if (!snapshot?.tabs.length) {
          let restoredGroups = snapshot
            ? restoreTabGroupsFromSnapshot(snapshot, [])
            : []
          if (snapshot?.groups.length) {
            try {
              const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot), {
                partition: manager.partition,
                allowPopups: true,
                allowChromeHistory,
                allowChromeSettings,
                allowChromeWebUI,
                browserName: manager.browserName,
                browserLogo: manager.browserLogo,
                webPreferences: SOL_CONTENT_WEB_PREFERENCES,
                preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
              })
              if (restored.errors.length > 0) {
                console.warn('[browser-shell] native empty-group session restore completed with warnings', restored.errors)
              }
              if (restored.groups.length > 0) {
                restoredGroups = restoredNativeTabGroupsFromSession(restored.handles, restored.groups)
                logSidebarDragDebug('restore:native-empty-session-groups', {
                  nativeGroupCount: restored.groups.length,
                  restoredGroups: summarizeRuntimeTabGroups(restoredGroups),
                })
              }
            } catch (error) {
              console.warn('[browser-shell] failed to restore native empty-group session snapshot', error)
            }
          }
          if (restoredGroups.length > 0) {
            setTabGroups((prev) => {
              const nextGroups = pruneTabGroups([...prev, ...restoredGroups], [])
              return areTabGroupsEqual(prev, nextGroups) ? prev : nextGroups
            })
          }
          const wc = manager.open(initialUrl)
          setActiveTabId(wc.id)
          syncTabs({}, wc.id)
          return
        }
        const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot), {
          partition: manager.partition,
          allowPopups: true,
          allowChromeHistory,
          allowChromeSettings,
          allowChromeWebUI,
          browserName: manager.browserName,
          browserLogo: manager.browserLogo,
          webPreferences: SOL_CONTENT_WEB_PREFERENCES,
          preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
          maxTabs: snapshot.tabs.length,
        })
        if (restored.handles.length === 0) {
          throw new Error('[browser-shell] native window session restore returned no handles')
        }
        manager.batch(() => {
          for (const [index, handle] of restored.handles.entries()) {
            const tab = snapshot.tabs[index]
            manager.adopt(handle, {
              initialObservedState: tab
                ? restoredObservedStateForTab(
                    tab,
                    handle.id,
                    index === restored.activeIndex,
                    nativeGroupIdForHandle(handle),
                  )
                : undefined,
              seedFromNative: false,
            })
          }
          manager.reorderLocal(restored.handles)
        })
        warmRestoredTabFavicons(snapshot.tabs, restored.handles)
        if (restored.errors.length > 0) {
          console.warn('[browser-shell] native window session restore completed with warnings', restored.errors)
        }
        const restoredIds = restored.handles.map((handle) => handle.id)
        const restoredChatEntries = restoredIds.map((tabId, index): RestoredTabSnapshotEntry => {
          const chat = chatRestoreMetadataFromNativeMetadata(snapshot.tabs[index]?.metadata)
          return chat ? { tabId, chat } : { tabId }
        })
        onRestoredTabSnapshotEntries?.(restoredChatEntries)
        const restoredActiveId =
          restored.active?.id ??
          restoredIds[restored.activeIndex] ??
          runtimeTabIdForPersistedActiveTab(snapshot, restoredIds) ??
          restoredIds[0] ??
          null
        startImportedTabsRestoreProbe(
          snapshot,
          restored.handles,
          restoredActiveId,
          result.consumedExplicitRestoreSnapshot ? 'explicit-restore-window-session' : 'persisted-restore-window-session',
          (handle) => manager.observedState(handle),
        )
        if (restoredActiveId !== null) {
          setActiveTabId(restoredActiveId)
        }
        const restoredPinnedTabIds = restorePinnedTabIdsFromSnapshot(snapshot, restoredIds)
        syncRestoredPinnedStateToHandles(restored.handles, restoredPinnedTabIds, manager)
        pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
        setPinnedTabIds(restoredPinnedTabIds)
        const restoredGroupsFromNative = restoredNativeTabGroupsFromSession(restored.handles, restored.groups)
        if (restored.groups.length > 0) {
          logSidebarDragDebug('restore:native-session-groups', {
            nativeGroupCount: restored.groups.length,
            restoredGroups: summarizeRuntimeTabGroups(restoredGroupsFromNative),
            restoredIds: summarizeRuntimeTabIds(restoredIds),
          })
          setTabGroups(restoredGroupsFromNative)
        } else {
          const restoredGroups = restoreTabGroupsFromSnapshot(snapshot, restoredIds)
          const restoredGroupsWithNativeIds = restoredGroups.map((group) => {
            const nativeGroupId =
              restored.groupIdMap[group.id] ??
              (typeof group.nativeGroupId === 'number'
                ? restored.groupIdMap[String(group.nativeGroupId)] ?? group.nativeGroupId
                : null)
            return typeof nativeGroupId === 'number' && nativeGroupId > 0
              ? {
                  ...group,
                  id: tabGroupIdFromNativeId(nativeGroupId),
                  nativeGroupId,
                }
              : group
          })
          setTabGroups(restoredGroupsWithNativeIds)
        }
        setTabSlots(cloneTabSlotsState(restored.layout as TabSlotsState))
        if (result.consumedExplicitRestoreSnapshot) {
          onRestoreSnapshotConsumed?.()
        }
        syncTabs({}, restoredActiveId)
      }).catch((error) => {
        restoreInFlightRef.current = false
        if (!cancelled) {
          console.error('[browser-shell] failed to restore tab session snapshot', error)
        }
      })

      return () => {
        cancelled = true
        restoreInFlightRef.current = false
      }
    }
    const wc = manager.open(initialUrl)
    setActiveTabId(wc.id)
    syncTabs({}, wc.id)
    return undefined
  }, [allowChromeHistory, allowChromeSettings, allowChromeWebUI, enabled, initialUrl, manager, offTheRecord, onRestoreSnapshotConsumed, onRestoredTabSnapshotEntries, restoreSnapshot, setTabSlots, syncTabs, webContentsReady])

  const promoteTabToFullscreenSlot = React.useCallback((tabId: number) => {
    const orderedTabIds = manager.list().map((handle) => handle.id)
        if (!orderedTabIds.includes(tabId)) {
            return
    }
    setTabSlots((prev) => {
      const removed = removeTabFromSlots(prev, tabId, { closeEmptyWindow: false }).state
      const next = setActiveTabSlot(
        tabSlotsFromTabIds(
          orderedTabIds,
          tabId,
          removed,
        ),
        tabId,
      )
            return next
    })
    setActiveTabId(tabId)
    syncTabs({}, tabId)
  }, [manager, setTabSlots, syncTabs])

  const openUrlInActiveTab = React.useCallback((
    activeWebContents: WebContentsHandle,
    url: string,
    options?: { fullscreen?: boolean },
  ) => {
    if (options?.fullscreen) {
      promoteTabToFullscreenSlot(activeWebContents.id)
    }
    const loadTarget = resolveInternalPageAlias(url)
    clearAutoLastTabReplacement('active-tab-open-url', activeWebContents.id)
    activeWebContents.loadURL(loadTarget)
    scheduleActiveContentViewFocus({
      reason: 'active-tab-navigation',
      targetTabId: activeWebContents.id,
      targetUrl: loadTarget,
    })
  }, [clearAutoLastTabReplacement, promoteTabToFullscreenSlot, scheduleActiveContentViewFocus])

  const consumePendingAuthCompletedForNux = React.useCallback((reason: string): boolean => {
    let pending = false
    try {
      pending = window.sessionStorage.getItem(WORKOS_AUTH_LOGIN_COMPLETED_STORAGE_KEY) === '1'
    } catch {
      pending = false
    }
    if (!pending) return false

    const readyNewtabIds = readyNewtabIdsRef.current
    const handles = manager.list().filter((handle) => readyNewtabIds.has(handle.id))
    if (handles.length === 0) return false
    for (const handle of handles) {
      postAuthCompletedToNewtabPage(handle as NewtabHostWebContents)
    }
    try {
      window.sessionStorage.removeItem(WORKOS_AUTH_LOGIN_COMPLETED_STORAGE_KEY)
    } catch {
      // Safe to ignore; the in-memory event has already been delivered.
    }
    logTabSelectionDebug('workos-auth.login-completed-nux-delivered', {
      reason,
      tabIds: handles.map((handle) => handle.id),
    })
    return true
  }, [logTabSelectionDebug, manager])

  React.useEffect(() => {
    if (!enabled || !webContentsReady) return

    const handleAuthCompleted = () => {
      consumePendingAuthCompletedForNux('auth-event')
    }

    consumePendingAuthCompletedForNux('runtime-ready')
    window.addEventListener(WORKOS_AUTH_LOGIN_COMPLETED_EVENT, handleAuthCompleted)
    return () => {
      window.removeEventListener(WORKOS_AUTH_LOGIN_COMPLETED_EVENT, handleAuthCompleted)
    }
  }, [
    consumePendingAuthCompletedForNux,
    enabled,
    managerSnapshot.tabs.length,
    webContentsReady,
  ])

  // Build the newtab command handler bound to a contentview. The handler is
  // cheap to create and shares state via `newtabCommandStateRef`, so the two
  // effects below (one for `subscribe`, one for `observeState`) can each
  // build their own without coordinating cleanup. Centralised here so the
  // five callback wirings live in exactly one place.
  const buildNewtabCommands = React.useCallback(
    (activeWebContents: WebContentsHandle) =>
      createNewtabCommandHandlers({
        activeWebContents,
        state: newtabCommandStateRef.current,
        onOpenUrl: (url, options) => openUrlInActiveTab(activeWebContents, url, options),
        onOpenUrlInTab: (url) => {
          void openUrlInTabRef.current?.(url)
        },
        onOpenUrlInSplit: (url) => {
          void openUrlInSplitRef.current?.(url, { anchorTabId: activeWebContents.id })
        },
        onCloseBrowserTab: ({ browserTabId }) => {
          closeBrowserTabFromInternalPageRef.current?.(browserTabId)
        },
        onTerminalFocusChanged: ({ browserTabId, focused }) => {
          setTerminalShortcutFocusTabId((current) => {
            if (focused) return browserTabId
            return current === browserTabId ? null : current
          })
        },
        onTerminalCommandRunningChanged: ({ browserTabId, running }) => {
          setTerminalTabCommandRunning(browserTabId, running)
        },
        onTerminalDisplayChanged: ({ browserTabId, title, cliAppId }) => {
          setTerminalTabDisplayState(browserTabId, { title, cliAppId })
        },
        onStartChat: dispatchNewtabStartChat,
        onAttachFiles: dispatchNewtabAttachFiles,
        onAttachProject: dispatchNewtabAttachProject,
        onRemoveProject: dispatchNewtabRemoveProject,
        onSelectRecentProject: dispatchNewtabSelectRecentProject,
        onDefaultBrowserStatusRequest: () => window.browserShell.getDefaultBrowserStatus(),
        onSetDefaultBrowser: () => window.browserShell.setDefaultBrowser(),
        onReady: (request) => {
          readyNewtabIdsRef.current.add(request.browserTabId)
          dispatchNewtabReady(request)
          consumePendingAuthCompletedForNux('newtab-ready')
        },
      }),
    [consumePendingAuthCompletedForNux, openUrlInActiveTab],
  )

  const clearActiveContentViewCommandListeners = React.useCallback(() => {
    activeContentViewCommandCleanupRef.current?.()
    activeContentViewCommandCleanupRef.current = null
  }, [])

  /**
   * Cell-side bind hook into the active-contentview registry. Cells
   * call this from their `<ContentViewport onBound>` callback ref.
   * The registry decides whether the bound element is "the active
   * one" based on the matching cell id; consumers see the change via
   * `getContentViewElement()` or the registry-subscription effect
   * below.
   */
  const bindContentView = React.useCallback(
    (cellId: string, element: ContentViewElement | null) => {
      activeContentViewRegistry.bind(cellId, element)
    },
    [activeContentViewRegistry],
  )

  const getContentViewElement = React.useCallback(
    () => activeContentViewRegistry.getActive(),
    [activeContentViewRegistry],
  )

  const subscribeContentViewChange = React.useCallback(
    (listener: (element: ContentViewElement | null) => void) =>
      activeContentViewRegistry.subscribeActiveChange(listener),
    [activeContentViewRegistry],
  )

  /**
   * Keep the registry's "active cell id" in sync with the focused cell
   * in the slot tree. The registry then resolves the active element on
   * its own; we don't need to push the element through a setter.
   */
  React.useEffect(() => {
    benchmarkTime(
      'activeContentViewRegistry.setActiveCellId',
      () => activeContentViewRegistry.setActiveCellId(tabSlots.focusedCellId),
      { focusedCellId: tabSlots.focusedCellId },
    )
  }, [activeContentViewRegistry, tabSlots.focusedCellId])

  /**
   * Re-attach the newtab command listeners every time the active
   * element transitions (cell switch, rebind, unbind). Subscribing to
   * the registry rather than reacting to a setter side effect lets the
   * registry stay the single source of truth.
   */
  React.useEffect(() => {
    const handle = (node: ContentViewElement | null) => {
      benchmarkTime(
        'activeContentViewRegistry.listener',
        () => {
          clearActiveContentViewCommandListeners()
          if (!node) return
          const activeWebContents = getActiveWebContents()
          if (!activeWebContents) return
          activeContentViewCommandCleanupRef.current = bindNewtabCommandListeners(
            node,
            buildNewtabCommands(activeWebContents),
          )
        },
        { hasNode: Boolean(node) },
      )
    }
    handle(activeContentViewRegistry.getActive())
    return activeContentViewRegistry.subscribeActiveChange(handle)
  }, [
    activeContentViewRegistry,
    buildNewtabCommands,
    clearActiveContentViewCommandListeners,
    getActiveWebContents,
  ])

  React.useEffect(() => {
    let disposed = false
    const pending = new Map<WebContentsHandle, AbortController>()
    const unsubscribers = new Map<WebContentsHandle, () => void>()
    const retryTimers = new Set<ReturnType<typeof setTimeout>>()

    const retrySubscribeWebContents = (webContents: WebContentsHandle) => {
      if (disposed || !manager.has(webContents)) return
      const retryTimer = setTimeout(() => {
        retryTimers.delete(retryTimer)
        subscribeWebContents(webContents)
      }, NEWTAB_COMMAND_SUBSCRIBE_RETRY_DELAY_MS)
      retryTimers.add(retryTimer)
    }

    const subscribeWebContents = (webContents: WebContentsHandle) => {
      if (pending.has(webContents) || unsubscribers.has(webContents)) return
      const controller = new AbortController()
      pending.set(webContents, controller)
      const newtabCommands = buildNewtabCommands(webContents)
      void newtabCommands.subscribe({ signal: controller.signal }).then((unsubscribe) => {
        pending.delete(webContents)
        if (disposed || controller.signal.aborted || !manager.has(webContents)) {
          unsubscribe()
          return
        }
        unsubscribers.set(webContents, unsubscribe)
      }).catch((error: unknown) => {
        pending.delete(webContents)
        if (disposed || controller.signal.aborted) return
        const shouldRetry = isNewtabCommandSubscriptionSurface(webContents.url)
        if (shouldRetry || !isNewtabCommandBridgeWaitTimeout(error)) {
          console.warn('[browser-shell] failed to subscribe newtab command handlers', error)
        }
        if (shouldRetry) retrySubscribeWebContents(webContents)
      })
    }

    const unsubscribeWebContents = (webContents: WebContentsHandle) => {
      pending.get(webContents)?.abort()
      pending.delete(webContents)
      unsubscribers.get(webContents)?.()
      unsubscribers.delete(webContents)
    }

    for (const webContents of manager.list()) subscribeWebContents(webContents)
    const offTabAdded = manager.onTabAdded(subscribeWebContents)
    const offTabRemoved = manager.onTabRemoved(unsubscribeWebContents)

    return () => {
      disposed = true
      offTabAdded()
      offTabRemoved()
      for (const controller of pending.values()) controller.abort()
      pending.clear()
      for (const retryTimer of retryTimers) clearTimeout(retryTimer)
      retryTimers.clear()
      for (const unsubscribe of unsubscribers.values()) unsubscribe()
      unsubscribers.clear()
    }
  }, [buildNewtabCommands, manager])

  const consumePendingTearOutAdoption = React.useCallback(async () => {
    if (!webContentsReady) return
    const pending = await window.browserShell.consumePendingTabTearOut()
    if (!pending) return

    if (pending.group) {
      const pendingGroup = pending.group
      if (pending.insertionIndex === undefined) {
        for (const handle of [...manager.list()]) {
          manager.close(handle)
        }
      }

      const targetIndex = Math.max(
        0,
        Math.min(manager.list().length, pending.insertionIndex ?? manager.list().length),
      )
      const adoptedTabIds: number[] = []
      manager.batch(() => {
        for (const tab of pendingGroup.tabs) {
          const wc = manager.open(tab.url || initialUrl, {
            initialObservedState: {
              url: tab.url || initialUrl,
              title: tab.title ?? '',
              loading: false,
              loadProgress: 1,
              canGoBack: false,
              canGoForward: false,
              devToolsOpened: false,
              browserTabId: -1,
              browserWindowId: -1,
              openerTabId: -1,
              pinned: false,
              highlighted: false,
              groupId: -1,
              frozen: false,
              discarded: false,
              needsAttention: false,
              autoDiscardable: true,
              audible: false,
              muted: false,
              mediaCapture: EMPTY_BROWSER_TAB_MEDIA_CAPTURE_STATE,
            },
            seedFromNative: false,
          })
          manager.updateObservedState(wc, { browserTabId: wc.id })
          adoptedTabIds.push(wc.id)
        }
        adoptedTabIds.forEach((tabId, index) => {
          const wc = manager.list().find((candidate) => candidate.id === tabId)
          if (wc) manager.move(wc, targetIndex + index)
        })
      })

      let nextGroupId = tabGroups.some((group) => group.id === pendingGroup.id)
        ? createTabGroupId()
        : pendingGroup.id
      let nativeGroupId = pendingGroup.nativeGroupId
      const createdAt = Date.now()
      try {
        if (typeof nativeGroupId === 'number' && nativeGroupId > 0) {
          nextGroupId = tabGroupIdFromNativeId(nativeGroupId)
          const nextGroup: TabGroup = {
            collapsed: pendingGroup.collapsed,
            ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
            createdAt,
            id: nextGroupId,
            nativeGroupId,
            name: pendingGroup.name,
            tabIds: adoptedTabIds,
          }
          getWebContentsNamespace().groupTabs(adoptedTabIds, { groupId: nativeGroupId })
          getWebContentsNamespace().updateTabGroup(nativeGroupId, {
            collapsed: pendingGroup.collapsed,
            ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
            ...nativeTabGroupTitleProperties(nextGroup),
          })
        } else if (adoptedTabIds.length > 0) {
          const createdNativeGroupId = getWebContentsNamespace().groupTabs(adoptedTabIds) ?? -1
          if (createdNativeGroupId > 0) {
            nativeGroupId = createdNativeGroupId
            nextGroupId = tabGroupIdFromNativeId(createdNativeGroupId)
            const nextGroup: TabGroup = {
              collapsed: pendingGroup.collapsed,
              ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
              createdAt,
              id: nextGroupId,
              nativeGroupId,
              name: pendingGroup.name,
              tabIds: adoptedTabIds,
            }
            getWebContentsNamespace().updateTabGroup(createdNativeGroupId, {
              collapsed: pendingGroup.collapsed,
              ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
              ...nativeTabGroupTitleProperties(nextGroup),
            })
          }
        }
      } catch (error) {
        console.warn('[browser-shell] failed to adopt native tab group', error)
      }
      setTabGroups((prev) => [
          ...prev,
          {
            collapsed: pendingGroup.collapsed,
            ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
            createdAt,
            id: nextGroupId,
            ...(nativeGroupId ? { nativeGroupId } : {}),
            name: pendingGroup.name,
            tabIds: adoptedTabIds,
          },
      ])
      const nextActiveId = adoptedTabIds[0] ?? manager.list()[0]?.id ?? null
      if (nextActiveId !== null) {
        setActiveTabId(nextActiveId)
      }
      const nextOrder = manager.list().map((handle) => handle.id)
      setTabSlots((prev) =>
        orderTabSlotsByTabIds(
          tabSlotsFromTabIds(nextOrder, nextActiveId, prev),
          nextOrder,
        ),
      )
      syncTabs({}, nextActiveId)
      await window.browserShell.markTabTearOutTargetAdopted({ previewSessionId: pending.previewSessionId })
      return
    }

    const adoption = adoptPendingTearOutTab({
      activeTabId,
      lookupWebContentsById: (webContentsId) =>
        getWebContentsNamespace().fromId(webContentsId, { adopt: true }),
      manager,
      pending,
    })
    if (!adoption) {
      console.error('[browser-shell] failed to adopt pending torn-out tab', {
        previewSessionId: pending.previewSessionId,
        webContentsId: pending.tab?.webContentsId,
      })
      return
    }

    setActiveTabId(adoption.nextActiveTabId)
    setTabSlots((prev) =>
      orderTabSlotsByTabIds(
        tabSlotsFromTabIds(adoption.orderedTabIds, adoption.nextActiveTabId, prev),
        adoption.orderedTabIds,
      ),
    )
    syncTabs({}, adoption.nextActiveTabId)
    await window.browserShell.markTabTearOutTargetAdopted({ previewSessionId: pending.previewSessionId })
  }, [activeTabId, initialUrl, manager, setTabSlots, syncTabs, tabGroups, webContentsReady])

  React.useEffect(() => {
    if (!enabled || !webContentsReady) return
    const consume = () => {
      void consumePendingTearOutAdoption().catch((error) => {
        console.error('[browser-shell] failed to consume pending tab tear-out adoption', error)
      })
    }
    if (window.browserShell.hasPendingTabTearOut()) {
      consume()
    }
    return window.browserShell.onTabTearOutPendingAdoption(() => {
      consume()
    })
  }, [consumePendingTearOutAdoption, enabled, webContentsReady])

  const reconcileNativeWindowHandles = React.useCallback((
    webContentsIds?: readonly number[],
    nativeSnapshot?: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  ) => {
    if (!enabled || !webContentsReady) return
    const beforeHandles = [...manager.list()]
    const beforeIds = beforeHandles.map((handle) => handle.id)
    const nativeHandles = webContentsIds
      ? getCurrentWindowWebContentsHandlesById(webContentsIds, beforeHandles) ?? getCurrentWindowWebContentsHandles(beforeHandles)
      : getCurrentWindowWebContentsHandles(beforeHandles)
    if (!nativeHandles) return
    if (nativeHandles.length === 0 && manager.size() === 0) return
    const nativeIdList = nativeHandles.map((handle) => handle.id)
    const nativeIds = new Set(nativeIdList)
    const nowMs = window.performance.now()
    logTabSelectionDebug('reconcileNativeWindowHandles.start', {
      beforeIds,
      eventIds: webContentsIds ?? null,
      nativeIds: nativeIdList,
    })

    const pendingActiveTargetIdBeforeReconcile = targetActiveTabIdForPendingIntent(
      pendingActiveTabIntentRef.current,
      beforeIds,
      nowMs,
    )
    if (
      webContentsIds !== undefined &&
      pendingActiveTargetIdBeforeReconcile !== null &&
      !nativeIds.has(pendingActiveTargetIdBeforeReconcile)
    ) {
      logTabSelectionDebug('reconcileNativeWindowHandles.defer-stale-pending-active-target', {
        beforeIds,
        eventIds: webContentsIds,
        nativeIds: nativeIdList,
        pendingActiveTargetId: pendingActiveTargetIdBeforeReconcile,
      })
      scheduleDeferredSyncTabs(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
        reason: 'stale-native-window-snapshot-pending-active-target',
        syncNativeHighlight: false,
      })
      return
    }

    let changed = false

    for (const handle of beforeHandles) {
      if (!nativeIds.has(handle.id)) {
        changed = Boolean(manager.removeWithoutDestroy(handle)) || changed
      }
    }

    for (const handle of nativeHandles) {
      if (!manager.has(handle)) {
        manager.adopt(handle)
        changed = true
      }
    }

    const orderedHandles = nativeHandles.filter((handle) => manager.has(handle))
    const currentOrder = manager.list()
    const orderChanged =
      orderedHandles.length !== currentOrder.length ||
      orderedHandles.some((handle, index) => handle !== currentOrder[index])
    if (orderChanged) {
      manager.reorderLocal(orderedHandles)
      changed = true
    }

    if (!changed) {
      logTabSelectionDebug('reconcileNativeWindowHandles.no-change', {
        orderChanged,
      })
      return
    }

    const reconciledHandles = manager.list()
    const reconciledIds = reconciledHandles.map((handle) => handle.id)
    if (reconciledIds.length === 0 && beforeHandles.length > 0) {
      const intentionalLastTabCloseInFlight = beforeHandles.some((handle) =>
        closingTabIdsRef.current.has(handle.id),
      )
      const closeTabOwnedLastTabReplacementInFlight = lastTabReplacementOwnerRef.current !== null
      const closeWindowAfterLastTabInFlight = lastTabWindowCloseInFlightRef.current
      if (
        intentionalLastTabCloseInFlight ||
        closeTabOwnedLastTabReplacementInFlight ||
        closeWindowAfterLastTabInFlight
      ) {
        logTabSelectionDebug('reconcileNativeWindowHandles.skip-zero-tab-replacement-during-close', {
          beforeIds,
        })
        return
      }
      const replacement = manager.open(resolveInternalPageAlias(initialUrl))
      setActiveTabId(replacement.id)
      setTabSlots(tabSlotsFromTabIds([replacement.id], replacement.id))
      syncTabs({}, replacement.id)
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('browser-shell:focus-active-address-bar'))
      }, 0)
      return
    }

    const highlightedId =
      reconciledHandles.find((handle) => manager.observedState(handle)?.highlighted === true)?.id ?? null
    const pendingActiveTargetId = targetActiveTabIdForPendingIntent(
      pendingActiveTabIntentRef.current,
      reconciledIds,
      nowMs,
    )
    const currentActiveTabId = activeTabIdRef.current
    let nextActiveId = pendingActiveTargetId ?? reconciledIds[0] ?? null
    if (
      pendingActiveTargetId === null &&
      currentActiveTabId !== null &&
      nativeIds.has(currentActiveTabId)
    ) {
      nextActiveId = currentActiveTabId
    }
    const insideActiveSwitchQuietWindow = nowMs < activeSwitchSyncQuietUntilMsRef.current
    if (
      pendingActiveTargetId === null &&
      highlightedId !== null &&
      nativeIds.has(highlightedId) &&
      !insideActiveSwitchQuietWindow
    ) {
      nextActiveId = highlightedId
    }
    logTabSelectionDebug('reconcileNativeWindowHandles.resolve-active', {
      currentActiveTabId,
      highlightedId,
      insideActiveSwitchQuietWindow,
      nextActiveId,
      pendingActiveTargetId,
      reconciledIds,
    })

    if (nextActiveId !== currentActiveTabId) {
      activeTabIdRef.current = nextActiveId
      setActiveTabId(nextActiveId)
    }
    const nativeLayoutSnapshot = nativeSnapshot
      ? {
          layout: cloneTabSlotsState(nativeSnapshot.layout as TabSlotsState),
          revision: nativeSnapshot.layoutRevision,
        }
      : getNativeTabLayoutSnapshot(reconciledHandles[0] ?? null)
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      nativeLayoutSnapshot.revision,
    )
    const reconciledLayout = nextActiveId === null
      ? nativeLayoutSnapshot.layout
      : setActiveTabSlot(nativeLayoutSnapshot.layout, nextActiveId)
    tabSlotsRef.current = reconciledLayout
    setTabSlots(reconciledLayout)
    setTabGroups((prev) => {
      const nativeGroups = getNativeTabGroups(reconciledHandles[0] ?? null)
      const nativeSnapshots = reconciledHandles.map((handle) => ({
        tabId: handle.id,
        groupId: manager.observedState(handle)?.groupId ?? -1,
      }))
      const nativeNext = nativeGroups.length > 0
        ? buildTabGroupsFromNativeSnapshots(nativeSnapshots, nativeGroups, prev)
        : pruneTabGroups(prev, reconciledIds)
      const next = mergeNativeAndProductTabGroups(prev, nativeNext, reconciledIds)
      // #region DEBUG
      logTabCloseGroupDebug('H3', 'reconcile-native-window-handles:groups', {
        browserTabs: summarizeBrowserTabsForCloseGroupDebug(browserDebugRef.current.tabs, reconciledIds),
        closingTabIds: Array.from(closingTabIdsRef.current),
        eventIds: webContentsIds ?? null,
        handles: summarizeTabHandlesForGroupDebug(manager, reconciledIds),
        nativeGroups: summarizeNativeTabGroupsForDebug(reconciledHandles[0] ?? null),
        nativeNext: summarizeRuntimeTabGroupsDetailed(nativeNext),
        nativeSnapshots,
        next: summarizeRuntimeTabGroupsDetailed(next),
        previous: summarizeRuntimeTabGroupsDetailed(prev),
        reconciledIds,
        tabSlots: summarizeTabSlotsForFlickerDebug(tabSlotsRef.current),
      })
      // #endregion DEBUG
      return areTabGroupsEqual(prev, next) ? prev : next
    })
    syncTabs({}, nextActiveId)
  }, [enabled, initialUrl, logTabSelectionDebug, manager, scheduleDeferredSyncTabs, setTabSlots, syncTabs, webContentsReady])

  React.useEffect(() => {
    if (
      !enabled ||
      !webContentsReady ||
      typeof window === 'undefined' ||
      !window.webContents
    ) {
      return
    }

    let frameId: number | null = null
    let pendingSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot | null = null
    const reconcile = (snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot) => {
      pendingSnapshot = snapshot
      if (!snapshot.validation.valid) {
        console.warn('[browser-shell] native tab model validation failed', snapshot.validation.issues)
      }
      logTabSelectionDebug('native.currentWindowSnapshotChanged.event', {
        coalesced: frameId !== null,
        eventIds: snapshot.ids,
        layoutRevision: snapshot.layoutRevision,
        revision: snapshot.revision,
        validationIssues: snapshot.validation.issues,
      })
      if (frameId !== null) return
      frameId = window.requestAnimationFrame(() => {
        frameId = null
        const snapshot = pendingSnapshot
        const ids = snapshot?.ids
        pendingSnapshot = null
        reconcileNativeWindowHandles(ids ?? undefined, snapshot ?? undefined)
      })
    }
    const unsubscribe = getWebContentsNamespace().onCurrentWindowSnapshotChanged(reconcile)
    return () => {
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      unsubscribe()
    }
  }, [enabled, logTabSelectionDebug, reconcileNativeWindowHandles, webContentsReady])

  React.useEffect(() => {
    if (
      !enabled ||
      !webContentsReady ||
      typeof window === 'undefined' ||
      !window.webContents
    ) {
      return
    }
    return getWebContentsNamespace().onCurrentWindowLayoutChanged((layout, revision = 0) => {
      const nextLayout = cloneTabSlotsState(layout as TabSlotsState)
      const decision = evaluateNativeTabLayoutEvent({
        currentLayout: tabSlotsRef.current,
        nextLayout,
        eventRevision: revision,
        acceptedRevision: acceptedNativeLayoutRevisionRef.current,
      })
      logTabSelectionDebug('native.layoutChanged.event', {
        decisionStatus: decision.status,
        nextAcceptedRevision: decision.nextAcceptedRevision,
        nextLayout: summarizeTabSlotsForFlickerDebug(nextLayout),
        revision,
        wouldChangeState: decision.wouldChangeState,
      })
      if (decision.status === 'stale') {
                return
      }
      const nowMs = window.performance.now()
      const quietRemainingMs = splitLayoutMutationQuietUntilMsRef.current - nowMs
      if (quietRemainingMs > 0) {
        const delayMs = Math.max(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, quietRemainingMs)
        logTabSelectionDebug('native.layoutChanged.deferred', {
          delayMs,
          quietRemainingMs,
          revision,
        })
                scheduleDeferredNativeLayoutSync(delayMs)
        return
      }
      acceptedNativeLayoutRevisionRef.current = decision.nextAcceptedRevision
            if (!decision.wouldChangeState) return
      logTabSelectionDebug('native.layoutChanged.apply', {
        nextLayout: summarizeTabSlotsForFlickerDebug(nextLayout),
        revision,
      })
      setTabSlots(nextLayout)
    })
  }, [enabled, logTabSelectionDebug, scheduleDeferredNativeLayoutSync, setTabSlots, webContentsReady])

  React.useEffect(() => {
    const orderedTabIds = browser.tabs.map((tab) => tab.tabId)
    setTabGroups((prev) => {
      const nativeGroups = getNativeTabGroups(getActiveWebContents())
      const nativeNext = nativeGroups.length > 0
        ? buildTabGroupsFromNativeSnapshots(browser.tabs, nativeGroups, prev)
        : pruneTabGroups(prev, orderedTabIds)
      const next = mergeNativeAndProductTabGroups(prev, nativeNext, orderedTabIds)
      // #region DEBUG
      logTabCloseGroupDebug('H3', 'browser-tabs-effect:groups', {
        browserTabs: summarizeBrowserTabsForCloseGroupDebug(browser.tabs, orderedTabIds),
        nativeGroupCount: nativeGroups.length,
        nativeGroups,
        nativeNext: summarizeRuntimeTabGroupsDetailed(nativeNext),
        next: summarizeRuntimeTabGroupsDetailed(next),
        orderedTabIds,
        previous: summarizeRuntimeTabGroupsDetailed(prev),
        tabSlots: summarizeTabSlotsForFlickerDebug(tabSlotsRef.current),
      })
      // #endregion DEBUG
      if (!areTabGroupsEqual(prev, next)) {
        logSidebarDragDebugAlways('runtime:tab-groups-reconcile', {
          nativeGroupCount: nativeGroups.length,
          nativeGroups,
          nativeNext: summarizeRuntimeTabGroupsDetailed(nativeNext),
          next: summarizeRuntimeTabGroupsDetailed(next),
          orderedTabIds,
          previous: summarizeRuntimeTabGroupsDetailed(prev),
        })
      }
      return areTabGroupsEqual(prev, next) ? prev : next
    })
    setPinnedTabIds((prev) => {
      const liveTabIds = new Set(orderedTabIds)
      const nativePinnedIds = browser.tabs
        .filter((tab) => tab.pinned)
        .map((tab) => tab.tabId)
      const next = nativePinnedIds.filter((tabId) => liveTabIds.has(tabId))
      if (
        next.length === prev.length &&
        next.every((tabId, index) => tabId === prev[index])
      ) {
        return prev
      }
      pinnedTabIdSetRef.current = new Set(next)
      return next
    })
  }, [browser.tabs, getActiveWebContents])

  // Ownership lives in an external store mutated from IPC handling; subscribe
  // so ownership flips (claim/release/hand-over) re-run persistence even when
  // no tab or group state changed in the same commit. Without this, a tab
  // handed back to the user right before quit could be missing from restore.
  const agentTabOwnershipVersion = React.useSyncExternalStore(
    agentTabsOwnershipStore.subscribe,
    agentTabsOwnershipStore.getVersion,
  )

  const saveCurrentTabSessionSnapshot = React.useCallback(async (): Promise<boolean> => {
    if (!browser.ready || offTheRecord || typeof window === 'undefined') return false
    const nativeLayout = getNativeTabLayout(getActiveWebContents())
    const chatRestoreByTabId = new Map<number, PersistedTabChatRestoreMetadata | undefined>()
    const tabsForSnapshot = browser.tabs.map((tab) => {
      const chatRestore = getTabChatRestoreMetadata?.(tab) ?? undefined
      chatRestoreByTabId.set(tab.tabId, chatRestore)
      const metadata = tabMetadataWithChatRestore(
        tab.metadata,
        chatRestore,
      )
      return {
        ...tab,
        metadata: metadataWithSolCoreSurfaceInstanceForInternalPageUrl(metadata, tab.url),
      }
    })
    const snapshot = serializeTabGroupsSnapshot(
      tabsForSnapshot,
      tabGroups,
      activeTabId,
      // Agent-owned pages belong to their conversation, not the window:
      // they never enter the restored session.
      {
        excludeTabIds: agentTabsOwnershipStore.ownedTabIds(),
        layout: nativeLayout,
      },
    )
    return savePersistedTabGroupsSnapshot(snapshot)
  }, [activeTabId, browser.ready, browser.tabs, getActiveWebContents, getTabChatRestoreMetadata, offTheRecord, tabGroups])

  const scheduleTabSessionSnapshotSave = React.useCallback(() => {
    if (offTheRecord || typeof window === 'undefined') return
    if (tabSessionSaveTimerRef.current !== null) {
      window.clearTimeout(tabSessionSaveTimerRef.current)
    }
    tabSessionSaveTimerRef.current = window.setTimeout(() => {
      tabSessionSaveTimerRef.current = null
      void saveCurrentTabSessionSnapshot().catch((error) => {
        console.warn('[browser-shell] failed to persist debounced tab session snapshot', error)
      })
    }, TAB_SESSION_SAVE_DEBOUNCE_MS)
  }, [offTheRecord, saveCurrentTabSessionSnapshot])

  React.useEffect(() => {
    scheduleTabSessionSnapshotSave()
  }, [agentTabOwnershipVersion, pinnedTabIds, scheduleTabSessionSnapshotSave])

  React.useEffect(() => {
    if (offTheRecord || typeof window === 'undefined') return
    const browserShell = window.browserShell
    if (
      typeof browserShell?.onFlushTabSession !== 'function' ||
      typeof browserShell.completeTabSessionFlush !== 'function'
    ) {
      return
    }
    return browserShell.onFlushTabSession((requestId) => {
      if (tabSessionSaveTimerRef.current !== null) {
        window.clearTimeout(tabSessionSaveTimerRef.current)
        tabSessionSaveTimerRef.current = null
      }
      void saveCurrentTabSessionSnapshot()
        .then((ok) => {
          browserShell.completeTabSessionFlush(requestId, ok)
        })
        .catch((error) => {
          console.warn('[browser-shell] failed to flush tab session snapshot', error)
          browserShell.completeTabSessionFlush(requestId, false)
        })
    })
  }, [offTheRecord, saveCurrentTabSessionSnapshot])


  React.useEffect(() => {
    const activeWebContents = getActiveWebContents()
    if (!activeWebContents) return
    const newtabCommands = buildNewtabCommands(activeWebContents)

    const unsubscribeState = activeWebContents.observeState((state) => {
      const currentActiveTabId = activeWebContents.id
      if (currentActiveTabId !== activeTabIdRef.current) {
        logTabSelectionDebug('activeWebContents.observeState.stale-subscriber', {
          observedTabId: currentActiveTabId,
          refActiveTabId: activeTabIdRef.current,
          stateHighlighted: state.highlighted ?? null,
          stateUrl: state.url ?? '',
        })
      }
      const observedUrl = state.url || ''
      const previousObservedUrl =
        observedActiveTabUrlByIdRef.current.get(currentActiveTabId) ?? ''
      const observedUrlChanged = Boolean(
        previousObservedUrl &&
        observedUrl &&
        previousObservedUrl !== observedUrl,
      )
      observedActiveTabUrlByIdRef.current.set(currentActiveTabId, observedUrl)
      const userFacingObservedUrl = toUserFacingInternalPageUrl(observedUrl)
      if (newtabCommands.observeStateUrl(observedUrl)) return

      const observedAtMs = window.performance.now()
      setBrowser((prev) =>
        benchmarkTime(
          'activeWebContents.observeState.browserUpdate.reducer',
          () => {
            const loading = Boolean(state.loading)
            const loadProgress = typeof state.loadProgress === 'number'
              ? state.loadProgress
              : loading
                ? 0.1
                : prev.loadProgress
            const canGoBack = Boolean(state.canGoBack)
            const canGoForward = Boolean(state.canGoForward)
            const devToolsOpened = typeof state.devToolsOpened === 'boolean'
              ? state.devToolsOpened
              : prev.devToolsOpened
            const title = state.title || prev.title
            const currentUrl = userFacingObservedUrl || prev.currentUrl
            const activeTabIndex = prev.tabs.findIndex((tab) => tab.tabId === currentActiveTabId)
            let tabs = prev.tabs
            let tabChanged = false

            if (activeTabIndex >= 0) {
              const tab = prev.tabs[activeTabIndex]
              tabChanged =
                tab.url !== currentUrl ||
                tab.title !== title ||
                tab.loading !== loading ||
                tab.loadProgress !== loadProgress ||
                tab.canGoBack !== canGoBack ||
                tab.canGoForward !== canGoForward ||
                tab.devToolsOpened !== devToolsOpened

              if (tabChanged) {
                tabs = prev.tabs.slice()
                tabs[activeTabIndex] = {
                  ...tab,
                  url: currentUrl,
                  title,
                  loading,
                  loadProgress,
                  canGoBack,
                  canGoForward,
                  devToolsOpened,
                }
              }
            }

            const summaryChanged =
              !prev.ready ||
              prev.loading !== loading ||
              prev.loadProgress !== loadProgress ||
              prev.canGoBack !== canGoBack ||
              prev.canGoForward !== canGoForward ||
              prev.devToolsOpened !== devToolsOpened ||
              prev.currentUrl !== currentUrl ||
              prev.title !== title

            if (!summaryChanged && !tabChanged) return prev
            const quietWindow = observedAtMs < activeSwitchSyncQuietUntilMsRef.current

            if (quietWindow && summaryChanged && !tabChanged) {
              recordBenchmarkEvent('activeWebContents.observeState.browserUpdate.summaryDeferred', {
                tabId: currentActiveTabId,
                tabCount: prev.tabs.length,
              })
              return prev
            }

            recordBenchmarkEvent('activeWebContents.observeState.browserUpdate.changed', {
              tabId: currentActiveTabId,
              tabCount: prev.tabs.length,
              tabChanged,
              summaryChanged,
              quietWindow,
            })

            return {
              ...prev,
              ready: true,
              loading,
              loadProgress,
              canGoBack,
              canGoForward,
              devToolsOpened,
              currentUrl,
              title,
              tabs,
            }
          },
          {
            tabId: currentActiveTabId,
            tabCount: prev.tabs.length,
            quietWindow: observedAtMs < activeSwitchSyncQuietUntilMsRef.current,
          },
        ),
      )

      const activeChanged = currentActiveTabId !== previousActiveTabIdRef.current
      const loadFinished = previousLoadingRef.current && !state.loading
      previousLoadingRef.current = Boolean(state.loading)
      previousActiveTabIdRef.current = currentActiveTabId

      if (activeChanged || loadFinished) {
        setTimeout(() => {
          const active = activeContentViewRegistry.getActive()
          if (active) {
            void captureActiveTabThumbnail(active, currentActiveTabId)
          }
        }, 250)
      }

      if (observedUrlChanged) {
        scheduleActiveContentViewFocus({
          reason: 'observed-active-tab-navigation',
          targetTabId: currentActiveTabId,
          targetUrl: observedUrl,
        })
      }
    })

    return () => {
      unsubscribeState()
    }
  }, [
    activeContentViewRegistry,
    activeTabId,
    buildNewtabCommands,
    getActiveWebContents,
    logTabSelectionDebug,
    scheduleActiveContentViewFocus,
    syncTabs,
  ])

  const loadAddress = React.useCallback(
    async (rawValue: string, options?: BrowserTabActionOptions) => {
      const wc = getTargetWebContents(options)
      if (!wc || wc.isDestroyed) return null

      const target = resolveTargetUrl(rawValue, initialUrl)
      if (!target) return null
      const loadTarget = resolveInternalPageAlias(target)
      const displayTarget = toUserFacingInternalPageUrl(loadTarget)
      clearAutoLastTabReplacement('tab-address-load', wc.id)

      if (!options?.tabId || options.tabId === activeTabId) {
        setBrowser((prev) => ({ ...prev, currentUrl: displayTarget, loading: true }))
      }

      const typed = wc as BrowserWebContentsHandle
      if (options?.navigationMode === 'replace' && typeof typed.executeJavaScript === 'function') {
        try {
          await typed.executeJavaScript(
            `(() => { window.location.replace(${JSON.stringify(loadTarget)}); return true; })()`,
          )
        } catch (error) {
          console.warn('[browser-shell] replace navigation failed; falling back to loadURL', error)
          wc.loadURL(loadTarget)
        }
      } else {
        wc.loadURL(loadTarget)
      }
      scheduleActiveContentViewFocus({
        focusMode: options?.focus,
        reason: 'active-tab-navigation',
        targetTabId: wc.id,
        targetUrl: loadTarget,
      })
      return displayTarget
    },
    [activeTabId, clearAutoLastTabReplacement, getTargetWebContents, initialUrl, scheduleActiveContentViewFocus],
  )

  const replaceAddressInPlace = React.useCallback(
    async (rawValue: string, options?: BrowserTabActionOptions & { chatId?: string | null }) => {
      const wc = getTargetWebContents(options)
      if (!wc || wc.isDestroyed) return null

      const target = resolveTargetUrl(rawValue, initialUrl)
      if (!target) return null
      const loadTarget = resolveInternalPageAlias(target)
      const displayTarget = toUserFacingInternalPageUrl(loadTarget)
      clearAutoLastTabReplacement('tab-address-replace', wc.id)
      const typed = wc as BrowserWebContentsHandle
      const isChatRouteTransition = isSolCoreChatInPlaceRouteTransition(wc.url, loadTarget)
      if (!canReplaceHistoryInPlace(wc.url, loadTarget)) {
        return loadAddress(rawValue, { ...options, navigationMode: 'replace' })
      }
      if (typeof typed.executeJavaScript !== 'function') {
        return loadAddress(rawValue, { ...options, navigationMode: 'replace' })
      }

      try {
        await typed.executeJavaScript(
          isChatRouteTransition
            ? `(() => {
            const targetUrl = ${JSON.stringify(loadTarget)};
            // Keep the contentview URL in sync with the current conversation so
            // it carries ?id= and survives reload AND restart (tabs restore by
            // URL). Without this an in-place chat->chat transition left the URL
            // pointing at the previous/empty chat, so restored tabs couldn't
            // recover their conversation. replaceState is same-document — no
            // reload — and the route-replaced event still drives the surface.
            window.history.replaceState(window.history.state, '', targetUrl);
            window.dispatchEvent(new CustomEvent('browser-shell:chat-route-replaced', {
              detail: {
                url: targetUrl,
                chatId: ${JSON.stringify(options?.chatId ?? null)}
              }
            }));
            return true;
          })()`
            : `(() => {
            const targetUrl = ${JSON.stringify(loadTarget)};
            window.history.replaceState(null, '', targetUrl);
            window.dispatchEvent(new CustomEvent('browser-shell:chat-route-replaced', {
              detail: {
                url: targetUrl,
                chatId: ${JSON.stringify(options?.chatId ?? null)}
              }
            }));
            return true;
          })()`,
        )
      } catch (error) {
        console.warn('[browser-shell] in-place URL replacement failed; falling back to loadURL', error)
        return loadAddress(rawValue, { ...options, navigationMode: 'replace' })
      }

      if (!options?.tabId || options.tabId === activeTabId) {
        setBrowser((prev) => ({
          ...prev,
          currentUrl: isChatRouteTransition ? toUserFacingInternalPageUrl(wc.url) : displayTarget,
          loading: false,
        }))
      }
      syncTabs({ loading: false }, wc.id)
      scheduleActiveContentViewFocus({
        focusMode: options?.focus,
        reason: 'active-tab-navigation',
        targetTabId: wc.id,
        targetUrl: loadTarget,
      })
      return isChatRouteTransition ? toUserFacingInternalPageUrl(wc.url) : displayTarget
    },
    [activeTabId, clearAutoLastTabReplacement, getTargetWebContents, initialUrl, loadAddress, scheduleActiveContentViewFocus, syncTabs],
  )

  const reload = React.useCallback((opts?: { bypassCache?: boolean } & BrowserTabActionOptions) => {
    const wc = getTargetWebContents(opts)
    if (!wc || wc.isDestroyed) return
    if (wc.loading) {
      wc.stop()
      return
    }
    if (opts?.bypassCache) {
      wc.reload({ ignoreCache: true })
    } else {
      wc.reload()
    }
  }, [getTargetWebContents])

  const goBack = React.useCallback((options?: BrowserTabActionOptions) => {
    const wc = getTargetWebContents(options)
    if (wc && !wc.isDestroyed && wc.canGoBack) wc.goBack()
  }, [getTargetWebContents])

  const goForward = React.useCallback((options?: BrowserTabActionOptions) => {
    const wc = getTargetWebContents(options)
    if (wc && !wc.isDestroyed && wc.canGoForward) wc.goForward()
  }, [getTargetWebContents])

  const createTab = React.useCallback(
    async (
      rawValue?: string,
      activate = true,
      options: {
        placement?: BrowserShellElectronWebContentsPlacement
        group?: BrowserShellElectronWebContentsCreateTabGroup
        pinned?: boolean
      } = {},
    ) => {
      if (!webContentsReady) return null
      const trimmedRawValue = rawValue?.trim() ?? ''
      const isBlankTabCreation = trimmedRawValue.length === 0
      const target = resolveTargetUrl(trimmedRawValue, initialUrl)
      if (!target) return null
      const loadTarget = resolveInternalPageAlias(target)
      clearAutoLastTabReplacement('tab-created')

      const wc = manager.open(loadTarget, {
        active: activate,
        placement: options.placement,
        group: options.group,
        pinned: options.pinned,
      })
      logTabSelectionDebug('createTab.opened', {
        activate,
        loadTarget,
        managerIds: manager.list().map((handle) => handle.id),
        pinned: options.pinned ?? false,
        tabId: wc.id,
      })
      if (activate) {
        markPendingActiveTabIntent(wc.id)
        activeTabIdRef.current = wc.id
        setActiveTabId(wc.id)
      }
      syncTabs({}, activate ? wc.id : undefined)
      if (activate && isBlankTabCreation) {
        scheduleBlankTabAddressBarFocus(wc.id)
      }
      if (activate && !isBlankTabCreation) {
        scheduleActiveContentViewFocus({
          reason: 'active-tab-create',
          targetTabId: wc.id,
          targetUrl: loadTarget,
        })
      }
      return wc.id
    },
    [
      clearAutoLastTabReplacement,
      initialUrl,
      logTabSelectionDebug,
      manager,
      markPendingActiveTabIntent,
      scheduleActiveContentViewFocus,
      scheduleBlankTabAddressBarFocus,
      syncTabs,
      webContentsReady,
    ],
  )
  openUrlInTabRef.current = (url: string) => createTab(url, true)

  const createInactiveTabForSplit = React.useCallback(
    async (rawValue?: string) => {
      if (!webContentsReady) {
        return null
      }
      const target = resolveTargetUrl(rawValue?.trim() || '', initialUrl)
      if (!target) {
        return null
      }
      const loadTarget = resolveInternalPageAlias(target)
      clearAutoLastTabReplacement('split-tab-created')
      const wc = manager.open(loadTarget, { active: false })
      return wc
    },
    [clearAutoLastTabReplacement, initialUrl, manager, webContentsReady],
  )

  const markSplitLayoutMutationQuietWindow = React.useCallback(() => {
    const nowMs = window.performance.now()
    const untilMs = nowMs + SPLIT_LAYOUT_MUTATION_SYNC_QUIET_MS
    splitLayoutMutationQuietUntilMsRef.current = Math.max(
      splitLayoutMutationQuietUntilMsRef.current,
      untilMs,
    )
  }, [])

  const commitSplitLayoutBeforeNative = React.useCallback((
    nextLayout: TabSlotsState,
    activeTabIdForLayout: number,
    anchorTabId: number,
  ): TabSlotsState => {
    activeTabIdRef.current = activeTabIdForLayout
    tabSlotsRef.current = nextLayout
    flushSync(() => {
      setTabSlots(nextLayout)
      setActiveTabId(activeTabIdForLayout)
    })

    const nativeSnapshot = setNativeTabLayoutSnapshot(nextLayout, anchorTabId)
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      nativeSnapshot.revision,
    )
    if (!tabSlotsStateEqual(nextLayout, nativeSnapshot.layout)) {
      activeTabIdRef.current = activeTabIdForLayout
      tabSlotsRef.current = nativeSnapshot.layout
      flushSync(() => {
        setTabSlots(nativeSnapshot.layout)
        setActiveTabId(activeTabIdForLayout)
      })
    }

    return nativeSnapshot.layout
  }, [setTabSlots])

  const switchTab = React.useCallback(
    async (tabId: number, options: BrowserTabSelectionOptions = {}) => {
      const switchStartedAtMs = window.performance.now()
      const handles = manager.list()
      const targetHandle = handles.find((wc) => wc.id === tabId) ?? null
      const requestedFocusedCellId = options.focusedCellId ?? null
      recordBenchmarkEvent('switchTab.start', {
        focusedCellId: requestedFocusedCellId,
        tabId,
        tabCount: handles.length,
      })
      logTabSelectionDebug('switchTab.start', {
        focusedCellId: requestedFocusedCellId,
        handleIds: handles.map((handle) => handle.id),
        tabId,
      })
      if (!targetHandle) {
        recordBenchmarkDuration('switchTab.missing', switchStartedAtMs, { tabId, tabCount: handles.length })
        return
      }
      if (
        activeTabIdRef.current === tabId &&
        (requestedFocusedCellId === null || tabSlotsRef.current.focusedCellId === requestedFocusedCellId)
      ) {
        if (options.forceFocus) {
          scheduleActiveContentViewFocus({
            focusMode: options.focus,
            reason: 'tab-switch',
            targetTabId: tabId,
            targetUrl: targetHandle.url,
          })
        }
        recordBenchmarkDuration('switchTab.noopActive', switchStartedAtMs, {
          focusedCellId: requestedFocusedCellId,
          forceFocus: options.forceFocus === true,
          tabId,
          tabCount: handles.length,
        })
        return
      }
      activeSwitchSyncQuietUntilMsRef.current = Math.max(
        activeSwitchSyncQuietUntilMsRef.current,
        switchStartedAtMs + ACTIVE_SWITCH_SYNC_QUIET_MS,
      )
      markPendingActiveTabIntent(tabId)
      const currentLayout = tabSlotsRef.current
      const nextLayout = benchmarkTime('switchTab.setTabSlots.reducer', () => {
        if (requestedFocusedCellId !== null) {
          const targetSlot = findSlotContainingCell(currentLayout, requestedFocusedCellId)
          const targetLeaf = targetSlot ? findLeaf(targetSlot.root, requestedFocusedCellId) : null
          if (targetLeaf?.tabId === tabId) {
            return setActiveCell(currentLayout, requestedFocusedCellId)
          }
        }
        return setActiveTabSlot(currentLayout, tabId)
      }, {
        focusedCellId: requestedFocusedCellId,
        tabId,
        tabCount: handles.length,
      })
      activeTabIdRef.current = tabId
      tabSlotsRef.current = nextLayout
      logTabSelectionDebug('switchTab.commit-react-state', {
        focusedCellId: nextLayout.focusedCellId,
        nextLayout: summarizeTabSlotsForFlickerDebug(nextLayout),
        tabId,
      })
      activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId)
      unstable_batchedUpdates(() => {
        benchmarkTime('switchTab.setActiveTabId', () => {
          setActiveTabId(tabId)
        }, { tabId, tabCount: handles.length })
        setTabSlots(nextLayout)
      })
      const nativeSnapshot = setNativeTabLayoutSnapshot(nextLayout, tabId)
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        nativeSnapshot.revision,
      )
      scheduleDeferredSyncTabs(ACTIVE_SWITCH_SYNC_QUIET_MS, {
        reason: 'switch-tab-quiet-window',
        syncNativeHighlight: false,
      })
      schedulePostInteractionNativeHighlightSync('switch-tab-native-highlight-idle')
      scheduleActiveContentViewFocus({
        focusMode: options.focus,
        reason: 'tab-switch',
        targetTabId: tabId,
        targetUrl: targetHandle.url,
      })
      recordBenchmarkDuration('switchTab.total', switchStartedAtMs, {
        focusedCellId: requestedFocusedCellId,
        tabId,
        tabCount: handles.length,
      })
    },
    [
      activeContentViewRegistry,
      logTabSelectionDebug,
      markPendingActiveTabIntent,
      manager,
      scheduleActiveContentViewFocus,
      scheduleDeferredSyncTabs,
      schedulePostInteractionNativeHighlightSync,
      setTabSlots,
    ],
  )

  const recentlyClosedTabRequestForHandle = React.useCallback(
    (wc: WebContentsHandle, tabIndex: number): BrowserShellRecentlyClosedTabRecordRequest => {
      const typed = wc as BrowserWebContentsHandle
      const observed = manager.observedState(wc) as WebContentsObservedState & {
        muted?: boolean
        frozen?: boolean
        discarded?: boolean
        autoDiscardable?: boolean
      } | undefined
      const groupId = tabGroups.find((group) => group.tabIds.includes(wc.id))?.id
      return {
        url: toUserFacingInternalPageUrl(wc.url) || 'about:blank',
        tabIndex,
        restoreToken: createLiveRestoreToken(wc.id),
        active: activeTabId === wc.id,
        pinned: pinnedTabIdSetRef.current.has(wc.id) || typed.pinned === true,
        muted: typed.muted === true || observed?.muted === true,
        frozen: typed.frozen === true || observed?.frozen === true,
        discarded: typed.discarded === true || observed?.discarded === true,
        navigationHistory: toUserFacingNavigationHistory(navigationHistorySnapshotForWebContents(wc)),
        ...(wc.title ? { title: wc.title } : {}),
        ...(typed.autoDiscardable === false || observed?.autoDiscardable === false
          ? { autoDiscardable: false }
          : {}),
        ...(typeof typed.openerTabId === 'number'
          ? { openerTabIndex: manager.list().findIndex((candidate) => candidate.id === typed.openerTabId) }
          : {}),
        ...(groupId ? { groupId } : {}),
      }
    },
    [activeTabId, manager, tabGroups],
  )

  const stashRecentlyClosedTabForRestore = React.useCallback(
    (
      wc: WebContentsHandle,
      request: BrowserShellRecentlyClosedTabRecordRequest | null | undefined,
    ): void => {
      if (offTheRecord || !request?.restoreToken) return
      const stashForRestore = (wc as BrowserWebContentsHandle).stashForRestore
      if (typeof stashForRestore !== 'function') return
      try {
        stashForRestore.call(wc, request.restoreToken)
      } catch (error) {
        console.warn('[browser-shell] failed to stash recently closed tab for restore', error)
      }
    },
    [offTheRecord],
  )

  const recordRecentlyClosedTabRequest = React.useCallback(
    async (request: BrowserShellRecentlyClosedTabRecordRequest | null) => {
      if (offTheRecord || !request) return
      try {
        await window.browserShell.recordRecentlyClosedTab(request)
      } catch (error) {
        console.warn('[browser-shell] failed to record recently closed tab', error)
      }
    },
    [offTheRecord],
  )

  const restoreTabSessionSnapshot = React.useCallback(
    async (snapshot: PersistedTabGroupsSnapshot): Promise<number[]> => {
      if (snapshot.tabs.length === 0) {
        let restoredGroups = restoreTabGroupsFromSnapshot(snapshot, [])
        if (snapshot.groups.length > 0) {
          try {
            const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot), {
              partition: manager.partition,
              allowPopups: true,
              allowChromeHistory,
              allowChromeSettings,
              allowChromeWebUI,
              browserName: manager.browserName,
              browserLogo: manager.browserLogo,
              webPreferences: SOL_CONTENT_WEB_PREFERENCES,
              preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
            })
            if (restored.errors.length > 0) {
              console.warn('[browser-shell] native empty tab session restore completed with warnings', restored.errors)
            }
            if (restored.groups.length > 0) {
              restoredGroups = restoredNativeTabGroupsFromSession(restored.handles, restored.groups)
            }
          } catch (error) {
            console.warn('[browser-shell] failed to restore native empty tab session snapshot', error)
          }
        }
        setTabGroups((prev) => {
          const nextGroups = pruneTabGroups([...prev, ...restoredGroups], manager.list().map((handle) => handle.id))
          return areTabGroupsEqual(prev, nextGroups) ? prev : nextGroups
        })
        return []
      }

      const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot), {
        partition: manager.partition,
        allowPopups: true,
        allowChromeHistory,
        allowChromeSettings,
        allowChromeWebUI,
        browserName: manager.browserName,
        browserLogo: manager.browserLogo,
        webPreferences: SOL_CONTENT_WEB_PREFERENCES,
        preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
        maxTabs: snapshot.tabs.length,
      })
      if (restored.handles.length === 0) {
        throw new Error('[browser-shell] native tab session restore returned no handles')
      }
      manager.batch(() => {
        for (const [index, handle] of restored.handles.entries()) {
          const tab = snapshot.tabs[index]
          manager.adopt(handle, {
            initialObservedState: tab
              ? restoredObservedStateForTab(
                  tab,
                  handle.id,
                  index === restored.activeIndex,
                  nativeGroupIdForHandle(handle),
                )
              : undefined,
            seedFromNative: false,
          })
        }
      })
      warmRestoredTabFavicons(snapshot.tabs, restored.handles)
      const restoredIds = restored.handles.map((handle) => handle.id)
      const restoredActiveId =
        restored.active?.id ??
        restoredIds[restored.activeIndex] ??
        runtimeTabIdForPersistedActiveTab(snapshot, restoredIds) ??
        restoredIds[0] ??
        null
      if (restoredActiveId !== null) {
        setActiveTabId(restoredActiveId)
      }
      const restoredPinnedTabIds = [
        ...pinnedTabIdSetRef.current,
        ...restorePinnedTabIdsFromSnapshot(snapshot, restoredIds),
      ]
      pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
      setPinnedTabIds([...pinnedTabIdSetRef.current])
      syncRestoredPinnedStateToHandles(restored.handles, restoredPinnedTabIds, manager)
      const restoredGroups = restoreTabGroupsFromSnapshot(snapshot, restoredIds)
      const restoredGroupsFromNative = restoredNativeTabGroupsFromSession(restored.handles, restored.groups)
      setTabGroups((prev) => {
        const nextGroups = restored.groups.length > 0
          ? restoredGroupsFromNative
          : restoredGroups.map((group) => {
              const nativeGroupId =
                restored.groupIdMap[group.id] ??
                (typeof group.nativeGroupId === 'number'
                  ? restored.groupIdMap[String(group.nativeGroupId)] ?? group.nativeGroupId
                  : null)
              return typeof nativeGroupId === 'number' && nativeGroupId > 0
                ? {
                    ...group,
                    id: tabGroupIdFromNativeId(nativeGroupId),
                    nativeGroupId,
                  }
                : group
            })
        const pruned = pruneTabGroups([...prev, ...nextGroups], manager.list().map((handle) => handle.id))
        return pruned
      })
      setTabSlots(cloneTabSlotsState(restored.layout as TabSlotsState))
      syncTabs({}, restoredActiveId)
      return restoredIds
    },
    [allowChromeHistory, allowChromeSettings, allowChromeWebUI, manager, setTabSlots, syncTabs],
  )

  const restoreRecentlyClosedEntry = React.useCallback(
    async (target?: { id: string; type?: 'tab' | 'tabGroup' | 'window' }): Promise<boolean> => {
      if (offTheRecord) return false
      try {
        const snapshot = await window.browserShell.listRecentlyClosedTabs()
        const recentlyClosed = target
          ? findBrowserShellRecentlyClosedEntry(snapshot, target)
          : newestBrowserShellRecentlyClosedEntry(snapshot)
        if (!recentlyClosed) return false

        if (recentlyClosed.type === 'window') {
          const result = await window.browserShell.restoreRecentlyClosedWindow({ id: recentlyClosed.id })
          return result.restored
        }

        const tabSessionSnapshot = recentlyClosed.type === 'tab'
          ? tabSessionSnapshotForRecentlyClosedTab(recentlyClosed.entry)
          : tabSessionSnapshotForRecentlyClosedTabGroup(recentlyClosed.entry)
        const restoredIds = await restoreTabSessionSnapshot(tabSessionSnapshot)
        if (restoredIds.length === 0) return false

        try {
          await window.browserShell.removeRecentlyClosedEntry({
            id: recentlyClosed.id,
            type: recentlyClosed.type,
          })
        } catch (error) {
          console.warn('[browser-shell] failed to remove restored recently closed entry', error)
        }
        return true
      } catch (error) {
        console.warn('[browser-shell] failed to restore recently closed entry', error)
        return false
      }
    },
    [offTheRecord, restoreTabSessionSnapshot],
  )

  const restoreLastRecentlyClosedEntry = React.useCallback(async (): Promise<boolean> => {
    return restoreRecentlyClosedEntry()
  }, [restoreRecentlyClosedEntry])

  const hasRecentlyClosedEntry = React.useCallback(async (): Promise<boolean> => {
    if (offTheRecord) return false
    try {
      const snapshot = await window.browserShell.listRecentlyClosedTabs({ maxEntries: 1 })
      return newestBrowserShellRecentlyClosedEntry(snapshot) !== null
    } catch (error) {
      console.warn('[browser-shell] failed to list recently closed entries', error)
      return false
    }
  }, [offTheRecord])

  const getRecentlyClosedEntryType = React.useCallback(async () => {
    if (offTheRecord) return null
    try {
      const snapshot = await window.browserShell.listRecentlyClosedTabs({ maxEntries: 1 })
      return newestBrowserShellRecentlyClosedEntry(snapshot)?.type ?? null
    } catch (error) {
      console.warn('[browser-shell] failed to list recently closed entries', error)
      return null
    }
  }, [offTheRecord])

  React.useEffect(() => {
    return window.browserShell.onRestoreRecentlyClosedEntry((entry) => {
      void restoreRecentlyClosedEntry(entry)
    })
  }, [restoreRecentlyClosedEntry])

  React.useEffect(() => {
    const cleanups: Array<() => void> = []
    for (const wc of manager.list()) {
      const handlePictureInPictureButton = (event: Event) => {
        const eventWithDetails = event as Event & {
          role?: unknown
          pipType?: unknown
          detail?: { role?: unknown; type?: unknown }
        }
        const role = eventWithDetails.detail?.role ?? eventWithDetails.role
        const pipType = eventWithDetails.detail?.type ?? eventWithDetails.pipType
        if (pipType !== 'document' && pipType !== 'video') return
        if (role !== 'back-to-tab') return
        void switchTab(wc.id)
      }
      wc.addEventListener('picture-in-picture-button-click', handlePictureInPictureButton)
      cleanups.push(() => {
        wc.removeEventListener('picture-in-picture-button-click', handlePictureInPictureButton)
      })
    }
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [manager, managerVersion, switchTab])

  const closeTab = React.useCallback(
    async (tabId: number): Promise<boolean> => {
      if (closingTabIdsRef.current.has(tabId)) {
        logSidebarDragDebug('runtime:close-tab:dedupe', { tabId })
        return false
      }
      closingTabIdsRef.current.add(tabId)
      const tabCloseGroupDebugEnabled = isTabCloseGroupDebugEnabled()
      const sidebarDragDebugEnabled = isSidebarDragDebugEnabled()
      const requestNativeClose = async (wc: WebContentsHandle): Promise<boolean> => {
        // #region DEBUG
        if (tabCloseGroupDebugEnabled) {
          logTabCloseGroupDebug('H1', 'close-tab:native-request', {
            handleId: wc.id,
            handlesBefore: summarizeTabHandlesForGroupDebug(manager, [tabId]),
            managerOrderBefore: manager.list().map((handle) => handle.id),
            nativeGroupsBefore: summarizeNativeTabGroupsForDebug(wc),
            observedGroupIdBefore: manager.observedState(wc)?.groupId ?? null,
            tabId,
          })
        }
        // #endregion DEBUG
        if (sidebarDragDebugEnabled) {
          logSidebarDragDebug('runtime:close-tab:native-request', {
            handleId: wc.id,
            managerOrderBefore: manager.list().map((handle) => handle.id),
            tabId,
          })
        }
        try {
          const closed = await manager.requestClose(wc)
          // #region DEBUG
          if (tabCloseGroupDebugEnabled) {
            logTabCloseGroupDebug('H1', 'close-tab:native-result', {
              closed,
              handleId: wc.id,
              handlesAfter: summarizeTabHandlesForGroupDebug(manager, [tabId]),
              managerOrderAfter: manager.list().map((handle) => handle.id),
              nativeGroupsAfter: summarizeNativeTabGroupsForDebug(manager.list()[0] ?? null),
              tabId,
            })
          }
          // #endregion DEBUG
          if (sidebarDragDebugEnabled) {
            logSidebarDragDebug('runtime:close-tab:native-result', {
              closed,
              handleId: wc.id,
              managerOrderAfter: manager.list().map((handle) => handle.id),
              tabId,
            })
          }
          return closed
        } catch (error) {
          // #region DEBUG
          if (tabCloseGroupDebugEnabled) {
            logTabCloseGroupDebug('H1', 'close-tab:native-error', {
              error: error instanceof Error ? error.message : String(error),
              handleId: wc.id,
              handlesAfterError: summarizeTabHandlesForGroupDebug(manager, [tabId]),
              tabId,
            })
          }
          // #endregion DEBUG
          if (sidebarDragDebugEnabled) {
            logSidebarDragDebug('runtime:close-tab:native-error', {
              error: error instanceof Error ? error.message : String(error),
              handleId: wc.id,
              tabId,
            })
          }
          console.warn('[browser-shell] failed to close tab', error)
          return false
        }
      }

      let ownsLastTabReplacement = false
      try {
        const allTabs = manager.list()
        if (allTabs.length <= 1) {
          const onlyTab = allTabs.find((wc) => wc.id === tabId)
          if (!onlyTab) return false
          const shouldCloseWindowForAutoReplacement = autoLastTabReplacementIdRef.current === tabId
          if (shouldCloseWindowForAutoReplacement) {
            lastTabWindowCloseInFlightRef.current = true
            const closed = await requestNativeClose(onlyTab)
            if (!closed) {
              lastTabWindowCloseInFlightRef.current = false
              return false
            }
            autoLastTabReplacementIdRef.current = null
            setTabSlots((prev) => removeTabFromSlots(prev, tabId).state)
            syncTabs({}, null)
            window.close()
            return true
          }
          if (closeWindowOnLastTab) {
            lastTabWindowCloseInFlightRef.current = true
            const closed = await requestNativeClose(onlyTab)
            if (!closed) {
              lastTabWindowCloseInFlightRef.current = false
              return false
            }
            setTabSlots((prev) => removeTabFromSlots(prev, tabId).state)
            syncTabs({}, null)
            window.close()
            return true
          }
          const recentlyClosedRequest = isPrintPreviewUrl(onlyTab.url)
            ? null
            : recentlyClosedTabRequestForHandle(onlyTab, 0)
          ownsLastTabReplacement = true
          lastTabReplacementOwnerRef.current = tabId
          stashRecentlyClosedTabForRestore(onlyTab, recentlyClosedRequest)
          const closed = await requestNativeClose(onlyTab)
          if (!closed) return false
          void recordRecentlyClosedTabRequest(recentlyClosedRequest)
          const existingReplacement = manager.list()[0] ?? null
          const replacementTabId = existingReplacement?.id ?? await createTab(undefined, true)
          if (replacementTabId === null) return true
          markPendingActiveTabIntent(replacementTabId)
          activeTabIdRef.current = replacementTabId
          setActiveTabId(replacementTabId)
          const replacementLayout = setActiveTabSlot(
            tabSlotsFromTabIds(
              manager.list().map((handle) => handle.id),
              replacementTabId,
              removeTabFromSlots(tabSlotsRef.current, tabId).state,
            ),
            replacementTabId,
          )
          tabSlotsRef.current = replacementLayout
          setTabSlots(replacementLayout)
          if (existingReplacement) {
            window.setTimeout(() => {
              window.dispatchEvent(new CustomEvent('browser-shell:focus-active-address-bar'))
            }, 0)
          }
          autoLastTabReplacementIdRef.current = replacementTabId
          logTabSelectionDebug('auto-last-tab-replacement.mark', {
            replacementTabId,
            sourceTabId: tabId,
          })
          setEditingTabGroupId((current) => {
            const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
            return current === sourceGroup?.id ? null : current
          })
          syncTabs({}, replacementTabId)
          return true
        }

        const index = allTabs.findIndex((wc) => wc.id === tabId)
        const wc = allTabs[index]
        if (!wc) {
          return false
        }
        const openerTabId = typeof wc.openerTabId === 'number' ? wc.openerTabId : null
        const openerStillOpen = openerTabId !== null &&
          openerTabId !== tabId &&
          allTabs.some((candidate) => candidate.id === openerTabId)
        const closingActiveTab = activeTabId === tabId
        const nextActiveTabId = closingActiveTab
          ? openerStillOpen
            ? openerTabId
            : tabToActivateAfterClosingTabSlot(
                tabSlots,
                tabId,
                allTabs.map((tab) => tab.id),
              )
          : activeTabId
        const slotsResult = removeTabFromSlots(tabSlots, tabId)
        const nextSlotsState = closingActiveTab && nextActiveTabId !== null
          ? setActiveTabSlot(slotsResult.state, nextActiveTabId)
          : slotsResult.state
        const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
        // #region DEBUG
        const closingSlotBeforeClose = tabCloseGroupDebugEnabled
          ? summarizeTabSlotForCloseGroupDebug(tabSlots, tabId)
          : null
        const splitMateTabIdsBeforeClose = tabCloseGroupDebugEnabled
          ? closingSlotBeforeClose?.tabIds.filter((candidateTabId) => candidateTabId !== tabId) ?? []
          : []
        const closeDebugFocusTabIds = tabCloseGroupDebugEnabled
          ? Array.from(new Set([
              tabId,
              ...splitMateTabIdsBeforeClose,
              ...(sourceGroup?.tabIds ?? []),
            ]))
          : []
        if (tabCloseGroupDebugEnabled) {
          logTabCloseGroupDebug('H2', 'close-tab:model-before-native-close', {
            activeTabId,
            closingActiveTab,
            closingSlotBeforeClose,
            handlesBefore: summarizeTabHandlesForGroupDebug(manager, closeDebugFocusTabIds),
            modelGroupsBefore: summarizeTabGroupsForCloseGroupDebug(tabGroups, closeDebugFocusTabIds),
            nativeGroupsBefore: summarizeNativeTabGroupsForDebug(wc),
            nextActiveTabId,
            sourceGroup: sourceGroup ? summarizeRuntimeTabGroupsDetailed([sourceGroup])[0] : null,
            splitMateGroupMembershipBefore: splitMateTabIdsBeforeClose.map((splitMateTabId) => ({
              grouped: sourceGroup?.tabIds.includes(splitMateTabId) ?? false,
              tabId: splitMateTabId,
            })),
            splitMateTabIdsBeforeClose,
            tabId,
          })
        }
        // #endregion DEBUG
        const orderedTabIdsBeforeClose = allTabs.map((tab) => tab.id)
        const preseedEmptyGroupOrderIndex =
          sourceGroup &&
          !sourceGroup.pinned &&
          sourceGroup.tabIds.length === 1 &&
          isProjectFolderTabGroup(sourceGroup)
            ? emptyProjectFolderOrderIndexForClosingLastTab(
                orderedTabIdsBeforeClose,
                tabId,
                tabGroups,
                Array.from(pinnedTabIdSetRef.current),
              )
            : -1
        const clearPreseededEmptyGroupOrder = () => {
          if (!sourceGroup || preseedEmptyGroupOrderIndex < 0) return
          setTabGroups((prev) => prev.map((group) => {
            if (group.id !== sourceGroup.id || !group.tabIds.includes(tabId)) return group
            const nextGroup = { ...group }
            delete nextGroup.emptyGroupOrderIndex
            return nextGroup
          }))
        }
        if (sourceGroup && preseedEmptyGroupOrderIndex >= 0) {
          flushSync(() => {
            setTabGroups((prev) => prev.map((group) =>
              group.id === sourceGroup.id
                ? { ...group, emptyGroupOrderIndex: preseedEmptyGroupOrderIndex }
                : group,
            ))
          })
          if (sidebarDragDebugEnabled) {
            logSidebarDragDebug('runtime:close-tab:preseed-empty-group-order', {
              emptyGroupOrderIndex: preseedEmptyGroupOrderIndex,
              sourceGroup: summarizeRuntimeTabGroupsDetailed([sourceGroup])[0] ?? null,
              tabId,
            })
          }
        }
        if (sidebarDragDebugEnabled) {
          logSidebarDragDebug('runtime:close-tab:start', {
            activeTabId,
            allTabIds: orderedTabIdsBeforeClose,
            closingActiveTab,
            nextActiveTabId,
            sourceGroup: sourceGroup ? summarizeRuntimeTabGroupsDetailed([sourceGroup])[0] : null,
            tabId,
          })
        }
        const recentlyClosedRequest = isPrintPreviewUrl(wc.url)
          ? null
          : recentlyClosedTabRequestForHandle(wc, index)
        if (closingActiveTab && nextActiveTabId !== null) {
          markPendingActiveTabIntent(nextActiveTabId)
        }
        stashRecentlyClosedTabForRestore(wc, recentlyClosedRequest)
        const closed = await requestNativeClose(wc)
        if (!closed) {
          clearPreseededEmptyGroupOrder()
          if (closingActiveTab && nextActiveTabId !== null) {
            clearPendingActiveTabIntent(nextActiveTabId)
          }
          return false
        }
        void recordRecentlyClosedTabRequest(recentlyClosedRequest)
        if (sourceGroup?.tabIds.length === 1) {
          setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
        }
        if (closingActiveTab && nextActiveTabId !== null) {
          activeTabIdRef.current = nextActiveTabId
          setActiveTabId(nextActiveTabId)
        }
        tabSlotsRef.current = nextSlotsState
        setTabSlots(nextSlotsState)
        if (sidebarDragDebugEnabled) {
          logSidebarDragDebug('runtime:close-tab:state-commit', {
            managerOrderAfterNativeClose: manager.list().map((handle) => handle.id),
            nextActiveTabId,
            sourceGroup: sourceGroup ? summarizeRuntimeTabGroupsDetailed([sourceGroup])[0] : null,
            tabId,
          })
        }
        setTabGroups((prev) => {
          const next = pruneTabGroupsAfterRemovingTabs(prev, orderedTabIdsBeforeClose, [tabId])
          // #region DEBUG
          if (tabCloseGroupDebugEnabled) {
            logTabCloseGroupDebug('H2', 'close-tab:prune-groups-after-native-close', {
              handlesAfterNativeClose: summarizeTabHandlesForGroupDebug(manager, closeDebugFocusTabIds),
              modelGroupsAfterPrune: summarizeTabGroupsForCloseGroupDebug(next, closeDebugFocusTabIds),
              modelGroupsBeforePrune: summarizeTabGroupsForCloseGroupDebug(prev, closeDebugFocusTabIds),
              nativeGroupsAfterNativeClose: summarizeNativeTabGroupsForDebug(manager.list()[0] ?? null),
              orderedTabIdsBeforeClose,
              removedTabIds: [tabId],
              splitMateTabIdsBeforeClose,
              tabId,
            })
          }
          // #endregion DEBUG
          return next
        })
        // #region DEBUG
        if (tabCloseGroupDebugEnabled) {
          logTabCloseGroupDebug('H3', 'close-tab:sync-tabs-after-close', {
            activeTabIdRef: activeTabIdRef.current,
            browserTabsBeforeSync: summarizeBrowserTabsForCloseGroupDebug(
              browserDebugRef.current.tabs,
              closeDebugFocusTabIds,
            ),
            handlesBeforeSync: summarizeTabHandlesForGroupDebug(manager, closeDebugFocusTabIds),
            nextActiveTabId,
            tabId,
          })
        }
        // #endregion DEBUG
        syncTabs({}, nextActiveTabId)
        return true
      } finally {
        if (ownsLastTabReplacement && lastTabReplacementOwnerRef.current === tabId) {
          lastTabReplacementOwnerRef.current = null
        }
        closingTabIdsRef.current.delete(tabId)
      }
    },
    [
      activeTabId,
      closeWindowOnLastTab,
      clearPendingActiveTabIntent,
      createTab,
      logTabSelectionDebug,
      markPendingActiveTabIntent,
      manager,
      recentlyClosedTabRequestForHandle,
      recordRecentlyClosedTabRequest,
      stashRecentlyClosedTabForRestore,
      setTabSlots,
      syncTabs,
      tabGroups,
      tabSlots,
    ],
  )
  closeBrowserTabFromInternalPageRef.current = (tabId) => {
    void closeTab(tabId)
  }

  const addSplitPairToExistingGroup = React.useCallback((anchorTabId: number, splitTabId: number): void => {
    if (anchorTabId === splitTabId) return
    const liveTabIds = new Set(manager.list().map((handle) => handle.id))
    const splitPairTabIds = [anchorTabId, splitTabId].filter((tabId) => liveTabIds.has(tabId))
    if (splitPairTabIds.length < 2) return
    const targetGroup = tabGroups.find((group) => splitPairTabIds.some((tabId) => group.tabIds.includes(tabId)))
    if (!targetGroup) return
    const missingGroupTabIds = splitPairTabIds.filter((tabId) => !targetGroup.tabIds.includes(tabId))
    if (missingGroupTabIds.length === 0) return

    const groupedPartnerIndex = splitPairTabIds
      .map((tabId) => targetGroup.tabIds.indexOf(tabId))
      .filter((index) => index >= 0)
      .at(0) ?? targetGroup.tabIds.length - 1
    const insertionIndex = Math.max(0, groupedPartnerIndex + 1)
    let nativeGroupId = resolveNativeTabGroupId(targetGroup)
    if (nativeGroupId === null || nativeGroupId <= 0) {
      nativeGroupId = createNativeTabGroupForExistingGroup(targetGroup)
    }
    if (nativeGroupId === null || nativeGroupId <= 0) {
      console.warn('[browser-shell] cannot add split pair to existing group without a native tab group', {
        anchorTabId,
        missingGroupTabIds,
        splitTabId,
        targetGroupId: targetGroup.id,
      })
      return
    }

    try {
      getWebContentsNamespace().groupTabs(missingGroupTabIds, {
        groupId: nativeGroupId,
        index: insertionIndex,
      })
      const nextGroupTabIds = [...targetGroup.tabIds]
      missingGroupTabIds.forEach((tabId, offset) => {
        nextGroupTabIds.splice(insertionIndex + offset, 0, tabId)
      })
      getWebContentsNamespace().updateTabGroup(nativeGroupId, {
        ...nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(
          { ...targetGroup, nativeGroupId },
          nextGroupTabIds,
        )),
      })
    } catch (error) {
      console.warn('[browser-shell] failed to add split pair to existing native group', error)
      return
    }

    setTabGroups((prev) => {
      let next = prev
      missingGroupTabIds.forEach((tabId, offset) => {
        next = addTabToGroupModel(next, tabId, targetGroup.id, insertionIndex + offset)
      })
      return next.map((group) =>
        group.id === targetGroup.id
          ? { ...group, nativeGroupId }
          : group
      )
    })
    // #region DEBUG
    logTabCloseGroupDebug('H2', 'split-tab:added-to-anchor-group', {
      anchorTabId,
      handlesAfterGroup: summarizeTabHandlesForGroupDebug(manager, splitPairTabIds),
      insertionIndex,
      missingGroupTabIds,
      nativeGroupId,
      splitPairTabIds,
      splitTabId,
      targetGroup: summarizeRuntimeTabGroupsDetailed([targetGroup])[0] ?? null,
    })
    // #endregion DEBUG
  }, [manager, setTabGroups, tabGroups])

  React.useEffect(() => {
    const cleanups: Array<() => void> = []
    for (const wc of managerSnapshot.tabs) {
      const handleCloseRequested = () => {
        void closeTab(wc.id)
      }
      wc.addEventListener('close', handleCloseRequested)
      cleanups.push(() => {
        wc.removeEventListener('close', handleCloseRequested)
      })
    }
    return () => {
      for (const cleanup of cleanups) cleanup()
    }
  }, [closeTab, manager, managerSnapshot.tabs])

  const clearEditingTabGroupIfEmpty = React.useCallback(() => {
    const liveTabIds = new Set(manager.list().map((wc) => wc.id))
    setEditingTabGroupId((current) => {
      if (current === null) return current
      const editingGroup = tabGroups.find((group) => group.id === current)
      if (!editingGroup) return null
      return editingGroup.tabIds.some((tabId) => liveTabIds.has(tabId)) ? current : null
    })
  }, [manager, tabGroups])

  const closeOtherTabs = React.useCallback(
    async (tabId: number) => {
      const tabIds = manager
        .list()
        .map((wc) => wc.id)
        .filter((id) => id !== tabId)
      for (const id of tabIds) {
        if (!await closeTab(id)) break
      }
      if (manager.list().some((wc) => wc.id === tabId)) {
        await switchTab(tabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTab, manager, switchTab],
  )

  const closeTabsToRight = React.useCallback(
    async (tabId: number) => {
      const allTabs = manager.list()
      const index = allTabs.findIndex((wc) => wc.id === tabId)
      if (index < 0) return
      const tabIds = allTabs.slice(index + 1).map((wc) => wc.id)
      for (const id of tabIds) {
        if (!await closeTab(id)) break
      }
      if (manager.list().some((wc) => wc.id === tabId)) {
        await switchTab(tabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTab, manager, switchTab],
  )

  const closeTabsOutsideGroup = React.useCallback(
    async (groupTabIds: readonly number[]) => {
      const groupTabIdSet = new Set(groupTabIds)
      const tabIds = manager
        .list()
        .map((wc) => wc.id)
        .filter((id) => !groupTabIdSet.has(id))
      for (const id of tabIds) {
        if (!await closeTab(id)) break
      }
      const firstLiveGroupTabId = manager.list().find((wc) => groupTabIdSet.has(wc.id))?.id
      if (firstLiveGroupTabId !== undefined) {
        await switchTab(firstLiveGroupTabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTab, manager, switchTab],
  )

  const closeTabsToRightOfGroup = React.useCallback(
    async (groupTabIds: readonly number[]) => {
      const groupTabIdSet = new Set(groupTabIds)
      const allTabs = manager.list()
      const lastGroupIndex = allTabs.reduce((lastIndex, wc, index) => (
        groupTabIdSet.has(wc.id) ? index : lastIndex
      ), -1)
      if (lastGroupIndex < 0) return
      const tabIds = allTabs.slice(lastGroupIndex + 1).map((wc) => wc.id)
      for (const id of tabIds) {
        if (!await closeTab(id)) break
      }
      const firstLiveGroupTabId = manager.list().find((wc) => groupTabIdSet.has(wc.id))?.id
      if (firstLiveGroupTabId !== undefined) {
        await switchTab(firstLiveGroupTabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTab, manager, switchTab],
  )

  const splitTabWithTab = React.useCallback(
    async (tabId: number, direction: SplitDirection = 'right', options: SplitTabWithTabOptions = {}) => {
      const hasTab = manager.list().some((wc) => wc.id === tabId)
      const initialLayout = tabSlotsRef.current
      const focusedBefore = getFocusedLeaf(initialLayout)
      markSplitLayoutMutationQuietWindow()
      if (!hasTab) {
        return
      }
      const targetCellId = activeContentViewRegistry.getCellIdAtClientPoint(
        options.targetClientPoint ?? null,
      )
      const targetAnchorTabId = tabIdForCellId(initialLayout, targetCellId)
      let anchorTabId = targetAnchorTabId ?? focusedBefore?.tabId ?? activeTabIdRef.current
      let sourceLayout = initialLayout
      const sourceDropSlot = findSlotContainingTab(initialLayout, tabId)
      const anchorDropSlot = anchorTabId !== null
        ? findSlotContainingTab(initialLayout, anchorTabId)
        : null
      const splitDropAnchorTabId =
        options.createNewTabForSameSplitDrop === true &&
        anchorTabId !== null &&
        sourceDropSlot !== null &&
        anchorDropSlot !== null &&
        sourceDropSlot.id === anchorDropSlot.id &&
        visibleTabIds(sourceDropSlot.root).length > 1
          ? anchorTabId
          : options.createNewTabOnSelfDrop === true && anchorTabId === tabId
            ? tabId
            : null
      if (splitDropAnchorTabId !== null) {
        const splitTab = await createInactiveTabForSplit(undefined)
        if (splitTab === null) {
          return
        }

        const splitTabId = splitTab.id
        sourceLayout = setActiveTabSlot(
          tabSlotsFromTabIds(
            manager.list().map((handle) => handle.id),
            splitDropAnchorTabId,
            tabSlotsRef.current,
          ),
          splitDropAnchorTabId,
        )
        // The native split-drop intent names the side the dragged/source tab should
        // occupy; it stays anchored here, so the blank partner takes the opposite half.
        const nextLayout = splitFocusedCellPlacingFocusedTab(sourceLayout, splitTabId, direction)
        commitSplitLayoutBeforeNative(nextLayout, splitTabId, splitDropAnchorTabId)
        addSplitPairToExistingGroup(splitDropAnchorTabId, splitTabId)
        syncTabs({}, splitTabId)
        return
      }
      if (anchorTabId === null || anchorTabId === tabId) {
        const siblingAnchorTabId = anchorTabId === tabId
          ? resolveSiblingAnchorForSplitDrop(initialLayout, tabId, direction)
          : null
        if (siblingAnchorTabId !== null) {
          anchorTabId = siblingAnchorTabId
        } else {
          const anchor = await createInactiveTabForSplit(undefined)
          if (anchor === null) {
            return
          }
          anchorTabId = anchor.id
          sourceLayout = tabSlotsFromTabIds(
            manager.list().map((handle) => handle.id),
            anchor.id,
            tabSlotsRef.current,
          )
        }
      }
      const nextLayout = splitTabWithAnchorTab(sourceLayout, tabId, anchorTabId, direction)
      commitSplitLayoutBeforeNative(nextLayout, tabId, anchorTabId)
      addSplitPairToExistingGroup(anchorTabId, tabId)
      syncTabs({}, tabId)
    },
    [activeContentViewRegistry, addSplitPairToExistingGroup, commitSplitLayoutBeforeNative, createInactiveTabForSplit, manager, markSplitLayoutMutationQuietWindow, syncTabs],
  )

  const splitTabWithNewTab = React.useCallback(
    async (direction: SplitDirection = 'right') => {
      const initialLayout = tabSlotsRef.current
      const anchorTabId = getFocusedLeaf(initialLayout)?.tabId ?? activeTabIdRef.current
      markSplitLayoutMutationQuietWindow()
      const target = resolveTargetUrl('', initialUrl)
      if (!target) {
        return null
      }
      const anchor = anchorTabId === null
        ? null
        : manager.list().find((handle) => handle.id === anchorTabId) ?? null
      clearAutoLastTabReplacement('split-tab-created')
      if (!anchor) {
        const wc = manager.open(target, { active: true })
        const tabId = wc.id
        activeTabIdRef.current = tabId
        flushSync(() => {
          setActiveTabId(tabId)
        })
        syncTabs({}, tabId)
        return tabId
      }

      const result = manager.splitWithNewTab(anchor, target, { active: true, direction })
      const tabId = result.tab.id
      const nextLayout = cloneTabSlotsState(result.layout as TabSlotsState)
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        result.snapshot.layoutRevision,
      )
      tabSlotsRef.current = nextLayout
      activeTabIdRef.current = tabId
      flushSync(() => {
        setTabSlots(nextLayout)
        setActiveTabId(tabId)
      })
      addSplitPairToExistingGroup(anchorTabId, tabId)
      syncTabs({}, tabId)
      return tabId
    },
    [addSplitPairToExistingGroup, clearAutoLastTabReplacement, initialUrl, manager, markSplitLayoutMutationQuietWindow, setTabSlots, syncTabs],
  )

  const splitTabWithUrl = React.useCallback(
    async (
      rawValue: string,
      direction: SplitDirection = 'right',
      options?: { anchorTabId?: number | null },
    ) => {
      const initialLayout = tabSlotsRef.current
      const requestedAnchorTabId =
        typeof options?.anchorTabId === 'number' &&
        findSlotContainingTab(initialLayout, options.anchorTabId)
          ? options.anchorTabId
          : null
      const anchorTabId = requestedAnchorTabId ?? getFocusedLeaf(initialLayout)?.tabId ?? activeTabIdRef.current
      markSplitLayoutMutationQuietWindow()
      const splitUrl = buildSplitTabUrl(rawValue)
      const anchor = anchorTabId === null
        ? null
        : manager.list().find((handle) => handle.id === anchorTabId) ?? null
      clearAutoLastTabReplacement('split-tab-created')
      const result = anchor
        ? manager.splitWithNewTab(anchor, splitUrl, { active: true, direction })
        : { tab: manager.open(splitUrl, { active: true }), layout: tabSlotsRef.current, snapshot: null }
      const wc = result.tab
      const tabId = wc.id
      const transferUrl = terminalTransferUrlWithOwner(splitUrl, tabId)
      if (transferUrl) {
        await Promise.resolve(wc.loadURL(resolveInternalPageAlias(transferUrl))).catch((error) => {
          console.error('[browser-shell] failed to apply terminal split owner url', error)
        })
      }
      if (anchor !== null) {
        const nextLayout = cloneTabSlotsState(result.layout as TabSlotsState)
        acceptedNativeLayoutRevisionRef.current = Math.max(
          acceptedNativeLayoutRevisionRef.current,
          result.snapshot?.layoutRevision ?? 0,
        )
        tabSlotsRef.current = nextLayout
        activeTabIdRef.current = tabId
        flushSync(() => {
          setTabSlots(nextLayout)
          setActiveTabId(tabId)
        })
        addSplitPairToExistingGroup(anchorTabId, tabId)
      } else {
        activeTabIdRef.current = tabId
        flushSync(() => {
          setActiveTabId(tabId)
        })
      }
      syncTabs({}, tabId)
      return tabId
    },
    [addSplitPairToExistingGroup, clearAutoLastTabReplacement, manager, markSplitLayoutMutationQuietWindow, setTabSlots, syncTabs],
  )
  openUrlInSplitRef.current = (url, options) => splitTabWithUrl(url, 'right', options)

  const separateTabFromSplit = React.useCallback(
    async (tabId: number) => {
      const targetHandle = manager.list().find((handle) => handle.id === tabId) ?? null
      if (!targetHandle) return

      const sourceSlot = findSlotContainingTab(tabSlotsRef.current, tabId)
      if (!sourceSlot || visibleTabIds(sourceSlot.root).length <= 1) return

      markSplitLayoutMutationQuietWindow()
      const nativeLayout = cloneTabSlotsState(
        getWebContentsNamespace().unsplitTab(tabId, { closeEmptyWindow: false }) as TabSlotsState,
      )
      let nextLayout = setActiveTabSlot(nativeLayout, tabId)
      activeTabIdRef.current = tabId
      tabSlotsRef.current = nextLayout
      flushSync(() => {
        setTabSlots(nextLayout)
        setActiveTabId(tabId)
      })

      const nativeSnapshot = setNativeTabLayoutSnapshot(nextLayout, tabId)
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        nativeSnapshot.revision,
      )
      if (!tabSlotsStateEqual(nextLayout, nativeSnapshot.layout)) {
        nextLayout = setActiveTabSlot(nativeSnapshot.layout, tabId)
        activeTabIdRef.current = tabId
        tabSlotsRef.current = nextLayout
        flushSync(() => {
          setTabSlots(nextLayout)
          setActiveTabId(tabId)
        })
      }
      syncTabs({}, tabId)
    },
    [manager, markSplitLayoutMutationQuietWindow, setTabSlots, syncTabs],
  )

  const moveSplitTab = React.useCallback(
    async (
      tabId: number,
      direction: BrowserShellElectronWebContentsSplitTabMoveDirection,
    ) => {
      const targetHandle = manager.list().find((handle) => handle.id === tabId) ?? null
      if (!targetHandle) return

      const sourceSlot = findSlotContainingTab(tabSlotsRef.current, tabId)
      if (!sourceSlot || visibleTabIds(sourceSlot.root).length <= 1) return

      logSplitMoveViewportDebug('H1', 'request', {
        activeTabId: activeTabIdRef.current,
        cells: summarizeSplitViewportCellsForMoveDebug(
          tabSlotsRef.current,
          activeContentViewRegistry.getCell,
        ),
        direction,
        layout: summarizeSplitLayoutForMoveDebug(tabSlotsRef.current),
        sourceSlotId: sourceSlot.id,
        tabId,
      })
      markSplitLayoutMutationQuietWindow()
      const result = manager.moveSplitTab(targetHandle, { direction })
      logSplitMoveViewportDebug('H1', 'native-result', {
        direction,
        moved: result.moved,
        resultActiveSlotId: result.layout?.activeSlotId ?? null,
        resultFocusedCellId: result.layout?.focusedCellId ?? null,
        resultRevision: result.snapshot.layoutRevision,
        tabId,
      })
      if (!result.moved) return

      const nextLayout = cloneTabSlotsState(result.layout as TabSlotsState)
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        result.snapshot.layoutRevision,
      )
      activeTabIdRef.current = tabId
      tabSlotsRef.current = nextLayout
      flushSync(() => {
        setTabSlots(nextLayout)
        setActiveTabId(tabId)
      })
      const immediateViewportSync = syncSplitViewportRectsForLayout(
        nextLayout,
        activeContentViewRegistry.getCell,
      )
      logSplitMoveViewportDebug('H1', 'viewport-sync-immediate', {
        cells: summarizeSplitViewportCellsForMoveDebug(
          nextLayout,
          activeContentViewRegistry.getCell,
        ),
        layout: summarizeSplitLayoutForMoveDebug(nextLayout),
        sync: immediateViewportSync,
        tabId,
      })
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          const rafViewportSync = syncSplitViewportRectsForLayout(
            tabSlotsRef.current,
            activeContentViewRegistry.getCell,
          )
          logSplitMoveViewportDebug('H1', 'viewport-sync-raf', {
            cells: summarizeSplitViewportCellsForMoveDebug(
              tabSlotsRef.current,
              activeContentViewRegistry.getCell,
            ),
            layout: summarizeSplitLayoutForMoveDebug(tabSlotsRef.current),
            sync: rafViewportSync,
            tabId,
          })
        })
      }
      syncTabs({}, tabId)
    },
    [activeContentViewRegistry, manager, markSplitLayoutMutationQuietWindow, setTabSlots, syncTabs],
  )

  const focusSplitCell = React.useCallback(
    async (cellId: string) => {
      const focusStartedAtMs = window.performance.now()
      const handles = manager.list()
      const currentLayout = tabSlotsRef.current
      recordBenchmarkEvent('[CV][H1][H3] focusSplitCell.entry', {
        activeTabId: activeTabIdRef.current,
        cellId,
        focusedCellId: currentLayout.focusedCellId,
        tabCount: handles.length,
      })
      const targetSlot = findSlotContainingCell(currentLayout, cellId)
      if (!targetSlot) {
        recordBenchmarkDuration('focusSplitCell.staleCell', focusStartedAtMs, {
          cellId,
          tabCount: handles.length,
        })
        return
      }
      const currentTargetLeaf = findLeaf(targetSlot.root, cellId)
      if (
        currentLayout.focusedCellId === cellId &&
        activeTabIdRef.current === currentTargetLeaf?.tabId
      ) {
        recordBenchmarkDuration('focusSplitCell.alreadyFocused', focusStartedAtMs, {
          activeTabId: activeTabIdRef.current,
          cellId,
          tabCount: handles.length,
        })
        return
      }
      let targetTabId: number | null = null
      activeSwitchSyncQuietUntilMsRef.current = Math.max(
        activeSwitchSyncQuietUntilMsRef.current,
        focusStartedAtMs + ACTIVE_SWITCH_SYNC_QUIET_MS,
      )
      const nextLayout = benchmarkTime('focusSplitCell.setTabSlots.reducer', () => {
        const next = setActiveCell(currentLayout, cellId)
        targetTabId = getFocusedLeaf(next)?.tabId ?? null
        return next
      }, {
        cellId,
        tabCount: handles.length,
      })
      if (targetTabId === null) {
        recordBenchmarkDuration('focusSplitCell.missingTargetTab', focusStartedAtMs, {
          cellId,
          tabCount: handles.length,
        })
        return
      }
      // Focus the bound native guest before React/native tab-state churn so
      // the pointer sequence that activated this split cell still reaches it.
      const focusedContentView = activeContentViewRegistry.getCell(cellId)
      const targetHandle = handles.find((handle) => handle.id === targetTabId) as BrowserWebContentsHandle | undefined
      const focusedGuest = focusTerminalContentView(
        asTerminalFocusTarget(focusedContentView ?? targetHandle),
        targetHandle?.url ?? null,
        { expectedWebContentsId: targetTabId },
      ) || focusContentViewGuest(focusedContentView)
      recordBenchmarkEvent('focusSplitCell.focusGuest', {
        cellId,
        focusedGuest,
        hasContentView: Boolean(focusedContentView),
        tabCount: handles.length,
        tabId: targetTabId,
      })
      tabSlotsRef.current = nextLayout
      unstable_batchedUpdates(() => {
        setTabSlots(nextLayout)
        if (activeTabIdRef.current !== targetTabId) {
          activeTabIdRef.current = targetTabId
          benchmarkTime('focusSplitCell.setActiveTabId', () => {
            setActiveTabId(targetTabId)
          }, {
            cellId,
            tabCount: handles.length,
            tabId: targetTabId,
          })
        }
      })
      const nativeSnapshot = setNativeTabLayoutSnapshot(nextLayout, targetTabId ?? undefined)
      recordBenchmarkEvent('[CV][H1][H3] focusSplitCell.nativeSnapshot', {
        cellId,
        focusedCellId: nextLayout.focusedCellId,
        revision: nativeSnapshot.revision,
        tabId: targetTabId,
      })
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        nativeSnapshot.revision,
      )
      scheduleDeferredSyncTabs(ACTIVE_SWITCH_SYNC_QUIET_MS, {
        reason: 'focus-split-cell-quiet-window',
        syncNativeHighlight: false,
      })
      schedulePostInteractionNativeHighlightSync('focus-split-cell-native-highlight-idle')
      recordBenchmarkDuration('focusSplitCell.total', focusStartedAtMs, {
        cellId,
        tabCount: handles.length,
        tabId: targetTabId,
      })
    },
    [
      activeContentViewRegistry,
      manager,
      scheduleDeferredSyncTabs,
      schedulePostInteractionNativeHighlightSync,
      setTabSlots,
    ],
  )

  const closeSplitCell = React.useCallback(
    async (cellId: string) => {
      const leaf = tabSlotViews(tabSlots)
        .flatMap((slot) => slot.leaves)
        .find((candidate) => candidate.id === cellId)
      if (!leaf) return
      await closeTab(leaf.tabId)
    },
    [closeTab, tabSlots],
  )

  const setSplitSizes = React.useCallback(
    (splitId: string, sizes: readonly number[]) => {
      const layout = getWebContentsNamespace().setSplitSizes(splitId, sizes, getFocusedLeaf(tabSlots)?.tabId ?? undefined)
      setTabSlots(cloneTabSlotsState(layout as TabSlotsState))
    },
    [setTabSlots, tabSlots],
  )

  const createGroupWithTab = React.useCallback((tabId: number, options?: {
    name?: string
    kind?: TabGroup['kind']
    managed?: boolean
    collapsed?: boolean
    pinned?: boolean
    pinnedGroupIndex?: number
    projectId?: string
    workspaceKind?: TabGroup['workspaceKind']
  }) => {
    let createdGroupId = createTabGroupId()
    let nativeGroupId: number | undefined
    const groupName = options?.name ?? defaultTabGroupName(tabGroups)
    const createdAt = Date.now()
    const liveTabIds = manager.list().map((handle) => handle.id)
    const liveTabIdSet = new Set(liveTabIds)
    const groupTabIds = expandTabIdsToContainingSplitSlots(tabSlots, [tabId], liveTabIds)
      .filter((candidate) => liveTabIdSet.has(candidate))
    if (groupTabIds.length === 0) groupTabIds.push(tabId)
    try {
      const createdNativeGroupId = getWebContentsNamespace().groupTabs(groupTabIds, {
        title: groupName,
        ...(options?.collapsed !== undefined ? { collapsed: options.collapsed } : {}),
      }) ?? -1
      if (createdNativeGroupId > 0) {
        nativeGroupId = createdNativeGroupId
        createdGroupId = tabGroupIdFromNativeId(createdNativeGroupId)
        const createdGroup: TabGroup = {
          id: createdGroupId,
          nativeGroupId,
          name: groupName,
          tabIds: groupTabIds,
          collapsed: options?.collapsed ?? false,
          createdAt,
          ...(options?.kind ? { kind: options.kind } : {}),
          ...(options?.managed !== undefined ? { managed: options.managed } : {}),
          ...(options?.pinned !== undefined ? { pinned: options.pinned } : {}),
          ...(options?.projectId ? { projectId: options.projectId } : {}),
          ...(options?.workspaceKind ? { workspaceKind: options.workspaceKind } : {}),
        }
        getWebContentsNamespace().updateTabGroup(createdNativeGroupId, {
          ...(options?.collapsed !== undefined ? { collapsed: options.collapsed } : {}),
          ...nativeTabGroupTitleProperties(createdGroup),
        })
      }
    } catch (error) {
      console.warn('[browser-shell] failed to create native tab group', error)
    }
    setTabGroups((prev) => {
      let next = createGroupWithTabModel(prev, groupTabIds[0] ?? tabId, groupName, createdGroupId, {
        kind: options?.kind,
        managed: options?.managed,
        collapsed: options?.collapsed,
        createdAt,
        pinned: options?.pinned,
        projectId: options?.projectId,
        workspaceKind: options?.workspaceKind,
      })
      for (const memberTabId of groupTabIds.slice(1)) {
        next = addTabToGroupModel(next, memberTabId, createdGroupId)
      }
      const orderedNext =
        options?.pinned === true && typeof options.pinnedGroupIndex === 'number'
          ? reorderPinnedTabGroupOrder(next, createdGroupId, options.pinnedGroupIndex)
          : next
      return nativeGroupId
        ? orderedNext.map((group) => group.id === createdGroupId
          ? { ...group, nativeGroupId }
          : group)
        : orderedNext
    })
    syncTabs()
    return createdGroupId
  }, [manager, syncTabs, tabGroups, tabSlots])

  const renameTabGroup = React.useCallback((groupId: string, name: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    const renamedGroup = group
      ? renameTabGroupModel([group], groupId, name)[0] ?? group
      : null
    const nativeGroupId = resolveNativeTabGroupId(group ?? groupId)
    if (nativeGroupId !== null) {
      try {
        getWebContentsNamespace().updateTabGroup(
          nativeGroupId,
          renamedGroup
            ? nativeTabGroupTitleProperties(renamedGroup)
            : { title: name.trim() },
        )
      } catch (error) {
        console.warn('[browser-shell] failed to rename native tab group', error)
      }
    }
    setTabGroups((prev) => renameTabGroupModel(prev, groupId, name))
  }, [tabGroups])

  const addTabToGroup = React.useCallback((tabId: number, groupId: string, tabIndex?: number) => {
    const liveTabIds = manager.list().map((handle) => handle.id)
    const liveTabIdSet = new Set(liveTabIds)
    const groupTabIds = expandTabIdsToContainingSplitSlots(tabSlots, [tabId], liveTabIds)
      .filter((candidate) => liveTabIdSet.has(candidate))
    if (groupTabIds.length === 0) groupTabIds.push(tabId)
    const sourceGroups = tabGroups.filter((group) =>
      group.id !== groupId && group.tabIds.some((candidate) => groupTabIds.includes(candidate)))
    const existing = tabGroups.find((candidate) => candidate.id === groupId)
    logSidebarDragDebug('runtime:add-tab-to-group:start', {
      existingGroup: existing ? summarizeRuntimeTabGroupsDetailed([existing])[0] : null,
      groupId,
      groupTabIds,
      handlesBefore: summarizeTabHandlesForGroupDebug(manager, groupTabIds),
      modelGroupsBefore: summarizeRuntimeTabGroupsDetailed(tabGroups),
      nativeGroupsBefore: summarizeNativeTabGroupsForDebug(),
      sourceGroups: summarizeRuntimeTabGroupsDetailed(sourceGroups),
      tabId,
      tabIndex: tabIndex ?? null,
    })
    if (existing) {
      const nextOrder = orderTabIdsForGroupMembershipInsertion(
        liveTabIds,
        groupTabIds,
        tabGroups,
        groupId,
        Array.from(pinnedTabIdSetRef.current),
        tabIndex,
      )
      reorderManagerToTabIds(nextOrder)
      const nextSlotsState = orderTabSlotsByTabIds(tabSlotsRef.current, nextOrder)
      tabSlotsRef.current = nextSlotsState
      setTabSlots(nextSlotsState)
    }
    let nativeGroupId = resolveNativeTabGroupId(existing ?? groupId)
    let groupedMovingTabsWhileCreatingNativeGroup = false
    if ((nativeGroupId === null || nativeGroupId <= 0) && existing) {
      const nativeGroupSeedTabIds = existing.tabIds.length > 0 ? existing.tabIds : groupTabIds
      nativeGroupId = createNativeTabGroupForExistingGroup(existing, nativeGroupSeedTabIds)
      groupedMovingTabsWhileCreatingNativeGroup = existing.tabIds.length === 0 && nativeGroupId !== null
    }
    logSidebarDragDebug('runtime:add-tab-to-group:native-target', {
      groupedMovingTabsWhileCreatingNativeGroup,
      groupId,
      groupTabIds,
      nativeGroupId: nativeGroupId ?? null,
      tabId,
      tabIndex: tabIndex ?? null,
    })
    if (nativeGroupId === null || nativeGroupId <= 0) {
      logSidebarDragDebug('runtime:add-tab-to-group:native-target-missing', {
        groupId,
        groupTabIds,
        tabId,
        tabIndex: tabIndex ?? null,
      })
      console.warn('[browser-shell] cannot add tab to group without a native tab group', { tabId, groupId })
      return false
    }
    if (!groupedMovingTabsWhileCreatingNativeGroup) {
      try {
        const result = getWebContentsNamespace().groupTabs(groupTabIds, { groupId: nativeGroupId, index: tabIndex })
        logSidebarDragDebug('runtime:add-tab-to-group:native-complete', {
          groupId,
          groupTabIds,
          handlesAfterNativeGroup: summarizeTabHandlesForGroupDebug(manager, groupTabIds),
          nativeGroupId,
          nativeGroupsAfterNativeGroup: summarizeNativeTabGroupsForDebug(),
          result: result ?? null,
          tabId,
          tabIndex: tabIndex ?? null,
        })
        if (existing) {
          try {
            const nativeGroupTabIds = manager.list()
              .filter((handle) => manager.observedState(handle)?.groupId === nativeGroupId)
              .map((handle) => handle.id)
            getWebContentsNamespace().updateTabGroup(nativeGroupId, {
              ...nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(
                { ...existing, nativeGroupId },
                nativeGroupTabIds.length > 0 ? nativeGroupTabIds : [...existing.tabIds, ...groupTabIds],
              )),
            })
          } catch (metadataError) {
            console.warn('[browser-shell] failed to clear filled native tab group metadata', metadataError)
          }
        }
      } catch (error) {
        logSidebarDragDebug('runtime:add-tab-to-group:native-error', {
          error: error instanceof Error ? error.message : String(error),
          groupId,
          groupTabIds,
          nativeGroupId,
          tabId,
          tabIndex: tabIndex ?? null,
        })
        console.warn('[browser-shell] failed to add tab to native group', error)
        return false
      }
    }
    setTabGroups((prev) => {
      let next = prev
      groupTabIds.forEach((memberTabId, memberIndex) => {
        next = addTabToGroupModel(
          next,
          memberTabId,
          groupId,
          tabIndex === undefined ? undefined : tabIndex + memberIndex,
        )
      })
      const updated = next.map((group) =>
        group.id === groupId
          ? { ...group, nativeGroupId }
          : group
      )
      logSidebarDragDebug('runtime:add-tab-to-group:model-next', {
        groupId,
        groupTabIds,
        nativeGroupId,
        nextGroups: summarizeRuntimeTabGroupsDetailed(updated),
        previousGroups: summarizeRuntimeTabGroupsDetailed(prev),
        tabId,
        tabIndex: tabIndex ?? null,
      })
      return updated
    })
    const emptiedSourceGroup = sourceGroups.find((group) =>
      group.tabIds.every((candidate) => groupTabIds.includes(candidate)))
    if (emptiedSourceGroup) {
      setEditingTabGroupId((current) => (current === emptiedSourceGroup.id ? null : current))
    }
    syncTabs()
    logSidebarDragDebug('runtime:add-tab-to-group:sync-requested', {
      groupId,
      groupTabIds,
      handlesBeforeSyncRead: summarizeTabHandlesForGroupDebug(manager, groupTabIds),
      nativeGroupId,
      nativeGroupsBeforeSyncRead: summarizeNativeTabGroupsForDebug(),
      tabId,
      tabIndex: tabIndex ?? null,
    })
    return true
  }, [manager, reorderManagerToTabIds, setTabSlots, syncTabs, tabGroups, tabSlots])

  const addTabToGroupRight = React.useCallback(async (groupId: string): Promise<number | null> => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) return null

    const groupHandles = new Map(manager.list().map((handle) => [handle.id, handle]))
    const lastGroupHandle = [...group.tabIds]
      .reverse()
      .map((tabId) => groupHandles.get(tabId))
      .find((handle): handle is BrowserWebContentsHandle => Boolean(handle))
    const emptyPinnedProjectGroupPlacement = !lastGroupHandle && group.pinned && isProjectFolderTabGroup(group)
      ? (() => {
          const pinnedGroups = tabGroups.filter((candidate) => candidate.pinned)
          const groupIndex = pinnedGroups.findIndex((candidate) => candidate.id === groupId)
          if (groupIndex < 0) return undefined
          const nextGroupHandle = pinnedGroups
            .slice(groupIndex + 1)
            .flatMap((candidate) => candidate.tabIds)
            .map((tabId) => groupHandles.get(tabId))
            .find((handle): handle is BrowserWebContentsHandle => Boolean(handle))
          if (nextGroupHandle) return { before: nextGroupHandle }
          const previousGroupHandle = pinnedGroups
            .slice(0, groupIndex)
            .reverse()
            .flatMap((candidate) => [...candidate.tabIds].reverse())
            .map((tabId) => groupHandles.get(tabId))
            .find((handle): handle is BrowserWebContentsHandle => Boolean(handle))
          return previousGroupHandle ? { after: previousGroupHandle } : undefined
        })()
      : undefined
    const emptyNormalProjectGroupPlacement = !lastGroupHandle && !group.pinned && isProjectFolderTabGroup(group)
      ? (() => {
          const insertionIndex = resolveEmptyProjectFolderGroupGlobalInsertionIndex(
            manager.list().map((handle) => handle.id),
            [],
            tabGroups,
            groupId,
            Array.from(pinnedTabIdSetRef.current),
          )
          return insertionIndex === null ? undefined : { index: insertionIndex }
        })()
      : undefined

    const placement = lastGroupHandle
      ? { after: lastGroupHandle }
      : emptyNormalProjectGroupPlacement ?? emptyPinnedProjectGroupPlacement
    logSidebarDragDebug('runtime:add-tab-to-group-right:start', {
      group: summarizeRuntimeTabGroupsDetailed([group])[0],
      groupId,
      handlesBeforeCreate: summarizeTabHandlesForGroupDebug(manager, group.tabIds),
      lastGroupHandleId: lastGroupHandle?.id ?? null,
      modelGroupsBeforeCreate: summarizeRuntimeTabGroupsDetailed(tabGroups),
      nativeGroupsBeforeCreate: summarizeNativeTabGroupsForDebug(),
      placement: summarizeTabPlacementForGroupDebug(placement),
    })

    const tabId = await createTab(undefined, true, { placement })
    if (tabId === null) {
      logSidebarDragDebug('runtime:add-tab-to-group-right:create-null', {
        groupId,
        placement: summarizeTabPlacementForGroupDebug(placement),
      })
      return null
    }
    logSidebarDragDebug('runtime:add-tab-to-group-right:created', {
      groupId,
      handlesAfterCreate: summarizeTabHandlesForGroupDebug(manager, [...group.tabIds, tabId]),
      nativeGroupsAfterCreate: summarizeNativeTabGroupsForDebug(),
      placement: summarizeTabPlacementForGroupDebug(placement),
      tabId,
    })
    const addedToGroup = addTabToGroup(tabId, groupId, group.tabIds.length)
    logSidebarDragDebug('runtime:add-tab-to-group-right:group-requested', {
      addedToGroup,
      groupId,
      handlesAfterGroupRequest: summarizeTabHandlesForGroupDebug(manager, [...group.tabIds, tabId]),
      nativeGroupsAfterGroupRequest: summarizeNativeTabGroupsForDebug(),
      tabId,
    })
    markPendingActiveTabIntent(tabId)
    activeTabIdRef.current = tabId
    setActiveTabId(tabId)
    const nextLayout = setActiveTabSlot(tabSlotsFromTabIds(
      manager.list().map((handle) => handle.id),
      tabId,
      tabSlotsRef.current,
    ), tabId)
    tabSlotsRef.current = nextLayout
    setTabSlots(nextLayout)
    syncTabs({}, tabId)
    return tabId
  }, [addTabToGroup, createTab, manager, markPendingActiveTabIntent, setTabSlots, syncTabs, tabGroups])

  const addTab = React.useCallback(async (rawValue?: string): Promise<number | null> => {
    return createTab(rawValue, true)
  }, [createTab])

  const toggleTabGroupCollapsed = React.useCallback((groupId: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    const orderedTabIds = manager.list().map((handle) => handle.id)
    const expandedGroupTabIds = group
      ? expandTabIdsToContainingSplitSlots(tabSlots, group.tabIds, orderedTabIds)
      : []
    const missingSplitTabIds = group
      ? expandedGroupTabIds.filter((tabId) => !group.tabIds.includes(tabId))
      : []
    const effectiveTabGroups = missingSplitTabIds.length > 0
      ? tabGroups.map((candidate) =>
          candidate.id === groupId
            ? { ...candidate, tabIds: expandedGroupTabIds }
            : candidate
        )
      : tabGroups
    const effectiveGroup = effectiveTabGroups.find((candidate) => candidate.id === groupId)
    const nextActiveTabId = tabToActivateAfterTabGroupCollapse(
      effectiveTabGroups,
      orderedTabIds,
      activeTabId,
      groupId,
    )
    const collapsingTabIds = effectiveGroup && !effectiveGroup.collapsed ? effectiveGroup.tabIds : []
    const targetActiveTabIdForNativeLayout = nextActiveTabId ?? activeTabId
    let layoutToCommitAfterNativeGroupUpdate: TabSlotsState | null = null
    let targetActiveTabIdAfterNativeGroupUpdate: number | null = null
    if (collapsingTabIds.length > 0 || nextActiveTabId !== null) {
      const collapseStartedAtMs = window.performance.now()
      activeSwitchSyncQuietUntilMsRef.current = Math.max(
        activeSwitchSyncQuietUntilMsRef.current,
        collapseStartedAtMs + ACTIVE_SWITCH_SYNC_QUIET_MS,
      )
      const targetActiveTabId = targetActiveTabIdForNativeLayout
      const prunedLayout = collapsingTabIds.length === 0
        ? tabSlots
        : detachTabsPreservingSplitSlots(tabSlots, collapsingTabIds, orderedTabIds, targetActiveTabId)
      const nextLayout = targetActiveTabId !== null
        ? setActiveTabSlot(prunedLayout, targetActiveTabId)
        : prunedLayout
      unstable_batchedUpdates(() => {
        setActiveTabId(targetActiveTabId)
        setTabSlots(nextLayout)
      })
      layoutToCommitAfterNativeGroupUpdate = nextLayout
      targetActiveTabIdAfterNativeGroupUpdate = targetActiveTabId
    }
    let nativeGroupId = resolveNativeTabGroupId(group ?? groupId)
    if (group && missingSplitTabIds.length > 0) {
      if (nativeGroupId === null || nativeGroupId <= 0) {
        nativeGroupId = createNativeTabGroupForExistingGroup({
          ...group,
          tabIds: expandedGroupTabIds,
        })
      } else {
        try {
          getWebContentsNamespace().groupTabs(missingSplitTabIds, {
            groupId: nativeGroupId,
            index: group.tabIds.length,
          })
        } catch (error) {
          console.warn('[browser-shell] failed to complete split tab group before collapse', error)
        }
      }
    }
    if (nativeGroupId !== null) {
      try {
        getWebContentsNamespace().updateTabGroup(nativeGroupId, {
          collapsed: !(effectiveGroup?.collapsed ?? false),
        })
      } catch (error) {
        console.warn('[browser-shell] failed to toggle native tab group', error)
      }
    }
    if (layoutToCommitAfterNativeGroupUpdate !== null) {
      syncTabs({}, targetActiveTabIdAfterNativeGroupUpdate, {
        reason: 'collapse-tab-group-layout-prune',
        syncNativeHighlight: true,
      })
      const nativeSnapshot = setNativeTabLayoutSnapshot(
        layoutToCommitAfterNativeGroupUpdate,
        targetActiveTabIdAfterNativeGroupUpdate,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        nativeSnapshot.revision,
      )
      setTabSlots(nativeSnapshot.layout)
    }
    setTabGroups((prev) => {
      const normalized = missingSplitTabIds.length > 0
        ? prev.map((candidate) =>
            candidate.id === groupId
              ? {
                  ...candidate,
                  tabIds: expandedGroupTabIds,
                  ...(nativeGroupId !== null ? { nativeGroupId } : {}),
                }
              : candidate
          )
        : prev
      return toggleTabGroupCollapsedModel(normalized, groupId)
    })
  }, [activeTabId, manager, setTabSlots, syncTabs, tabGroups, tabSlots])

  const setTabGroupPinned = React.useCallback((groupId: string, pinned: boolean) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) {
      setTabGroups((prev) => setTabGroupPinnedModel(prev, groupId, pinned))
      return
    }

    const nextGroup = setTabGroupPinnedModel([group], groupId, pinned)[0] ?? group
    const nativeGroupId = resolveNativeTabGroupId(group)
    if (nativeGroupId !== null) {
      try {
        getWebContentsNamespace().updateTabGroup(nativeGroupId, {
          metadata: nativeMetadataForGroup(nextGroup),
        })
      } catch (error) {
        console.warn('[browser-shell] failed to update native tab group pinned metadata', error)
      }
    }

    setTabGroups((prev) => setTabGroupPinnedModel(prev, groupId, pinned))
    if (!pinned) return

    const groupTabIds = new Set(group.tabIds)
    const nextPinnedTabIds = manager.list()
      .map((handle) => handle.id)
      .filter((tabId) => pinnedTabIdSetRef.current.has(tabId) && !groupTabIds.has(tabId))
    if (nextPinnedTabIds.length === pinnedTabIdSetRef.current.size) return
    pinnedTabIdSetRef.current = new Set(nextPinnedTabIds)
    setPinnedTabIds(nextPinnedTabIds)
    syncTabs()
  }, [manager, syncTabs, tabGroups])

  const ungroupTab = React.useCallback((tabId: number) => {
    const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
    const orderedTabIdsBeforeRemoval = manager.list().map((handle) => handle.id)
    logSidebarDragDebug('runtime:ungroup-tab', {
      sourceGroupId: sourceGroup?.id ?? null,
      sourceGroupManaged: sourceGroup?.managed ?? false,
      sourceGroupPinned: sourceGroup?.pinned ?? false,
      sourceGroupTabIds: sourceGroup?.tabIds ?? null,
      tabId,
    })
    try {
      getWebContentsNamespace().ungroupTabs([tabId])
    } catch (error) {
      console.warn('[browser-shell] failed to ungroup native tab', error)
    }
    setTabGroups((prev) => {
      const next = ungroupTabModel(prev, tabId)
      return preserveEmptyProjectFolderOrderAfterRemovingTabs(
        prev,
        next,
        orderedTabIdsBeforeRemoval,
        [tabId],
      )
    })
    if (sourceGroup?.tabIds.length === 1) {
      setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
    }
  }, [manager, tabGroups])

  const ungroupTabGroup = React.useCallback((groupId: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) {
      setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    if (!deleteNativeTabGroupForGroup(group)) {
      try {
        getWebContentsNamespace().ungroupTabs(group.tabIds)
      } catch (error) {
        console.warn('[browser-shell] failed to ungroup native tab group', error)
      }
    }
    setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
    setEditingTabGroupId((current) => (current === groupId ? null : current))
  }, [tabGroups])

  const subscribePopupOpened = React.useCallback((listener: (event: BrowserPopupOpenEvent) => void) => {
    popupOpenListenersRef.current.add(listener)
    return () => {
      popupOpenListenersRef.current.delete(listener)
    }
  }, [])

  const setTabPinned = React.useCallback(
    (
      tabId: number,
      pinned: boolean,
      options: { index?: number | null; order?: readonly number[]; preserveOrder?: boolean } = {},
    ) => {
      const handles = manager.list()
      const wc = handles.find((candidate) => candidate.id === tabId)
      if (!wc) return

      const currentPinnedTabIds = pinnedTabIdSetRef.current
      const isPinned = currentPinnedTabIds.has(tabId)
      const shouldReorderPinned =
        isPinned &&
        pinned &&
        (
          (options.index !== null && options.index !== undefined) ||
          options.order !== undefined
        )
      if (isPinned === pinned && !shouldReorderPinned) {
        logSidebarDragDebug('runtime:set-tab-pinned:skip', {
          isPinned,
          options,
          pinned,
          tabId,
        })
        return
      }

      const remainingPinnedTabIds = handles
        .map((handle) => handle.id)
        .filter((candidate) => candidate !== tabId && currentPinnedTabIds.has(candidate))
      const targetPinnedIndex = Math.max(
        0,
        Math.min(
          remainingPinnedTabIds.length,
          Math.floor(options.index ?? remainingPinnedTabIds.length),
        ),
      )
      const nextPinnedTabIds = (() => {
        if (!pinned) return remainingPinnedTabIds
        if (!options.order) {
          return [
            ...remainingPinnedTabIds.slice(0, targetPinnedIndex),
            tabId,
            ...remainingPinnedTabIds.slice(targetPinnedIndex),
          ]
        }

        const liveHandleIds = new Set(handles.map((handle) => handle.id))
        const nextIds: number[] = []
        const seen = new Set<number>()
        for (const orderedTabId of options.order) {
          if (seen.has(orderedTabId)) continue
          if (!liveHandleIds.has(orderedTabId)) continue
          if (orderedTabId !== tabId && !currentPinnedTabIds.has(orderedTabId)) continue
          nextIds.push(orderedTabId)
          seen.add(orderedTabId)
        }
        if (!seen.has(tabId)) {
          const fallbackIndex = Math.max(0, Math.min(nextIds.length, targetPinnedIndex))
          nextIds.splice(fallbackIndex, 0, tabId)
          seen.add(tabId)
        }
        for (const pinnedTabId of remainingPinnedTabIds) {
          if (seen.has(pinnedTabId)) continue
          nextIds.push(pinnedTabId)
          seen.add(pinnedTabId)
        }
        return nextIds
      })()
      logSidebarDragDebug('runtime:set-tab-pinned:apply', {
        currentPinnedTabIds: [...currentPinnedTabIds],
        nextPinnedTabIds,
        options,
        pinned,
        remainingPinnedTabIds,
        tabId,
        targetPinnedIndex,
      })
      pinnedTabIdSetRef.current = new Set(nextPinnedTabIds)
      setPinnedTabIds(nextPinnedTabIds)

      if (pinned) {
        setTabGroups((prev) => ungroupTabModel(prev, tabId))
      }
      getWebContentsNamespace().setTabPinned(wc, pinned, {
        placement: !options.preserveOrder && !options.order
          ? { index: pinned ? targetPinnedIndex : remainingPinnedTabIds.length }
          : undefined,
        preserveOrder: options.preserveOrder || Boolean(options.order),
        order: options.order,
      })
      manager.updateObservedState(wc, { pinned })
      manager.syncLocalOrderFromNative()

      const nextHandleOrder = manager.list().map((handle) => handle.id)
      setTabSlots((prev) => {
        return orderTabSlotsByTabIds(prev, nextHandleOrder)
      })
      syncTabs()
    },
    [manager, setTabSlots, syncTabs],
  )

  const setTabMuted = React.useCallback((tabId: number, muted: boolean) => {
    const wc = manager.list().find((candidate) => candidate.id === tabId)
    if (!wc || wc.isDestroyed) return false
    const typed = wc as BrowserWebContentsHandle
    if (typeof typed.setAudioMuted !== 'function') return false
    try {
      typed.setAudioMuted(muted)
      manager.updateObservedState(wc, { muted })
      syncTabs()
      return true
    } catch (error) {
      console.warn('[browser-shell] failed to update muted tab state', error)
      return false
    }
  }, [manager, syncTabs])

  const duplicateTab = React.useCallback(async (tabId: number) => {
    const source = manager.list().find((candidate) => candidate.id === tabId)
    if (!source || source.isDestroyed) return null
    clearAutoLastTabReplacement('tab-duplicated')
    const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
    const sourceGroupTabIndex = sourceGroup?.tabIds.indexOf(tabId) ?? -1
    const duplicated = manager.duplicate(source, {
      active: true,
      placement: 'after-source',
      group: 'same',
      pinned: 'same',
      muted: 'same',
    })
    const duplicatedTabId = duplicated.id
    markPendingActiveTabIntent(duplicatedTabId)
    activeTabIdRef.current = duplicatedTabId
    setActiveTabId(duplicatedTabId)
    if (sourceGroup && sourceGroupTabIndex >= 0) {
      setTabGroups((prev) => addTabToGroupModel(
        prev,
        duplicatedTabId,
        sourceGroup.id,
        sourceGroupTabIndex + 1,
      ))
    }
    const observed = manager.observedState(source)
    if ((source as BrowserWebContentsHandle).pinned === true || observed?.pinned === true) {
      const currentPinnedTabIds = [...pinnedTabIdSetRef.current]
      const sourcePinnedIndex = currentPinnedTabIds.indexOf(tabId)
      const nextPinnedTabIds = [...currentPinnedTabIds]
      nextPinnedTabIds.splice(
        sourcePinnedIndex >= 0 ? sourcePinnedIndex + 1 : nextPinnedTabIds.length,
        0,
        duplicatedTabId,
      )
      pinnedTabIdSetRef.current = new Set(nextPinnedTabIds)
      setPinnedTabIds(nextPinnedTabIds)
    }
    if ((source as BrowserWebContentsHandle).muted === true || observed?.muted === true) {
      manager.updateObservedState(duplicated, { muted: true })
    }
    const nextLayout = setActiveTabSlot(tabSlotsFromTabIds(
      manager.list().map((handle) => handle.id),
      duplicatedTabId,
      tabSlotsRef.current,
    ), duplicatedTabId)
    tabSlotsRef.current = nextLayout
    setTabSlots(nextLayout)
    syncTabs({}, duplicatedTabId)
    return duplicatedTabId
  }, [clearAutoLastTabReplacement, manager, markPendingActiveTabIntent, setTabSlots, syncTabs, tabGroups])

  const addTabToRight = React.useCallback(async (tabId: number): Promise<number | null> => {
    const source = manager.list().find((candidate) => candidate.id === tabId)
    if (!source) return null
    const createdTabId = await createTab(undefined, true, {
      placement: { after: source },
    })
    if (createdTabId === null) return createdTabId
    syncTabs({}, createdTabId)
    return createdTabId
  }, [createTab, manager, syncTabs])

  const deleteTabGroup = React.useCallback(async (groupId: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) {
      setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    const closingTabIds = new Set(group.tabIds)
    const allHandles = manager.list()
    const handlesToClose = allHandles.filter((handle) => closingTabIds.has(handle.id))
    if (handlesToClose.length === 0) {
      deleteNativeTabGroupForGroup(group)
      setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    const nextActiveTabId = tabToActivateAfterClosingTabGroup(
      allHandles.map((handle) => handle.id),
      activeTabId,
      closingTabIds,
    )

    const recentlyClosedGroupRequest: BrowserShellRecentlyClosedTabGroupRecordRequest | null = offTheRecord
      ? null
      : {
        groupId: group.id,
        title: group.name,
        collapsed: group.collapsed,
        ...(group.color ? { color: group.color } : {}),
        tabs: handlesToClose.map((handle) => ({
          ...recentlyClosedTabRequestForHandle(
            handle,
            allHandles.findIndex((candidate) => candidate.id === handle.id),
          ),
          groupId: group.id,
        })),
      }
    for (const [handleIndex, handle] of handlesToClose.entries()) {
      try {
        stashRecentlyClosedTabForRestore(handle, recentlyClosedGroupRequest?.tabs[handleIndex])
        const closed = await manager.requestClose(handle)
        if (!closed) return
      } catch (error) {
        console.warn('[browser-shell] failed to close tab group tab', error)
        return
      }
    }
    if (recentlyClosedGroupRequest) {
      try {
        await window.browserShell.recordRecentlyClosedTabGroup(recentlyClosedGroupRequest)
      } catch (error) {
        console.warn('[browser-shell] failed to record recently closed tab group', error)
      }
    }
    deleteNativeTabGroupForGroup(group)
    if (nextActiveTabId === null) {
      syncTabs({}, null)
      window.close()
      return
    }
    const nextTabGroups = deleteTabGroupModel(tabGroups, groupId)
    const nextHandleOrder = orderTabIdsWithPinnedGroups(
      manager.list().map((handle) => handle.id),
      pinnedTabIds,
      nextTabGroups,
    )
    const handleById = new Map(manager.list().map((handle) => [handle.id, handle]))
    nextHandleOrder.forEach((tabId, index) => {
      const handle = handleById.get(tabId)
      if (handle) manager.move(handle, index)
    })
    setActiveTabId(nextActiveTabId)
    setTabSlots((prev) => {
      let next = prev
      for (const tabId of closingTabIds) {
        next = removeTabFromSlots(next, tabId).state
      }
      return orderTabSlotsByTabIds(next, nextHandleOrder)
    })
    setTabGroups(nextTabGroups)
    setEditingTabGroupId((current) => (current === groupId ? null : current))
    syncTabs({}, nextActiveTabId)
  }, [
    activeTabId,
    manager,
    offTheRecord,
    pinnedTabIds,
    recentlyClosedTabRequestForHandle,
    stashRecentlyClosedTabForRestore,
    setTabSlots,
    syncTabs,
    tabGroups,
  ])

  const beginTabTearOutPreview = React.useCallback(
    async (
      tabId: number,
      pointer: ScreenPoint,
      tabRect: ScreenRect,
      options?: {
        alphaOverride?: number
        debugRunId?: string
        initialPhase?: 'reordering' | 'lifting'
        tabSnapshotDataUrl?: string
        /**
         * Orientation of the source tab strip. Defaults to
         * `'horizontal'` for backward compatibility (top-of-window
         * tabs). Sidebar callers pass `'vertical'` so main can pick
         * the right docked-replica geometry and so the native panel
         * renders the correct visual.
         */
        orientation?: TabsOrientation
      },
    ): Promise<BeginTearOutPreviewResponse | null> => {
      const tab = browser.tabs.find((candidate) => candidate.tabId === tabId)
      if (!tab) {
        return null
      }
      const sourceSlot = findSlotContainingTab(tabSlots, tabId)
      const isActiveSlot = Boolean(
        sourceSlot &&
        sourceSlot.id === tabSlots.activeSlotId &&
        sourceSlot.root,
      )

      const tearOutTab: TearOutTabSnapshot = {
        active: tab.active || isActiveSlot,
        favicons: tab.favicons,
        tabId: tab.tabId,
        title: getBrowserTabChromeTitle(tab),
        url: tab.url,
        webContentsId: tab.webContentsId,
      }
      const frame = document.querySelector<HTMLElement>('.window-frame')
      const frameStyles = frame ? window.getComputedStyle(frame) : null
      const rootStyles = window.getComputedStyle(document.documentElement)
      const accentColor =
        frameStyles?.getPropertyValue('--profile-loader-color').trim() ||
        frameStyles?.getPropertyValue('--profile-color').trim() ||
        rootStyles.getPropertyValue('--theme-accent').trim() ||
        undefined
      return window.browserShell.beginTabTearOutPreview({
        accentColor,
        alphaOverride: options?.alphaOverride,
        debugRunId: options?.debugRunId,
        initialPhase: options?.initialPhase,
        pointer,
        tab: tearOutTab,
        tabSnapshotDataUrl: options?.tabSnapshotDataUrl,
        tabRect,
        orientation: options?.orientation,
      })
    },
    [browser.tabs, tabSlots],
  )

  const updateTabTearOutPreview = React.useCallback(
    async (
      previewSessionId: string,
      pointer: ScreenPoint,
      options?: { alphaOverride?: number; phase?: 'reordering' | 'lifting'; tabRect?: ScreenRect; tabSnapshotDataUrl?: string },
    ) => {
      await window.browserShell.updateTabTearOutPreview({
        alphaOverride: options?.alphaOverride,
        previewSessionId,
        pointer,
        phase: options?.phase,
        tabSnapshotDataUrl: options?.tabSnapshotDataUrl,
        tabRect: options?.tabRect,
      })
    },
    [],
  )

  const beginTabTearOutLift = React.useCallback(async (previewSessionId: string) => {
    await window.browserShell.beginTabTearOutLift({ previewSessionId })
  }, [])

  const returnTabTearOutToDockedReplica = React.useCallback(
    async (
      previewSessionId: string,
      pointer: ScreenPoint,
      options?: { alphaOverride?: number },
    ) => {
      await window.browserShell.returnTabTearOutToDockedReplica({
        alphaOverride: options?.alphaOverride,
        previewSessionId,
        pointer,
      })
    },
    [],
  )

  const cancelTabTearOutPreview = React.useCallback(
    async (previewSessionId: string, options?: { mode?: 'cancel' | 'discard' }) => {
      const request = {
        mode: options?.mode,
        previewSessionId,
      } as Parameters<typeof window.browserShell.cancelTabTearOutPreview>[0] & {
        mode?: 'cancel' | 'discard'
      }
      await window.browserShell.cancelTabTearOutPreview(request)
    },
    [],
  )

  const primeTabTearOutPreview = React.useCallback(async (options?: { debugRunId?: string }) => {
    await window.browserShell.primeTabTearOutPreview({
      debugRunId: options?.debugRunId,
    })
  }, [])

  const discardTabTearOutPrime = React.useCallback(async () => {
    await window.browserShell.discardTabTearOutPrime()
  }, [])

  const buildTearOutTabSnapshot = React.useCallback(
    (tabId: number): TearOutTabSnapshot | null => {
      const tab = browser.tabs.find((candidate) => candidate.tabId === tabId)
      if (!tab) return null
      const sourceSlot = findSlotContainingTab(tabSlots, tabId)
      const isActiveSlot = Boolean(
        sourceSlot &&
        sourceSlot.id === tabSlots.activeSlotId &&
        sourceSlot.root,
      )
      return {
        active: tab.active || isActiveSlot,
        favicons: tab.favicons,
        tabId: tab.tabId,
        title: getBrowserTabChromeTitle(tab),
        url: tab.url,
        webContentsId: tab.webContentsId,
      }
    },
    [browser.tabs, tabSlots],
  )

  const buildTearOutGroupSnapshot = React.useCallback(
    (groupId: string): TearOutGroupSnapshot | null => {
      const group = tabGroups.find((candidate) => candidate.id === groupId)
      if (!group) return null
      const orderedGroupTabIds = manager.list()
        .map((handle) => handle.id)
        .filter((tabId) => group.tabIds.includes(tabId))
      const groupTabs = orderedGroupTabIds
        .map((tabId) => buildTearOutTabSnapshot(tabId))
        .filter((tab): tab is TearOutTabSnapshot => Boolean(tab))
      if (groupTabs.length === 0) return null
      return {
        collapsed: group.collapsed,
        ...(group.color ? { color: group.color } : {}),
        id: group.id,
        name: group.name,
        ...(typeof group.nativeGroupId === 'number'
          ? { nativeGroupId: group.nativeGroupId }
          : {}),
        tabs: groupTabs,
      }
    },
    [buildTearOutTabSnapshot, manager, tabGroups],
  )

  const commitTabTearOut = React.useCallback(
    async (previewSessionId: string, tabId: number) => {
      const wc = manager.list().find((candidate) => candidate.id === tabId)
      if (!wc) return
      const tabSnapshot = buildTearOutTabSnapshot(tabId)
      if (!tabSnapshot) return

      const originalHandles = manager.list()
      const originalHandleIds = originalHandles.map((handle) => handle.id)
      const originalIndex = originalHandles.indexOf(wc)
      const originalActiveTabId = activeTabId
      const originalPinnedTabIds = pinnedTabIds
      const originalTabGroups = tabGroups
      const originalTabSlots = tabSlots
      const nextActiveTabId = activeTabId === tabId
        ? tabToActivateAfterClosingTabSlot(tabSlots, tabId, originalHandleIds)
        : activeTabId
      const detachedWebContents = manager.removeWithoutDestroy(wc)
      if (!detachedWebContents) return

      const remainingTabIds = manager.list().map((handle) => handle.id)
      const closeSourceWindow = remainingTabIds.length === 0
      if (closeSourceWindow) {
        tearOutSourceClosePendingRef.current = true
      }

      setTabSlots(removeTabFromSlots(tabSlots, tabId).state)
      setTabGroups((prev) => pruneTabGroups(prev, remainingTabIds))
      setPinnedTabIds((prev) => {
        const next = prev.filter((pinnedTabId) => pinnedTabId !== tabId)
        pinnedTabIdSetRef.current = new Set(next)
        return next
      })
      setActiveTabId(nextActiveTabId)
      syncTabs({}, nextActiveTabId)

      try {
        await window.browserShell.commitTabTearOut({
          closeSourceWindow,
          previewSessionId,
          tab: tabSnapshot,
          transferToken: `tab:${tabId}:${Date.now()}`,
        })
      } catch (error) {
        tearOutSourceClosePendingRef.current = false
        manager.adopt(detachedWebContents)
        manager.move(detachedWebContents, originalIndex)
        pinnedTabIdSetRef.current = new Set(originalPinnedTabIds)
        setPinnedTabIds(originalPinnedTabIds)
        setTabGroups(originalTabGroups)
        setTabSlots(originalTabSlots)
        setActiveTabId(originalActiveTabId)
        syncTabs({}, originalActiveTabId)
        throw error
      }
    },
    [activeTabId, buildTearOutTabSnapshot, manager, pinnedTabIds, setTabSlots, syncTabs, tabGroups, tabSlots],
  )

  const beginTabGroupTearOutPreview = React.useCallback(
    async (
      groupId: string,
      pointer: ScreenPoint,
      groupRect: ScreenRect,
      options?: {
        alphaOverride?: number
        debugRunId?: string
        initialPhase?: 'reordering' | 'lifting'
        tabSnapshotDataUrl?: string
        orientation?: TabsOrientation
      },
    ): Promise<BeginTearOutPreviewResponse | null> => {
      const group = buildTearOutGroupSnapshot(groupId)
      const representativeTab = group?.tabs[0] ?? null
      if (!group || !representativeTab) return null
      const frame = document.querySelector<HTMLElement>('.window-frame')
      const frameStyles = frame ? window.getComputedStyle(frame) : null
      const rootStyles = window.getComputedStyle(document.documentElement)
      const accentColor =
        frameStyles?.getPropertyValue('--profile-loader-color').trim() ||
        frameStyles?.getPropertyValue('--profile-color').trim() ||
        rootStyles.getPropertyValue('--theme-accent').trim() ||
        undefined
      return window.browserShell.beginTabTearOutPreview({
        accentColor,
        alphaOverride: options?.alphaOverride,
        debugRunId: options?.debugRunId,
        group,
        initialPhase: options?.initialPhase,
        pointer,
        tab: { ...representativeTab, active: false },
        tabSnapshotDataUrl: options?.tabSnapshotDataUrl,
        tabRect: groupRect,
        orientation: options?.orientation,
      })
    },
    [buildTearOutGroupSnapshot],
  )

  const removeGroupAfterTearOutCommit = React.useCallback(
    (group: TearOutGroupSnapshot) => {
      const groupTabIds = new Set(group.tabs.map((tab) => tab.tabId))
      const handlesToClose = manager.list().filter((handle) => groupTabIds.has(handle.id))
      const remainingHandles = manager.list().filter((handle) => !groupTabIds.has(handle.id))
      for (const handle of handlesToClose) {
        manager.close(handle)
      }
      setTabGroups((prev) => prev.filter((candidate) => candidate.id !== group.id))
      const nextActiveId = remainingHandles[0]?.id ?? null
      if (nextActiveId !== null) {
        setActiveTabId(nextActiveId)
        syncTabs({}, nextActiveId)
      } else {
        syncTabs({}, null)
        window.close()
      }
    },
    [manager, syncTabs],
  )

  const commitTabGroupTearOut = React.useCallback(
    async (previewSessionId: string, groupId: string) => {
      const group = buildTearOutGroupSnapshot(groupId)
      if (!group) return
      await window.browserShell.commitTabTearOut({
        closeSourceWindow: false,
        group,
        previewSessionId,
        transferToken: `group:${group.id}:${Date.now()}`,
      })
      removeGroupAfterTearOutCommit(group)
    },
    [buildTearOutGroupSnapshot, removeGroupAfterTearOutCommit],
  )

  const toggleDevTools = React.useCallback((options?: BrowserTabActionOptions) => {
    const wc = getTargetWebContents(options) as BrowserWebContentsHandle | null
    if (!wc || wc.isDestroyed) return

    if (wc.devToolsOpened) {
      closeDevToolsForWebContents(wc)
      setBrowser((prev) => ({ ...prev, devToolsOpened: false }))
      return
    }

    void openDevToolsForPreference(wc, devToolsModePreference)
    setBrowser((prev) => ({ ...prev, devToolsOpened: true }))
  }, [devToolsModePreference, getTargetWebContents])

  const openPrintPreview = React.useCallback(async (options?: BrowserTabActionOptions): Promise<boolean> => {
    const wc = getTargetWebContents(options) as BrowserWebContentsHandle | null
    if (!wc || wc.isDestroyed) return false

    try {
      const existingPrintPreviewIds = new Set(
        (getCurrentWindowWebContentsHandles() ?? manager.list()).map((handle) => handle.id),
      )
      const activeContentView = activeContentViewRegistry.getActive()
      let opened = false
      if (!options?.tabId && activeContentView?.print?.openPreview) {
        opened = await activeContentView.print.openPreview()
        if (!opened && typeof wc.printOpenPreview !== 'function') return false
      }
      if (!opened && typeof wc.printOpenPreview === 'function') {
        opened = await wc.printOpenPreview()
      }
      if (!opened) return false

      const previewHandle = await waitForPrintPreviewSurfaceHandle(existingPrintPreviewIds)
      if (previewHandle) {
        await hostPrintPreviewSurface(previewHandle, wc)
      }
      return true
    } catch (error) {
      console.error('[browser-shell] print preview failed', error)
    }
    return false
  }, [activeContentViewRegistry, getTargetWebContents, hostPrintPreviewSurface, manager])

  const stopTabMediaCapture = React.useCallback((options?: BrowserTabActionOptions): boolean => {
    const wc = getTargetWebContents(options) as BrowserWebContentsHandle | null
    if (!wc || wc.isDestroyed || typeof wc.stopMediaCapture !== 'function') return false
    try {
      return Boolean(wc.stopMediaCapture({ userMedia: true, displayMedia: true }))
    } catch (error) {
      console.warn('[browser-shell] failed to stop tab media capture', error)
      return false
    }
  }, [getTargetWebContents])

  // Site-menu actions are wired against the active WebContents handle
  // (cookies/storage are per-partition; content settings are per-host). The
  // wrappers swallow exceptions because the site-menu is best-effort UI — a
  // stale URL or a missing namespace should never throw to the embedder.
  const copyCurrentUrl = React.useCallback(async () => {
    const wc = getTargetWebContents()
    const url = (wc?.url || browser.currentUrl)?.trim()
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
    } catch (error) {
      console.error('[browser-shell] copy current URL failed', error)
    }
  }, [browser.currentUrl, getTargetWebContents])

  const clearSiteCookies = React.useCallback(async (options?: BrowserTabActionOptions) => {
    const cv = getTargetWebContents(options) as BrowserWebContentsHandle | null
    const url = (cv?.url || browser.currentUrl)?.trim()
    if (!cv?.cookies || !url) return
    try {
      await cv.cookies.clear({ url })
    } catch (error) {
      console.error('[browser-shell] clear cookies failed', error)
    }
  }, [browser.currentUrl, getTargetWebContents])

  const clearSiteCache = React.useCallback(async (options?: BrowserTabActionOptions) => {
    const cv = getTargetWebContents(options) as BrowserWebContentsHandle | null
    if (!cv?.storage) return
    try {
      await cv.storage.clearAll()
    } catch (error) {
      console.error('[browser-shell] clear storage failed', error)
    }
  }, [getTargetWebContents])

  const getAdsBlocked = React.useCallback(async (options?: BrowserTabActionOptions): Promise<boolean> => {
    const cv = getTargetWebContents(options) as BrowserWebContentsHandle | null
    const url = (cv?.url || browser.currentUrl)?.trim()
    if (!url) return false
    try {
      const state = await window.browserShell.contentBlocking.getSiteState({ url })
      return state.effectiveEnabled
    } catch {
      return false
    }
  }, [browser.currentUrl, getTargetWebContents])

  const setAdsBlocked = React.useCallback(
    async (blocked: boolean, options?: BrowserTabActionOptions) => {
      const cv = getTargetWebContents(options) as BrowserWebContentsHandle | null
      const url = (cv?.url || browser.currentUrl)?.trim()
      if (!url) return
      try {
        await window.browserShell.contentBlocking.setSiteEnabled({ url, enabled: blocked })
        if (cv && !cv.isDestroyed) {
          cv.reload({ ignoreCache: true })
        }
      } catch (error) {
        console.error('[browser-shell] set ads blocking failed', error)
      }
    },
    [browser.currentUrl, getTargetWebContents],
  )

  const getAutoPipEnabled = React.useCallback(async (options?: BrowserTabActionOptions): Promise<boolean> => {
    const cv = getTargetWebContents(options) as BrowserWebContentsHandle | null
    const url = (cv?.url || browser.currentUrl)?.trim()
    if (!cv?.contentSettings || !url) return false
    try {
      const value = await cv.contentSettings.get('auto-picture-in-picture', url)
      return value === 'allow'
    } catch {
      return false
    }
  }, [browser.currentUrl, getTargetWebContents])

  const setAutoPipEnabled = React.useCallback(
    async (enabled: boolean, options?: BrowserTabActionOptions) => {
      const cv = getTargetWebContents(options) as BrowserWebContentsHandle | null
      const url = (cv?.url || browser.currentUrl)?.trim()
      if (!cv?.contentSettings || !url) return
      let host: string
      try {
        host = new URL(url).hostname
      } catch {
        return
      }
      if (!host) return
      try {
        await cv.contentSettings.set('auto-picture-in-picture', `[*.]${host}`, enabled ? 'allow' : 'block')
      } catch (error) {
        console.error('[browser-shell] set auto picture-in-picture failed', error)
      }
    },
    [browser.currentUrl, getTargetWebContents],
  )

  const openAdvancedSettings = React.useCallback((options?: BrowserTabActionOptions) => {
    const wc = getTargetWebContents(options) as BrowserWebContentsHandle | null
    const url = (wc?.url || browser.currentUrl)?.trim()
    void loadAddress(siteDetailsSettingsUrlFor(url), options)
  }, [browser.currentUrl, getTargetWebContents, loadAddress])

  const runFocusedTerminalShortcut = React.useCallback((action: 'new-tab' | 'close-tab'): boolean => {
    const wc = getActiveWebContents() as BrowserWebContentsHandle | null
    if (!wc) return false
    const activeIsTerminalPage = parseTerminalPopoutPageUrl(wc.url) !== null
    if (terminalShortcutFocusTabIdRef.current !== wc.id && !activeIsTerminalPage) return false
    const canSend =
      typeof wc.sendToInternalPage === 'function'
      || typeof wc.internalPages?.postMessage === 'function'
      || typeof wc.internalPages?.send === 'function'
    if (!canSend) {
      setTerminalShortcutFocusTabId(null)
      return false
    }

    const channel = action === 'new-tab' ? 'terminal:new-tab' : 'terminal:close-tab'
    wc.sendToInternalPage?.(channel, {})
    wc.internalPages?.postMessage?.(channel, {})
    wc.internalPages?.send?.(channel, {})
    return true
  }, [getActiveWebContents])

  const activeWebContents = getActiveWebContents()
  const tabSlotViewList = React.useMemo(() => tabSlotViews(tabSlots), [tabSlots])

  return React.useMemo(() => ({
    activeTabId,
    browser,
    tabGroups,
    editingTabGroupId,
    activeWebContents,
    activeCellId: tabSlots.focusedCellId,
    splitLayout: tabSlots,
    tabSlots: tabSlotViewList,
    getWebContentsById,
    bindContentView,
    getContentViewElement,
    subscribeContentViewChange,
    updateWebContentsObservedState,
    setTabDisplayMetadata,
    setTabTitleOverride,
    loadAddress,
    replaceAddressInPlace,
    reload,
    goBack,
    goForward,
    addTab,
    createTab,
    addTabToRight,
    duplicateTab,
    switchTab,
    closeTab,
    closeOtherTabs,
    closeTabsToRight,
    closeTabsOutsideGroup,
    closeTabsToRightOfGroup,
    restoreRecentlyClosedEntry,
    restoreLastRecentlyClosedEntry,
    hasRecentlyClosedEntry,
    getRecentlyClosedEntryType,
    splitTabWithTab,
    splitTabWithNewTab,
    splitTabWithUrl,
    separateTabFromSplit,
    moveSplitTab,
    focusSplitCell,
    closeSplitCell,
    setSplitSizes,
    createGroupWithTab,
    addTabToGroup,
    addTabToGroupRight,
    renameTabGroup,
    toggleTabGroupCollapsed,
    setTabGroupPinned,
    ungroupTab,
    ungroupTabGroup,
    setTabPinned,
    setTabMuted,
    deleteTabGroup,
    setEditingTabGroupId,
    beginTabTearOutPreview,
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    returnTabTearOutToDockedReplica,
    updateTabTearOutPreview,
    cancelTabTearOutPreview,
    commitTabTearOut,
    commitTabGroupTearOut,
    primeTabTearOutPreview,
    discardTabTearOutPrime,
    reorderTab,
    reorderTabBlock,
    reorderTabGroup,
    moveTabToSidebarSlot,
    subscribePopupOpened,
    toggleDevTools,
    openPrintPreview,
    stopTabMediaCapture,
    captureActiveTab,
    copyCurrentUrl,
    clearSiteCookies,
    clearSiteCache,
    getAdsBlocked,
    setAdsBlocked,
    getAutoPipEnabled,
    setAutoPipEnabled,
    openAdvancedSettings,
    runFocusedTerminalShortcut,
  }), [
    activeTabId,
    activeWebContents,
    addTab,
    addTabToGroup,
    addTabToGroupRight,
    addTabToRight,
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    bindContentView,
    browser,
    cancelTabTearOutPreview,
    captureActiveTab,
    clearSiteCache,
    clearSiteCookies,
    closeOtherTabs,
    closeSplitCell,
    closeTab,
    closeTabsOutsideGroup,
    closeTabsToRight,
    closeTabsToRightOfGroup,
    commitTabGroupTearOut,
    commitTabTearOut,
    copyCurrentUrl,
    createGroupWithTab,
    createTab,
    deleteTabGroup,
    discardTabTearOutPrime,
    duplicateTab,
    editingTabGroupId,
    focusSplitCell,
    getAdsBlocked,
    getAutoPipEnabled,
    getContentViewElement,
    getRecentlyClosedEntryType,
    getWebContentsById,
    goBack,
    goForward,
    hasRecentlyClosedEntry,
    loadAddress,
    replaceAddressInPlace,
    moveTabToSidebarSlot,
    moveSplitTab,
    openAdvancedSettings,
    openPrintPreview,
    primeTabTearOutPreview,
    reload,
    renameTabGroup,
    reorderTab,
    reorderTabBlock,
    reorderTabGroup,
    restoreLastRecentlyClosedEntry,
    restoreRecentlyClosedEntry,
    returnTabTearOutToDockedReplica,
    runFocusedTerminalShortcut,
    setAdsBlocked,
    setAutoPipEnabled,
    setSplitSizes,
    setTabDisplayMetadata,
    setTabTitleOverride,
    setTabGroupPinned,
    setTabMuted,
    setTabPinned,
    separateTabFromSplit,
    splitTabWithNewTab,
    splitTabWithUrl,
    splitTabWithTab,
    stopTabMediaCapture,
    subscribePopupOpened,
    subscribeContentViewChange,
    switchTab,
    tabGroups,
    tabSlotViewList,
    tabSlots,
    toggleDevTools,
    toggleTabGroupCollapsed,
    ungroupTab,
    ungroupTabGroup,
    updateTabTearOutPreview,
    updateWebContentsObservedState,
  ])
}

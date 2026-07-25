import * as React from 'react'
import { flushSync, unstable_batchedUpdates } from 'react-dom'
import { agentTabsOwnershipStore } from '@renderer/features/tabs/agent-tabs/agent-tabs-ownership-store'
import {
  closeDevToolsForWebContents,
  openDevToolsForPreference,
} from '@renderer/features/contentview/lib/devtools-mode'
import { isValidAddressBarUrl, normalizeAddressBarInput } from '@renderer/features/navigation/lib/url'
import {
  clearAddressBarFocusIntent,
  requestAddressBarFocus,
} from '@renderer/features/navigation/lib/address-bar-focus-intent'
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
  withNewtabPresentationSeed,
  type NewtabPresentationSeed,
} from '@shared/internal-pages/newtab-presentation-seed'
import {
  parseSolCoreSurfaceUrl,
} from '@shared/sol-core-surfaces'
import { isChatPageUrl } from '@shared/chat/chat-url'
import {
  DEFERRED_NEWTAB_PLACEHOLDER_URL,
  metadataWithDeferredNewtab,
  metadataWithoutDeferredNewtab,
  readActiveDeferredNewtabMetadata,
  readDeferredNewtabMetadata,
} from '@shared/tabs/deferred-newtab'
import type { NativeActiveTabCloseCommittedPayload } from '@shared/tabs/native-active-close'
import {
  captureActiveTabThumbnail,
  pruneTabThumbnails,
} from '@renderer/features/tabs/lib/tab-thumbnails'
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
  TabManager,
  shouldBypassBeforeUnloadForSolOwnedTabClose,
  solContentWebPreferences,
  type TabManagerSnapshot,
  type WebContentsHandle,
  type WebContentsObservedState,
} from '@renderer/features/tabs/lib/tab-manager'
import { WarmNewtabSurfaceKeeper } from '@renderer/features/tabs/runtime/warm-newtab-surface'
import {
  projectClosedTabs,
  projectCreatedTabs,
} from '@renderer/features/tabs/runtime/native-tab-mutation-delta'
import { installSolCoreSurfaceHostApiBridge } from '@renderer/features/sol-core-surfaces/host-api-bridge'
import { syncNativeHighlightedTab } from '@renderer/features/tabs/lib/native-tab-highlight'
import {
  createActiveContentViewRegistry,
  type ActiveContentViewRegistry,
} from '@renderer/features/tabs/state/active-contentview-registry'
import {
  EMPTY_TAB_SLOTS,
  appendTabsToSlots,
  cloneTabSlotsState,
  detachTabsPreservingSplitSlots,
  expandTabIdsToContainingSplitSlots,
  flattenLeaves,
  focusedLeaf as getFocusedLeaf,
  findLeaf,
  findSlotContainingTab,
  findSlotContainingCell,
  removeTabFromSlots,
  setActiveCell,
  setActiveTab as setActiveTabSlot,
  tabSlotViews,
  tabSlotsFromTabIds,
  tabSlotsStateEqual,
  tabToActivateAfterClosingTabSlot,
  visibleTabIds,
  type SplitDirection,
  type TabSlotsState,
} from '@renderer/features/tabs/lib/tab-slots'
import { syncSplitViewportRectsForLayout } from '@renderer/features/tabs/lib/split-viewport-sync'
import {
  evaluateNativeTabLayoutEvent,
  getNativeTabLayoutSnapshot as readNativeTabLayoutSnapshot,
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
  projectNativeTabSessionSnapshot,
  pruneTabGroups,
  pruneTabGroupsAfterRemovingTabs,
  renameTabGroup as renameTabGroupModel,
  reorderPinnedTabGroupOrder,
  resolveEmptyProjectFolderGroupGlobalInsertionIndex,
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
  orderTabIdsForGroupTabIndex,
  type ReorderTabGroupOptions,
  type TabGroupMembershipTarget,
  type TabGroup,
  type NativeTabGroupSnapshot,
} from '@renderer/features/tabs/groups/tab-groups'
import {
  DEFAULT_CHAT_CHROME_TITLE,
  getBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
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
  beginBenchmarkInteractionTrace,
  benchmarkTime,
  endBenchmarkInteractionTrace,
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
  captureSidebarVisualDebugState,
  isSidebarDragDebugEnabled,
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import { SidebarNativeTransactionSnapshotGate } from '@renderer/features/tabs/lib/sidebar-native-transaction-snapshot-gate'
import {
  isTabFlickerDebugEnabled,
  logTabFlickerDebug,
} from '@renderer/features/tabs/lib/tab-flicker-debug-log'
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
import type { BrowserShellPersistedNavigationHistory } from '@shared/tabs/tab-session'
import { createTerminalInstanceId } from '@renderer/features/terminal/terminal-tabs-state'
import type { DefaultBrowserStatus } from '@shared/default-browser/contracts'

const PRINT_PREVIEW_SURFACE_WAIT_MS = 2500
const PRINT_PREVIEW_SURFACE_POLL_MS = 50
const PRINT_PREVIEW_NATIVE_SURFACE_POLL_MS = 250
const TAB_PREVIEW_WARM_START_DELAY_MS = 600
const NEWTAB_COMMAND_SUBSCRIBE_RETRY_DELAY_MS = 250
const NEWTAB_COMMAND_ACTIVE_SUBSCRIBE_DELAY_MS = 1000
const TAB_PREVIEW_WARM_BETWEEN_TABS_MS = 80
const TAB_PREVIEW_WARM_MAX_TABS = 16
const BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS = 250
const ACTIVE_CREATE_SYNC_QUIET_MS = 250
const NATIVE_RENDERED_STATE_COALESCE_MS = 24
const TAB_SESSION_SAVE_DEBOUNCE_MS = 350
const IMPORTED_TABS_RESTORE_PROBE_MS = 10000
const IMPORTED_TABS_RESTORE_LOG_PREFIX = '[browser-shell:imported-tabs]'
const RESTORE_BOOTSTRAP_FALLBACK_MS = 8_000
const ACTIVE_SWITCH_SYNC_QUIET_MS = 500
const ACTIVE_SWITCH_NATIVE_HIGHLIGHT_QUIET_MS = 1500
const SPLIT_LAYOUT_MUTATION_SYNC_QUIET_MS = 500
const DEFAULT_BROWSER_STATUS_CACHE_MS = 30_000
const DEFAULT_BROWSER_STATUS_PENDING: DefaultBrowserStatus = {
  isDefault: false,
  canPrompt: false,
}

function orderedNumberListsEqual(
  left: readonly number[],
  right: readonly number[],
): boolean {
  if (left.length !== right.length) return false
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false
  }
  return true
}

function orderedNumberListContainsSubsequence(
  values: readonly number[],
  subsequence: readonly number[],
): boolean {
  if (subsequence.length > values.length) return false
  let valueIndex = 0
  for (const expected of subsequence) {
    while (valueIndex < values.length && values[valueIndex] !== expected) {
      valueIndex += 1
    }
    if (valueIndex >= values.length) return false
    valueIndex += 1
  }
  return true
}

function isSolNativeNewTabShortcutCause(
  cause: BrowserShellElectronWebContentsCurrentWindowOperationCause | null | undefined,
): boolean {
  return (
    cause?.source === 'sol' &&
    (cause.label === 'main.shortcut.tabs.new' ||
      cause.label === 'main.shortcut.tabs.new-burst')
  )
}

function isSolNativeNewTabCreateCause(
  cause: BrowserShellElectronWebContentsCurrentWindowOperationCause | null | undefined,
): boolean {
  return isSolNativeNewTabShortcutCause(cause) ||
    cause?.label === 'runtime.adopt-warm-newtab' ||
    cause?.label === 'tab-manager.adopt-warm-newtab'
}

function isNativeTabMaterializedCause(
  cause: BrowserShellElectronWebContentsCurrentWindowOperationCause | null | undefined,
): boolean {
  return cause?.source === 'native' && cause.label === 'tab.materialized'
}

function activeWebContentsIdFromCause(
  cause: BrowserShellElectronWebContentsCurrentWindowOperationCause | null | undefined,
  nativeIds: readonly number[],
): number | null {
  const candidate = cause?.activeWebContentsId ?? cause?.activeTabId
  if (!Number.isInteger(candidate) || candidate <= 0) return null
  return nativeIds.includes(candidate) ? candidate : null
}

function projectNativeLayoutWithStableSingleTabIdentity(
  nativeLayout: TabSlotsState,
  orderedTabIds: readonly number[],
  activeTabId: number | null,
  currentLayout: TabSlotsState,
): TabSlotsState {
  const nativeHasSplit = nativeLayout.slots.some((slot) => flattenLeaves(slot.root).length > 1)
  const currentHasSplit = currentLayout.slots.some((slot) => flattenLeaves(slot.root).length > 1)
  if (!nativeHasSplit && !currentHasSplit) {
    // Slot/cell ids are renderer presentation identity, not TabStripModel
    // authority. Preserve them across ordinary create/close/lifecycle
    // snapshots so the active BrowserFrame does not remount its address bar
    // and content cell merely because native regenerated layout ids.
    return tabSlotsFromTabIds(orderedTabIds, activeTabId, currentLayout)
  }
  return activeTabId === null
    ? nativeLayout
    : setActiveTabSlot(nativeLayout, activeTabId)
}

function benchmarkEventNameSegment(value: string | null | undefined): string {
  const normalized = value && value.length > 0 ? value : 'none'
  return normalized.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80)
}

type SplitTabWithTabOptions = {
  createNewTabForSameSplitDrop?: boolean
  createNewTabOnSelfDrop?: boolean
  targetClientPoint?: {
    x: number
    y: number
  } | null
}

function summarizeTabReorderSnapshot(
  snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot | null | undefined,
): Record<string, unknown> | null {
  if (!snapshot) return null
  return {
    groups: snapshot.groups.map((group) => ({
      groupId: group.groupId ?? group.id,
      id: group.id,
      index: group.index,
      title: group.title,
    })),
    ids: snapshot.ids,
    layoutRevision: snapshot.layoutRevision,
    revision: snapshot.revision,
    states: snapshot.states.map((state, index) => ({
      groupId: state.groupId,
      highlighted: state.highlighted,
      id: state.id,
      index,
      pinned: state.pinned,
    })),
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

function tabSlotsForRestoredNativeOrder(
  nativeLayout: TabSlotsState | null | undefined,
  orderedTabIds: readonly number[],
  activeTabId: number | null,
  previousLayout: TabSlotsState,
): TabSlotsState {
  const clonedLayout = cloneTabSlotsState(nativeLayout)
  const clonedTabIds = new Set(clonedLayout.slots.flatMap((slot) =>
    flattenLeaves(slot.root).map((leaf) => leaf.tabId),
  ))
  const clonedLayoutCoversNativeOrder = orderedTabIds.length > 0 &&
    orderedTabIds.every((tabId) => clonedTabIds.has(tabId))

  if (clonedLayoutCoversNativeOrder) {
    return activeTabId === null
      ? clonedLayout
      : setActiveTabSlot(clonedLayout, activeTabId)
  }

  return tabSlotsFromTabIds(
    orderedTabIds,
    activeTabId,
    clonedLayout.slots.length > 0 ? clonedLayout : previousLayout,
  )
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
    savedGroupId: group.savedGroupId ?? null,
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

/**
 * Per-tab holder events (did-navigate, page-title-updated,
 * browser-tab-state-changed, omnibox session results) only flow over the
 * per-tab WebContentsClient pipe the renderer established at
 * create/adopt time. Tabs created by the main process (Cmd+T burst path,
 * session restore) or restored from native state can have no pipe in this
 * renderer, leaving that tab's title/url events and omnibox
 * suggestions dead. `ensureEventClientBinding` is the fork's
 * adopt-after-create rebind; it is idempotent and hydrates the handle from
 * authoritative native state on rebind. Safe no-op on older forks.
 */
function ensureTabEventClientBinding(
  handle: WebContentsHandle | null | undefined,
): void {
  if (!handle || handle.isDestroyed) return
  if (typeof handle.ensureEventClientBinding !== 'function') return
  try {
    handle.ensureEventClientBinding()
  } catch {
    // Fork binding mid-teardown; the fork-side deferred rebinder retries.
  }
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
  initialStatesById: ReadonlyMap<number, WebContentsObservedState> = new Map(),
  options: { rebindEventClient?: boolean } = {},
): WebContentsHandle[] | null {
  if (typeof window === 'undefined' || !window.webContents) {
    return null
  }
  const knownById = new Map(knownHandles.map((handle) => [handle.id, handle]))
  const namespace = getWebContentsNamespace()
  const resolved = namespace.fromIds(webContentsIds, {
    adopt: true,
    assumeInCurrentWindow: true,
    hydrate: false,
    // A native membership/state projection must not implicitly turn every
    // wrapper into a live per-tab capability channel. Active/visible callers
    // explicitly opt into rebinding (or bind at the interaction edge).
    rebindEventClient: options.rebindEventClient ?? false,
    initialHydration: 'none',
    initialObservedStates: initialStatesById,
  })
  return resolved.map((handle) => {
    const known = knownById.get(handle.id)
    return known && !known.isDestroyed ? known : handle
  })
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
  if (typeof group !== 'string' && isProjectFolderTabGroup(group)) {
    return null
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

function applyNativeTabTransaction(
  transaction: BrowserShellElectronWebContentsTabTransaction,
): BrowserShellElectronWebContentsTabTransactionResult {
  const result = getWebContentsNamespace().applyTabTransaction({
    source: 'sol',
    ...transaction,
  })
  return result
}

let sidebarTabTransactionSequence = 0

async function applyNativeTabTransactionAsync(
  transaction: BrowserShellElectronWebContentsTabTransaction,
): Promise<BrowserShellElectronWebContentsTabTransactionResult> {
  const operationId = transaction.operationId ?? null
  logSidebarDragDebugAlways('native-transaction:dispatch', {
    expectedRevision: transaction.expectedRevision ?? null,
    label: transaction.label,
    operationId,
    operationTypes: transaction.operations.map((operation) => operation.type),
  })
  try {
    const result = await getWebContentsNamespace().applyTabTransactionAsync({
      source: 'sol',
      ...transaction,
    })
    logSidebarDragDebugAlways('native-transaction:reply', {
      acceptedLayoutRevision: result.acceptedLayoutRevision,
      acceptedRevision: result.acceptedRevision,
      ids: result.snapshot.ids,
      label: transaction.label,
      operationId,
      visualRows: captureSidebarVisualDebugState(),
    })
    return result
  } catch (error) {
    logSidebarDragDebugAlways('native-transaction:rejected', {
      error: error instanceof Error ? error.message : String(error),
      label: transaction.label,
      operationId,
    })
    throw error
  }
}

function nextSidebarTabTransactionOperationId(tabId: number): string {
  sidebarTabTransactionSequence += 1
  return `sidebar-drop-${tabId}-${sidebarTabTransactionSequence}`
}

function nativeGroupSnapshotFromTransaction(
  result: BrowserShellElectronWebContentsTabTransactionResult,
  nativeGroupId: number,
): BrowserShellElectronWebContentsTabGroup | null {
  return result.snapshot.groups.find((group) =>
    group.id === nativeGroupId || group.groupId === nativeGroupId) ?? null
}

function nativeGroupIndexFromTransaction(
  result: BrowserShellElectronWebContentsTabTransactionResult,
  nativeGroupId: number,
  fallback: number,
): number {
  const index = nativeGroupSnapshotFromTransaction(result, nativeGroupId)?.index
  return typeof index === 'number' && Number.isFinite(index) ? index : fallback
}

function pinnedTabIdsFromNativeSnapshot(
  snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
): number[] {
  return snapshot.states
    .filter((state) => state.pinned === true)
    .map((state) => state.id)
}

function activeTabIdFromNativeSnapshot(
  snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  focusedSlotTabId: number | null = null,
): number | null {
  if (snapshot.activeTabId !== null && snapshot.ids.includes(snapshot.activeTabId)) {
    return snapshot.activeTabId
  }
  const highlightedStates = snapshot.states.filter((state) => state.highlighted === true)
  if (
    highlightedStates.length > 1 &&
    focusedSlotTabId !== null &&
    highlightedStates.some((state) => state.id === focusedSlotTabId)
  ) {
    return focusedSlotTabId
  }
  // No ids[0] fallback: zero highlighted states means "unknown", and callers
  // must not treat the top of the strip as the active tab. The tearout adopt
  // path adds its own first-id fallback for brand-new windows.
  return highlightedStates[0]?.id ?? null
}

function tabIdsForNativeGroupFromSnapshot(
  snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  nativeGroupId: number,
  fallbackTabIds: readonly number[],
): number[] {
  const tabIds = snapshot.states
    .filter((state) => state.groupId === nativeGroupId)
    .map((state) => state.id)
  if (tabIds.length > 0) return tabIds
  const snapshotIds = new Set(snapshot.ids)
  return fallbackTabIds.filter((tabId) => snapshotIds.has(tabId))
}

function createNativeTabGroupForExistingGroup(
  group: TabGroup,
  tabIds: readonly number[] = group.tabIds,
): number | null {
  return createNativeTabGroupTransactionForExistingGroup(group, tabIds)?.nativeGroupId ?? null
}

function createNativeTabGroupTransactionForExistingGroup(
  group: TabGroup,
  tabIds: readonly number[] = group.tabIds,
): {
  nativeGroupId: number
  result: BrowserShellElectronWebContentsTabTransactionResult
} | null {
  if (tabIds.length === 0) return null
  const color = nativeTabGroupColorFor(group)
  try {
    const result = applyNativeTabTransaction({
      label: 'runtime.create-native-tab-group-for-existing-group',
      operations: [{
        type: 'groupTabs',
        tabs: tabIds,
        options: {
          collapsed: group.collapsed,
          ...nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(group, tabIds)),
          ...(color ? { color } : {}),
        },
        ref: 'group',
      }],
    })
    const nativeGroupId = result.groupIds.group ?? -1
    return nativeGroupId > 0 ? { nativeGroupId, result } : null
  } catch (error) {
    console.warn('[browser-shell] failed to create native tab group', error)
    return null
  }
}

async function createNativeTabGroupTransactionForExistingGroupAsync(
  group: TabGroup,
  tabIds: readonly number[],
  operationId: string,
  expectedRevision: number | undefined,
): Promise<{
  nativeGroupId: number
  result: BrowserShellElectronWebContentsTabTransactionResult
} | null> {
  if (tabIds.length === 0) return null
  const color = nativeTabGroupColorFor(group)
  try {
    const result = await applyNativeTabTransactionAsync({
      ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      label: 'runtime.create-native-tab-group-for-existing-group',
      operationId,
      operations: [{
        type: 'groupTabs',
        tabs: tabIds,
        options: {
          collapsed: group.collapsed,
          ...nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(group, tabIds)),
          ...(color ? { color } : {}),
        },
        ref: 'group',
      }],
    })
    const nativeGroupId = result.groupIds.group ?? -1
    return nativeGroupId > 0 ? { nativeGroupId, result } : null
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
    if (group.tabIds.length === 0 && isProjectFolderTabGroup(group)) {
      const durableGroup = { ...group }
      delete durableGroup.nativeGroupId
      delete durableGroup.nativeOrderIndex
      return durableGroup
    }
    if (group.managed === true) {
      return group
    }
    try {
      const restoredNativeGroupId =
        group.nativeGroupId ?? nativeIdFromTabGroupId(group.id) ?? undefined
      const result = applyNativeTabTransaction({
        label: 'runtime.restore-native-tab-group-models',
        operations: [{
          type: 'groupTabs',
          tabs: group.tabIds,
          options: restoredNativeGroupId ? { groupId: restoredNativeGroupId } : undefined,
          ref: 'group',
        }],
      })
      const nativeGroupId = result.groupIds.group ?? -1
      if (nativeGroupId <= 0) return group

      const restoredGroup = {
        ...group,
        id: tabGroupIdFromNativeId(nativeGroupId),
        nativeGroupId,
      }
      applyNativeTabTransaction({
        label: 'runtime.restore-native-tab-group-models.metadata',
        operations: [{
          type: 'updateTabGroup',
          groupId: nativeGroupId,
          properties: {
            collapsed: group.collapsed,
            ...nativeTabGroupTitleProperties(restoredGroup),
            ...(nativeTabGroupColorFor(group) ? { color: nativeTabGroupColorFor(group) } : {}),
          },
        }],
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

/**
 * One-time post-restore normalization for the split-block invariant: sessions
 * persisted before splits coalesced their members can restore splits whose
 * members are scattered through the strip. Reorder the strip once to the
 * slot-major flattening of the restored layout (the same order the fork
 * applies on moveSplitTab/splitTabs) so traversal, successor picks, and
 * re-persistence all see contiguous split blocks. Guarded to run once per
 * window via `didNormalizeRef`.
 */
function normalizeRestoredSplitBlockOrder(
  manager: TabManager,
  layoutValue: unknown,
  didNormalizeRef: { current: boolean },
): void {
  if (didNormalizeRef.current) return
  didNormalizeRef.current = true
  try {
    const layout = layoutValue as TabSlotsState | null | undefined
    if (!layout || !Array.isArray(layout.slots) || layout.slots.length === 0) return
    if (!layout.slots.some((slot) => visibleTabIds(slot.root).length > 1)) return
    const flattenedTabIds = layout.slots.flatMap((slot) => visibleTabIds(slot.root))
    const handles = manager.list()
    if (flattenedTabIds.length !== handles.length) return
    if (flattenedTabIds.every((tabId, index) => tabId === handles[index]?.id)) return
    const handleById = new Map(handles.map((handle) => [handle.id, handle]))
    const orderedHandles = flattenedTabIds
      .map((tabId) => handleById.get(tabId))
      .filter((handle): handle is WebContentsHandle => Boolean(handle))
    if (orderedHandles.length !== handles.length) return
    manager.reorder(orderedHandles)
  } catch (error) {
    console.warn('[browser-shell] failed to normalize restored split block order', error)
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

function managerSnapshotAddedActiveTabs(
  previous: TabManagerSnapshot | null,
  next: TabManagerSnapshot,
  activeTabId: number | null,
): boolean {
  if (!previous || activeTabId === null) return false
  if (next.tabs.length <= previous.tabs.length) return false

  const previousHandles = new Set(previous.tabs)
  let previousIndex = 0
  let addedCount = 0
  let addedActiveTab = false
  for (const nextHandle of next.tabs) {
    const previousHandle = previous.tabs[previousIndex]
    if (previousHandle === nextHandle) {
      previousIndex += 1
      continue
    }
    if (previousHandles.has(nextHandle)) return false
    addedCount += 1
    if (nextHandle.id === activeTabId) {
      addedActiveTab = true
    }
  }
  return addedCount > 0 && addedActiveTab && previousIndex === previous.tabs.length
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
  readonly materialized?: boolean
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

type CloseActiveTabTargetSource =
  | 'focused-slot'
  | 'active-contentview'
  | 'active-tab-ref'
  | 'native-highlighted'

interface CloseActiveTabTarget {
  handle: WebContentsHandle
  index: number
  source: CloseActiveTabTargetSource
  activeContentViewTabId: number | null
  activeTabId: number | null
  focusedCellId: string | null
  focusedTabId: number | null
  nativeHighlightedTabId: number | null
}

function webContentsIdFromActiveContentView(element: ContentViewElement | null): number | null {
  const id = element?.getBoundWebContentsId?.() ?? element?.webContents?.id
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : null
}

const BLANK_TAB_BATCH_CREATE_CHUNK_SIZE = 24
const CLOSE_ACTIVE_BURST_FLUSH_DELAY_MS = 40
// The optimistic renderer-owned close burst predates the native authoritative
// close ACK. Keep it disabled while downstream callers migrate off the
// compatibility flush hook; Cmd+W must always enter the native close path.
const CLOSE_ACTIVE_BURST_ENABLED = false
const CANCEL_ACTIVE_ADDRESS_BAR_EVENT = 'browser-shell:cancel-active-address-bar'

type PendingCloseBurstState = {
  flushTimerId: number | null
  handlesByTabId: Map<number, WebContentsHandle>
  orderedTabIdsBeforeClose: number[]
  recentlyClosedRequestsByTabId: Map<number, BrowserShellRecentlyClosedTabRecordRequest | null>
  sourceGroupsByTabId: Map<number, TabGroup | null>
}

function safeReadWebContentsString(
  webContents: WebContentsHandle,
  read: (typed: BrowserWebContentsHandle) => unknown,
): string {
  try {
    const value = read(webContents as BrowserWebContentsHandle)
    return typeof value === 'string' ? value.trim() : ''
  } catch {
    return ''
  }
}

function isCloseActiveBurstCandidate(
  webContents: WebContentsHandle,
  observedState: WebContentsObservedState | undefined,
  projectedTab: BrowserTab | undefined,
): boolean {
  const metadata = observedState?.metadata ?? (() => {
    try {
      return (webContents as BrowserWebContentsHandle).metadata
    } catch {
      return undefined
    }
  })()
  const observedUrl = (observedState?.url ?? '').trim()
  const nativeUrl = safeReadWebContentsString(webContents, (typed) => typed.url)
  const rawUrl = observedUrl || nativeUrl
  // Guarded read: a stale deferred-newtab stamp on a tab that has since
  // navigated to a real page must not make that page burst-closable as if
  // it were still a blank newtab.
  if (readActiveDeferredNewtabMetadata(metadata, rawUrl)) return true

  const projectedUrl = (projectedTab?.url ?? toUserFacingInternalPageUrl(observedUrl || nativeUrl)).trim()
  return (
    rawUrl === '' ||
    rawUrl === DEFERRED_NEWTAB_PLACEHOLDER_URL ||
    rawUrl === 'about:srcdoc' ||
    (isNewtabUrl(projectedUrl) && (
      nativeUrl === DEFERRED_NEWTAB_PLACEHOLDER_URL ||
      observedUrl === DEFERRED_NEWTAB_PLACEHOLDER_URL
    ))
  )
}

function createLiveRestoreToken(wcId: number): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  const nonce = uuid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `sol-live-restore:${wcId}:${nonce}`
}

function liveRestoreSkipReasonForRecentlyClosedTab(
  userFacingUrl: string,
  navigationHistory: BrowserShellPersistedNavigationHistory | undefined,
): string | null {
  if (!userFacingUrl || userFacingUrl === 'about:blank') return 'blank'
  if (isNewtabUrl(userFacingUrl)) return 'newtab'

  const activeEntry = navigationHistory?.entries[navigationHistory.activeIndex]
  if (activeEntry) {
    const activeUrl = toUserFacingInternalPageUrl(activeEntry.url)
    if (!activeUrl || activeUrl === 'about:blank') return 'blank-history'
    if (isNewtabUrl(activeUrl)) return 'newtab-history'
  }

  return null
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
  materialized?: boolean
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
  nativeSnapshot?: BrowserShellElectronWebContentsCurrentWindowSnapshot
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

function browserStateWithProjectedActiveTab(prev: BrowserState, activeTab: BrowserTab): BrowserState {
  let found = false
  const projectedActiveTab = {
    ...activeTab,
    active: true,
    highlighted: true,
  }
  const tabs = prev.tabs.map((tab) => {
    if (tab.tabId === activeTab.tabId) {
      found = true
      return projectedActiveTab
    }
    if (!tab.active && !tab.highlighted) return tab
    return {
      ...tab,
      active: false,
      highlighted: false,
    }
  })
  if (!found) tabs.push(projectedActiveTab)

  const next = {
    ...prev,
    ready: tabs.length > 0,
    loading: activeTab.loading,
    loadProgress: activeTab.loadProgress,
    canGoBack: activeTab.canGoBack,
    canGoForward: activeTab.canGoForward,
    devToolsOpened: activeTab.devToolsOpened,
    currentUrl: activeTab.url || prev.currentUrl,
    title: activeTab.title || prev.title,
    tabs,
  }
  return browserStatesEqual(prev, next) ? prev : next
}

function browserStateWithProjectedTabs(
  prev: BrowserState,
  tabs: BrowserTab[],
  activeTabId: number | null,
): BrowserState {
  const activeTab = activeTabId === null
    ? null
    : tabs.find((tab) => tab.tabId === activeTabId) ?? null
  const next = {
    ...prev,
    ready: tabs.length > 0,
    loading: activeTab?.loading ?? false,
    loadProgress: activeTab?.loadProgress ?? (tabs.length > 0 ? 1 : 0),
    canGoBack: activeTab?.canGoBack ?? false,
    canGoForward: activeTab?.canGoForward ?? false,
    devToolsOpened: activeTab?.devToolsOpened ?? false,
    currentUrl: activeTab?.url || prev.currentUrl,
    title: activeTab?.title || prev.title,
    tabs,
  }
  return browserStatesEqual(prev, next) ? prev : next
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

export type MoveTabToSidebarSlotOptions = {
  operationId?: string
  /**
   * Called inside the same flushSync that folds the accepted native snapshot.
   * Sidebar drag callers use this to relinquish preview transforms before the
   * committed DOM order becomes paintable.
   */
  onBeforeAuthoritativeSnapshotFold?: () => void
  /**
   * Tab the moving block should land next to, resolved at release time from
   * the same render-time frame that produced `newIndex`. When set, the
   * commit re-resolves the drop index against the *live* tab order
   * (mid-drag native mutations can make the render-time absolute index
   * stale); when the anchor is gone from the live order, `newIndex` is the
   * fallback.
   */
  anchorTabId?: number | null
  /** Whether the block lands before (default) or after `anchorTabId`. */
  anchorPosition?: 'before' | 'after'
}

export type MoveTabToSidebarSlotResult = {
  acceptedRevision: number
}

/**
 * Safety GC for the tear-out in-flight guard: entries normally clear on
 * rollback or re-adoption; this bounds how long a leaked entry can keep a
 * tab id filtered out of reconciles (e.g. the target window died mid-ack).
 */
const TEAR_OUT_IN_FLIGHT_CLEAR_MS = 15_000

const SITE_DETAILS_SETTINGS_URL = 'sol://settings/content/siteDetails?site='
const LOG_NEWTAB_COMMANDS = import.meta.env.DEV
const ACTIVE_GUEST_FOCUS_RETRY_DELAYS_MS = [0, 50, 150] as const

/** The warm newtab keeper's handle view: a tab handle + internal-page lane. */
type WarmNewtabRuntimeHandle = WebContentsHandle & {
  internalPages?: {
    onMessage?: (channel: string, listener: (payload: unknown) => void) => (() => void) | undefined
    postMessage?: (channel: string, payload?: unknown) => void
  }
}

type ActiveTabOpenOutcome = 'adopted' | 'created'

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
  const webContentsId =
    activeContentView.getBoundWebContentsId?.() ?? activeContentView.webContents?.id ?? null
  const handleInternalPageMessage = (event: Event) => {
    const startedAtMs = window.performance.now()
    const typedEvent = event as Event & {
      channel?: string
      args?: unknown
      detail?: { channel?: string; args?: unknown; payload?: unknown }
    }
    const channel = typedEvent.channel ?? typedEvent.detail?.channel ?? ''
    const payload = typedEvent.args ?? typedEvent.detail?.args ?? typedEvent.detail?.payload
    if (!channel) return
    const handled = newtabCommands.handlePageMessage(channel, payload)
    recordBenchmarkDuration('newtabCommand.contentviewMessage', startedAtMs, {
      channel,
      handled,
      webContentsId,
    })
    if (handled) {
      debugNewtabCommand('contentview message handled', { channel, payload })
    }
  }
  const handleWillNavigate = (event: Event) => {
    const startedAtMs = window.performance.now()
    const typedEvent = event as Event & {
      url?: string
      detail?: { url?: string }
      preventDefault?: () => void
      stopPropagation?: () => void
    }
    const rawUrl = typedEvent.url ?? typedEvent.detail?.url ?? ''
    const handled = newtabCommands.observeStateUrl(rawUrl, { source: 'navigation' })
    recordBenchmarkDuration('newtabCommand.contentviewWillNavigate', startedAtMs, {
      handled,
      url: rawUrl,
      webContentsId,
    })
    if (!handled) return
    debugNewtabCommand('command navigation intercepted', { url: rawUrl })
    typedEvent.preventDefault?.()
    typedEvent.stopPropagation?.()
  }

  recordBenchmarkEvent('newtabCommand.activeContentView.bindListeners', {
    webContentsId,
  })
  activeContentView.addEventListener('internal-page-message', handleInternalPageMessage)
  activeContentView.addEventListener('will-navigate', handleWillNavigate)
  return () => {
    recordBenchmarkEvent('newtabCommand.activeContentView.cleanupListeners', {
      webContentsId,
    })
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
  const currentSurface = parseSolCoreSurfaceUrl(currentRawUrl)
  const targetSurface = parseSolCoreSurfaceUrl(targetRawUrl)
  return currentSurface?.surfaceName === 'chat' && targetSurface?.surfaceName === 'chat'
}

function isNewtabCommandSubscriptionSurface(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  return isNewtabUrl(rawUrl) || isChatPageUrl(rawUrl) || Boolean(parseSolCoreSurfaceUrl(rawUrl))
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

function fallbackNavigationHistoryForRecentlyClosedTab(
  url: string,
  title: string,
): BrowserShellPersistedNavigationHistory | undefined {
  if (!url) return undefined
  return {
    activeIndex: 0,
    entries: [{
      url,
      ...(title ? { title } : {}),
    }],
  }
}

function resolveNavigationHistoryLoadUrls(
  navigationHistory: BrowserShellPersistedNavigationHistory | undefined,
  presentationSeed?: NewtabPresentationSeed | null,
): BrowserShellPersistedNavigationHistory | undefined {
  if (!navigationHistory) return undefined
  let changed = false
  const entries = navigationHistory.entries.map((entry) => {
    const resolvedUrl = resolveInternalPageAlias(entry.url)
    const url = isChatPageUrl(resolvedUrl)
      ? withNewtabPresentationSeed(resolvedUrl, presentationSeed)
      : resolvedUrl
    if (url === entry.url) return entry
    changed = true
    return { ...entry, url }
  })
  return changed ? { ...navigationHistory, entries } : navigationHistory
}

function withCurrentNewtabPresentation(
  url: string,
  presentationSeed?: NewtabPresentationSeed | null,
): string {
  return isChatPageUrl(url) ? withNewtabPresentationSeed(url, presentationSeed) : url
}

function resolvePersistedSnapshotLoadUrls(
  snapshot: PersistedTabGroupsSnapshot,
  presentationSeed?: NewtabPresentationSeed | null,
): PersistedTabGroupsSnapshot {
  let changed = false
  const tabs = snapshot.tabs.map((tab) => {
    const resolvedUrl = resolveInternalPageAlias(tab.url)
    const url = withCurrentNewtabPresentation(resolvedUrl, presentationSeed)
    const navigationHistory = resolveNavigationHistoryLoadUrls(tab.navigationHistory, presentationSeed)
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

/**
 * Live handles must render from the manager's observed state so per-tab
 * updates (title, url, favicon, loading, audible, muted, ...) keep flowing
 * after a native snapshot has been cached. The native snapshot state only
 * seeds fields the manager has not observed yet (e.g. pinned/highlighted at
 * adoption time).
 */
function observedStateWithNativeSnapshotSeed(
  managerObservedState: WebContentsObservedState | undefined,
  nativeSeedState: WebContentsObservedState | undefined,
): WebContentsObservedState | undefined {
  if (!managerObservedState) return nativeSeedState
  if (!nativeSeedState) return managerObservedState
  const merged: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(nativeSeedState)) {
    if (value !== undefined) merged[key] = value
  }
  for (const [key, value] of Object.entries(managerObservedState)) {
    if (value !== undefined) merged[key] = value
  }
  return merged as WebContentsObservedState
}

/**
 * Union the native snapshot id order with the manager's live ids so tabs the
 * manager created synchronously (createTab, duplicateTab, popups, splits, ...)
 * render before the next native snapshot arrives. Manager-only ids are
 * inserted after the last snapshot id that precedes them in manager order.
 */
function unionNativeSnapshotIdsWithManagerOrder(
  snapshotIds: readonly number[],
  managerOrderedIds: readonly number[],
): readonly number[] {
  const snapshotIdSet = new Set(snapshotIds)
  const missingIds = managerOrderedIds.filter((tabId) => !snapshotIdSet.has(tabId))
  if (missingIds.length === 0) return snapshotIds
  const managerIndexById = new Map(managerOrderedIds.map((tabId, index) => [tabId, index]))
  const union: number[] = []
  let missingCursor = 0
  for (const snapshotId of snapshotIds) {
    const snapshotManagerIndex = managerIndexById.get(snapshotId)
    if (snapshotManagerIndex !== undefined) {
      while (
        missingCursor < missingIds.length &&
        (managerIndexById.get(missingIds[missingCursor]) ?? Number.POSITIVE_INFINITY) < snapshotManagerIndex
      ) {
        union.push(missingIds[missingCursor])
        missingCursor += 1
      }
    }
    union.push(snapshotId)
  }
  while (missingCursor < missingIds.length) {
    union.push(missingIds[missingCursor])
    missingCursor += 1
  }
  return union
}

/**
 * Tab order/membership source for rendering: the fork's tab-strip store when
 * available, else the given hand-maintained fallback ids (old forks / tests
 * without the store). The store is updated synchronously inside every ordered
 * current-window dispatch — events and sync command replies — before any
 * listener runs. The minimum revision guard lets an accepted synchronous
 * transaction snapshot win over an older async store mirror during the commit
 * frame.
 */
function nativeTabStripIds(
  fallbackIds: readonly number[],
  options: { minimumRevision?: number } = {},
): readonly number[] {
  const store = typeof window === 'undefined' ? undefined : window.webContents?.tabStripStore
  if (store && typeof store.getSnapshot === 'function') {
    const snapshot = store.getSnapshot()
    if (
      typeof options.minimumRevision === 'number' &&
      snapshot.revision < options.minimumRevision
    ) {
      return fallbackIds
    }
    return snapshot.ids
  }
  return fallbackIds
}

function tabFromWebContents(
  webContents: WebContentsHandle,
  activeTabId: number | null,
  observedState: WebContentsObservedState | undefined,
  fallbackPinned: boolean,
  displayMetadata?: BrowserTabDisplayMetadata,
  options: {
    allowNativeFallback?: boolean
    /**
     * When present, use this snapshot (typically the cached copy refreshed
     * asynchronously off the switch hot path) instead of letting the
     * projection issue two sync GetNavigationHistory mojo reads inline.
     */
    suppliedNavigationHistory?: { snapshot: BrowserShellPersistedNavigationHistory | undefined }
  } = {},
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
  const materialized =
    typeof observedState?.materialized === 'boolean'
      ? observedState.materialized
      : readNativeBoolean(allowNativeRead, () => typed.materialized, true)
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
  const rawUrl = observedState?.url ?? readNativeString(allowNativeRead, () => webContents.url)
  // Guarded read: the deferred-newtab stamp only projects while the tab is
  // still blank or at the stamped target. After any real navigation the live
  // url/title must render even if the native metadata clear has not landed.
  const deferredNewtab = readActiveDeferredNewtabMetadata(metadata, rawUrl)
  const titleOverride = tabTitleOverrideFromMetadata(metadata)
  const displayMetadataTitle = displayMetadata?.displayTitle?.trim() || null
  const displayTitle = titleOverride ?? displayMetadataTitle
  const displayTitleSource: BrowserTabDisplayTitleSource | null = titleOverride
    ? 'user'
    : displayMetadata?.displayTitleSource ?? null
  const url = deferredNewtab?.targetUrl ?? rawUrl
  const rawTitle = observedState?.title ?? readNativeString(allowNativeRead, () => webContents.title)
  const title = deferredNewtab && !rawTitle.trim() ? DEFAULT_CHAT_CHROME_TITLE : rawTitle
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
    navigationHistory: !allowNativeRead
      ? undefined
      : options.suppliedNavigationHistory
        ? options.suppliedNavigationHistory.snapshot
        : navigationHistorySnapshotForWebContents(webContents),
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
    materialized,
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

function tabFromNativeSnapshotState(
  observedState: WebContentsObservedState & { id: number },
  activeTabId: number | null,
  fallbackPinned: boolean,
  displayMetadata?: BrowserTabDisplayMetadata,
): BrowserTab {
  const tabId = observedState.id
  const active = tabId === activeTabId
  const browserTabId =
    typeof observedState.browserTabId === 'number' ? observedState.browserTabId : tabId
  const openerTabId =
    typeof observedState.openerTabId === 'number' ? observedState.openerTabId : -1
  const browserWindowId =
    typeof observedState.browserWindowId === 'number' ? observedState.browserWindowId : -1
  const pinned =
    typeof observedState.pinned === 'boolean' ? observedState.pinned : fallbackPinned
  const highlighted =
    typeof observedState.highlighted === 'boolean' ? observedState.highlighted : active
  const groupId =
    typeof observedState.groupId === 'number' ? observedState.groupId : -1
  const frozen = observedState.frozen ?? false
  const materialized = observedState.materialized !== false
  const discarded = observedState.discarded ?? !materialized
  const needsAttention = observedState.needsAttention ?? false
  const autoDiscardable = observedState.autoDiscardable ?? true
  const audible = observedState.audible ?? false
  const muted = observedState.muted ?? false
  const mediaCapture = normalizeBrowserTabMediaCaptureState(observedState.mediaCapture)
  const metadata = observedState.metadata
  const rawUrl = observedState.url ?? ''
  // Guarded read: see tabFromWebContents — stale stamps must not mask a
  // navigated tab's live url/title.
  const deferredNewtab = readActiveDeferredNewtabMetadata(metadata, rawUrl)
  const titleOverride = tabTitleOverrideFromMetadata(metadata)
  const displayMetadataTitle = displayMetadata?.displayTitle?.trim() || null
  const displayTitle = titleOverride ?? displayMetadataTitle
  const displayTitleSource: BrowserTabDisplayTitleSource | null = titleOverride
    ? 'user'
    : displayMetadata?.displayTitleSource ?? null
  const url = deferredNewtab?.targetUrl ?? rawUrl
  const rawTitle = observedState.title ?? ''
  const title = deferredNewtab && !rawTitle.trim() ? DEFAULT_CHAT_CHROME_TITLE : rawTitle
  const loading = observedState.loading ?? false
  const loadProgress =
    typeof observedState.loadProgress === 'number'
      ? Number(observedState.loadProgress)
      : loading
        ? 0.1
        : 1
  const favicons = getBrowserTabFaviconsForUrl(
    url,
    observedState.favicons,
    displayMetadata?.faviconStatus,
    displayMetadata?.faviconBadgeColor,
    displayMetadata?.faviconOverride,
    displayMetadata?.faviconTheme,
  )
  const extensionId = favicons.length === 0 ? extensionIdFromChromeExtensionUrl(url) : undefined
  const extensionIconUrl = extensionId
    ? window.__browserShellExtensionActionIconUrls?.get(extensionId)
    : undefined

  return {
    tabId,
    openerTabId,
    webContentsId: tabId,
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
    navigationHistory: undefined,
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
    materialized,
    loading: Boolean(loading),
    loadProgress,
    canGoBack: Boolean(observedState.canGoBack),
    canGoForward: Boolean(observedState.canGoForward),
    devToolsOpened: Boolean(observedState.devToolsOpened),
    favicons: favicons.length > 0 ? favicons : extensionIconUrl ? [extensionIconUrl] : [],
    topEdgeColor: observedState.topEdgeColor,
    metadata,
  }
}

function hasWebContentsNamespace(): boolean {
  const namespace = typeof window !== 'undefined' ? window.webContents : undefined
  return (
    !!namespace &&
    typeof namespace.getAll === 'function' &&
    typeof namespace.fromId === 'function' &&
    typeof namespace.fromIds === 'function' &&
    typeof namespace.closeTabs === 'function' &&
    typeof namespace.closeActiveTab === 'function' &&
    typeof namespace.createActiveTab === 'function' &&
    typeof namespace.restoreWindowSession === 'function' &&
    typeof namespace.onCurrentWindowChanged === 'function' &&
    typeof namespace.onCurrentWindowTabMutationAck === 'function' &&
    typeof namespace.getCurrentWindowSnapshot === 'function' &&
    typeof namespace.onCurrentWindowSnapshotChanged === 'function' &&
    typeof namespace.materializeTab === 'function' &&
    typeof namespace.validateCurrentWindowTabModel === 'function' &&
    typeof namespace.applyTabTransaction === 'function' &&
    typeof namespace.onCurrentWindowLayoutChanged === 'function' &&
    typeof namespace.getTabLayoutSnapshot === 'function' &&
    typeof namespace.setTabLayoutSnapshot === 'function' &&
    typeof namespace.getTabGroups === 'function' &&
    typeof namespace.deleteTabGroup === 'function'
  )
}

function getWebContentsNamespace(): ElectronWebContentsNamespace {
  const namespace = typeof window !== 'undefined' ? window.webContents : undefined
  if (!namespace || !hasWebContentsNamespace()) {
    throw new Error('[browser-shell] required fork tab APIs are not available')
  }
  return namespace
}

function getNativeTabLayoutSnapshot(
  anchor?: BrowserShellElectronWebContentsRef | null,
): NativeTabLayoutSnapshot {
  return readNativeTabLayoutSnapshot(getWebContentsNamespace(), anchor)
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
  newtabPresentationSeed?: NewtabPresentationSeed | null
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
    newtabPresentationSeed = null,
  } = options
  const initialLoadUrl = React.useMemo(() => {
    const resolved = resolveInternalPageAlias(initialUrl)
    return isChatPageUrl(resolved)
      ? withNewtabPresentationSeed(resolved, newtabPresentationSeed)
      : resolved
  }, [initialUrl, newtabPresentationSeed])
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
  const defaultBrowserStatusCacheRef = React.useRef<{
    expiresAtMs: number
    promise: Promise<DefaultBrowserStatus> | null
    value: DefaultBrowserStatus | null
  }>({
    expiresAtMs: 0,
    promise: null,
    value: null,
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
  const reportedTerminalShortcutFocusRef = React.useRef<boolean | null>(null)
  const nativeDeferredNewtabFocusTabIdRef = React.useRef<number | null>(null)
  const openUrlInSplitRef = React.useRef<(
    (url: string, options?: { anchorTabId?: number | null }) => Promise<number | null>
  ) | null>(null)
  const openUrlInTabRef = React.useRef<((url: string) => Promise<number | null>) | null>(null)
  const didAttemptRestoreRef = React.useRef(false)
  const didNormalizeRestoredSplitBlockOrderRef = React.useRef(false)
  const restoreInFlightRef = React.useRef(false)
  const hostedPrintPreviewIdsRef = React.useRef<Set<number>>(new Set())
  const [managerVersion] = React.useState(0)
  const [activeTabId, setActiveTabId] = React.useState<number | null>(null)
  const activeTabIdStateDebugRef = React.useRef<number | null>(null)
  activeTabIdStateDebugRef.current = activeTabId
  const activeTabIdRef = React.useRef<number | null>(null)
  activeTabIdRef.current = activeTabId
  const tabSlotsRef = React.useRef<TabSlotsState>(EMPTY_TAB_SLOTS)
  const [tabSlots, setTabSlots] = React.useState<TabSlotsState>(EMPTY_TAB_SLOTS)
  tabSlotsRef.current = tabSlots
  const [tabGroups, setTabGroups] = React.useState<TabGroup[]>([])
  const tabGroupsRef = React.useRef<readonly TabGroup[]>(tabGroups)
  tabGroupsRef.current = tabGroups
  const savedProjectGroupSyncSignaturesRef = React.useRef<Map<string, string>>(new Map())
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
  const activeTabNavigationHistoryRefreshTimerRef = React.useRef<number | null>(null)
  const lastKnownNavigationHistoryByTabIdRef = React.useRef<Map<number, BrowserShellPersistedNavigationHistory>>(
    new Map(),
  )
  const tabSessionSaveTimerRef = React.useRef<number | null>(null)
  const activeSwitchSyncQuietUntilMsRef = React.useRef(0)
  const activeCreateSyncQuietUntilMsRef = React.useRef(0)
  const splitLayoutMutationQuietUntilMsRef = React.useRef(0)
  const acceptedNativeTabRevisionRef = React.useRef(0)
  const acceptedNativeLayoutRevisionRef = React.useRef(0)
  const foldedNativeSnapshotRevisionRef = React.useRef(0)
  const hasFoldedNativeSnapshotRef = React.useRef(false)
  const foldCommittedNativeSnapshotRef = React.useRef<(
    snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  ) => void>(() => {})
  const pendingNativeActivationAckRef = React.useRef<{
    activeTabId: number
    revision: number
  } | null>(null)
  const nativeSnapshotObservedStatesByIdRef = React.useRef<Map<number, WebContentsObservedState>>(new Map())
  const nativeSnapshotIdsRef = React.useRef<readonly number[]>([])
  const nativeSnapshotRevisionRef = React.useRef(0)
  const nativeSnapshotKnownRef = React.useRef(false)
  const sidebarNativeTransactionSnapshotGateRef = React.useRef(
    new SidebarNativeTransactionSnapshotGate<BrowserShellElectronWebContentsCurrentWindowSnapshot>(),
  )
  /**
   * Tabs detached by an in-flight tear-out commit. Reconciles must not
   * re-adopt ("resurrect") them into the source window while the target
   * window's adoption ack is pending. Entries are cleared on rollback,
   * on (re-)adoption, and by a safety timeout.
   */
  const tearOutInFlightTabIdsRef = React.useRef<Set<number>>(new Set())
  const scheduleTearOutInFlightClear = React.useCallback((tabIds: readonly number[]) => {
    const clearIds = [...tabIds]
    window.setTimeout(() => {
      for (const tabId of clearIds) tearOutInFlightTabIdsRef.current.delete(tabId)
    }, TEAR_OUT_IN_FLIGHT_CLEAR_MS)
  }, [])
  /**
   * Fold a Sol-authored transaction's complete committed snapshot before
   * advancing its acknowledgement fences. This keeps transaction replies and
   * observer-originated revisions on the same authoritative reducer path.
   */
  const noteAcceptedNativeTabTransaction = React.useCallback((
    result: BrowserShellElectronWebContentsTabTransactionResult,
  ) => {
    foldCommittedNativeSnapshotRef.current(result.snapshot)
    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      result.acceptedRevision,
      result.snapshot.revision,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      result.acceptedLayoutRevision,
      result.snapshot.layoutRevision,
    )
  }, [])
  const activeGuestFocusRequestIdRef = React.useRef(0)
  const activeGuestFocusTimerIdsRef = React.useRef<number[]>([])
  const blankTabAddressBarFocusRequestIdRef = React.useRef(0)
  const pendingNativeCreateAckTabIdsRef = React.useRef<Set<number>>(new Set())
  const pendingOptimisticCloseTabIdsRef = React.useRef<Set<number>>(new Set())
  const closeActiveBurstRef = React.useRef<PendingCloseBurstState | null>(null)
  const observedActiveTabUrlByIdRef = React.useRef(new Map<number, string>())

  const clearScheduledActiveGuestFocus = React.useCallback(() => {
    for (const timerId of activeGuestFocusTimerIdsRef.current) {
      window.clearTimeout(timerId)
    }
    activeGuestFocusTimerIdsRef.current = []
  }, [])

  const clearScheduledBlankTabAddressBarFocus = React.useCallback(() => {
    blankTabAddressBarFocusRequestIdRef.current += 1
    clearAddressBarFocusIntent()
  }, [])

  const cancelActiveAddressBarForTabLifecycle = React.useCallback((reason: string) => {
    clearScheduledBlankTabAddressBarFocus()
    window.dispatchEvent(new CustomEvent(CANCEL_ACTIVE_ADDRESS_BAR_EVENT, {
      detail: { reason },
    }))
  }, [clearScheduledBlankTabAddressBarFocus])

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
      const focusStartedAtMs = window.performance.now()
      const focusedGuest = focusTerminalContentView(
        asTerminalFocusTarget(activeContentView),
        request.targetUrl,
        { expectedWebContentsId: request.targetTabId ?? activeTabIdNow },
      ) || focusContentViewGuest(activeContentView)
      recordBenchmarkDuration('activeGuestFocus.total', focusStartedAtMs, {
        focusedGuest,
        reason: request.reason,
        targetTabId: request.targetTabId ?? null,
      })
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
  React.useEffect(
    () => clearScheduledBlankTabAddressBarFocus,
    [clearScheduledBlankTabAddressBarFocus],
  )

  const scheduleBlankTabAddressBarFocus = React.useCallback((
    targetTabId: number,
    options: { immediate?: boolean; traceId?: string } = {},
  ) => {
    const scheduledAtMs = window.performance.now()
    clearScheduledBlankTabAddressBarFocus()
    const requestId = blankTabAddressBarFocusRequestIdRef.current
    const intent = requestAddressBarFocus(targetTabId)
    recordBenchmarkDuration('addressBar.blankTabFocus.intent', scheduledAtMs, {
      activeTabId: activeTabIdRef.current,
      immediateRequested: options.immediate === true,
      intentRequestId: intent.requestId,
      requestId,
      targetTabId,
      traceId: options.traceId,
    })
  }, [clearScheduledBlankTabAddressBarFocus])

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
    managerRef.current = new TabManager({ defaultUrl: initialLoadUrl, ...managerConfig })
    managerConfigRef.current = managerConfig
  }

  const manager = managerRef.current
  React.useLayoutEffect(() => {
    manager.setDefaultUrl(initialLoadUrl)
  }, [initialLoadUrl, manager])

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

  // Committed-active getter for callers that can run before React re-renders
  // (e.g. a held Cmd+Shift+[/] chord delivering shortcut IPC faster than the
  // render commits). `activeTabIdRef` is written synchronously by every
  // switch/create/close path, so this never lags the way closure-captured
  // `activeTabId` state can.
  const getActiveTabId = React.useCallback(() => activeTabIdRef.current, [])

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

  const resolveCloseActiveTabTarget = React.useCallback((
    candidateHandles: readonly WebContentsHandle[],
    options: { allowNativeHighlightedFallback?: boolean } = {},
  ): CloseActiveTabTarget | null => {
    const handles = candidateHandles.filter((handle) => !handle.isDestroyed)
    if (handles.length === 0) return null

    const handleById = new Map(handles.map((handle) => [handle.id, handle]))
    const indexById = new Map(handles.map((handle, index) => [handle.id, index]))
    const focusedLeaf = getFocusedLeaf(tabSlotsRef.current)
    const focusedCellId = tabSlotsRef.current.focusedCellId
    const focusedTabId = focusedLeaf?.tabId ?? null
    const activeContentViewTabId = webContentsIdFromActiveContentView(activeContentViewRegistry.getActive())
    const activeTabId = activeTabIdRef.current
    const nativeHighlightedHandle = handles.find((handle) => {
      const observed = manager.observedState(handle)
      return observed?.highlighted === true || (handle as BrowserWebContentsHandle).highlighted === true
    }) ?? null
    const nativeHighlightedTabId = nativeHighlightedHandle?.id ?? null

    const resolve = (
      tabId: number | null,
      source: CloseActiveTabTargetSource,
    ): CloseActiveTabTarget | null => {
      if (tabId === null) return null
      const handle = handleById.get(tabId)
      if (!handle) return null
      return {
        activeContentViewTabId,
        activeTabId,
        focusedCellId,
        focusedTabId,
        handle,
        index: indexById.get(tabId) ?? handles.findIndex((candidate) => candidate.id === tabId),
        nativeHighlightedTabId,
        source,
      }
    }

    return resolve(focusedTabId, 'focused-slot') ??
      resolve(activeContentViewTabId, 'active-contentview') ??
      resolve(activeTabId, 'active-tab-ref') ??
      (options.allowNativeHighlightedFallback === false
        ? null
        : resolve(nativeHighlightedTabId, 'native-highlighted'))
  }, [activeContentViewRegistry, manager])

  const clearDeferredNewtabForNavigation = React.useCallback((
    wc: WebContentsHandle,
    targetUrl: string,
    reason: string,
    traceId?: string | null,
  ): boolean => {
    if (wc.isDestroyed) return false
    let nativeMetadata: unknown
    try {
      nativeMetadata = (wc as BrowserWebContentsHandle).metadata
    } catch {
      nativeMetadata = undefined
    }
    const currentMetadata = manager.observedState(wc)?.metadata ?? nativeMetadata
    const deferredNewtab = readDeferredNewtabMetadata(currentMetadata)
    if (!deferredNewtab) return false

    const nextMetadata = metadataWithSolCoreSurfaceInstanceForInternalPageUrl(
      metadataWithoutDeferredNewtab(currentMetadata),
      targetUrl,
    )
    const setMetadata = (wc as BrowserWebContentsHandle).setMetadata
    if (typeof setMetadata !== 'function') {
      throw new Error('[browser-shell] required native tab metadata API is not available')
    }
    if (setMetadata.call(wc, nextMetadata) === false) {
      return false
    }
    manager.updateObservedState(wc, {
      url: targetUrl,
      loading: true,
      loadProgress: 0.1,
      metadata: nextMetadata,
    })
    recordBenchmarkEvent('deferredNewtab.clearedForNavigation', {
      reason,
      tabId: wc.id,
      targetUrl,
      ...(traceId ? { traceId } : {}),
    })
    return true
  }, [manager])

  const prepareDeferredNewtabForNativeActivation = React.useCallback((
    wc: WebContentsHandle,
    reason: string,
    traceId?: string | null,
  ): string | null => {
    if (wc.isDestroyed) return null
    const observedState = manager.observedState(wc)
    const currentMetadata = observedState?.metadata ?? (wc as BrowserWebContentsHandle).metadata
    const rawUrl = observedState?.url ?? safeReadWebContentsString(wc, (typed) => typed.url)
    const deferredNewtab = readActiveDeferredNewtabMetadata(currentMetadata, rawUrl)
    if (!deferredNewtab) return null

    const targetUrl = resolveInternalPageAlias(deferredNewtab.targetUrl)
    return clearDeferredNewtabForNavigation(wc, targetUrl, reason, traceId)
      ? targetUrl
      : null
  }, [clearDeferredNewtabForNavigation, manager])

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

  // Refreshes the active tab's navigation history off the switch commit path.
  // switchTab projects with the last-known cached history so its React commit
  // performs no sync GetNavigationHistory mojo reads; this zero-delay timer
  // re-reads native history and patches the cache plus the projected active
  // tab well before the 350ms tab-session save debounce fires, so the
  // persisted snapshot still carries fresh history. The only consumers of the
  // projection's navigationHistory are the debounced session save and the
  // browserTabsEqual comparison, so sub-task staleness is unobservable.
  const scheduleActiveTabNavigationHistoryRefresh = React.useCallback(
    (handle: WebContentsHandle, tabId: number) => {
      if (activeTabNavigationHistoryRefreshTimerRef.current !== null) {
        window.clearTimeout(activeTabNavigationHistoryRefreshTimerRef.current)
      }
      activeTabNavigationHistoryRefreshTimerRef.current = window.setTimeout(() => {
        activeTabNavigationHistoryRefreshTimerRef.current = null
        if (activeTabIdRef.current !== tabId || handle.isDestroyed) return
        const refreshStartedAtMs = window.performance.now()
        const snapshot = navigationHistorySnapshotForWebContents(handle)
        if (snapshot) {
          lastKnownNavigationHistoryByTabIdRef.current.set(tabId, snapshot)
        } else {
          lastKnownNavigationHistoryByTabIdRef.current.delete(tabId)
        }
        recordBenchmarkDuration('switchTab.navigationHistoryRefresh', refreshStartedAtMs, {
          entryCount: snapshot?.entries.length ?? 0,
          tabId,
        })
        setBrowser((prev) => {
          const index = prev.tabs.findIndex((tab) => tab.tabId === tabId)
          if (index === -1) return prev
          const tab = prev.tabs[index]
          if (!tab.active || navigationHistoryEqual(tab.navigationHistory, snapshot)) return prev
          const tabs = [...prev.tabs]
          tabs[index] = { ...tab, navigationHistory: snapshot }
          return { ...prev, tabs }
        })
      }, 0)
    },
    [],
  )

  const logTabSelectionDebug = React.useCallback((event: string, detail: Record<string, unknown> = {}) => {
    // Building this payload walks every handle plus the full slot layout, and
    // it runs on the hottest tab paths (switchTab, syncTabs, closes). Bail
    // before any of that work when flicker debug logging is off —
    // `logTabFlickerDebug` would drop the payload anyway.
    if (!isTabFlickerDebugEnabled()) return
    const nowMs = window.performance.now()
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

  const syncTabs = React.useCallback(
    (
      overrides: Partial<Pick<BrowserTab, 'loading' | 'canGoBack' | 'canGoForward'>> = {},
      activeTabIdOverride?: number | null,
      syncOptions: SyncTabsOptions = {},
    ) => {
      const syncStartedAtMs = window.performance.now()
      if (syncOptions.nativeSnapshot) {
        nativeSnapshotKnownRef.current = true
        nativeSnapshotIdsRef.current = syncOptions.nativeSnapshot.ids
        nativeSnapshotRevisionRef.current = syncOptions.nativeSnapshot.revision
        nativeSnapshotObservedStatesByIdRef.current = new Map(
          syncOptions.nativeSnapshot.states.map((state) => [
            state.id,
            state as WebContentsObservedState,
          ]),
        )
      }
      const pendingOptimisticCloseTabIds = pendingOptimisticCloseTabIdsRef.current
      const rawHandles = manager.list()
      const handles = pendingOptimisticCloseTabIds.size > 0
        ? rawHandles.filter((handle) => !pendingOptimisticCloseTabIds.has(handle.id))
        : rawHandles
      const handleIds = handles.map((handle) => handle.id)
      const handleById = new Map(handles.map((handle) => [handle.id, handle]))
      // Order/membership come from the fork's tab-strip store (fresh by
      // construction at syncTabs time; see nativeTabStripIds). The optimistic
      // -close filter and manager-order union below stay as the deliberate
      // local overlay on top of that source.
      const rawNativeDisplayIds = syncOptions.nativeSnapshot
        ? syncOptions.nativeSnapshot.ids
        : nativeSnapshotKnownRef.current
          ? nativeTabStripIds(nativeSnapshotIdsRef.current, {
              minimumRevision: nativeSnapshotRevisionRef.current,
            })
          : handleIds
      const rawDisplayIds = nativeSnapshotKnownRef.current || syncOptions.nativeSnapshot
        ? unionNativeSnapshotIdsWithManagerOrder(rawNativeDisplayIds, handleIds)
        : handleIds
      const displayIds = pendingOptimisticCloseTabIds.size > 0
        ? rawDisplayIds.filter((tabId) => !pendingOptimisticCloseTabIds.has(tabId))
        : [...rawDisplayIds]
      const displayIdSet = new Set(displayIds)
      const nativeSnapshotObservedStatesForSync = nativeSnapshotObservedStatesByIdRef.current.size > 0
        ? new Map(
            [...nativeSnapshotObservedStatesByIdRef.current].filter(([tabId]) => displayIdSet.has(tabId)),
          )
        : nativeSnapshotObservedStatesByIdRef.current
      if (nativeSnapshotObservedStatesByIdRef.current.size > 0) {
        if (pendingOptimisticCloseTabIds.size === 0) {
          nativeSnapshotObservedStatesByIdRef.current = nativeSnapshotObservedStatesForSync
          nativeSnapshotIdsRef.current = nativeSnapshotIdsRef.current.filter((tabId) => displayIdSet.has(tabId))
        }
      }
      const previousActiveTabId = activeTabIdRef.current
      const requestedActiveId =
        activeTabIdOverride !== undefined ? activeTabIdOverride : previousActiveTabId
      const currentActiveId =
        requestedActiveId !== null && displayIds.includes(requestedActiveId)
          ? requestedActiveId
          : displayIds[0] ?? null
      logTabSelectionDebug('syncTabs.resolve-active', {
        activeTabIdOverride: activeTabIdOverride ?? null,
        currentActiveId,
        displayIds,
        handleIds,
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
          handleCount: handles.length,
          reason: syncOptions.reason ?? 'unspecified',
          tabCount: displayIds.length,
        })
      }

      const orderedTabs = benchmarkTime(
        'syncTabs.deriveOrderedTabs',
        () => displayIds
          .map((tabId) => {
            const handle = handleById.get(tabId)
            const nativeState = nativeSnapshotObservedStatesForSync.get(tabId)
            if (handle) {
              return tabFromWebContents(
                handle,
                currentActiveId,
                observedStateWithNativeSnapshotSeed(manager.observedState(handle), nativeState),
                pinnedTabIdSetRef.current.has(tabId),
                tabDisplayMetadataRef.current[tabId],
                { allowNativeFallback: false },
              )
            }
            if (nativeState) {
              return tabFromNativeSnapshotState(
                { ...nativeState, id: tabId },
                currentActiveId,
                pinnedTabIdSetRef.current.has(tabId),
                tabDisplayMetadataRef.current[tabId],
              )
            }
            return null
          })
          .filter((tab): tab is BrowserTab => Boolean(tab)),
        {
          activeTabId: currentActiveId,
          handleCount: handles.length,
          tabCount: displayIds.length,
        },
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
      const nextTabSlots = benchmarkTime(
        'syncTabs.projectTabSlots',
        () => tabSlotsFromTabIds(
          orderedTabIds,
          currentActiveId,
          tabSlotsRef.current,
        ),
        { activeTabId: currentActiveId, tabCount: orderedTabs.length },
      )
      if (nextTabSlots !== tabSlotsRef.current) {
        // Slot/cell id allocation is intentionally outside React's state
        // updater. Development builds may replay updater functions to verify
        // purity; replaying makeSingleTabSlot() would mint a new presentation
        // identity on every pass and remount the active content cell forever.
        tabSlotsRef.current = nextTabSlots
        setTabSlots(nextTabSlots)
      }

      setBrowser((prev) => {
        return benchmarkTime(
          'syncTabs.setBrowser.reducer',
          () => {
            const activeTab = orderedTabs.find((tab) => tab.active) ?? null
            const next = {
              ...prev,
              ready: orderedTabs.length > 0,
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
          for (const tabId of [...lastKnownNavigationHistoryByTabIdRef.current.keys()]) {
            if (!liveTabIds.has(tabId)) {
              lastKnownNavigationHistoryByTabIdRef.current.delete(tabId)
            }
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
        {
          activeTabId: currentActiveId,
          handleCount: handles.length,
          nativeSnapshotStateCount: nativeSnapshotObservedStatesForSync.size,
          pendingOptimisticCloseCount: pendingOptimisticCloseTabIds.size,
          rawTabCount: rawHandles.length,
          reason: syncOptions.reason ?? 'unspecified',
          tabCount: orderedTabs.length,
        },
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
    const scheduledNativeIds = [...nativeSnapshotIdsRef.current]
    const scheduledNativeRevision = nativeSnapshotRevisionRef.current
    backgroundManagerSnapshotSyncTimerRef.current = window.setTimeout(() => {
      backgroundManagerSnapshotSyncTimerRef.current = null
      const deferredSnapshot = syncOptions.nativeSnapshot
      if (
        nativeSnapshotRevisionRef.current > scheduledNativeRevision ||
        !orderedNumberListsEqual(
          scheduledNativeIds,
          nativeSnapshotIdsRef.current,
        ) ||
        (deferredSnapshot &&
        (
          deferredSnapshot.revision < nativeSnapshotRevisionRef.current ||
          (
            nativeSnapshotIdsRef.current.length > 0 &&
            !orderedNumberListsEqual(
              deferredSnapshot.ids,
              nativeSnapshotIdsRef.current,
            )
          )
        ))
      ) {
        recordBenchmarkEvent('syncTabs.deferredNativeSnapshotSuperseded', {
          currentCount: nativeSnapshotIdsRef.current.length,
          currentRevision: nativeSnapshotRevisionRef.current,
          deferredCount: deferredSnapshot?.ids.length ?? null,
          deferredRevision: deferredSnapshot?.revision ?? null,
          reason: syncOptions.reason ?? 'unspecified',
          scheduledCount: scheduledNativeIds.length,
          scheduledRevision: scheduledNativeRevision,
        })
        return
      }
      syncTabsRef.current({}, undefined, syncOptions)
    }, delayMs)
  }, [])

  const warmNewtabKeeperRef = React.useRef<WarmNewtabSurfaceKeeper<WarmNewtabRuntimeHandle> | null>(null)

  const adoptNativeTabMutationAck = React.useCallback((
    ack: BrowserShellElectronWebContentsTabMutationAck,
  ): boolean => {
    const isKnownNewtabCreate = isSolNativeNewTabCreateCause(ack.cause)
    if (
      !enabled ||
      !webContentsReady ||
      ack.mutation !== 'create' ||
      !isKnownNewtabCreate
    ) return false
    const startedAtMs = window.performance.now()
    const createdTabIds = Array.from(new Set(
      ack.affectedTabIds.filter((id): id is number => Number.isInteger(id) && id > 0),
    ))
    if (createdTabIds.length === 0) return false
    const acknowledgedOrder = Array.from(new Set(
      ack.orderedTabIds.filter((id): id is number => Number.isInteger(id) && id > 0),
    ))
    const currentAcceptedOrder = nativeSnapshotIdsRef.current
    const staleCreateAck =
      nativeSnapshotKnownRef.current &&
      acknowledgedOrder.length > 0 &&
      acknowledgedOrder.length < currentAcceptedOrder.length &&
      acknowledgedOrder.every((id) => currentAcceptedOrder.includes(id)) &&
      createdTabIds.every((id) => currentAcceptedOrder.includes(id))
    if (staleCreateAck) {
      recordBenchmarkDuration('nativeTabMutationAck.create.staleSkipped', startedAtMs, {
        acknowledgedCount: acknowledgedOrder.length,
        acceptedCount: currentAcceptedOrder.length,
        createdCount: createdTabIds.length,
      })
      return true
    }

    const beforeHandles = manager.list()
    const beforeProjectedTabs = browserDebugRef.current.tabs
    const beforeProjectedIds = beforeProjectedTabs.map((tab) => tab.tabId)
    const acceptedBeforeIds = nativeSnapshotKnownRef.current && nativeSnapshotIdsRef.current.length > 0
      ? nativeSnapshotIdsRef.current
      : beforeProjectedIds
    const acceptedBeforeIdSet = new Set(acceptedBeforeIds)
    const newTabIds = createdTabIds.filter((id) => !acceptedBeforeIdSet.has(id))
    if (newTabIds.length === 0) return true

    const projectedNextIdSet = new Set([...acceptedBeforeIds, ...newTabIds])
    const orderedTabIds =
      acknowledgedOrder.length === projectedNextIdSet.size &&
      acknowledgedOrder.every((id) => projectedNextIdSet.has(id))
        ? acknowledgedOrder
        : [...acceptedBeforeIds, ...newTabIds]

    const targetUrl = withCurrentNewtabPresentation(
      resolveInternalPageAlias(initialUrl),
      newtabPresentationSeed,
    )
    const metadata = metadataWithSolCoreSurfaceInstanceForInternalPageUrl(undefined, targetUrl)
    const initialObservedState = {
      url: targetUrl,
      title: DEFAULT_CHAT_CHROME_TITLE,
      loading: false,
      loadProgress: 1,
      canGoBack: false,
      canGoForward: false,
      highlighted: false,
      pinned: false,
      groupId: -1,
      materialized: false,
      discarded: true,
      ...(metadata !== undefined ? { metadata } : {}),
    } satisfies WebContentsObservedState
    const acknowledgedActiveTabId = typeof ack.activeTabId === 'number' && ack.activeTabId > 0
      ? ack.activeTabId
      : null
    const activeTabId = acknowledgedActiveTabId
      ?? activeTabIdRef.current
      ?? createdTabIds[createdTabIds.length - 1]
      ?? null
    const newlyActiveTabIds = activeTabId !== null && newTabIds.includes(activeTabId)
      ? [activeTabId]
      : []
    const warmPreparedHandle = activeTabId !== null
      ? warmNewtabKeeperRef.current?.preparedSurfaceHandle(activeTabId) ?? null
      : null
    const knownHandles = warmPreparedHandle
      ? [...beforeHandles, warmPreparedHandle]
      : beforeHandles
    const resolveActiveHandleStartedAtMs = window.performance.now()
    const activeHandles = newlyActiveTabIds.length > 0
      ? getCurrentWindowWebContentsHandlesById(
          newlyActiveTabIds,
          knownHandles,
          new Map(newlyActiveTabIds.map((id) => [id, {
            ...initialObservedState,
            id,
            highlighted: true,
            materialized: true,
            discarded: false,
          }])),
          { rebindEventClient: false },
        )
      : []
    recordBenchmarkDuration('nativeTabMutationAck.create.resolveActiveHandle', resolveActiveHandleStartedAtMs, {
      newlyActiveCount: newlyActiveTabIds.length,
      resolvedCount: activeHandles?.length ?? 0,
    })
    if (newlyActiveTabIds.length > 0 && (!activeHandles || activeHandles.length !== 1)) {
      recordBenchmarkDuration('nativeTabMutationAck.create.rejected', startedAtMs, {
        createdCount: createdTabIds.length,
        reason: 'missing-active-handle',
        resolvedCount: activeHandles?.length ?? 0,
      })
      return false
    }

    clearAutoLastTabReplacement('tab-created')
    activeCreateSyncQuietUntilMsRef.current = Math.max(
      activeCreateSyncQuietUntilMsRef.current,
      window.performance.now() + ACTIVE_CREATE_SYNC_QUIET_MS,
    )
    const managerProjectionStartedAtMs = window.performance.now()
    manager.batch(() => {
      ;(activeHandles ?? []).forEach((handle) => {
        if (manager.has(handle)) return
        manager.adopt(handle, {
          index: Math.max(0, orderedTabIds.indexOf(handle.id)),
          initialObservedState: {
            ...initialObservedState,
            highlighted: handle.id === activeTabId,
            materialized: true,
            discarded: false,
          },
          notifySnapshot: false,
          seedFromNative: false,
        })
      })
    })
    manager.syncLocalOrderFromSnapshotIds(orderedTabIds, activeHandles ?? [], {
      resolveMissing: false,
    })
    recordBenchmarkDuration('nativeTabMutationAck.create.managerProjection', managerProjectionStartedAtMs, {
      materializedCreatedCount: activeHandles?.length ?? 0,
      orderedCount: orderedTabIds.length,
    })
    const warmPromotion = activeTabId !== null
      ? warmNewtabKeeperRef.current?.claimPromotedSurface(activeTabId) ?? null
      : null
    warmPromotion?.commit()

    const activeHandleById = new Map((activeHandles ?? []).map((handle) => [handle.id, handle]))
    const projectTabsStartedAtMs = window.performance.now()
    const createdTabs = [...newTabIds]
      .sort((left, right) => orderedTabIds.indexOf(left) - orderedTabIds.indexOf(right))
      .map((tabId) => {
        const handle = activeHandleById.get(tabId)
        const observedState = {
          ...initialObservedState,
          id: tabId,
          highlighted: tabId === activeTabId,
          materialized: Boolean(handle),
          discarded: !handle,
        }
        return {
          tab: handle
            ? tabFromWebContents(
                handle,
                activeTabId,
                manager.observedState(handle) ?? observedState,
                false,
                tabDisplayMetadataRef.current[tabId],
                { allowNativeFallback: false },
              )
            : tabFromNativeSnapshotState(
                observedState,
                activeTabId,
                false,
                tabDisplayMetadataRef.current[tabId],
              ),
          index: Math.max(0, orderedTabIds.indexOf(tabId)),
        }
      })
    recordBenchmarkDuration('nativeTabMutationAck.create.projectTabs', projectTabsStartedAtMs, {
      createdCount: createdTabs.length,
    })
    const seedNativeStateStartedAtMs = window.performance.now()
    nativeSnapshotKnownRef.current = true
    nativeSnapshotIdsRef.current = [...orderedTabIds]
    const nextNativeStates = new Map(nativeSnapshotObservedStatesByIdRef.current)
    for (const { tab } of createdTabs) {
      nextNativeStates.set(tab.tabId, {
        ...initialObservedState,
        id: tab.tabId,
        highlighted: tab.tabId === activeTabId,
        materialized: tab.materialized,
        discarded: tab.discarded,
      })
    }
    nativeSnapshotObservedStatesByIdRef.current = nextNativeStates
    recordBenchmarkDuration('nativeTabMutationAck.create.seedNativeState', seedNativeStateStartedAtMs, {
      createdCount: createdTabs.length,
      stateCount: nextNativeStates.size,
    })

    const layoutStartedAtMs = window.performance.now()
    const nextLayout = tabSlotsFromTabIds(orderedTabIds, activeTabId, tabSlotsRef.current)
    recordBenchmarkDuration('nativeTabMutationAck.create.layout', layoutStartedAtMs, {
      orderedCount: orderedTabIds.length,
    })
    tabSlotsRef.current = nextLayout
    activeTabIdRef.current = activeTabId
    const activeRegistryStartedAtMs = window.performance.now()
    activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
      deferNotificationUntilBound: true,
    })
    recordBenchmarkDuration('nativeTabMutationAck.create.activeRegistry', activeRegistryStartedAtMs, {
      activeCellId: nextLayout.focusedCellId,
    })
    for (const id of newTabIds) pendingNativeCreateAckTabIdsRef.current.add(id)

    const commitCreatedTabs = () => {
      setActiveTabId(activeTabId)
      setTabSlots(nextLayout)
      setBrowser((prev) => browserStateWithProjectedTabs(
        prev,
        projectCreatedTabs(prev.tabs, createdTabs, activeTabId),
        activeTabId,
      ))
    }
    const activeCreated = activeTabId !== null && newTabIds.includes(activeTabId)
    const projectionOwnedByWarmAdopt =
      activeCreated &&
      beforeHandles.some((handle) => handle.id === activeTabId) &&
      (ack.cause.label === 'runtime.adopt-warm-newtab' ||
        ack.cause.label === 'tab-manager.adopt-warm-newtab')
    const commitDispatchStartedAtMs = window.performance.now()
    let commitMode: 'warm-owned' | 'active-enqueued' | 'background-enqueued'
    if (projectionOwnedByWarmAdopt) {
      // adoptWarmNewtabSurfaceNow already owns the visible-tab transition.
      // Replaying it from the associated ack would either duplicate the work
      // or pull that pending transition into this Mojo delivery task.
      commitMode = 'warm-owned'
    } else if (activeCreated) {
      // Native selection/presentation is already committed. Pulling the
      // entire React root through flushSync inside the associated Mojo ACK
      // turns a ~1 ms delta fold into a 400-500 ms IPC delivery at 30+ tabs.
      // Enqueue the accepted projection once and let React commit it after the
      // ACK unwinds.
      const enqueueStartedAtMs = window.performance.now()
      commitCreatedTabs()
      recordBenchmarkDuration('nativeTabMutationAck.create.activeCommitEnqueued', enqueueStartedAtMs, {
        createdCount: createdTabs.length,
      })
      commitMode = 'active-enqueued'
    } else {
      // An accepted native mutation is user-blocking state, even when every
      // created tab is backgrounded. A timer + transition lets unrelated
      // renderer work starve strip cardinality for hundreds of milliseconds.
      // Enqueue the single delta publication now; React still batches it and
      // the virtualized sidebar bounds the following commit.
      const enqueueStartedAtMs = window.performance.now()
      commitCreatedTabs()
      recordBenchmarkDuration('nativeTabMutationAck.create.commitEnqueued', enqueueStartedAtMs, {
        createdCount: createdTabs.length,
      })
      commitMode = 'background-enqueued'
    }
    recordBenchmarkDuration('nativeTabMutationAck.create.commitDispatch', commitDispatchStartedAtMs, {
      activeCreated,
      commitMode,
      createdCount: createdTabs.length,
    })
    if (activeCreated && !projectionOwnedByWarmAdopt) {
      nativeDeferredNewtabFocusTabIdRef.current = activeTabId
      scheduleBlankTabAddressBarFocus(activeTabId, { traceId: 'native-tab-create-ack' })
    }
    recordBenchmarkDuration('nativeTabMutationAck.create.total', startedAtMs, {
      activeTabId,
      causeLabel: ack.cause.label,
      createdCount: newTabIds.length,
      materializedCreatedCount: activeHandles?.length ?? 0,
      orderedCount: orderedTabIds.length,
      tabCountBefore: acceptedBeforeIds.length,
    })
    return true
  }, [
    activeContentViewRegistry,
    clearAutoLastTabReplacement,
    enabled,
    initialUrl,
    manager,
    newtabPresentationSeed,
    scheduleBlankTabAddressBarFocus,
    setTabSlots,
    webContentsReady,
  ])

  React.useEffect(() => {
    return getWebContentsNamespace().onCurrentWindowTabMutationAck((ack) => {
      adoptNativeTabMutationAck(ack)
    })
  }, [adoptNativeTabMutationAck])

  const adoptNativeNewTabShortcutAppend = React.useCallback((
    webContentsIds: readonly number[],
    details?: BrowserShellElectronWebContentsCurrentWindowChangedDetails,
  ): boolean => {
    if (!enabled || !webContentsReady || !isSolNativeNewTabShortcutCause(details?.cause)) {
      return false
    }

    const startedAtMs = window.performance.now()
    const nativeIds = webContentsIds.filter((id): id is number => Number.isInteger(id) && id > 0)
    const beforeHandles = manager.list()
    const beforeIds = browserDebugRef.current.tabs.map((tab) => tab.tabId)
    const acknowledgedIds = nativeIds.filter((id) => pendingNativeCreateAckTabIdsRef.current.has(id))
    const projectedIds = nativeSnapshotKnownRef.current && nativeSnapshotIdsRef.current.length > 0
      ? nativeSnapshotIdsRef.current
      : beforeIds
    const orderMatchesAcceptedProjection =
      nativeIds.length === projectedIds.length &&
      nativeIds.every((id, index) => projectedIds[index] === id)
    if (acknowledgedIds.length > 0) {
      nativeSnapshotKnownRef.current = true
      nativeSnapshotIdsRef.current = [...nativeIds]
      nativeSnapshotRevisionRef.current = Math.max(
        nativeSnapshotRevisionRef.current,
        details?.revision ?? 0,
      )
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        details?.revision ?? 0,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        details?.layoutRevision ?? 0,
      )
      recordBenchmarkDuration('nativeWindowChanged.createAckConverged', startedAtMs, {
        acknowledgedCount: acknowledgedIds.length,
        nativeCount: nativeIds.length,
        orderMatchesAck: orderMatchesAcceptedProjection,
        projectedCount: projectedIds.length,
        revision: details?.revision ?? null,
      })
      return true
    }
    if (
      orderMatchesAcceptedProjection &&
      nativeIds.length === beforeIds.length &&
      nativeIds.every((id, index) => beforeIds[index] === id)
    ) {
      nativeSnapshotRevisionRef.current = Math.max(
        nativeSnapshotRevisionRef.current,
        details?.revision ?? 0,
      )
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        details?.revision ?? 0,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        details?.layoutRevision ?? 0,
      )
      recordBenchmarkDuration('nativeWindowChanged.createProjectionAlreadyAccepted', startedAtMs, {
        nativeCount: nativeIds.length,
        revision: details?.revision ?? null,
      })
      return true
    }
    const baselineIdsForCreate = nativeSnapshotKnownRef.current && nativeSnapshotIdsRef.current.length > 0
      ? nativeSnapshotIdsRef.current.filter((id) => nativeIds.includes(id))
      : beforeIds
    if (
      nativeIds.length <= baselineIdsForCreate.length ||
      !orderedNumberListContainsSubsequence(nativeIds, baselineIdsForCreate)
    ) {
      recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.skipped', startedAtMs, {
        baselineCount: baselineIdsForCreate.length,
        beforeCount: beforeIds.length,
        causeLabel: details?.cause.label ?? null,
        nativeCount: nativeIds.length,
        reason: 'not-create-insertion',
      })
      return false
    }

    const eventStatesById = new Map<number, WebContentsObservedState>()
    if (Array.isArray(details?.states)) {
      for (const state of details.states) {
        if (!state || !Number.isInteger(state.id) || state.id <= 0) continue
        eventStatesById.set(state.id, state as WebContentsObservedState)
      }
    }

    const baselineIdSet = new Set(baselineIdsForCreate)
    const createdNativeIds = nativeIds.filter((id) => !baselineIdSet.has(id))
    const nextActiveId =
      activeWebContentsIdFromCause(details?.cause, nativeIds) ??
      [...createdNativeIds].reverse().find((id) => eventStatesById.get(id)?.highlighted === true) ??
      createdNativeIds[createdNativeIds.length - 1] ??
      [...nativeIds].reverse().find((id) => eventStatesById.get(id)?.highlighted === true) ??
      nativeIds[nativeIds.length - 1] ??
      null

    // Native IDs/states define strip membership. Handles are capability
    // objects and must stay sparse: resolving/adopting every ID here installs
    // per-tab observers and can materialize an otherwise lazy background
    // holder. Only interaction-visible tabs need a live handle now.
    const visibleCapabilityIds = nativeIds.filter((id) => {
      const state = eventStatesById.get(id)
      return id === nextActiveId ||
        state?.highlighted === true ||
        state?.boundToViewport === true ||
        state?.viewportVisible === true
    })
    const resolveHandlesStartedAtMs = window.performance.now()
    const visibleHandles = visibleCapabilityIds.length > 0
      ? getCurrentWindowWebContentsHandlesById(
          visibleCapabilityIds,
          beforeHandles,
          eventStatesById,
          { rebindEventClient: false },
        )
      : []
    recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.resolveVisibleHandles', resolveHandlesStartedAtMs, {
      beforeCount: beforeIds.length,
      eventStateCount: eventStatesById.size,
      nativeCount: nativeIds.length,
      visibleCapabilityCount: visibleCapabilityIds.length,
    })
    if (!visibleHandles) {
      recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.skipped', startedAtMs, {
        beforeCount: beforeIds.length,
        causeLabel: details?.cause.label ?? null,
        handleCount: 0,
        nativeCount: nativeIds.length,
        reason: 'missing-visible-handles',
      })
      return false
    }

    const availableHandleById = new Map(
      [...beforeHandles, ...visibleHandles].map((handle) => [handle.id, handle]),
    )
    const availableNativeHandlesInOrder = nativeIds
      .map((id) => availableHandleById.get(id))
      .filter((handle): handle is WebContentsHandle => Boolean(handle))
    let changed = false
    let orderChanged = false
    const managerBatchStartedAtMs = window.performance.now()
    manager.batch(() => {
      for (const handle of visibleHandles) {
        if (!manager.has(handle)) {
          const eventState = eventStatesById.get(handle.id)
          manager.adopt(handle, eventState
            ? {
                initialObservedState: eventState,
                seedFromNative: false,
              }
            : undefined)
          changed = true
        }
      }

      const currentOrder = manager.list()
      orderChanged =
        availableNativeHandlesInOrder.length > 0 &&
        (
          availableNativeHandlesInOrder.length !== currentOrder.length ||
          availableNativeHandlesInOrder.some((handle, index) => handle !== currentOrder[index])
      )
      if (orderChanged) {
        changed = manager.syncLocalOrderFromSnapshotIds(nativeIds, visibleHandles, {
          resolveMissing: false,
        }) || changed
      }
    })
    const managerBatchMs = window.performance.now() - managerBatchStartedAtMs
    recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.managerBatch', managerBatchStartedAtMs, {
      adoptedCount: visibleHandles.filter((handle) => !beforeIds.includes(handle.id)).length,
      eventStateCount: eventStatesById.size,
      nativeCount: nativeIds.length,
      orderChanged,
      visibleCapabilityCount: visibleCapabilityIds.length,
    })
    const layoutStartedAtMs = window.performance.now()
    const nextLayout = tabSlotsFromTabIds(nativeIds, nextActiveId, tabSlotsRef.current)
    recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.layout', layoutStartedAtMs, {
      nativeCount: nativeIds.length,
      nextActiveId,
    })
    if (nextActiveId !== null && activeTabIdRef.current !== nextActiveId) {
      activeTabIdRef.current = nextActiveId
      changed = true
    }

    nativeSnapshotKnownRef.current = true
    nativeSnapshotIdsRef.current = [...nativeIds]
    nativeSnapshotRevisionRef.current = Math.max(
      nativeSnapshotRevisionRef.current,
      details?.revision ?? 0,
    )
    const nativeIdSet = new Set(nativeIds)
    nativeSnapshotObservedStatesByIdRef.current = eventStatesById.size > 0
      ? new Map([...eventStatesById].filter(([tabId]) => nativeIdSet.has(tabId)))
      : new Map(
          [...nativeSnapshotObservedStatesByIdRef.current].filter(([tabId]) => nativeIdSet.has(tabId)),
        )

    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      details?.revision ?? 0,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      details?.layoutRevision ?? 0,
    )

    const isBulkShortcutAppend = createdNativeIds.length > 1
    const immediateIdSet = isBulkShortcutAppend
      ? new Set([
          ...beforeIds,
          ...(nextActiveId !== null ? [nextActiveId] : []),
        ])
      : null
    const immediateTabIds = immediateIdSet
      ? nativeIds.filter((id) => immediateIdSet.has(id))
      : nativeIds
    const immediateLayout =
      isBulkShortcutAppend && nextActiveId !== null
        ? tabSlotsFromTabIds(immediateTabIds, nextActiveId, tabSlotsRef.current)
        : nextLayout
    const immediateActiveHandle =
      nextActiveId !== null ? availableHandleById.get(nextActiveId) ?? null : null
    const immediateActiveTab =
      immediateActiveHandle && nextActiveId !== null
        ? tabFromWebContents(
            immediateActiveHandle,
            nextActiveId,
            eventStatesById.get(nextActiveId) ?? manager.observedState(immediateActiveHandle),
            pinnedTabIdSetRef.current.has(nextActiveId),
            tabDisplayMetadataRef.current[nextActiveId],
            { allowNativeFallback: false },
          )
        : null

    tabSlotsRef.current = immediateLayout
    activeContentViewRegistry.setActiveCellId(immediateLayout.focusedCellId)
    const flushStartedAtMs = window.performance.now()
    const commitTabState = () => {
      if (nextActiveId !== null) {
        setActiveTabId(nextActiveId)
      }
      setTabSlots(immediateLayout)
      if (isBulkShortcutAppend && immediateActiveTab) {
        setBrowser((prev) => {
          const activeTab = immediateActiveTab
          const next = {
            ...prev,
            ready: true,
            loading: Boolean(activeTab.loading),
            loadProgress: activeTab.loadProgress,
            canGoBack: Boolean(activeTab.canGoBack),
            canGoForward: Boolean(activeTab.canGoForward),
            devToolsOpened: Boolean(activeTab.devToolsOpened),
            currentUrl: activeTab.url || prev.currentUrl,
            title: activeTab.title || prev.title,
          }
          return browserStatesEqual(prev, next) ? prev : next
        })
      }
    }
    flushSync(commitTabState)
    recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.flushSync', flushStartedAtMs, {
      commitMode: isBulkShortcutAppend ? 'active-shell-sync' : 'sync',
      createdCount: createdNativeIds.length,
      immediateTabCount: immediateTabIds.length,
      nativeCount: nativeIds.length,
      nextActiveId,
    })
    if (nextActiveId !== null) {
      nativeDeferredNewtabFocusTabIdRef.current = nextActiveId
      scheduleBlankTabAddressBarFocus(nextActiveId, {
        immediate: true,
        traceId: 'native-new-tab-shortcut',
      })
    }
    if (isBulkShortcutAppend) {
      scheduleDeferredSyncTabs(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
        reason: 'native-new-tab-shortcut-append-full-sync',
        syncNativeHighlight: false,
      })
      recordBenchmarkEvent('nativeWindowChanged.fastNewTabAppend.fullSyncDeferred', {
        delayMs: BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS,
        immediateTabCount: immediateTabIds.length,
        nativeCount: nativeIds.length,
        nextActiveId,
      })
    } else {
      const syncTabsStartedAtMs = window.performance.now()
      syncTabs({}, nextActiveId, {
        reason: 'native-new-tab-shortcut-append',
        syncNativeHighlight: false,
      })
      recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.syncTabs', syncTabsStartedAtMs, {
        nativeCount: nativeIds.length,
        nextActiveId,
      })
    }

    recordBenchmarkDuration('nativeWindowChanged.fastNewTabAppend.total', startedAtMs, {
      beforeCount: beforeIds.length,
      baselineCount: baselineIdsForCreate.length,
      changed,
      causeActiveWebContentsId: activeWebContentsIdFromCause(details?.cause, nativeIds),
      causeLabel: details?.cause.label ?? null,
      createdCount: createdNativeIds.length,
      eventStateCount: eventStatesById.size,
      handleCount: availableNativeHandlesInOrder.length,
      immediateTabCount: immediateTabIds.length,
      managerBatchMs,
      nativeCount: nativeIds.length,
      newCount: Math.max(0, nativeIds.length - beforeIds.length),
      orderChanged,
      revision: details?.revision ?? null,
      visibleCapabilityCount: visibleCapabilityIds.length,
    })
    return true
  }, [
    activeContentViewRegistry,
    enabled,
    manager,
    scheduleBlankTabAddressBarFocus,
    scheduleDeferredSyncTabs,
    setTabSlots,
    syncTabs,
    webContentsReady,
  ])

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
    const pendingCreateAckIds = pendingNativeCreateAckTabIdsRef.current
    const acceptedPendingCreateIds = nativeSnapshotIdsRef.current.filter((tabId) =>
      pendingCreateAckIds.has(tabId),
    )
    const mirroredNativeIds = window.webContents?.tabStripStore?.getSnapshot().ids
      ?? nativeSnapshotIdsRef.current
    const mirroredNativeIdSet = new Set(mirroredNativeIds)
    if (acceptedPendingCreateIds.some((tabId) => !mirroredNativeIdSet.has(tabId))) {
      recordBenchmarkEvent('tabDisplayMetadata.nativeCreateAckMirrorBehindSkipped', {
        acceptedPendingCount: acceptedPendingCreateIds.length,
        mirroredCount: mirroredNativeIds.length,
        pendingCount: pendingCreateAckIds.size,
      })
      return
    }
    syncTabsRef.current({}, undefined, { reason: 'tab-display-metadata-version' })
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

  const reorderTab = React.useCallback(
    (tabId: number, newIndex: number) => {
      const wc = manager.list().find((candidate) => candidate.id === tabId)
      if (!wc) return
      const result = applyNativeTabTransaction({
        label: 'runtime.reorder-tab',
        operations: [{
          type: 'moveTabs',
          tabs: [wc],
          placement: Math.max(0, Math.floor(newIndex)),
        }],
      })
      noteAcceptedNativeTabTransaction(result)
      manager.syncLocalOrderFromSnapshotIds(result.snapshot.ids, [wc])
      const committedOrder = manager.list().map((handle) => handle.id)
      setTabSlots((prev) => orderTabSlotsByTabIds(prev, committedOrder))
      setTabGroups((prev) => pruneTabGroups(prev, committedOrder))
      syncTabs({}, undefined, { nativeSnapshot: result.snapshot })
    },
    [manager, noteAcceptedNativeTabTransaction, setTabSlots, syncTabs],
  )

  const reorderTabBlock = React.useCallback(
    (tabIds: readonly number[], newIndex: number) => {
      const uniqueTabIds = Array.from(new Set(tabIds))
      if (uniqueTabIds.length === 0) return
      const handles = manager.list()
      const liveTabIds = handles.map((handle) => handle.id)
      const blockTabIds = liveTabIds.filter((tabId) => uniqueTabIds.includes(tabId))
      if (blockTabIds.length === 0) return

      const movingHandles = handles.filter((handle) => blockTabIds.includes(handle.id))
      const result = applyNativeTabTransaction({
        label: 'runtime.reorder-tab-block',
        operations: [{
          type: 'moveTabs',
          tabs: movingHandles,
          placement: Math.max(0, Math.min(liveTabIds.length - blockTabIds.length, Math.floor(newIndex))),
        }],
      })
      noteAcceptedNativeTabTransaction(result)
      manager.syncLocalOrderFromSnapshotIds(result.snapshot.ids, movingHandles)
      const committedOrder = manager.list().map((handle) => handle.id)

      setTabSlots((prev) => orderTabSlotsByTabIds(prev, committedOrder))
      setTabGroups((prev) => pruneTabGroups(prev, committedOrder))
      syncTabs({}, undefined, { nativeSnapshot: result.snapshot })
    },
    [manager, noteAcceptedNativeTabTransaction, setTabSlots, syncTabs],
  )

  /**
   * Reorder the whole entry (split-slot block) containing `tabId` to
   * `targetEntryIndex`, an index in the entry list *without* the dragged
   * entry (remove-then-insert basis — the same basis the sidebar overlay
   * publishes). Converts the entry index to a live tab-strip index and
   * moves the block, so split rows travel intact and index bases cannot
   * skew when split rows collapse multiple tabs into one visual row.
   */
  const reorderTabEntryBlock = React.useCallback(
    (tabId: number, targetEntryIndex: number) => {
      const slotsState = tabSlotsRef.current
      const slot = findSlotContainingTab(slotsState, tabId)
      if (!slot) {
        reorderTab(tabId, targetEntryIndex)
        return
      }
      const blockTabIds = visibleTabIds(slot.root)
      const blockTabIdSet = new Set(blockTabIds)
      const remainingSlots = slotsState.slots.filter((candidate) => candidate.id !== slot.id)
      const clampedEntryIndex = Math.max(
        0,
        Math.min(remainingSlots.length, Math.floor(targetEntryIndex)),
      )
      const liveTabIdsWithoutBlock = manager.list()
        .map((handle) => handle.id)
        .filter((candidate) => !blockTabIdSet.has(candidate))
      const liveTabIdSet = new Set(liveTabIdsWithoutBlock)
      const anchorTabId = remainingSlots
        .slice(clampedEntryIndex)
        .flatMap((candidate) => visibleTabIds(candidate.root))
        .find((candidate) => liveTabIdSet.has(candidate))
      const newIndex = anchorTabId === undefined
        ? liveTabIdsWithoutBlock.length
        : liveTabIdsWithoutBlock.indexOf(anchorTabId)
      reorderTabBlock(blockTabIds, newIndex)
    },
    [manager, reorderTab, reorderTabBlock],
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
              const nativeGroupModel = {
                ...group,
                emptyGroupOrderIndex: nextOrderIndex,
                nativeGroupId,
              }
              delete nativeGroupModel.pinned
              applyNativeTabTransaction({
                label: 'runtime.reorder-empty-project-group',
                operations: [
                  { type: 'moveTabGroup', groupId: nativeGroupId, index: newIndex },
                  {
                    type: 'updateTabGroup',
                    groupId: nativeGroupId,
                    properties: nativeTabGroupTitleProperties(nativeGroupModel),
                  },
                ],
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
              applyNativeTabTransaction({
                label: 'runtime.reorder-empty-pinned-project-group',
                operations: [
                  { type: 'moveTabGroup', groupId: nativeGroupId, index: newIndex },
                  {
                    type: 'updateTabGroup',
                    groupId: nativeGroupId,
                    properties: nativeTabGroupTitleProperties({ ...targetGroupModel, nativeGroupId }),
                  },
                ],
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
            const fallbackOrderIndex = Math.max(0, Math.floor(options.normalGroupOrderIndex ?? newIndex))
            const nativeGroupModel = {
              ...group,
              emptyGroupOrderIndex: fallbackOrderIndex,
              nativeGroupId,
            }
            delete nativeGroupModel.pinned
            const result = applyNativeTabTransaction({
              label: 'runtime.reorder-empty-native-group',
              operations: [
                { type: 'moveTabGroup', groupId: nativeGroupId, index: newIndex },
                {
                  type: 'updateTabGroup',
                  groupId: nativeGroupId,
                  properties: nativeTabGroupTitleProperties(nativeGroupModel),
                },
              ],
            })
            const nextOrderIndex = nativeGroupIndexFromTransaction(result, nativeGroupId, fallbackOrderIndex)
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
      let nativeGroupId = resolveNativeTabGroupId(group)
      let nextNativeOrderIndex: number | undefined
      let committedNativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot | null = null
      if (nativeGroupId === null || nativeGroupId <= 0) {
        const createResult = createNativeTabGroupTransactionForExistingGroup(group, groupTabIds)
        if (createResult) {
          nativeGroupId = createResult.nativeGroupId
          noteAcceptedNativeTabTransaction(createResult.result)
          manager.syncLocalOrderFromSnapshotIds(createResult.result.snapshot.ids)
        }
      }
      if (nativeGroupId === null || nativeGroupId <= 0) {
        console.warn('[browser-shell] cannot reorder tab group without a native tab group', { groupId })
        return
      }
      try {
        const result = applyNativeTabTransaction({
          label: 'runtime.reorder-tab-group.move',
          operations: [{ type: 'moveTabGroup', groupId: nativeGroupId, index: newIndex }],
        })
        noteAcceptedNativeTabTransaction(result)
        committedNativeSnapshot = result.snapshot
        manager.syncLocalOrderFromSnapshotIds(result.snapshot.ids)
        nextNativeOrderIndex = nativeGroupIndexFromTransaction(result, nativeGroupId, newIndex)
      } catch (error) {
        console.warn('[browser-shell] failed to move native tab group', error)
        return
      }
      const committedOrder = manager.list().map((handle) => handle.id)
      logSidebarDragDebugAlways('runtime:reorder-tab-group:manager-updated', {
        committedOrder,
        groupId,
        liveTabIds,
        managerOrderAfter: manager.list().map((handle) => handle.id),
        nativeGroupId,
        newIndex,
        nextOrder,
      })
      if (nativeGroupId !== null) {
        try {
          const metadataResult = applyNativeTabTransaction({
            label: 'runtime.reorder-tab-group.metadata',
            operations: [{
              type: 'updateTabGroup',
              groupId: nativeGroupId,
              properties: nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(
                {
                  ...targetGroupModel,
                  nativeGroupId,
                  ...(typeof nextNativeOrderIndex === 'number' ? { nativeOrderIndex: nextNativeOrderIndex } : {}),
                },
                groupTabIds,
              )),
            }],
          })
          noteAcceptedNativeTabTransaction(metadataResult)
        } catch (error) {
          console.warn('[browser-shell] failed to clear filled native tab group metadata', error)
        }
      }
      const nextSlotsState = orderTabSlotsByTabIds(tabSlotsRef.current, committedOrder)
      tabSlotsRef.current = nextSlotsState
      setTabSlots(nextSlotsState)
      setTabGroups((prev) => {
        const prunedGroups = pruneTabGroups(prev, committedOrder)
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
      syncTabs(
        {},
        undefined,
        committedNativeSnapshot ? { nativeSnapshot: committedNativeSnapshot } : {},
      )
    },
    [
      manager,
      noteAcceptedNativeTabTransaction,
      setTabSlots,
      syncTabs,
      tabGroups,
    ],
  )

  const moveTabToSidebarSlot = React.useCallback(
    async (
      tabIds: readonly number[],
      newIndex: number,
      targetGroup: TabGroupMembershipTarget,
      options: MoveTabToSidebarSlotOptions = {},
    ) => {
      const uniqueTabIds = Array.from(new Set(tabIds))
      const primaryTabId = uniqueTabIds[0]
      if (primaryTabId === undefined) return null
      const operationId = options.operationId ?? nextSidebarTabTransactionOperationId(primaryTabId)
      const expectedRevision = nativeSnapshotRevisionRef.current > 0
        ? nativeSnapshotRevisionRef.current
        : undefined

      const handles = manager.list()
      const liveTabIds = handles.map((handle) => handle.id)
      const blockTabIds = liveTabIds.filter((tabId) => uniqueTabIds.includes(tabId))
      if (blockTabIds.length === 0) return null
      const transactionSnapshotGate = sidebarNativeTransactionSnapshotGateRef.current
      transactionSnapshotGate.begin(operationId)
      const releaseFailedTransactionSnapshot = () => {
        const quarantinedSnapshot = transactionSnapshotGate.fail(operationId)
        if (!quarantinedSnapshot) return
        recordBenchmarkEvent('nativeWindowSnapshot.transactionReplyFailedAfterEvent', {
          operationId,
          revision: quarantinedSnapshot.revision,
        })
        logSidebarDragDebugAlways('native-window-snapshot:released-after-transaction-failure', {
          ids: quarantinedSnapshot.ids,
          operationId,
          revision: quarantinedSnapshot.revision,
        })
        foldCommittedNativeSnapshotRef.current(quarantinedSnapshot)
      }

      const targetGroupRecord = targetGroup
        ? tabGroups.find((group) => group.id === targetGroup.groupId) ?? null
        : null
      // Re-resolve the drop position against the *live* order at commit time.
      // Render-time absolute indexes go stale when native mutates the strip
      // mid-drag; the anchor tab captured at release survives those shifts.
      const blockTabIdSet = new Set(blockTabIds)
      const liveTabIdsWithoutBlock = liveTabIds.filter((tabId) => !blockTabIdSet.has(tabId))
      const anchorTabId = options.anchorTabId
      let resolvedIndex = newIndex
      if (typeof anchorTabId === 'number') {
        const anchorIndex = liveTabIdsWithoutBlock.indexOf(anchorTabId)
        if (anchorIndex >= 0) {
          resolvedIndex = options.anchorPosition === 'after' ? anchorIndex + 1 : anchorIndex
        }
      }
      let nextOrder = targetGroupRecord
        ? orderTabIdsForGroupTabIndex(
            liveTabIds,
            blockTabIds,
            targetGroupRecord.tabIds,
            targetGroup?.tabIndex,
          )
        : moveTabIdBlockInOrder(liveTabIds, blockTabIds, resolvedIndex)

      logSidebarDragDebug('runtime:move-tab-to-sidebar-slot', {
        anchorTabId: anchorTabId ?? null,
        blockTabIds,
        liveTabIds,
        newIndex,
        nextOrder,
        resolvedIndex,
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

      let nativeJoinMemberTabIds: number[] | null = null
      let committedNativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot | null = null
      let committedTransactionResult: BrowserShellElectronWebContentsTabTransactionResult | null = null
      let committedTargetNativeGroupId: number | null = null
      let createdEmptyTargetGroupResult: BrowserShellElectronWebContentsTabTransactionResult | null = null
      let transactionExpectedRevision = expectedRevision
      try {
        let nativeGroupId = resolveNativeTabGroupId(targetGroupRecord ?? targetGroup?.groupId ?? null)
        if (targetGroup && (nativeGroupId === null || nativeGroupId <= 0) && targetGroupRecord) {
          const seedTabIds = targetGroupRecord.tabIds.length > 0 ? targetGroupRecord.tabIds : blockTabIds
          const createResult = await createNativeTabGroupTransactionForExistingGroupAsync(
            targetGroupRecord,
            seedTabIds,
            operationId,
            expectedRevision,
          )
          if (createResult) {
            nativeGroupId = createResult.nativeGroupId
            transactionExpectedRevision = createResult.result.acceptedRevision
            if (targetGroupRecord.tabIds.length === 0) {
              createdEmptyTargetGroupResult = createResult.result
            }
          }
        }
        if (targetGroup && nativeGroupId !== null && nativeGroupId > 0) {
          // Creating the live group with the dropped block already commits the
          // first-tab drop. Issuing a second JOIN for that complete one-block
          // membership leaves Chromium with no non-moving destination child.
          // Existing live groups still use one atomic JOIN placement.
          const result = createdEmptyTargetGroupResult ?? await applyNativeTabTransactionAsync({
            ...(transactionExpectedRevision !== undefined
              ? { expectedRevision: transactionExpectedRevision }
              : {}),
            label: 'runtime.sidebar-slot.join-group',
            operationId,
            operations: [{
              type: 'moveTabs',
              tabs: uniqueTabIds,
              placement: {
                group: {
                  id: nativeGroupId,
                  ...(typeof targetGroup.tabIndex === 'number' ? { index: targetGroup.tabIndex } : {}),
                },
              },
            }],
          })
          committedTransactionResult = result
          committedNativeSnapshot = result.snapshot
          committedTargetNativeGroupId = nativeGroupId
          nextOrder = [...result.snapshot.ids]
          // Read-your-writes for the group model: the fence above marks the
          // JOIN's own echo stale, so no reconcile re-derives membership from
          // native afterwards (the legacy two-op path healed through its
          // unfenced groupTabs echo). Fold the transaction result snapshot's
          // membership for the target group in directly so the joined tabs
          // render inside the group immediately.
          const nativeMemberTabIds = new Set(
            tabIdsForNativeGroupFromSnapshot(result.snapshot, nativeGroupId, uniqueTabIds),
          )
          for (const tabId of uniqueTabIds) nativeMemberTabIds.add(tabId)
          const orderedMemberTabIds = nextOrder.filter((tabId) => nativeMemberTabIds.has(tabId))
          nativeJoinMemberTabIds = orderedMemberTabIds.length > 0 ? orderedMemberTabIds : null
        } else if (!targetGroup) {
          const shouldUngroupBlock = blockTabIds.some((tabId) => {
            const handle = handles.find((candidate) => candidate.id === tabId)
            return typeof handle?.groupId === 'number' && handle.groupId > 0
          })
          const operations: BrowserShellElectronWebContentsTabTransactionOperation[] = [
            ...(shouldUngroupBlock
              ? [{ type: 'ungroupTabs' as const, tabs: uniqueTabIds }]
              : []),
            {
              type: 'moveTabs',
              tabs: uniqueTabIds,
              placement: resolvedIndex,
            },
          ]
          const result = await applyNativeTabTransactionAsync({
            ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            label: 'runtime.sidebar-slot.ungroup-tabs',
            operationId,
            operations,
          })
          committedTransactionResult = result
          committedNativeSnapshot = result.snapshot
          nextOrder = [...result.snapshot.ids]
        } else {
          console.warn('[browser-shell] cannot move tab into group without a native tab group', {
            groupId: targetGroup.groupId,
            tabIds: uniqueTabIds,
          })
          releaseFailedTransactionSnapshot()
          return null
        }
      } catch (error) {
        console.warn('[browser-shell] failed to sync native sidebar tab grouping', error)
        releaseFailedTransactionSnapshot()
        return null
      }

      if (!committedNativeSnapshot || !committedTransactionResult) {
        releaseFailedTransactionSnapshot()
        return null
      }

      // The native Promise is only the Chromium commit fence. Complete the
      // renderer-side handoff before resolving this semantic command so a
      // 100 Hz follow-up gesture cannot snapshot the pre-commit DOM order.
      flushSync(() => {
        options.onBeforeAuthoritativeSnapshotFold?.()
        noteAcceptedNativeTabTransaction(committedTransactionResult)
        manager.syncLocalOrderFromSnapshotIds(committedNativeSnapshot.ids)
        setTabSlots((prev) => orderTabSlotsByTabIds(prev, nextOrder))
        setTabGroups((prev) => {
          const optimistic = pruneTabGroups(moveTabGroupMembershipBlock(prev, uniqueTabIds, targetGroup), nextOrder)
          // Post-JOIN, the target group's membership comes from the committed
          // native snapshot (not just the optimistic insertion) so the rendered
          // group matches native immediately for single tabs and split blocks.
          let next = nativeJoinMemberTabIds && targetGroup
            ? optimistic.map((group) => group.id === targetGroup.groupId
                ? nativeTabGroupModelWithoutEmptyOrder(group, nativeJoinMemberTabIds)
                : group)
            : optimistic
          if (targetGroup && committedTargetNativeGroupId !== null) {
            next = next.map((group) => group.id === targetGroup.groupId
              ? { ...group, nativeGroupId: committedTargetNativeGroupId }
              : group)
          }
          return preserveEmptyProjectFolderOrderAfterRemovingTabs(
            prev,
            next,
            liveTabIds,
            uniqueTabIds,
          )
        })
        syncTabs(
          {},
          undefined,
          committedNativeSnapshot ? { nativeSnapshot: committedNativeSnapshot } : {},
        )
      })
      const quarantinedCompletion = transactionSnapshotGate.complete(
        operationId,
        committedNativeSnapshot,
      )
      recordBenchmarkEvent(
        quarantinedCompletion.status === 'equivalent'
          ? 'nativeWindowSnapshot.transactionEchoDeduped'
          : quarantinedCompletion.status === 'diverged'
            ? 'nativeWindowSnapshot.transactionEchoDiverged'
            : 'nativeWindowSnapshot.transactionReplyWonRace',
        {
          operationId,
          revision: committedNativeSnapshot.revision,
        },
      )
      logSidebarDragDebugAlways('native-transaction:authoritative-presentation-folded', {
        ids: committedNativeSnapshot.ids,
        operationId,
        quarantinedEventStatus: quarantinedCompletion.status,
        revision: committedNativeSnapshot.revision,
        visualRows: captureSidebarVisualDebugState(),
      })
      if (quarantinedCompletion.status === 'diverged') {
        console.error('[browser-shell] sidebar transaction event/reply snapshots diverged', {
          eventRevision: quarantinedCompletion.snapshot.revision,
          operationId,
          replyRevision: committedNativeSnapshot.revision,
        })
        if (quarantinedCompletion.snapshot.revision > committedNativeSnapshot.revision) {
          foldCommittedNativeSnapshotRef.current(quarantinedCompletion.snapshot)
        }
      }
      return {
        acceptedRevision: committedNativeSnapshot?.revision ?? 0,
      }
    },
    [manager, noteAcceptedNativeTabTransaction, setTabSlots, syncTabs, tabGroups],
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
          // Sparse native burst tabs intentionally have no renderer handle or
          // event client until first presentation. Preview warming must not
          // defeat that lifecycle policy by resolving every hidden tab after
          // a Cmd+T burst; doing so turns one lightweight native batch into an
          // O(tab count) renderer rebind queue on the shell thread.
          if (tab.materialized === false || tab.discarded) continue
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
    const insideActiveCreateQuietWindow =
      syncImmediately &&
      structuralSyncChange &&
      nowMs < activeCreateSyncQuietUntilMsRef.current &&
      managerSnapshotAddedActiveTabs(previousSnapshot, managerSnapshot, activeTabId)
    const insideSplitLayoutMutationQuietWindow =
      syncImmediately &&
      nowMs < splitLayoutMutationQuietUntilMsRef.current
    logTabSelectionDebug('managerSnapshot.effect', {
      insideActiveCreateQuietWindow,
      insideActiveSwitchQuietWindow,
      insideSplitLayoutMutationQuietWindow,
      nextIds: managerSnapshot.tabs.map((handle) => handle.id),
      previousIds: previousSnapshot?.tabs.map((handle) => handle.id) ?? null,
      structuralSyncChange,
      syncImmediately,
    })

    const skipSyncForBehindNativeCreateAckMirror = (trigger: 'effect' | 'animation-frame'): boolean => {
      const pendingCreateAckIds = pendingNativeCreateAckTabIdsRef.current
      const acceptedPendingCreateIds = nativeSnapshotIdsRef.current.filter((tabId) =>
        pendingCreateAckIds.has(tabId),
      )
      const mirroredNativeIds = window.webContents?.tabStripStore?.getSnapshot().ids
        ?? nativeSnapshotIdsRef.current
      const mirroredNativeIdSet = new Set(mirroredNativeIds)
      const nativeCreateAckMirrorBehind = acceptedPendingCreateIds.some((tabId) =>
        !mirroredNativeIdSet.has(tabId),
      )
      if (!nativeCreateAckMirrorBehind) return false
      if (backgroundManagerSnapshotSyncTimerRef.current !== null) {
        window.clearTimeout(backgroundManagerSnapshotSyncTimerRef.current)
        backgroundManagerSnapshotSyncTimerRef.current = null
      }
      recordBenchmarkEvent('managerSnapshot.nativeCreateAckMirrorBehindSkipped', {
        acceptedPendingCount: acceptedPendingCreateIds.length,
        mirroredCount: mirroredNativeIds.length,
        pendingCount: pendingCreateAckIds.size,
        trigger,
      })
      return true
    }
    if (skipSyncForBehindNativeCreateAckMirror('effect')) {
      return undefined
    }

    if (
      !syncImmediately ||
      insideActiveSwitchQuietWindow ||
      insideActiveCreateQuietWindow ||
      insideSplitLayoutMutationQuietWindow
    ) {
      const quietUntilMs = insideSplitLayoutMutationQuietWindow
        ? splitLayoutMutationQuietUntilMsRef.current
        : insideActiveCreateQuietWindow
          ? activeCreateSyncQuietUntilMsRef.current
        : activeSwitchSyncQuietUntilMsRef.current
      const delayMs = insideActiveSwitchQuietWindow || insideActiveCreateQuietWindow || insideSplitLayoutMutationQuietWindow
        ? Math.max(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, quietUntilMs - nowMs)
        : BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS
      const reason = insideSplitLayoutMutationQuietWindow
        ? 'split-layout-mutation-quiet-window'
        : insideActiveCreateQuietWindow
          ? 'active-create-quiet-window'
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
      if (skipSyncForBehindNativeCreateAckMirror('animation-frame')) return
      syncTabsRef.current()
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [activeTabId, logTabSelectionDebug, managerSnapshot, scheduleDeferredSyncTabs])

  React.useEffect(() => {
    const activeDeferredNewtab = managerSnapshot.tabs.find((handle) => {
      const typed = handle as BrowserWebContentsHandle
      const observed = managerSnapshot.observedStates.get(handle)
      const highlighted = observed?.highlighted ?? typed.highlighted
      if (highlighted !== true) return false
      // Guarded read: a stale stamp on a navigated tab must not steal focus
      // into the address bar as if the tab were still a blank newtab.
      const rawUrl = observed?.url ?? safeReadWebContentsString(handle, (t) => t.url)
      return readActiveDeferredNewtabMetadata(observed?.metadata ?? typed.metadata, rawUrl) !== null
    }) ?? null
    if (!activeDeferredNewtab) return
    if (nativeDeferredNewtabFocusTabIdRef.current === activeDeferredNewtab.id) return
    nativeDeferredNewtabFocusTabIdRef.current = activeDeferredNewtab.id
    recordBenchmarkEvent('addressBar.blankTabFocus.nativeDeferredSnapshot', {
      tabId: activeDeferredNewtab.id,
    })
    scheduleBlankTabAddressBarFocus(activeDeferredNewtab.id)
  }, [managerSnapshot, scheduleBlankTabAddressBarFocus])

  React.useEffect(() => {
    const pendingOptimisticCloseTabIds = pendingOptimisticCloseTabIdsRef.current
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
      if (activeTabNavigationHistoryRefreshTimerRef.current !== null) {
        window.clearTimeout(activeTabNavigationHistoryRefreshTimerRef.current)
        activeTabNavigationHistoryRefreshTimerRef.current = null
      }
      if (tabSessionSaveTimerRef.current !== null) {
        window.clearTimeout(tabSessionSaveTimerRef.current)
        tabSessionSaveTimerRef.current = null
      }
      const closeBurst = closeActiveBurstRef.current
      if (closeBurst?.flushTimerId !== null && closeBurst?.flushTimerId !== undefined) {
        window.clearTimeout(closeBurst.flushTimerId)
      }
      closeActiveBurstRef.current = null
      pendingOptimisticCloseTabIds.clear()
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
  }, [activeTabId, logTabSelectionDebug, manager, setTabSlots, syncTabs])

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
    const managedHandles = manager.list()
    const managedPrintPreviewIds = managedHandles
      .filter((handle) => isPrintPreviewUrl(handle.url))
      .map((handle) => handle.id)
    const nativePrintPreviewIds = [...nativeSnapshotObservedStatesByIdRef.current]
      .filter(([, state]) => isPrintPreviewUrl(state.url))
      .map(([tabId]) => tabId)
    const candidateIds = Array.from(new Set([
      ...managedPrintPreviewIds,
      ...nativePrintPreviewIds,
    ]))
    if (candidateIds.length === 0) return
    // The canonical current-window stream already tells us which ids are
    // print previews. Resolve only those candidates with the stream's state
    // seed; a full adopt scan here creates wrappers for every
    // new background tab and synchronously hydrates each one from a timer.
    const nativeHandles = getCurrentWindowWebContentsHandlesById(
      candidateIds,
      managedHandles,
      nativeSnapshotObservedStatesByIdRef.current,
    )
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
    if (lastTabReplacementOwnerRef.current !== null) return
    if (lastTabWindowCloseInFlightRef.current) return
    if (manager.size() > 0) return
    const nativeWindowHandles = getCurrentWindowWebContentsHandles()
    if (nativeWindowHandles && nativeWindowHandles.length > 0) {
      didAttemptRestoreRef.current = true
      const initialSnapshot = consumeInitialTabSessionSnapshot()
      const rawExplicitSnapshot = initialSnapshot ?? parsePersistedSnapshotValue(restoreSnapshot)
      const explicitSnapshot = rawExplicitSnapshot
        ? resolvePersistedSnapshotLoadUrls(rawExplicitSnapshot, newtabPresentationSeed)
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
        manager.syncLocalOrderFromSnapshotIds(
          nativeWindowHandles.map((handle) => handle.id),
          nativeWindowHandles,
        )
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
      const nativeWindowSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot(nativeWindowHandles[0])
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        nativeWindowSnapshot.layoutRevision,
      )
      const restoredLayout = tabSlotsForRestoredNativeOrder(
        nativeWindowSnapshot.layout as TabSlotsState,
        restoredIds,
        restoredActiveId,
        tabSlotsRef.current,
      )
      activeTabIdRef.current = restoredActiveId
      setActiveTabId(restoredActiveId)
      tabSlotsRef.current = restoredLayout
      setTabSlots(restoredLayout)
      const restoredPinnedTabIds = pinnedTabIdsFromNativeSnapshot(nativeWindowSnapshot)
      pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
      setPinnedTabIds(restoredPinnedTabIds)
      const nativeGroupsForAdoptedHandles = nativeWindowSnapshot.groups
      if (nativeGroupsForAdoptedHandles.length > 0) {
        setTabGroups((prev) => {
          const nativeNext = restoredNativeTabGroupsFromSession(
            nativeWindowSnapshot.handles,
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

      const completeRestoreBootstrapFallback = (reason: string, error?: unknown): boolean => {
        if (cancelled || manager.size() > 0) return false

        const nativeHandles = getCurrentWindowWebContentsHandles()
        if (nativeHandles && nativeHandles.length > 0) {
          manager.batch(() => {
            for (const handle of nativeHandles) {
              manager.adopt(handle, { seedFromNative: true })
            }
            manager.syncLocalOrderFromSnapshotIds(
              nativeHandles.map((handle) => handle.id),
              nativeHandles,
            )
          })
          const restoredIds = nativeHandles.map((handle) => handle.id)
          const nativeSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot(nativeHandles[0])
          const restoredActiveId = activeTabIdFromNativeSnapshot(
            nativeSnapshot,
            nativeHandles.find((handle) => (handle as BrowserWebContentsHandle).highlighted)?.id ??
              restoredIds[0] ??
              null,
          )
          const restoredLayout = tabSlotsForRestoredNativeOrder(
            nativeSnapshot.layout as TabSlotsState,
            restoredIds,
            restoredActiveId,
            tabSlotsRef.current,
          )
          acceptedNativeTabRevisionRef.current = Math.max(
            acceptedNativeTabRevisionRef.current,
            nativeSnapshot.revision,
          )
          acceptedNativeLayoutRevisionRef.current = Math.max(
            acceptedNativeLayoutRevisionRef.current,
            nativeSnapshot.layoutRevision,
          )
          const restoredPinnedTabIds = pinnedTabIdsFromNativeSnapshot(nativeSnapshot)
          pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
          setPinnedTabIds(restoredPinnedTabIds)
          activeTabIdRef.current = restoredActiveId
          setActiveTabId(restoredActiveId)
          tabSlotsRef.current = restoredLayout
          setTabSlots(restoredLayout)
          setTabGroups((prev) => {
            const nativeSnapshots = nativeSnapshot.states.map((state) => ({
              tabId: state.id,
              groupId: typeof state.groupId === 'number' ? state.groupId : -1,
            }))
            const nativeNext = nativeSnapshot.groups.length > 0
              ? buildTabGroupsFromNativeSnapshots(nativeSnapshots, nativeSnapshot.groups, prev)
              : pruneTabGroups(prev, restoredIds)
            const next = mergeNativeAndProductTabGroups(prev, nativeNext, restoredIds)
            return areTabGroupsEqual(prev, next) ? prev : next
          })
          syncTabs({}, restoredActiveId)
          logSidebarDragDebug('restore:bootstrap-fallback:adopt-native-handles', {
            reason,
            error: error instanceof Error ? error.message : error ? String(error) : null,
            restoredActiveId,
            restoredIds: summarizeRuntimeTabIds(restoredIds),
            restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
          })
          return true
        }

        const wc = manager.open(initialLoadUrl)
        const nextLayout = tabSlotsFromTabIds([wc.id], wc.id, tabSlotsRef.current)
        activeTabIdRef.current = wc.id
        setActiveTabId(wc.id)
        tabSlotsRef.current = nextLayout
        setTabSlots(nextLayout)
        syncTabs({}, wc.id)
        logSidebarDragDebug('restore:bootstrap-fallback:open-initial-tab', {
          reason,
          error: error instanceof Error ? error.message : error ? String(error) : null,
          tabId: wc.id,
        })
        return true
      }

      const restoreFallbackTimer = window.setTimeout(() => {
        if (!restoreInFlightRef.current) return
        if (completeRestoreBootstrapFallback('timeout')) {
          restoreInFlightRef.current = false
        }
      }, RESTORE_BOOTSTRAP_FALLBACK_MS)

      void loadPersistedTabGroupsSnapshot(restoreSnapshot).then((result) => {
        if (cancelled) return
        window.clearTimeout(restoreFallbackTimer)
        restoreInFlightRef.current = false
        if (manager.size() > 0) return
        const snapshot = result.snapshot
        if (!snapshot?.tabs.length) {
          let restoredGroups = snapshot
            ? restoreTabGroupsFromSnapshot(snapshot, [])
            : []
          if (snapshot?.groups.length) {
            try {
              const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot, newtabPresentationSeed), {
                partition: manager.partition,
                allowPopups: true,
                allowChromeHistory,
                allowChromeSettings,
                allowChromeWebUI,
                browserName: manager.browserName,
                browserLogo: manager.browserLogo,
                webPreferences: solContentWebPreferences(),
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
          const wc = manager.open(initialLoadUrl)
          activeTabIdRef.current = wc.id
          setActiveTabId(wc.id)
          syncTabs({}, wc.id)
          return
        }
        const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot, newtabPresentationSeed), {
          partition: manager.partition,
          allowPopups: true,
          allowChromeHistory,
          allowChromeSettings,
          allowChromeWebUI,
          browserName: manager.browserName,
          browserLogo: manager.browserLogo,
          webPreferences: solContentWebPreferences(),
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
          manager.syncLocalOrderFromSnapshotIds(restored.snapshot.ids, restored.handles)
        })
        normalizeRestoredSplitBlockOrder(
          manager,
          restored.snapshot.layout,
          didNormalizeRestoredSplitBlockOrderRef,
        )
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
          activeTabIdRef.current = restoredActiveId
          setActiveTabId(restoredActiveId)
        }
        acceptedNativeTabRevisionRef.current = Math.max(
          acceptedNativeTabRevisionRef.current,
          restored.snapshot.revision,
        )
        acceptedNativeLayoutRevisionRef.current = Math.max(
          acceptedNativeLayoutRevisionRef.current,
          restored.snapshot.layoutRevision,
        )
        const restoredPinnedTabIds = pinnedTabIdsFromNativeSnapshot(restored.snapshot)
        pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
        setPinnedTabIds(restoredPinnedTabIds)
        const restoredGroupsFromNative = restoredNativeTabGroupsFromSession(
          restored.snapshot.handles,
          restored.snapshot.groups,
        )
        if (restored.snapshot.groups.length > 0) {
          logSidebarDragDebug('restore:native-session-groups', {
            nativeGroupCount: restored.snapshot.groups.length,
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
        const restoredLayout = tabSlotsForRestoredNativeOrder(
          restored.snapshot.layout as TabSlotsState,
          restoredIds,
          restoredActiveId,
          tabSlotsRef.current,
        )
        tabSlotsRef.current = restoredLayout
        setTabSlots(restoredLayout)
        if (result.consumedExplicitRestoreSnapshot) {
          onRestoreSnapshotConsumed?.()
        }
        syncTabs({}, restoredActiveId)
      }).catch((error) => {
        window.clearTimeout(restoreFallbackTimer)
        restoreInFlightRef.current = false
        if (!cancelled) {
          console.error('[browser-shell] failed to restore tab session snapshot', error)
          completeRestoreBootstrapFallback('error', error)
        }
      })

      return () => {
        cancelled = true
        window.clearTimeout(restoreFallbackTimer)
        restoreInFlightRef.current = false
      }
    }
    const wc = manager.open(initialLoadUrl)
    setActiveTabId(wc.id)
    syncTabs({}, wc.id)
    return undefined
  }, [allowChromeHistory, allowChromeSettings, allowChromeWebUI, enabled, initialLoadUrl, initialUrl, manager, newtabPresentationSeed, offTheRecord, onRestoreSnapshotConsumed, onRestoredTabSnapshotEntries, restoreSnapshot, setTabSlots, syncTabs, webContentsReady])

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
  const getCachedDefaultBrowserStatus = React.useCallback((): Promise<DefaultBrowserStatus> | DefaultBrowserStatus => {
    const nowMs = window.performance.now()
    const cache = defaultBrowserStatusCacheRef.current
    if (cache.value && cache.expiresAtMs > nowMs) {
      recordBenchmarkEvent('newtabCommand.defaultBrowserStatus.cacheHit', {
        expiresInMs: Math.round(cache.expiresAtMs - nowMs),
      })
      return cache.value
    }
    if (cache.promise) {
      recordBenchmarkEvent('newtabCommand.defaultBrowserStatus.inflightHit')
      return cache.value ?? DEFAULT_BROWSER_STATUS_PENDING
    }
    const refreshStartedAtMs = window.performance.now()
    const promise = window.browserShell.getDefaultBrowserStatus()
      .then((status) => {
        defaultBrowserStatusCacheRef.current.value = status
        defaultBrowserStatusCacheRef.current.expiresAtMs =
          window.performance.now() + DEFAULT_BROWSER_STATUS_CACHE_MS
        recordBenchmarkDuration('newtabCommand.defaultBrowserStatus.backgroundRefresh', refreshStartedAtMs, {
          canPrompt: status.canPrompt,
          isDefault: status.isDefault,
        })
        return status
      })
      .catch((error: unknown) => {
        recordBenchmarkDuration('newtabCommand.defaultBrowserStatus.backgroundFailed', refreshStartedAtMs, {
          error: error instanceof Error ? error.message : String(error),
        })
        return cache.value ?? DEFAULT_BROWSER_STATUS_PENDING
      })
      .finally(() => {
        defaultBrowserStatusCacheRef.current.promise = null
      })
    cache.promise = promise
    if (cache.value) {
      recordBenchmarkEvent('newtabCommand.defaultBrowserStatus.staleHit')
      return cache.value
    }
    recordBenchmarkEvent('newtabCommand.defaultBrowserStatus.pendingFallback')
    return DEFAULT_BROWSER_STATUS_PENDING
  }, [])

  const setDefaultBrowserAndRefreshStatus = React.useCallback(async () => {
    const status = await window.browserShell.setDefaultBrowser()
    defaultBrowserStatusCacheRef.current.value = status
    defaultBrowserStatusCacheRef.current.expiresAtMs =
      window.performance.now() + DEFAULT_BROWSER_STATUS_CACHE_MS
    defaultBrowserStatusCacheRef.current.promise = null
    return status
  }, [])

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
        onDefaultBrowserStatusRequest: getCachedDefaultBrowserStatus,
        onSetDefaultBrowser: setDefaultBrowserAndRefreshStatus,
        onReady: (request) => {
          readyNewtabIdsRef.current.add(request.browserTabId)
          dispatchNewtabReady(request)
          consumePendingAuthCompletedForNux('newtab-ready')
        },
      }),
    [
      consumePendingAuthCompletedForNux,
      getCachedDefaultBrowserStatus,
      openUrlInActiveTab,
      setDefaultBrowserAndRefreshStatus,
    ],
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

  const ensureNewtabCommandSubscriptionsRef = React.useRef<(() => void) | null>(null)

  React.useEffect(() => {
    let disposed = false
    const pending = new Map<WebContentsHandle, AbortController>()
    const unsubscribers = new Map<WebContentsHandle, () => void>()
    const subscribeTimers = new Map<WebContentsHandle, ReturnType<typeof setTimeout>>()
    const retryTimers = new Set<ReturnType<typeof setTimeout>>()

    const isActiveCommandSubscriptionTarget = (webContents: WebContentsHandle) => {
      if (!manager.has(webContents)) return false
      return activeTabIdRef.current === webContents.id || webContents.highlighted === true
    }

    const clearScheduledSubscribe = (webContents: WebContentsHandle) => {
      const timer = subscribeTimers.get(webContents)
      if (!timer) return false
      clearTimeout(timer)
      subscribeTimers.delete(webContents)
      return true
    }

    const retrySubscribeWebContents = (webContents: WebContentsHandle) => {
      if (disposed || !manager.has(webContents)) return
      recordBenchmarkEvent('newtabCommand.subscribe.retryScheduled', {
        delayMs: NEWTAB_COMMAND_SUBSCRIBE_RETRY_DELAY_MS,
        webContentsId: webContents.id,
        webContentsUrl: webContents.url,
      })
      const retryTimer = setTimeout(() => {
        retryTimers.delete(retryTimer)
        scheduleSubscribeWebContents(webContents, 'retry', 0)
      }, NEWTAB_COMMAND_SUBSCRIBE_RETRY_DELAY_MS)
      retryTimers.add(retryTimer)
    }

    const scheduleSubscribeWebContents = (
      webContents: WebContentsHandle,
      reason: string,
      delayMs = NEWTAB_COMMAND_ACTIVE_SUBSCRIBE_DELAY_MS,
    ) => {
      if (
        disposed ||
        pending.has(webContents) ||
        unsubscribers.has(webContents) ||
        subscribeTimers.has(webContents)
      ) {
        return
      }
      recordBenchmarkEvent('newtabCommand.subscribe.scheduled', {
        delayMs,
        reason,
        webContentsId: webContents.id,
        webContentsUrl: webContents.url,
      })
      const timer = setTimeout(() => {
        subscribeTimers.delete(webContents)
        if (disposed || !isActiveCommandSubscriptionTarget(webContents)) {
          recordBenchmarkEvent('newtabCommand.subscribe.skippedInactive', {
            reason,
            webContentsId: webContents.id,
            webContentsUrl: webContents.url,
          })
          return
        }
        subscribeWebContents(webContents)
      }, delayMs)
      subscribeTimers.set(webContents, timer)
    }

    const subscribeWebContents = (webContents: WebContentsHandle) => {
      if (pending.has(webContents) || unsubscribers.has(webContents)) return
      const subscribeStartedAtMs = window.performance.now()
      recordBenchmarkEvent('newtabCommand.subscribe.start', {
        webContentsId: webContents.id,
        webContentsUrl: webContents.url,
      })
      const controller = new AbortController()
      pending.set(webContents, controller)
      const newtabCommands = buildNewtabCommands(webContents)
      void newtabCommands.subscribe({ signal: controller.signal }).then((unsubscribe) => {
        pending.delete(webContents)
        if (disposed || controller.signal.aborted || !manager.has(webContents)) {
          unsubscribe()
          recordBenchmarkDuration('newtabCommand.subscribe.resolvedButDisposed', subscribeStartedAtMs, {
            aborted: controller.signal.aborted,
            disposed,
            managerHasWebContents: manager.has(webContents),
            webContentsId: webContents.id,
            webContentsUrl: webContents.url,
          })
          return
        }
        unsubscribers.set(webContents, unsubscribe)
        recordBenchmarkDuration('newtabCommand.subscribe.resolved', subscribeStartedAtMs, {
          webContentsId: webContents.id,
          webContentsUrl: webContents.url,
        })
      }).catch((error: unknown) => {
        pending.delete(webContents)
        if (disposed || controller.signal.aborted) return
        const shouldRetry = isNewtabCommandSubscriptionSurface(webContents.url)
        recordBenchmarkDuration('newtabCommand.subscribe.failed', subscribeStartedAtMs, {
          error: error instanceof Error ? error.message : String(error),
          shouldRetry,
          webContentsId: webContents.id,
          webContentsUrl: webContents.url,
        })
        if (shouldRetry || !isNewtabCommandBridgeWaitTimeout(error)) {
          console.warn('[browser-shell] failed to subscribe newtab command handlers', error)
        }
        if (shouldRetry) retrySubscribeWebContents(webContents)
      })
    }

    const unsubscribeWebContents = (webContents: WebContentsHandle) => {
      const unsubscribeStartedAtMs = window.performance.now()
      const hadScheduledSubscribe = clearScheduledSubscribe(webContents)
      recordBenchmarkEvent('newtabCommand.subscribe.unsubscribe', {
        hadScheduledSubscribe,
        hadPending: pending.has(webContents),
        hadSubscriber: unsubscribers.has(webContents),
        webContentsId: webContents.id,
        webContentsUrl: webContents.url,
      })
      const abortStartedAtMs = window.performance.now()
      pending.get(webContents)?.abort()
      pending.delete(webContents)
      recordBenchmarkDuration('newtabCommand.subscribe.unsubscribe.abortPending', abortStartedAtMs, {
        webContentsId: webContents.id,
      })
      const cleanupStartedAtMs = window.performance.now()
      unsubscribers.get(webContents)?.()
      unsubscribers.delete(webContents)
      recordBenchmarkDuration('newtabCommand.subscribe.unsubscribe.cleanup', cleanupStartedAtMs, {
        webContentsId: webContents.id,
      })
      recordBenchmarkDuration('newtabCommand.subscribe.unsubscribe.total', unsubscribeStartedAtMs, {
        hadScheduledSubscribe,
        webContentsId: webContents.id,
      })
    }

    const initialLoopStartedAtMs = window.performance.now()
    let initialScheduledCount = 0
    for (const webContents of manager.list()) {
      if (!isActiveCommandSubscriptionTarget(webContents)) continue
      initialScheduledCount += 1
      scheduleSubscribeWebContents(webContents, 'initial')
    }
    recordBenchmarkDuration('newtabCommand.subscribe.initialLoop', initialLoopStartedAtMs, {
      scheduledCount: initialScheduledCount,
      tabCount: manager.list().length,
    })
    const offTabAdded = manager.onTabAdded((webContents) => {
      if (!isActiveCommandSubscriptionTarget(webContents)) {
        recordBenchmarkEvent('newtabCommand.subscribe.skippedInactiveAdd', {
          webContentsId: webContents.id,
          webContentsUrl: webContents.url,
        })
        return
      }
      scheduleSubscribeWebContents(webContents, 'tab-added')
    })
    const offTabRemoved = manager.onTabRemoved(unsubscribeWebContents)

    // Tabs that become active/highlighted after mount/add time (e.g. a chat
    // surface re-activated later) must subscribe on activation; the effect
    // below re-checks eligibility whenever the active tab or slot layout
    // changes. scheduleSubscribeWebContents already dedupes pending,
    // subscribed, and scheduled targets.
    const ensureSubscriptions = () => {
      if (disposed) return
      for (const webContents of manager.list()) {
        if (!isActiveCommandSubscriptionTarget(webContents)) continue
        scheduleSubscribeWebContents(webContents, 'tab-activated')
      }
    }
    ensureNewtabCommandSubscriptionsRef.current = ensureSubscriptions

    return () => {
      if (ensureNewtabCommandSubscriptionsRef.current === ensureSubscriptions) {
        ensureNewtabCommandSubscriptionsRef.current = null
      }
      recordBenchmarkEvent('newtabCommand.subscribe.effectCleanup', {
        pendingCount: pending.size,
        retryTimerCount: retryTimers.size,
        subscribeTimerCount: subscribeTimers.size,
        subscriberCount: unsubscribers.size,
      })
      disposed = true
      offTabAdded()
      offTabRemoved()
      for (const controller of pending.values()) controller.abort()
      pending.clear()
      for (const timer of subscribeTimers.values()) clearTimeout(timer)
      subscribeTimers.clear()
      for (const retryTimer of retryTimers) clearTimeout(retryTimer)
      retryTimers.clear()
      for (const unsubscribe of unsubscribers.values()) unsubscribe()
      unsubscribers.clear()
    }
  }, [buildNewtabCommands, manager])

  React.useEffect(() => {
    ensureNewtabCommandSubscriptionsRef.current?.()
  }, [activeTabId, manager, tabSlots])

  const adoptNativeTearOutWindowSnapshot = React.useCallback(
    (
      snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
      acceptedLayoutRevision: number,
      reason: string,
      handles: readonly WebContentsHandle[] = [],
    ): number | null => {
      const knownHandles = [...manager.list(), ...handles]
      const snapshotHandles = getCurrentWindowWebContentsHandlesById(snapshot.ids, knownHandles) ?? handles
      for (const handle of snapshotHandles) {
        manager.adopt(handle)
        // Adopted tabs are live here again; drop any in-flight tear-out
        // guard so future reconciles in this window can see them.
        tearOutInFlightTabIdsRef.current.delete(handle.id)
      }
      // This window verifiably has tabs again (e.g. a failed handoff fell
      // back to the source); un-latch the pending source close.
      tearOutSourceClosePendingRef.current = false
      manager.syncLocalOrderFromSnapshotIds(snapshot.ids, snapshotHandles)

      const nextActiveTabId = activeTabIdFromNativeSnapshot(
        snapshot,
        getFocusedLeaf(tabSlotsRef.current)?.tabId ?? null,
      ) ?? snapshot.ids[0] ?? null
      const nextPinnedTabIds = pinnedTabIdsFromNativeSnapshot(snapshot)
      pinnedTabIdSetRef.current = new Set(nextPinnedTabIds)
      setPinnedTabIds(nextPinnedTabIds)
      activeTabIdRef.current = nextActiveTabId
      setActiveTabId(nextActiveTabId)
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        snapshot.revision,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        acceptedLayoutRevision,
        snapshot.layoutRevision,
      )
      const nextLayoutBase = cloneTabSlotsState(snapshot.layout as TabSlotsState)
      const nextLayout = nextActiveTabId === null
        ? nextLayoutBase
        : setActiveTabSlot(nextLayoutBase, nextActiveTabId)
      tabSlotsRef.current = nextLayout
      setTabSlots(nextLayout)
      syncTabs({}, nextActiveTabId, {
        reason,
        syncNativeHighlight: false,
      })
      setTabGroups((prev) => {
        const nativeSnapshots = snapshot.states.map((state) => ({
          tabId: state.id,
          groupId: typeof state.groupId === 'number' ? state.groupId : -1,
        }))
        const nativeNext = snapshot.groups.length > 0
          ? buildTabGroupsFromNativeSnapshots(nativeSnapshots, snapshot.groups, prev)
          : pruneTabGroups(prev, snapshot.ids)
        const next = mergeNativeAndProductTabGroups(prev, nativeNext, snapshot.ids)
        return areTabGroupsEqual(prev, next) ? prev : next
      })
      return nextActiveTabId
    },
    [manager, setTabSlots, syncTabs],
  )

  const consumePendingTearOutAdoption = React.useCallback(async () => {
    if (!webContentsReady) return
    const pending = await window.browserShell.consumePendingTabTearOut()
    if (!pending) return

    if (pending.group) {
      const pendingGroup = pending.group
      const pendingGroupWebContentsIds = pendingGroup.tabs
        .map((tab) => tab.webContentsId)
        .filter((tabId) => Number.isFinite(tabId))
      if (pendingGroupWebContentsIds.length === 0) {
        console.error('[browser-shell] failed to adopt pending torn-out group: no live tabs', {
          groupId: pendingGroup.id,
          previewSessionId: pending.previewSessionId,
        })
        return
      }
      // Do not close the prewarmed target tabs yet: adoption may fail (e.g. a
      // dead source handle), and closing them first would leave the target
      // window with zero tabs. They are closed after adoption verifiably
      // succeeded.
      const prewarmedTargetHandles = pending.insertionIndex === undefined
        ? [...manager.list()]
        : []

      const targetIndex = Math.max(
        0,
        Math.min(manager.list().length, pending.insertionIndex ?? manager.list().length),
      )

      try {
        const createdAt = Date.now()
        let nativeGroupId = pendingGroup.nativeGroupId
        let nativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot
        let acceptedLayoutRevision: number
        let adoptedHandles: readonly WebContentsHandle[] = []
        if (typeof nativeGroupId === 'number' && nativeGroupId > 0) {
          const moved = getWebContentsNamespace().moveTabGroupToCurrentWindow(nativeGroupId, {
            anchor: pendingGroupWebContentsIds[0],
            index: targetIndex,
            cause: { source: 'sol', label: 'runtime.adopt-pending-native-group' },
          })
          if (!pendingGroupWebContentsIds.some((tabId) => moved.snapshot.ids.includes(tabId))) {
            console.error('[browser-shell] failed to adopt pending torn-out group: moved tabs are not live', {
              groupId: pendingGroup.id,
              previewSessionId: pending.previewSessionId,
            })
            return
          }
          nativeGroupId = moved.group.groupId || moved.group.id || nativeGroupId
          const groupTabIds = tabIdsForNativeGroupFromSnapshot(
            moved.snapshot,
            nativeGroupId,
            pendingGroupWebContentsIds,
          )
          const movedGroup: TabGroup = {
            collapsed: pendingGroup.collapsed,
            ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
            createdAt,
            id: tabGroupIdFromNativeId(nativeGroupId),
            nativeGroupId,
            name: pendingGroup.name,
            tabIds: groupTabIds,
          }
          const metadata = applyNativeTabTransaction({
            label: 'runtime.adopt-pending-native-group.metadata',
            operations: [{
              type: 'updateTabGroup',
              groupId: nativeGroupId,
              properties: {
                collapsed: pendingGroup.collapsed,
                ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
                ...nativeTabGroupTitleProperties(movedGroup),
              },
            }],
          })
          nativeSnapshot = metadata.snapshot
          acceptedLayoutRevision = metadata.acceptedLayoutRevision
        } else {
          const adopted = getWebContentsNamespace().adoptTabsIntoCurrentWindow(
            pendingGroupWebContentsIds,
            {
              index: targetIndex,
              cause: { source: 'sol', label: 'runtime.adopt-pending-group-tabs' },
            },
          )
          const liveAdoptedHandles = adopted.handles.filter((handle) => handle && !handle.isDestroyed)
          if (liveAdoptedHandles.length === 0) {
            console.error('[browser-shell] failed to adopt pending torn-out group: adopted tabs are not live', {
              groupId: pendingGroup.id,
              previewSessionId: pending.previewSessionId,
            })
            return
          }
          adoptedHandles = liveAdoptedHandles
          const grouped = applyNativeTabTransaction({
            label: 'runtime.adopt-pending-created-native-group',
            operations: [{
              type: 'groupTabs',
              tabs: pendingGroupWebContentsIds,
              ref: 'group',
            }],
          })
          const createdNativeGroupId = grouped.groupIds.group ?? -1
          if (createdNativeGroupId > 0) {
            nativeGroupId = createdNativeGroupId
            const groupTabIds = tabIdsForNativeGroupFromSnapshot(
              grouped.snapshot,
              createdNativeGroupId,
              pendingGroupWebContentsIds,
            )
            const nextGroup: TabGroup = {
              collapsed: pendingGroup.collapsed,
              ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
              createdAt,
              id: tabGroupIdFromNativeId(createdNativeGroupId),
              nativeGroupId,
              name: pendingGroup.name,
              tabIds: groupTabIds,
            }
            const metadata = applyNativeTabTransaction({
              label: 'runtime.adopt-pending-created-native-group.metadata',
              operations: [{
                type: 'updateTabGroup',
                groupId: createdNativeGroupId,
                properties: {
                  collapsed: pendingGroup.collapsed,
                  ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
                  ...nativeTabGroupTitleProperties(nextGroup),
                },
              }],
            })
            nativeSnapshot = metadata.snapshot
            acceptedLayoutRevision = metadata.acceptedLayoutRevision
          } else {
            nativeSnapshot = grouped.snapshot
            acceptedLayoutRevision = grouped.acceptedLayoutRevision
          }
        }
        for (const handle of prewarmedTargetHandles) {
          if (handle.isDestroyed || pendingGroupWebContentsIds.includes(handle.id)) continue
          manager.close(handle)
        }
        adoptNativeTearOutWindowSnapshot(
          nativeSnapshot,
          acceptedLayoutRevision,
          'tearout-adopt-group',
          adoptedHandles,
        )
      } catch (error) {
        console.error('[browser-shell] failed to adopt pending torn-out group', error)
        return
      }
      await window.browserShell.markTabTearOutTargetAdopted({ previewSessionId: pending.previewSessionId })
      return
    }

    if (!pending.tab) {
      console.error('[browser-shell] failed to adopt pending torn-out tab', {
        previewSessionId: pending.previewSessionId,
        webContentsId: null,
      })
      return
    }

    // Whole-block adoption for torn-out split rows: `tabs` carries every
    // leaf of the source slot in strip order; `tab` stays the grabbed leaf.
    const pendingTabs = pending.tabs && pending.tabs.length > 1
      ? pending.tabs
      : [pending.tab]
    const pendingWebContentsIds = pendingTabs
      .map((tab) => tab.webContentsId)
      .filter((webContentsId) => Number.isFinite(webContentsId))
    if (pendingWebContentsIds.length === 0) {
      console.error('[browser-shell] failed to adopt pending torn-out tab', {
        previewSessionId: pending.previewSessionId,
        webContentsId: pending.tab.webContentsId,
      })
      return
    }

    // Do not close the prewarmed target tabs yet: validate the adopted handle
    // first so a dead source handle cannot leave the window with zero tabs.
    const prewarmedTargetHandles = pending.insertionIndex === undefined
      ? [...manager.list()]
      : []
    if (typeof pending.insertionIndex === 'number') {
      // Clamp like the group path: the source computed the index against a
      // possibly-stale published layout, and this strip may have mutated.
      pending.insertionIndex = Math.max(0, Math.min(manager.list().length, pending.insertionIndex))
    }

    const result = getWebContentsNamespace().adoptTabsIntoCurrentWindow(
      pendingWebContentsIds,
      {
        ...(pending.insertionIndex === undefined ? {} : { index: pending.insertionIndex }),
        cause: { source: 'sol', label: 'runtime.adopt-pending-tearout-tab' },
      },
    )
    const adoptedTab = result.handles[0] ?? null
    if (!adoptedTab || adoptedTab.isDestroyed) {
      console.error('[browser-shell] failed to adopt pending torn-out tab', {
        previewSessionId: pending.previewSessionId,
        webContentsId: pending.tab.webContentsId,
      })
      return
    }
    const adoptedHandles = result.handles.filter((handle) => handle && !handle.isDestroyed)
    const adoptedTabIds = new Set(adoptedHandles.map((handle) => handle.id))

    for (const handle of prewarmedTargetHandles) {
      if (handle.isDestroyed || adoptedTabIds.has(handle.id)) continue
      manager.close(handle)
    }

    // A torn-out split row re-splits on the target: chain the extra leaves
    // onto the first adopted tab so the block lands as one split slot again.
    if (adoptedHandles.length > 1) {
      try {
        const splitResult = applyNativeTabTransaction({
          label: 'runtime.adopt-pending-tearout-resplit',
          operations: adoptedHandles.slice(1).map((handle) => ({
            type: 'splitTabs' as const,
            anchorTab: adoptedTab.id,
            targetTab: handle.id,
            options: { direction: 'right' as const },
          })),
        })
        result.snapshot = splitResult.snapshot
        result.acceptedLayoutRevision = splitResult.acceptedLayoutRevision
      } catch (error) {
        console.warn('[browser-shell] failed to re-split adopted torn-out tabs', error)
      }
    }

    adoptNativeTearOutWindowSnapshot(
      result.snapshot,
      result.acceptedLayoutRevision,
      'tearout-adopt-tab',
      result.handles,
    )
    await window.browserShell.markTabTearOutTargetAdopted({ previewSessionId: pending.previewSessionId })
  }, [
    adoptNativeTearOutWindowSnapshot,
    manager,
    webContentsReady,
  ])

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
    eventActiveTabId?: number | null,
  ) => {
    if (!enabled || !webContentsReady) return
    const reconcileStartedAtMs = window.performance.now()
    const beforeHandles = [...manager.list()]
    const beforeIds = beforeHandles.map((handle) => handle.id)
    const candidateNativeIds = nativeSnapshot?.ids ?? webContentsIds
    const candidateNativeIdSet = candidateNativeIds
      ? new Set(candidateNativeIds)
      : null
    const snapshotStatesById = new Map<number, WebContentsObservedState>(
      nativeSnapshot?.states.map((state) => [
        state.id,
        state as WebContentsObservedState,
      ]) ?? [],
    )
    const visibleNativeIds = nativeSnapshot
      ? nativeSnapshot.states
          .filter((state) =>
            state.id === eventActiveTabId ||
            state.id === nativeSnapshot.activeTabId ||
            state.highlighted === true,
          )
          .map((state) => state.id)
      : candidateNativeIds ?? []
    const unresolvedVisibleIds = visibleNativeIds.filter((id) => !beforeIds.includes(id))
    const resolvedVisibleHandles = unresolvedVisibleIds.length > 0
      ? getCurrentWindowWebContentsHandlesById(
          unresolvedVisibleIds,
          beforeHandles,
          snapshotStatesById,
        )
      : []
    const rawNativeHandles = candidateNativeIdSet
      ? [
          ...beforeHandles.filter((handle) => candidateNativeIdSet.has(handle.id)),
          ...(resolvedVisibleHandles ?? []),
        ].filter((handle, index, handles) =>
          handles.findIndex((candidate) => candidate.id === handle.id) === index,
        )
      : getCurrentWindowWebContentsHandles(beforeHandles)
    if (!rawNativeHandles) {
      recordBenchmarkDuration('reconcileNativeWindowHandles.skipped', reconcileStartedAtMs, {
        beforeCount: beforeIds.length,
        eventIdsCount: webContentsIds?.length ?? null,
        reason: 'missing-native-handles',
      })
      return
    }
    // Tabs detached by an in-flight tear-out commit may still be listed in
    // this window natively until the target window adopts them; reconciling
    // them back in would resurrect the departing block.
    const tearOutInFlightTabIds = tearOutInFlightTabIdsRef.current
    const nativeHandles = tearOutInFlightTabIds.size > 0
      ? rawNativeHandles.filter((handle) => !tearOutInFlightTabIds.has(handle.id))
      : rawNativeHandles
    const nativeIdList = (nativeSnapshot?.ids ?? webContentsIds ?? nativeHandles.map((handle) => handle.id))
      .filter((id): id is number =>
        Number.isInteger(id) && id > 0 && !tearOutInFlightTabIds.has(id))
    const nativeIds = new Set(nativeIdList)
    if (nativeIdList.length === 0 && manager.size() === 0) {
      recordBenchmarkDuration('reconcileNativeWindowHandles.skipped', reconcileStartedAtMs, {
        beforeCount: beforeIds.length,
        eventIdsCount: webContentsIds?.length ?? null,
        reason: 'already-empty',
      })
      return
    }
    const nativeHandlesById = new Map(nativeHandles.map((handle) => [handle.id, handle]))
    logTabSelectionDebug('reconcileNativeWindowHandles.start', {
      beforeIds,
      eventIds: webContentsIds ?? null,
      nativeIds: nativeIdList,
    })
    recordBenchmarkEvent('reconcileNativeWindowHandles.start', {
      beforeCount: beforeIds.length,
      eventIdsCount: webContentsIds?.length ?? null,
      nativeCount: nativeIdList.length,
      snapshotLayoutRevision: nativeSnapshot?.layoutRevision ?? null,
      snapshotRevision: nativeSnapshot?.revision ?? null,
      snapshotValid: nativeSnapshot?.validation.valid ?? null,
    })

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

    const orderedHandles = nativeIdList
      .map((tabId) => nativeHandlesById.get(tabId))
      .filter((handle): handle is WebContentsHandle => Boolean(handle) && manager.has(handle))
    const currentOrder = manager.list()
    const orderChanged =
      orderedHandles.length !== currentOrder.length ||
      orderedHandles.some((handle, index) => handle !== currentOrder[index])
    if (orderChanged) {
      changed = manager.syncLocalOrderFromSnapshotIds(nativeIdList, nativeHandles, {
        resolveMissing: false,
      }) || changed
    }

    if (!changed && !nativeSnapshot) {
      logTabSelectionDebug('reconcileNativeWindowHandles.no-change', {
        orderChanged,
      })
      return
    }

    const reconciledHandles = manager.list()
    const reconciledIds = nativeIdList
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
      recordBenchmarkDuration('reconcileNativeWindowHandles.total', reconcileStartedAtMs, {
        beforeCount: beforeIds.length,
        changed: true,
        eventIdsCount: webContentsIds?.length ?? null,
        nativeCount: nativeIdList.length,
        reason: 'opened-zero-tab-replacement',
      })
      return
    }

    if (snapshotStatesById.size > 0) {
      // This reducer already owns the React projection for the canonical
      // snapshot. Fold observer state into the manager cache without a second
      // useSyncExternalStore publication, which would force the otherwise
      // concurrent tab/sidebar update back onto React's SyncLane.
      manager.foldNativeSnapshotStates(
        [...snapshotStatesById].map(([id, state]) => ({ ...state, id })),
        { notify: false },
      )
    }
    const observedStateForHandle = (handle: WebContentsHandle): WebContentsObservedState | undefined =>
      snapshotStatesById.get(handle.id) ?? manager.observedState(handle)
    const observedStateForId = (tabId: number): WebContentsObservedState | undefined => {
      const snapshotState = snapshotStatesById.get(tabId)
      if (snapshotState) return snapshotState
      const nativeHandle = nativeHandlesById.get(tabId)
      return nativeHandle ? observedStateForHandle(nativeHandle) : undefined
    }
    // A tab Sol is in the middle of closing (optimistically or in-flight) may
    // still be natively highlighted; treating it as the highlight anchor
    // would re-activate a disappearing tab and cascade to a first-id
    // fallback. Skip closing tabs when resolving the native highlight.
    // Prefer the event's explicit activeTabId (captured atomically with the
    // event's state by native) over deriving from per-tab states.
    const eligibleAsNativeActive = (tabId: number): boolean =>
      nativeIds.has(tabId) &&
      !closingTabIdsRef.current.has(tabId) &&
      !pendingOptimisticCloseTabIdsRef.current.has(tabId)
    const highlightedId =
      typeof eventActiveTabId === 'number' && eligibleAsNativeActive(eventActiveTabId)
        ? eventActiveTabId
        : reconciledIds.find((tabId) =>
            observedStateForId(tabId)?.highlighted === true &&
            eligibleAsNativeActive(tabId),
          ) ?? null
    const currentActiveTabId = activeTabIdRef.current
    const currentActiveStillPresent =
      currentActiveTabId !== null && nativeIds.has(currentActiveTabId)
    // Resolution order: eligible native active > live local active > first
    // id. Native commits closes atomically with their successor and user
    // switches push the native highlight synchronously at commit, so an
    // eligible event/native active is authoritative. The local active only
    // fills in when the event carries no eligible active (e.g. the natively
    // highlighted tab is one Sol is mid-close on): falling straight to
    // reconciledIds[0] there would flash the top of the strip.
    let nextActiveId: number | null
    if (highlightedId !== null) {
      nextActiveId = highlightedId
    } else if (currentActiveStillPresent) {
      nextActiveId = currentActiveTabId
    } else {
      nextActiveId = reconciledIds[0] ?? null
    }
    logTabSelectionDebug('reconcileNativeWindowHandles.resolve-active', {
      currentActiveTabId,
      highlightedId,
      nextActiveId,
      reconciledIds,
    })

    const activeChanged = nextActiveId !== currentActiveTabId
    if (activeChanged) {
      activeTabIdRef.current = nextActiveId
    }
    const nativeLayoutSnapshot = nativeSnapshot
      ? {
          layout: cloneTabSlotsState(nativeSnapshot.layout as TabSlotsState),
          revision: nativeSnapshot.layoutRevision,
        }
      : getNativeTabLayoutSnapshot(reconciledHandles[0] ?? null)
    if (nativeSnapshot) {
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        nativeSnapshot.revision,
      )
    }
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      nativeLayoutSnapshot.revision,
    )
    const nextReconciledLayout = projectNativeLayoutWithStableSingleTabIdentity(
      nativeLayoutSnapshot.layout,
      reconciledIds,
      nextActiveId,
      tabSlotsRef.current,
    )
    const reconciledLayout = tabSlotsStateEqual(tabSlotsRef.current, nextReconciledLayout)
      ? tabSlotsRef.current
      : nextReconciledLayout
    activeContentViewRegistry.setActiveCellId(reconciledLayout.focusedCellId, {
      deferNotificationUntilBound: true,
    })
    const layoutChanged = reconciledLayout !== tabSlotsRef.current
    if (layoutChanged) {
      tabSlotsRef.current = reconciledLayout
    }
    React.startTransition(() => {
      if (activeChanged) setActiveTabId(nextActiveId)
      if (layoutChanged) setTabSlots(reconciledLayout)
      setTabGroups((prev) => {
        const nativeGroups = nativeSnapshot?.groups ?? getNativeTabGroups(reconciledHandles[0] ?? null)
        const nativeSnapshots = reconciledIds.map((tabId) => ({
          tabId,
          groupId: observedStateForId(tabId)?.groupId ?? -1,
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
      syncTabs({}, nextActiveId, {
        nativeSnapshot,
        reason: 'reconcile-native-window-handles',
        syncNativeHighlight: false,
      })
    })
    if (nativeSnapshot) {
      foldedNativeSnapshotRevisionRef.current = Math.max(
        foldedNativeSnapshotRevisionRef.current,
        nativeSnapshot.revision,
      )
      hasFoldedNativeSnapshotRef.current = true
    }
    recordBenchmarkDuration('reconcileNativeWindowHandles.total', reconcileStartedAtMs, {
      beforeCount: beforeIds.length,
      changed,
      eventIdsCount: webContentsIds?.length ?? null,
      layoutRevision: nativeLayoutSnapshot.revision,
      nativeCount: nativeIdList.length,
      nativeSnapshotStateCount: snapshotStatesById.size,
      nextActiveId,
      orderChanged,
      snapshotRevision: nativeSnapshot?.revision ?? null,
    })
  }, [activeContentViewRegistry, enabled, initialUrl, logTabSelectionDebug, manager, setTabSlots, syncTabs, webContentsReady])

  foldCommittedNativeSnapshotRef.current = (snapshot) => {
    reconcileNativeWindowHandles(snapshot.ids, snapshot)
  }

  React.useEffect(() => {
    if (
      !enabled ||
      !webContentsReady ||
      typeof window === 'undefined' ||
      !window.webContents ||
      typeof getWebContentsNamespace().onCurrentWindowChanged !== 'function'
    ) {
      return
    }

    return getWebContentsNamespace().onCurrentWindowChanged((webContentsIds, details) => {
      recordBenchmarkEvent(
        `nativeWindowChanged.event.source.${benchmarkEventNameSegment(details?.cause?.source)}`,
        { idsCount: webContentsIds.length },
      )
      recordBenchmarkEvent(
        `nativeWindowChanged.event.label.${benchmarkEventNameSegment(details?.cause?.label)}`,
        { idsCount: webContentsIds.length },
      )
      recordBenchmarkEvent(
        isSolNativeNewTabShortcutCause(details?.cause)
          ? 'nativeWindowChanged.event.solNewTabShortcut'
          : isNativeTabMaterializedCause(details?.cause)
            ? 'nativeWindowChanged.event.nativeTabMaterialized'
          : 'nativeWindowChanged.event.other',
        {
          causeLabel: details?.cause?.label ?? null,
          causeSource: details?.cause?.source ?? null,
          idsCount: webContentsIds.length,
          layoutRevision: details?.layoutRevision ?? null,
          revision: details?.revision ?? null,
        },
      )
      // Revision fence: a changed event at or below the accepted high-water
      // is an echo of state Sol already accepted (its own transaction, an
      // accepted snapshot, or an earlier reconcile). Re-entering the full
      // reconcile for it can clobber newer local state (e.g. right after a
      // drag-drop FLIP settles).
      const eventRevision = typeof details?.revision === 'number' ? details.revision : 0
      const eventLayoutRevision = typeof details?.layoutRevision === 'number' ? details.layoutRevision : 0
      const pendingActivationAck = pendingNativeActivationAckRef.current
      if (
        pendingActivationAck &&
        eventRevision > 0 &&
        eventRevision < pendingActivationAck.revision
      ) {
        recordBenchmarkEvent('nativeWindowChanged.preActivationAckSkipped', {
          acknowledgedActiveTabId: pendingActivationAck.activeTabId,
          acknowledgedRevision: pendingActivationAck.revision,
          activeTabId: details?.activeTabId ?? null,
          revision: eventRevision,
        })
        return
      }
      if (pendingActivationAck && eventRevision >= pendingActivationAck.revision) {
        if (
          typeof details?.activeTabId === 'number' &&
          details.activeTabId !== pendingActivationAck.activeTabId
        ) {
          recordBenchmarkEvent('nativeWindowChanged.activationAckMismatch', {
            acknowledgedActiveTabId: pendingActivationAck.activeTabId,
            acknowledgedRevision: pendingActivationAck.revision,
            activeTabId: details.activeTabId,
            revision: eventRevision,
          })
        }
        pendingNativeActivationAckRef.current = null
      }
      const staleAcceptedEcho =
        (acceptedNativeTabRevisionRef.current > 0 || acceptedNativeLayoutRevisionRef.current > 0) &&
        eventRevision > 0 &&
        eventRevision <= acceptedNativeTabRevisionRef.current &&
        eventLayoutRevision <= acceptedNativeLayoutRevisionRef.current
      if (staleAcceptedEcho) {
        recordBenchmarkEvent('nativeWindowChanged.staleAcceptedSkipped', {
          acceptedLayoutRevision: acceptedNativeLayoutRevisionRef.current,
          acceptedTabRevision: acceptedNativeTabRevisionRef.current,
          causeLabel: details?.cause?.label ?? null,
          causeSource: details?.cause?.source ?? null,
          idsCount: webContentsIds.length,
          layoutRevision: eventLayoutRevision,
          revision: eventRevision,
        })
        return
      }
      // This event is the low-level transport edge. The complete revisioned
      // snapshot emitted immediately after it is the only general-purpose
      // reducer input. Never accept a revision here based on ids/active alone:
      // pinning, group membership/visuals, lifecycle state, or layout can
      // change while those fields remain identical.
      const adoptedNewTabAppend = adoptNativeNewTabShortcutAppend(webContentsIds, details)
      if (adoptedNewTabAppend) return
      recordBenchmarkEvent('nativeWindowChanged.awaitingCompleteSnapshot', {
        activeTabId: details?.activeTabId ?? null,
        causeLabel: details?.cause?.label ?? null,
        causeSource: details?.cause?.source ?? null,
        idsCount: webContentsIds.length,
        layoutRevision: eventLayoutRevision,
        materialized: isNativeTabMaterializedCause(details?.cause),
        revision: eventRevision,
      })
    })
  }, [adoptNativeNewTabShortcutAppend, enabled, webContentsReady])

  React.useEffect(() => {
    if (
      !enabled ||
      !webContentsReady ||
      typeof window === 'undefined' ||
      !window.webContents
    ) {
      return
    }

    let reconcileScheduled = false
    let disposed = false
    let pendingSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot | null = null
    const acceptSnapshotRevision = (
      snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
    ) => {
      nativeSnapshotKnownRef.current = true
      nativeSnapshotIdsRef.current = snapshot.ids
      nativeSnapshotRevisionRef.current = snapshot.revision
      nativeSnapshotObservedStatesByIdRef.current = new Map(
        snapshot.states.map((state) => [state.id, state as WebContentsObservedState]),
      )
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        snapshot.revision,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        snapshot.layoutRevision,
      )
      foldedNativeSnapshotRevisionRef.current = Math.max(
        foldedNativeSnapshotRevisionRef.current,
        snapshot.revision,
      )
      hasFoldedNativeSnapshotRef.current = true
    }
    const snapshotStructurallyMatchesCurrentProjection = (
      snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
    ): boolean => {
      if (!snapshot.validation.valid) return false
      const currentIds = browserDebugRef.current.tabs.map((tab) => tab.tabId)
      if (!orderedNumberListsEqual(snapshot.ids, currentIds)) return false
      const snapshotActiveTabId = activeTabIdFromNativeSnapshot(
        snapshot,
        getFocusedLeaf(snapshot.layout as TabSlotsState)?.tabId ?? null,
      )
      if (snapshotActiveTabId !== activeTabIdRef.current) return false
      const projectedLayout = projectNativeLayoutWithStableSingleTabIdentity(
        snapshot.layout as TabSlotsState,
        snapshot.ids,
        snapshotActiveTabId,
        tabSlotsRef.current,
      )
      if (!tabSlotsStateEqual(tabSlotsRef.current, projectedLayout)) return false
      if (activeContentViewRegistry.getActiveCellId() !== projectedLayout.focusedCellId) return false
      const nativeGroupSnapshots = snapshot.states.map((state) => ({
        tabId: state.id,
        groupId: typeof state.groupId === 'number' ? state.groupId : -1,
      }))
      const nativeGroups = snapshot.groups.length > 0
        ? buildTabGroupsFromNativeSnapshots(
            nativeGroupSnapshots,
            snapshot.groups,
            tabGroupsRef.current,
          )
        : pruneTabGroups(tabGroupsRef.current, snapshot.ids)
      const projectedGroups = mergeNativeAndProductTabGroups(
        tabGroupsRef.current,
        nativeGroups,
        snapshot.ids,
      )
      if (!areTabGroupsEqual(tabGroupsRef.current, projectedGroups)) return false
      const snapshotPinnedTabIds = snapshot.states
        .filter((state) => state.pinned === true)
        .map((state) => state.id)
      return orderedNumberListsEqual(
        snapshotPinnedTabIds,
        Array.from(pinnedTabIdSetRef.current),
      )
    }
    const reconcile = (snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot) => {
      const acceptedTabRevision = acceptedNativeTabRevisionRef.current
      const acceptedLayoutRevision = acceptedNativeLayoutRevisionRef.current
      const lastFoldedRevision = foldedNativeSnapshotRevisionRef.current
      const staleFoldedSnapshot =
        hasFoldedNativeSnapshotRef.current && snapshot.revision <= lastFoldedRevision
      const supersededPendingSnapshot =
        pendingSnapshot !== null && snapshot.revision <= pendingSnapshot.revision
      const acceptedMembership = nativeSnapshotIdsRef.current
      const replacesAcceptedMembership =
        nativeSnapshotKnownRef.current &&
        !orderedNumberListsEqual(snapshot.ids, acceptedMembership)
      const membershipSnapshotTooOld =
        snapshot.revision < acceptedTabRevision
      const membershipSnapshotIncomplete =
        snapshot.membershipComplete !== true
      const coalesced = reconcileScheduled
      recordBenchmarkEvent('nativeWindowSnapshot.event', {
        acceptedLayoutRevision,
        acceptedTabRevision,
        activeTabId: snapshot.activeTabId,
        causeLabel: snapshot.cause?.label ?? null,
        causeSource: snapshot.cause?.source ?? null,
        coalesced,
        idsCount: snapshot.ids.length,
        layoutRevision: snapshot.layoutRevision,
        revision: snapshot.revision,
        validationIssueCount: snapshot.validation.issues.length,
        valid: snapshot.validation.valid,
      })
      logSidebarDragDebugAlways('native-window-snapshot:event', {
        causeLabel: snapshot.cause?.label ?? null,
        causeOperationId: snapshot.cause?.operationId ?? null,
        causeSource: snapshot.cause?.source ?? null,
        ids: snapshot.ids,
        layoutRevision: snapshot.layoutRevision,
        revision: snapshot.revision,
        visualRows: captureSidebarVisualDebugState(),
      })
      if (sidebarNativeTransactionSnapshotGateRef.current.quarantine(snapshot)) {
        recordBenchmarkEvent('nativeWindowSnapshot.transactionEventQuarantined', {
          operationId: snapshot.cause?.operationId ?? null,
          revision: snapshot.revision,
        })
        logSidebarDragDebugAlways('native-window-snapshot:quarantined', {
          ids: snapshot.ids,
          operationId: snapshot.cause?.operationId ?? null,
          revision: snapshot.revision,
          visualRows: captureSidebarVisualDebugState(),
        })
        return
      }
      if (
        replacesAcceptedMembership &&
        (membershipSnapshotIncomplete || membershipSnapshotTooOld)
      ) {
        recordBenchmarkEvent('nativeWindowSnapshot.membershipReplacementRejected', {
          acceptedCount: acceptedMembership.length,
          acceptedTabRevision,
          incomingCount: snapshot.ids.length,
          membershipComplete: snapshot.membershipComplete === true,
          revision: snapshot.revision,
        })
        return
      }
      if (staleFoldedSnapshot || supersededPendingSnapshot) {
        recordBenchmarkEvent('nativeWindowSnapshot.alreadyFoldedSkipped', {
          causeLabel: snapshot.cause?.label ?? null,
          causeSource: snapshot.cause?.source ?? null,
          lastFoldedRevision,
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          pendingRevision: pendingSnapshot?.revision ?? null,
          revision: snapshot.revision,
        })
        return
      }
      const currentIds = browserDebugRef.current.tabs.map((tab) => tab.tabId)
      const acceptedCreateQuietWindow =
        window.performance.now() < activeCreateSyncQuietUntilMsRef.current
      const acknowledgedCreateIds = snapshot.ids.filter((id) =>
        pendingNativeCreateAckTabIdsRef.current.has(id),
      )
      const acceptedCreateAckSnapshot =
        acknowledgedCreateIds.length > 0 &&
        acceptedCreateQuietWindow &&
        snapshot.validation.valid &&
        isSolNativeNewTabCreateCause(snapshot.cause) &&
        orderedNumberListsEqual(snapshot.ids, nativeSnapshotIdsRef.current)
      if (acceptedCreateAckSnapshot) {
        for (const id of acknowledgedCreateIds) {
          pendingNativeCreateAckTabIdsRef.current.delete(id)
        }
        manager.foldNativeSnapshotStates(snapshot.states, { notify: false })
        acceptSnapshotRevision(snapshot)
        scheduleDeferredSyncTabs(NATIVE_RENDERED_STATE_COALESCE_MS, {
          nativeSnapshot: snapshot,
          reason: 'native-create-ack-canonical-coalesced',
          syncNativeHighlight: false,
        })
        recordBenchmarkEvent('nativeWindowSnapshot.createAckCanonicalFolded', {
          acknowledgedCount: acknowledgedCreateIds.length,
          delayMs: NATIVE_RENDERED_STATE_COALESCE_MS,
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          revision: snapshot.revision,
        })
        return
      }
      const causelessNativeLifecycleSnapshot =
        snapshot.cause?.source === 'native' && !snapshot.cause.label
      if (
        causelessNativeLifecycleSnapshot &&
        acceptedCreateQuietWindow &&
        snapshot.validation.valid &&
        orderedNumberListsEqual(snapshot.ids, currentIds) &&
        snapshot.layoutRevision <= acceptedNativeLayoutRevisionRef.current
      ) {
        const acceptedActiveTabId = activeTabIdRef.current
        manager.foldNativeSnapshotStates(
          snapshot.states.map((state) => ({
            ...state,
            highlighted: state.id === acceptedActiveTabId,
          })),
          { notify: false },
        )
        acceptSnapshotRevision(snapshot)
        scheduleDeferredSyncTabs(NATIVE_RENDERED_STATE_COALESCE_MS, {
          reason: 'native-create-lifecycle-echo-coalesced',
          syncNativeHighlight: false,
        })
        recordBenchmarkEvent('nativeWindowSnapshot.createLifecycleEchoFolded', {
          acceptedActiveTabId,
          acceptedLayoutRevision: acceptedNativeLayoutRevisionRef.current,
          delayMs: NATIVE_RENDERED_STATE_COALESCE_MS,
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          revision: snapshot.revision,
        })
        return
      }
      const currentTabsById = new Map(
        browserDebugRef.current.tabs.map((tab) => [tab.tabId, tab]),
      )
      const snapshotActiveTabId = activeTabIdFromNativeSnapshot(
        snapshot,
        getFocusedLeaf(snapshot.layout as TabSlotsState)?.tabId ?? null,
      )
      const projectedLayout = projectNativeLayoutWithStableSingleTabIdentity(
        snapshot.layout as TabSlotsState,
        snapshot.ids,
        snapshotActiveTabId,
        tabSlotsRef.current,
      )
      let authoritativeTabStateChanged = false
      let renderedTabStateChanged = false
      for (const state of snapshot.states) {
        const tab = currentTabsById.get(state.id)
        if (!tab) {
          authoritativeTabStateChanged = true
          renderedTabStateChanged = true
          continue
        }
        const metadataChanged = state.metadata !== undefined &&
          JSON.stringify(tab.metadata) !== JSON.stringify(state.metadata)
        const lifecycleProjectionChanged =
          tab.frozen !== state.frozen ||
          tab.discarded !== state.discarded ||
          tab.autoDiscardable !== state.autoDiscardable
        const renderedProjectionChanged =
          tab.active !== (state.id === snapshotActiveTabId) ||
          tab.highlighted !== state.highlighted ||
          tab.pinned !== state.pinned ||
          tab.groupId !== state.groupId ||
          tab.needsAttention !== state.needsAttention ||
          tab.audible !== state.audible ||
          tab.muted !== state.muted ||
          (tab.materialized ?? true) !== (state.materialized ?? true) ||
          tab.loading !== state.loading ||
          tab.canGoBack !== state.canGoBack ||
          tab.canGoForward !== state.canGoForward ||
          tab.browserTabId !== state.browserTabId ||
          tab.browserWindowId !== state.browserWindowId ||
          tab.openerTabId !== state.openerTabId ||
          tab.url !== state.url ||
          tab.title !== state.title ||
          metadataChanged
        authoritativeTabStateChanged =
          authoritativeTabStateChanged || lifecycleProjectionChanged || renderedProjectionChanged
        renderedTabStateChanged = renderedTabStateChanged || renderedProjectionChanged
      }
      const nativeGroupSnapshots = snapshot.states.map((state) => ({
        tabId: state.id,
        groupId: typeof state.groupId === 'number' ? state.groupId : -1,
      }))
      const nativeGroups = snapshot.groups.length > 0
        ? buildTabGroupsFromNativeSnapshots(
            nativeGroupSnapshots,
            snapshot.groups,
            tabGroupsRef.current,
          )
        : pruneTabGroups(tabGroupsRef.current, snapshot.ids)
      const projectedGroups = mergeNativeAndProductTabGroups(
        tabGroupsRef.current,
        nativeGroups,
        snapshot.ids,
      )
      const idsMatch = orderedNumberListsEqual(snapshot.ids, currentIds)
      const activeMatches = snapshotActiveTabId === activeTabIdRef.current
      const layoutMatches = tabSlotsStateEqual(tabSlotsRef.current, projectedLayout)
      const groupsMatch = areTabGroupsEqual(tabGroupsRef.current, projectedGroups)
      const snapshotPinnedTabIds = snapshot.states
        .filter((state) => state.pinned === true)
        .map((state) => state.id)
      const pinnedProjectionMatches = orderedNumberListsEqual(
        snapshotPinnedTabIds,
        Array.from(pinnedTabIdSetRef.current),
      )
      const activeContentViewCellMatches =
        activeContentViewRegistry.getActiveCellId() === projectedLayout.focusedCellId
      const structuralProjectionMatches =
        snapshot.validation.valid &&
        idsMatch &&
        activeMatches &&
        layoutMatches &&
        groupsMatch &&
        pinnedProjectionMatches &&
        activeContentViewCellMatches
      const projectionUnchanged =
        structuralProjectionMatches &&
        !authoritativeTabStateChanged &&
        !renderedTabStateChanged
      if (projectionUnchanged) {
        manager.foldNativeSnapshotStates(snapshot.states, { notify: false })
        acceptSnapshotRevision(snapshot)
        recordBenchmarkEvent('nativeWindowSnapshot.projectionUnchangedFolded', {
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          revision: snapshot.revision,
        })
        return
      }
      if (
        structuralProjectionMatches &&
        authoritativeTabStateChanged &&
        !renderedTabStateChanged
      ) {
        manager.foldNativeSnapshotStates(snapshot.states, { notify: false })
        acceptSnapshotRevision(snapshot)
        recordBenchmarkEvent('nativeWindowSnapshot.canonicalLifecycleFolded', {
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          revision: snapshot.revision,
        })
        return
      }
      if (structuralProjectionMatches && renderedTabStateChanged) {
        // Materialization, loading, title, and lifecycle transitions commonly
        // arrive as a short native observer burst after one already-accepted
        // create/activate mutation. The manager cache remains authoritative;
        // debounce only the derived React projection so five snapshots become
        // one concurrent tab/sidebar render instead of one render per edge.
        manager.foldNativeSnapshotStates(snapshot.states, { notify: false })
        acceptSnapshotRevision(snapshot)
        scheduleDeferredSyncTabs(NATIVE_RENDERED_STATE_COALESCE_MS, {
          nativeSnapshot: snapshot,
          reason: 'native-rendered-state-coalesced',
          syncNativeHighlight: false,
        })
        recordBenchmarkEvent('nativeWindowSnapshot.renderedStateFoldedDeferred', {
          delayMs: NATIVE_RENDERED_STATE_COALESCE_MS,
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          revision: snapshot.revision,
        })
        return
      }
      for (const [reason, changed] of [
        ['validation', !snapshot.validation.valid],
        ['ids', !idsMatch],
        ['active', !activeMatches],
        ['tabs', authoritativeTabStateChanged],
        ['renderedTabs', renderedTabStateChanged],
        ['layout', !layoutMatches],
        ['groups', !groupsMatch],
        ['pinnedProjection', !pinnedProjectionMatches],
        ['activeContentViewCell', !activeContentViewCellMatches],
      ] as const) {
        if (changed) {
          recordBenchmarkEvent(`nativeWindowSnapshot.projectionChanged.${reason}`, {
            revision: snapshot.revision,
          })
        }
      }
      pendingSnapshot = snapshot
      if (!snapshot.validation.valid) {
        recordBenchmarkEvent('nativeWindowSnapshot.validationFailed', {
          ids: snapshot.ids.join(','),
          issueCount: snapshot.validation.issues.length,
          issues: JSON.stringify(snapshot.validation.issues).slice(0, 2000),
          layoutRevision: snapshot.layoutRevision,
          revision: snapshot.revision,
        })
        console.warn('[browser-shell] native tab model validation failed', snapshot.validation.issues)
      }
      logTabSelectionDebug('native.currentWindowSnapshotChanged.event', {
        coalesced,
        eventIds: snapshot.ids,
        layoutRevision: snapshot.layoutRevision,
        revision: snapshot.revision,
        validationIssues: snapshot.validation.issues,
      })
      if (reconcileScheduled) return
      const reconcileScheduledAtMs = window.performance.now()
      reconcileScheduled = true
      window.queueMicrotask(() => {
        if (disposed) return
        recordBenchmarkDuration('nativeWindowSnapshot.reconcileMicrotaskDelay', reconcileScheduledAtMs, {
          pendingIdsCount: pendingSnapshot?.ids.length ?? null,
          pendingRevision: pendingSnapshot?.revision ?? null,
        })
        reconcileScheduled = false
        const snapshot = pendingSnapshot
        const ids = snapshot?.ids
        pendingSnapshot = null
        if (snapshot && snapshotStructurallyMatchesCurrentProjection(snapshot)) {
          manager.foldNativeSnapshotStates(snapshot.states, { notify: false })
          acceptSnapshotRevision(snapshot)
          scheduleDeferredSyncTabs(NATIVE_RENDERED_STATE_COALESCE_MS, {
            nativeSnapshot: snapshot,
            reason: 'native-snapshot-revalidated-coalesced',
            syncNativeHighlight: false,
          })
          recordBenchmarkEvent('nativeWindowSnapshot.revalidatedFoldedDeferred', {
            delayMs: NATIVE_RENDERED_STATE_COALESCE_MS,
            idsCount: snapshot.ids.length,
            layoutRevision: snapshot.layoutRevision,
            revision: snapshot.revision,
          })
          return
        }
        logSidebarDragDebugAlways('native-window-snapshot:reconcile-start', {
          causeLabel: snapshot?.cause?.label ?? null,
          causeOperationId: snapshot?.cause?.operationId ?? null,
          ids: ids ?? null,
          revision: snapshot?.revision ?? null,
          visualRows: captureSidebarVisualDebugState(),
        })
        reconcileNativeWindowHandles(
          ids ?? undefined,
          snapshot ?? undefined,
          snapshot
            ? activeTabIdFromNativeSnapshot(
                snapshot,
                getFocusedLeaf(snapshot.layout as TabSlotsState)?.tabId ?? null,
              )
            : undefined,
        )
        logSidebarDragDebugAlways('native-window-snapshot:reconcile-returned', {
          causeLabel: snapshot?.cause?.label ?? null,
          causeOperationId: snapshot?.cause?.operationId ?? null,
          ids: ids ?? null,
          revision: snapshot?.revision ?? null,
          visualRows: captureSidebarVisualDebugState(),
        })
        window.requestAnimationFrame(() => {
          logSidebarDragDebugAlways('native-window-snapshot:animation-frame', {
            causeLabel: snapshot?.cause?.label ?? null,
            causeOperationId: snapshot?.cause?.operationId ?? null,
            ids: ids ?? null,
            revision: snapshot?.revision ?? null,
            visualRows: captureSidebarVisualDebugState(),
          })
        })
      })
    }
    const unsubscribe = getWebContentsNamespace().onCurrentWindowSnapshotChanged(reconcile)
    return () => {
      disposed = true
      pendingSnapshot = null
      unsubscribe()
    }
  }, [
    activeContentViewRegistry,
    enabled,
    logTabSelectionDebug,
    manager,
    reconcileNativeWindowHandles,
    scheduleDeferredSyncTabs,
    webContentsReady,
  ])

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
      recordBenchmarkEvent('nativeWindowLayout.event', {
        focusedCellId: (layout as { focusedCellId?: string | null }).focusedCellId ?? null,
        revision,
      })
      const nextLayout = cloneTabSlotsState(layout as TabSlotsState)
      const decision = evaluateNativeTabLayoutEvent({
        currentLayout: tabSlotsRef.current,
        nextLayout,
        eventRevision: revision,
        acceptedRevision: acceptedNativeLayoutRevisionRef.current,
      })
      logTabSelectionDebug('native.layoutChanged.event', {
        decisionStatus: decision.status,
        gapDetected: decision.gapDetected,
        nextAcceptedRevision: decision.nextAcceptedRevision,
        nextLayout: summarizeTabSlotsForFlickerDebug(nextLayout),
        revision,
        wouldChangeState: decision.wouldChangeState,
      })
      if (decision.gapDetected) {
        // One or more layout events were missed; the incoming layout is
        // still whole, but strip/group state derived from the skipped
        // events may be stale — resync ids/groups from native.
        recordBenchmarkEvent('nativeWindowLayout.revisionGap', {
          acceptedRevision: decision.acceptedRevision,
          eventRevision: decision.eventRevision,
        })
        reconcileNativeWindowHandles()
      }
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
  }, [enabled, logTabSelectionDebug, reconcileNativeWindowHandles, scheduleDeferredNativeLayoutSync, setTabSlots, webContentsReady])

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
    let nativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot
    try {
      nativeSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot(
        getActiveWebContents() ?? undefined,
      )
    } catch (error) {
      console.error('[browser-shell] refused to persist without a native tab snapshot', error)
      return false
    }
    const nativeHandleById = new Map(nativeSnapshot.handles.map((handle) => [handle.id, handle]))
    const productTabs = browser.tabs.map((tab) => {
      const chatRestore = getTabChatRestoreMetadata?.(tab) ?? undefined
      const metadata = tabMetadataWithChatRestore(
        metadataWithoutDeferredNewtab(tab.metadata),
        chatRestore,
      )
      const nativeHandle = nativeHandleById.get(tab.tabId)
      // History is browser state, but it is intentionally not part of every
      // current-window snapshot because serializing it would add synchronous
      // Mojo work to tab switching and reorder. Persistence is already
      // debounced and off the visual hot path, so read the authoritative
      // NavigationController here instead of trusting the UI projection's
      // last switch-time cache.
      const navigationHistory = nativeHandle
        ? navigationHistorySnapshotForWebContents(nativeHandle)
        : tab.navigationHistory
      return {
        ...tab,
        navigationHistory,
        metadata: metadataWithSolCoreSurfaceInstanceForInternalPageUrl(metadata, tab.url),
      }
    })

    const excludedTabIds = agentTabsOwnershipStore.ownedTabIds()
    const projection = projectNativeTabSessionSnapshot(
      {
        ids: nativeSnapshot.ids,
        states: nativeSnapshot.states,
        groups: nativeSnapshot.groups,
        layout: nativeSnapshot.layout as TabSlotsState,
        validation: nativeSnapshot.validation,
      },
      productTabs,
      tabGroups,
      { excludeTabIds: excludedTabIds },
    )
    if (!projection.ok) {
      console.error('[browser-shell] refused to persist an incomplete native tab snapshot', {
        issues: projection.issues,
        revision: nativeSnapshot.revision,
      })
      return false
    }

    const snapshot = serializeTabGroupsSnapshot(
      projection.value.tabs,
      projection.value.groups,
      projection.value.activeTabId,
      // Agent-owned pages belong to their conversation, not the window:
      // they never enter the restored session.
      {
        excludeTabIds: excludedTabIds,
        layout: projection.value.layout,
      },
    )
    return savePersistedTabGroupsSnapshot(snapshot)
  }, [browser.ready, browser.tabs, getActiveWebContents, getTabChatRestoreMetadata, offTheRecord, tabGroups])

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
        recordBenchmarkEvent('activeWebContents.observeState.staleSkipped', {
          observedTabId: currentActiveTabId,
          refActiveTabId: activeTabIdRef.current,
        })
        return
      }
      const observedUrl = state.url || ''
      const observedMetadata =
        state.metadata ??
        manager.observedState(activeWebContents)?.metadata ??
        (activeWebContents as BrowserWebContentsHandle).metadata
      // Guarded read: a stale deferred-newtab stamp must not keep projecting
      // the newtab target url/title after the tab has really navigated.
      const deferredNewtab = readActiveDeferredNewtabMetadata(observedMetadata, observedUrl)
      const projectedObservedUrl = deferredNewtab?.targetUrl ?? observedUrl
      const previousObservedUrl =
        observedActiveTabUrlByIdRef.current.get(currentActiveTabId) ?? ''
      const observedUrlChanged = Boolean(
        previousObservedUrl &&
        projectedObservedUrl &&
        previousObservedUrl !== projectedObservedUrl,
      )
      observedActiveTabUrlByIdRef.current.set(currentActiveTabId, projectedObservedUrl)
      const userFacingObservedUrl = toUserFacingInternalPageUrl(projectedObservedUrl)
      if (newtabCommands.observeStateUrl(observedUrl)) return

      const observedAtMs = window.performance.now()
      recordBenchmarkEvent('activeWebContents.observeState.received', {
        canGoBack: Boolean(state.canGoBack),
        canGoForward: Boolean(state.canGoForward),
        deferredNewtab: Boolean(deferredNewtab),
        loading: Boolean(state.loading),
        loadProgress: typeof state.loadProgress === 'number' ? state.loadProgress : null,
        observedUrlChanged,
        tabId: currentActiveTabId,
        titleLength: state.title?.length ?? 0,
        url: userFacingObservedUrl || observedUrl || '',
      })
      const currentBrowser = browserDebugRef.current
      const currentLoading = Boolean(state.loading)
      const currentLoadProgress = typeof state.loadProgress === 'number'
        ? state.loadProgress
        : currentLoading
          ? 0.1
          : currentBrowser.loadProgress
      const currentCanGoBack = Boolean(state.canGoBack)
      const currentCanGoForward = Boolean(state.canGoForward)
      const currentDevToolsOpened = typeof state.devToolsOpened === 'boolean'
        ? state.devToolsOpened
        : currentBrowser.devToolsOpened
      const currentTitle = state.title || (deferredNewtab ? DEFAULT_CHAT_CHROME_TITLE : currentBrowser.title)
      const currentUrl = userFacingObservedUrl || currentBrowser.currentUrl
      const currentTab = currentBrowser.tabs.find((tab) => tab.tabId === currentActiveTabId)
      const currentTabChanged = Boolean(
        currentTab && (
          currentTab.url !== currentUrl ||
          currentTab.title !== currentTitle ||
          currentTab.loading !== currentLoading ||
          currentTab.loadProgress !== currentLoadProgress ||
          currentTab.canGoBack !== currentCanGoBack ||
          currentTab.canGoForward !== currentCanGoForward ||
          currentTab.devToolsOpened !== currentDevToolsOpened
        ),
      )
      const currentSummaryChanged =
        !currentBrowser.ready ||
        currentBrowser.loading !== currentLoading ||
        currentBrowser.loadProgress !== currentLoadProgress ||
        currentBrowser.canGoBack !== currentCanGoBack ||
        currentBrowser.canGoForward !== currentCanGoForward ||
        currentBrowser.devToolsOpened !== currentDevToolsOpened ||
        currentBrowser.currentUrl !== currentUrl ||
        currentBrowser.title !== currentTitle
      if (!currentSummaryChanged && !currentTabChanged) {
        recordBenchmarkEvent('activeWebContents.observeState.unchangedSkipped', {
          tabId: currentActiveTabId,
        })
        return
      }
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
            const title = state.title || (deferredNewtab ? DEFAULT_CHAT_CHROME_TITLE : prev.title)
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
    manager,
    scheduleActiveContentViewFocus,
    syncTabs,
  ])

  const loadAddress = React.useCallback(
    async (rawValue: string, options?: BrowserTabActionOptions) => {
      const wc = getTargetWebContents(options)
      if (!wc || wc.isDestroyed) return null

      const target = resolveTargetUrl(rawValue, initialUrl)
      if (!target) return null
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        newtabPresentationSeed,
      )
      const displayTarget = toUserFacingInternalPageUrl(loadTarget)
      clearAutoLastTabReplacement('tab-address-load', wc.id)

      if (!options?.tabId || options.tabId === activeTabId) {
        setBrowser((prev) => ({ ...prev, currentUrl: displayTarget, loading: true }))
      }

      const typed = wc as BrowserWebContentsHandle
      clearDeferredNewtabForNavigation(wc, loadTarget, 'load-address')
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
    [
      activeTabId,
      clearAutoLastTabReplacement,
      clearDeferredNewtabForNavigation,
      getTargetWebContents,
      initialUrl,
      newtabPresentationSeed,
      scheduleActiveContentViewFocus,
    ],
  )

  const replaceAddressInPlace = React.useCallback(
    async (rawValue: string, options?: BrowserTabActionOptions & { chatId?: string | null }) => {
      const wc = getTargetWebContents(options)
      if (!wc || wc.isDestroyed) return null

      const target = resolveTargetUrl(rawValue, initialUrl)
      if (!target) return null
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        newtabPresentationSeed,
      )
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
    [activeTabId, clearAutoLastTabReplacement, getTargetWebContents, initialUrl, loadAddress, newtabPresentationSeed, scheduleActiveContentViewFocus, syncTabs],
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

  /**
   * Present an acked warm newtab surface as the new active tab (warm-adopt
   * primary path). Mirrors createTab's synchronous post-open bookkeeping —
   * the native promote appended the tab like a native append create. Warm and
   * cold blank-tab creation share the same durable omnibox-focus intent after
   * native activation, so no timer can steal immediate typing into the guest.
   */
  const adoptWarmNewtabSurfaceNow = React.useCallback((handle: WebContentsHandle) => {
    const adoptStartedAtMs = window.performance.now()
    clearAutoLastTabReplacement('tab-created')
    // Same interaction quiet window as createActiveTab: a competing
    // manager-snapshot sync must not re-resolve the active tab mid-adopt.
    activeCreateSyncQuietUntilMsRef.current = Math.max(
      activeCreateSyncQuietUntilMsRef.current,
      window.performance.now() + ACTIVE_CREATE_SYNC_QUIET_MS,
    )
    const result = manager.adoptWarmNewtabSurface(handle, {
      cause: { source: 'sol', label: 'runtime.adopt-warm-newtab' },
    })
    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      result.acceptedRevision,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      result.acceptedLayoutRevision,
    )
    // Fold the promote's authoritative strip order into the snapshot refs so
    // later syncs can never resolve display ids that omit the adopted tab.
    if (nativeSnapshotKnownRef.current && result.ids && result.ids.length > 0) {
      nativeSnapshotIdsRef.current = [...result.ids]
      nativeSnapshotRevisionRef.current = Math.max(
        nativeSnapshotRevisionRef.current,
        result.acceptedRevision,
      )
    }
    activeTabIdRef.current = handle.id
    const nextLayout = appendTabsToSlots(tabSlotsRef.current, [handle.id], handle.id)
    tabSlotsRef.current = nextLayout
    activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
      deferNotificationUntilBound: true,
    })
    const createdTab = tabFromWebContents(
      handle,
      handle.id,
      manager.observedState(handle),
      pinnedTabIdSetRef.current.has(handle.id),
      tabDisplayMetadataRef.current[handle.id],
      { allowNativeFallback: false },
    )
    // The native viewport has already switched to the warm surface. Enqueue
    // the accepted identity at normal priority so it can reach the next frame
    // before the background repeat-tab batch; do not force a root flush and
    // do not demote the user-visible mutation to a starvable transition.
    const projectionEnqueueStartedAtMs = window.performance.now()
    setActiveTabId(handle.id)
    setTabSlots(nextLayout)
    setBrowser((prev) => browserStateWithProjectedTabs(
      prev,
      projectCreatedTabs(prev.tabs, [{ tab: createdTab, index: result.index }], handle.id),
      handle.id,
    ))
    recordBenchmarkDuration('warmNewtab.adopt.projectionEnqueued', projectionEnqueueStartedAtMs, {
      tabId: handle.id,
    })
    nativeDeferredNewtabFocusTabIdRef.current = handle.id
    scheduleBlankTabAddressBarFocus(handle.id, { traceId: 'warm-newtab-adopt' })
    recordBenchmarkDuration('warmNewtab.adopt.present', adoptStartedAtMs, {
      activeTabIdAfter: activeTabIdRef.current,
      tabId: handle.id,
    })
  }, [
    activeContentViewRegistry,
    clearAutoLastTabReplacement,
    manager,
    scheduleBlankTabAddressBarFocus,
    setTabSlots,
  ])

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
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        newtabPresentationSeed,
      )
      // Active newtab creates use the same native model as Cmd+T: the tab is
      // born at the resolved newtab URL with its surface metadata already
      // stamped. Do not route active tabs through the blank prewarm/deferred
      // load path; a missed highlight gate leaves the selected tab blank.
      const isActiveBlankNewtabCreate = activate && isBlankTabCreation
      const nativeLoadTarget = loadTarget
      const newtabMetadata = isActiveBlankNewtabCreate
        ? metadataWithSolCoreSurfaceInstanceForInternalPageUrl(undefined, loadTarget)
        : undefined
      const newtabInitialObservedState = isActiveBlankNewtabCreate
        ? {
            url: loadTarget,
            title: DEFAULT_CHAT_CHROME_TITLE,
            loading: false,
            loadProgress: 1,
            canGoBack: false,
            canGoForward: false,
            ...(newtabMetadata !== undefined ? { metadata: newtabMetadata } : {}),
          } satisfies WebContentsObservedState
        : undefined
      clearAutoLastTabReplacement('tab-created')

      const wc = manager.open(nativeLoadTarget, {
        active: activate,
        placement: options.placement,
        group: options.group,
        pinned: options.pinned,
        ...(newtabMetadata !== undefined ? { metadata: newtabMetadata } : {}),
        ...(newtabInitialObservedState ? { initialObservedState: newtabInitialObservedState } : {}),
      })
      logTabSelectionDebug('createTab.opened', {
        activate,
        immediateNewtab: isActiveBlankNewtabCreate,
        loadTarget,
        managerIds: manager.list().map((handle) => handle.id),
        nativeLoadTarget,
        pinned: options.pinned ?? false,
        tabId: wc.id,
      })
      if (activate) {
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
      newtabPresentationSeed,
      scheduleActiveContentViewFocus,
      scheduleBlankTabAddressBarFocus,
      syncTabs,
      webContentsReady,
    ],
  )
  openUrlInTabRef.current = (url: string) => createTab(url, true)

  const createActiveTab = React.useCallback(
    async (
      rawValue?: string,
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
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        newtabPresentationSeed,
      )
      // Active newtab creates use the same native model as Cmd+T: the tab is
      // born at the resolved newtab URL with its surface metadata already
      // stamped. Do not route active tabs through the blank prewarm/deferred
      // load path; a missed highlight gate leaves the selected tab blank.
      const isActiveBlankNewtabCreate = isBlankTabCreation
      const nativeLoadTarget = loadTarget
      const newtabMetadata = isActiveBlankNewtabCreate
        ? metadataWithSolCoreSurfaceInstanceForInternalPageUrl(undefined, loadTarget)
        : undefined
      const newtabInitialObservedState = isActiveBlankNewtabCreate
        ? {
            url: loadTarget,
            title: DEFAULT_CHAT_CHROME_TITLE,
            loading: false,
            loadProgress: 1,
            canGoBack: false,
            canGoForward: false,
            ...(newtabMetadata !== undefined ? { metadata: newtabMetadata } : {}),
          } satisfies WebContentsObservedState
        : undefined
      clearAutoLastTabReplacement('tab-created')

      const interactionStartedAtMs = window.performance.now()
      const previousActiveTabId = activeTabIdRef.current
      const tabCountBefore = manager.list().length
      const traceId = beginBenchmarkInteractionTrace('tabs.create-active', {
        isBlankTabCreation,
        immediateNewtab: isActiveBlankNewtabCreate,
        previousActiveTabId,
        rawValueProvided: trimmedRawValue.length > 0,
        tabCountBefore,
        nativeLoadTarget,
        targetUrl: loadTarget,
      })
      recordBenchmarkEvent('createActiveTab.start', {
        immediateNewtab: isActiveBlankNewtabCreate,
        isBlankTabCreation,
        nativeLoadTarget,
        previousActiveTabId,
        tabCountBefore,
        targetUrl: loadTarget,
        traceId,
      })
      activeCreateSyncQuietUntilMsRef.current = Math.max(
        activeCreateSyncQuietUntilMsRef.current,
        window.performance.now() + ACTIVE_CREATE_SYNC_QUIET_MS,
      )
      const managerRequestStartedAtMs = window.performance.now()
      const result = await manager.requestCreateActiveTab(nativeLoadTarget, {
        cause: { source: 'sol', label: 'runtime.create-active-tab', operationId: traceId },
        placement: options.placement,
        group: options.group,
        pinned: options.pinned,
        ...(newtabMetadata !== undefined ? { metadata: newtabMetadata } : {}),
        ...(newtabInitialObservedState ? { initialObservedState: newtabInitialObservedState } : {}),
      })
      recordBenchmarkDuration('createActiveTab.managerRequest', managerRequestStartedAtMs, {
        acceptedLayoutRevision: result.acceptedLayoutRevision,
        acceptedRevision: result.acceptedRevision,
        immediateNewtab: isActiveBlankNewtabCreate,
        forkTiming: result.timing,
        nativeLoadTarget,
        snapshotDeferred: result.snapshotDeferred === true,
        tabCountAfterNative: result.ids?.length ?? result.snapshot?.ids.length ?? manager.list().length,
        targetUrl: loadTarget,
        traceId,
      })
      const wc = result.tab
      const orderedTabIds = result.ids ?? result.snapshot?.ids ?? manager.list().map((handle) => handle.id)
      logTabSelectionDebug('createActiveTab.opened', {
        immediateNewtab: isActiveBlankNewtabCreate,
        loadTarget,
        managerIds: manager.list().map((handle) => handle.id),
        nativeLoadTarget,
        pinned: options.pinned ?? false,
        snapshotDeferred: result.snapshotDeferred === true,
        tabId: wc.id,
      })

      activeTabIdRef.current = wc.id
      const nextLayout = benchmarkTime('createActiveTab.layoutProjection', () => {
        const nextLayoutBase = result.snapshot
          ? cloneTabSlotsState(result.snapshot.layout as TabSlotsState)
          : tabSlotsFromTabIds(orderedTabIds, wc.id, tabSlotsRef.current)
        return setActiveTabSlot(nextLayoutBase, wc.id)
      }, {
        orderedTabCount: orderedTabIds.length,
        snapshotDeferred: result.snapshotDeferred === true,
        tabId: wc.id,
        traceId,
      })
      tabSlotsRef.current = nextLayout
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        result.acceptedRevision,
        result.snapshot?.revision ?? 0,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        result.acceptedLayoutRevision,
        result.snapshot?.layoutRevision ?? 0,
      )
      activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId)
      const snapshotStatesById = result.snapshot
        ? new Map(result.snapshot.states.map((state) => [state.id, state]))
        : new Map<number, ElectronWebContentsObservedState & { id: number }>()
      const createdTab = tabFromWebContents(
        wc,
        wc.id,
        manager.observedState(wc) ?? snapshotStatesById.get(wc.id),
        pinnedTabIdSetRef.current.has(wc.id),
        tabDisplayMetadataRef.current[wc.id],
        { allowNativeFallback: false },
      )

      const reactCommitStartedAtMs = window.performance.now()
      unstable_batchedUpdates(() => {
        setActiveTabId(wc.id)
        setTabSlots(nextLayout)
        setBrowser((prev) => {
          return benchmarkTime(
            'createActiveTab.setBrowser.reducer',
            () => {
              // Clear active/highlighted on every other tab, not just the
              // pre-await active tab: a switchTab committing while the create
              // request was in flight can leave a different tab active.
              const nextTabs = prev.tabs
                .filter((tab) => tab.tabId !== wc.id)
                .map((tab) => (
                  tab.active || tab.highlighted
                    ? { ...tab, active: false, highlighted: false }
                    : tab
                ))
              const nativeInsertIndex = typeof result.index === 'number' && result.index >= 0
                ? result.index
                : orderedTabIds.indexOf(wc.id)
              const insertIndex = nativeInsertIndex >= 0
                ? Math.max(0, Math.min(nextTabs.length, nativeInsertIndex))
                : nextTabs.length
              nextTabs.splice(insertIndex, 0, createdTab)

              const next = {
                ...prev,
                ready: nextTabs.length > 0,
                loading: createdTab.loading,
                loadProgress: createdTab.loadProgress,
                canGoBack: createdTab.canGoBack,
                canGoForward: createdTab.canGoForward,
                devToolsOpened: createdTab.devToolsOpened,
                tabs: nextTabs,
                currentUrl: createdTab.url || prev.currentUrl,
                title: createdTab.title || prev.title,
              }
              return browserStatesEqual(prev, next) ? prev : next
            },
            { tabId: wc.id, tabCount: orderedTabIds.length, traceId },
          )
        })
      })
      recordBenchmarkDuration('createActiveTab.reactStateEnqueue', reactCommitStartedAtMs, {
        orderedTabCount: orderedTabIds.length,
        tabId: wc.id,
        traceId,
      })
      window.queueMicrotask(() => {
        recordBenchmarkDuration('createActiveTab.microtaskAfterStateEnqueue', reactCommitStartedAtMs, {
          orderedTabCount: orderedTabIds.length,
          tabId: wc.id,
          traceId,
        })
      })
      window.requestAnimationFrame(() => {
        recordBenchmarkDuration('createActiveTab.nextAnimationFrameAfterStateEnqueue', reactCommitStartedAtMs, {
          orderedTabCount: orderedTabIds.length,
          tabId: wc.id,
          traceId,
        })
      })
      scheduleDeferredSyncTabs(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
        reason: 'create-active-tab-native-snapshot',
        syncNativeHighlight: false,
      })
      recordBenchmarkEvent('createActiveTab.deferredSyncScheduled', {
        delayMs: BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS,
        tabId: wc.id,
        traceId,
      })
      if (isBlankTabCreation) {
        scheduleBlankTabAddressBarFocus(wc.id, { traceId })
        recordBenchmarkEvent('createActiveTab.focusScheduled', {
          focusTarget: 'address-bar',
          tabId: wc.id,
          traceId,
        })
      } else {
        scheduleActiveContentViewFocus({
          reason: 'active-tab-create',
          targetTabId: wc.id,
          targetUrl: loadTarget,
        })
        recordBenchmarkEvent('createActiveTab.focusScheduled', {
          focusTarget: 'content-view',
          tabId: wc.id,
          targetUrl: loadTarget,
          traceId,
        })
      }
      recordBenchmarkDuration('createActiveTab.total', interactionStartedAtMs, {
        orderedTabCount: orderedTabIds.length,
        snapshotDeferred: result.snapshotDeferred === true,
        tabId: wc.id,
        traceId,
      })
      endBenchmarkInteractionTrace(traceId, {
        orderedTabCount: orderedTabIds.length,
        snapshotDeferred: result.snapshotDeferred === true,
        tabId: wc.id,
      })
      return wc.id
    },
    [
      activeContentViewRegistry,
      clearAutoLastTabReplacement,
      initialUrl,
      logTabSelectionDebug,
      manager,
      newtabPresentationSeed,
      scheduleActiveContentViewFocus,
      scheduleBlankTabAddressBarFocus,
      scheduleDeferredSyncTabs,
      setTabSlots,
      webContentsReady,
    ],
  )

  const createOrAdoptActiveTab = React.useCallback(
    async (
      rawValue?: string,
      options: {
        source?: string
        onAccepted?: () => void
        onOutcome?: (outcome: ActiveTabOpenOutcome) => void
      } = {},
    ): Promise<{ outcome: ActiveTabOpenOutcome; tabId: number | null }> => {
      const isBlankTabCreation = (rawValue?.trim() ?? '').length === 0
      const keeper = isBlankTabCreation ? warmNewtabKeeperRef.current : null
      let accepted = false
      const acceptOwnership = () => {
        if (accepted) return
        accepted = true
        options.onAccepted?.()
      }
      recordBenchmarkEvent('warmNewtab.createOrAdopt.start', {
        keeperReady: keeper?.isReady() === true,
        source: options.source ?? 'runtime',
      })

      if (keeper) {
        try {
          if (await keeper.adopt({ onReserved: acceptOwnership })) {
            const tabId = activeTabIdRef.current
            options.onOutcome?.('adopted')
            recordBenchmarkEvent('warmNewtab.createOrAdopt.complete', {
              outcome: 'adopted',
              source: options.source ?? 'runtime',
              tabId,
            })
            return { outcome: 'adopted', tabId }
          }
        } catch (error) {
          console.warn('[browser-shell] warm newtab adopt threw; using cold path', error)
        }
      }

      // Announce the cold-path decision before awaiting native creation. The
      // main-process Cmd+T safety timer must stand down once renderer fallback
      // has begun, even if WebContents creation itself is temporarily slow.
      acceptOwnership()
      const tabId = await createActiveTab(rawValue)
      options.onOutcome?.('created')
      recordBenchmarkEvent('warmNewtab.createOrAdopt.complete', {
        outcome: 'created',
        source: options.source ?? 'runtime',
        tabId,
      })
      return { outcome: 'created', tabId }
    },
    [createActiveTab],
  )

  // Warm newtab surface keeper (blank-newtab primary path): one hidden, detached,
  // already-navigated + painted chat surface per window, adopted on the
  // first request of a burst via the reset-identity handshake. Latest-ref the
  // volatile callbacks so the keeper's lifetime is the runtime's, not any
  // callback identity's.
  const warmNewtabDepsRef = React.useRef({ adoptWarmNewtabSurfaceNow })
  warmNewtabDepsRef.current = { adoptWarmNewtabSurfaceNow }
  React.useEffect(() => {
    if (!enabled || !webContentsReady || !newtabPresentationSeed) return
    const warmSurfaceApi = window.browserShell?.warmNewtabSurface
    if (!warmSurfaceApi) return
    warmSurfaceApi.notifyAvailability?.({
      ready: false,
      presentationSeed: newtabPresentationSeed,
    })
    if (warmSurfaceApi.isDisabled?.()) return
    if (typeof window.webContents?.promoteDetachedTab !== 'function') return
    // Only the sol-core chat surface participates: the handshake resets a
    // stateful chat app, so shells whose newtab target is anything else
    // keep the cold path.
    const newtabTarget = withCurrentNewtabPresentation(
      resolveInternalPageAlias(initialUrl || ''),
      newtabPresentationSeed,
    )
    if (parseSolCoreSurfaceUrl(newtabTarget)?.surfaceName !== 'chat') return

    const keeper = new WarmNewtabSurfaceKeeper<WarmNewtabRuntimeHandle>({
      createSurface: () => manager.createDetachedWarmNewtabSurface(newtabTarget) as WarmNewtabRuntimeHandle,
      adoptSurface: (handle) => warmNewtabDepsRef.current.adoptWarmNewtabSurfaceNow(handle),
      installHostBridge: (handle) => installSolCoreSurfaceHostApiBridge(
        handle as Parameters<typeof installSolCoreSurfaceHostApiBridge>[0],
      ),
      presentationGeneration: newtabPresentationSeed.generation,
      onAvailabilityChanged: (ready, webContentsId) => {
        warmSurfaceApi.notifyAvailability?.({
          ready,
          ...(ready && webContentsId ? { webContentsId } : {}),
          presentationSeed: newtabPresentationSeed,
        })
        recordBenchmarkEvent('warmNewtab.availability.changed', { ready, webContentsId })
      },
    })
    warmNewtabKeeperRef.current = keeper
    keeper.ensureWarmSurface()
    const unsubscribeBurstStarted = warmSurfaceApi.onBurstStarted?.((payload) => {
      const requestId = payload?.requestId ?? ''
      keeper.holdRefill(requestId)
      recordBenchmarkEvent('warmNewtab.burstStarted', {
        requestId: requestId || null,
      })
    })
    const unsubscribePromotionRejected = warmSurfaceApi.onPromotionRejected?.((payload) => {
      const webContentsId = Number(payload?.webContentsId)
      if (!Number.isInteger(webContentsId) || webContentsId <= 0) return
      const rejected = keeper.rejectPromotedSurface(webContentsId)
      recordBenchmarkEvent('warmNewtab.promotionRejected', {
        rejected,
        webContentsId,
      })
    })
    const unsubscribeBurstSettled = warmSurfaceApi.onBurstSettled?.((payload) => {
      const requestId = payload?.requestId ?? ''
      keeper.releaseRefill(requestId)
      recordBenchmarkEvent('warmNewtab.burstSettled', {
        requestId: requestId || null,
      })
    })
    return () => {
      unsubscribeBurstStarted?.()
      unsubscribePromotionRejected?.()
      unsubscribeBurstSettled?.()
      if (warmNewtabKeeperRef.current === keeper) {
        warmNewtabKeeperRef.current = null
      }
      keeper.dispose()
      warmSurfaceApi.notifyAvailability?.({
        ready: false,
        presentationSeed: newtabPresentationSeed,
      })
    }
  }, [enabled, initialUrl, manager, newtabPresentationSeed, webContentsReady])

  const createBlankTabs = React.useCallback(
    async (count: number): Promise<number[]> => {
      const requestedCount = Math.max(0, Math.floor(Number(count) || 0))
      if (!webContentsReady || requestedCount <= 0) return []
      const target = resolveTargetUrl('', initialUrl)
      if (!target) return []
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        newtabPresentationSeed,
      )
      const nativeLoadTarget = DEFERRED_NEWTAB_PLACEHOLDER_URL
      // Every burst tab carries its native deferred target. Chromium keeps
      // background tabs at about:blank and consumes that target on first
      // activation; the final highlighted tab loads immediately.
      const deferredMetadata = metadataWithDeferredNewtab(undefined, loadTarget, window.performance.now())
      const deferredInitialObservedState = {
        url: loadTarget,
        title: DEFAULT_CHAT_CHROME_TITLE,
        loading: false,
        loadProgress: 1,
        canGoBack: false,
        canGoForward: false,
        ...(deferredMetadata !== undefined ? { metadata: deferredMetadata } : {}),
      } satisfies WebContentsObservedState
      clearAutoLastTabReplacement('tabs-batch-created')

      const interactionStartedAtMs = window.performance.now()
      const previousActiveTabId = activeTabIdRef.current
      const tabCountBefore = manager.list().length
      const traceId = beginBenchmarkInteractionTrace('tabs.create-active-batch', {
        deferredNewtab: true,
        previousActiveTabId,
        requestedCount,
        tabCountBefore,
        targetUrl: loadTarget,
      })
      activeCreateSyncQuietUntilMsRef.current = Math.max(
        activeCreateSyncQuietUntilMsRef.current,
        window.performance.now() + ACTIVE_CREATE_SYNC_QUIET_MS,
      )
      const managerRequestsStartedAtMs = window.performance.now()
      const createdTabIds: number[] = []
      let activeCreatedTab: WebContentsHandle | null = null
      let lastResult: Awaited<ReturnType<typeof manager.requestCreateActiveTabs>> | null = null

      for (let offset = 0; offset < requestedCount; offset += BLANK_TAB_BATCH_CREATE_CHUNK_SIZE) {
        const chunkStartedAtMs = window.performance.now()
        const chunkCount = Math.min(BLANK_TAB_BATCH_CREATE_CHUNK_SIZE, requestedCount - offset)
        const isFinalChunk = offset + chunkCount >= requestedCount
        const result = await manager.requestCreateActiveTabs(
          Array.from({ length: chunkCount }, () => nativeLoadTarget),
          {
            cause: { source: 'sol', label: 'runtime.create-active-tabs', operationId: traceId },
            ...(deferredMetadata !== undefined ? { metadata: deferredMetadata } : {}),
            initialObservedState: deferredInitialObservedState,
            deferredLoadUrl: loadTarget,
            deferredLoadDelayMs: isFinalChunk ? 0 : ACTIVE_CREATE_SYNC_QUIET_MS,
            deferredLoadOnlyIfHighlighted: true,
          },
        )
        lastResult = result
        const chunkCreatedTabIds = result.tabs.map((tab) => tab.id)
        createdTabIds.push(...chunkCreatedTabIds)
        activeCreatedTab = result.tabs[result.tabs.length - 1] ?? activeCreatedTab
        if (activeCreatedTab) {
          activeTabIdRef.current = activeCreatedTab.id
          const nextLayout = setActiveTabSlot(
            cloneTabSlotsState(result.snapshot.layout as TabSlotsState),
            activeCreatedTab.id,
          )
          tabSlotsRef.current = nextLayout
          acceptedNativeTabRevisionRef.current = Math.max(
            acceptedNativeTabRevisionRef.current,
            result.acceptedRevision,
            result.snapshot.revision,
          )
          acceptedNativeLayoutRevisionRef.current = Math.max(
            acceptedNativeLayoutRevisionRef.current,
            result.acceptedLayoutRevision,
            result.snapshot.layoutRevision,
          )
          activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId)
          const activeCreatedTabId = activeCreatedTab.id
          const snapshotStatesById = new Map(
            result.snapshot.states.map((state) => [state.id, state]),
          )
          const createdTabsById = new Map(
            result.tabs.map((tab) => [
              tab.id,
              tabFromWebContents(
                tab,
                activeCreatedTabId,
                manager.observedState(tab) ?? snapshotStatesById.get(tab.id),
                pinnedTabIdSetRef.current.has(tab.id),
                tabDisplayMetadataRef.current[tab.id],
                { allowNativeFallback: false },
              ),
            ]),
          )
          unstable_batchedUpdates(() => {
            setActiveTabId(activeCreatedTabId)
            setTabSlots(nextLayout)
            setBrowser((prev) => {
              return benchmarkTime(
                'createActiveTabs.setBrowser.reducer',
                () => {
                  const previousTabsById = new Map(prev.tabs.map((tab) => [tab.tabId, tab]))
                  const nextTabs: BrowserTab[] = []
                  for (const tabId of result.snapshot.ids) {
                    const createdTab = createdTabsById.get(tabId)
                    const previousTab = previousTabsById.get(tabId)
                    const tab = createdTab ?? previousTab
                    if (!tab) continue
                    const active = tabId === activeCreatedTabId
                    nextTabs.push(
                      tab.active === active && tab.highlighted === active
                        ? tab
                        : {
                            ...tab,
                            active,
                            highlighted: active,
                          },
                    )
                  }
                  const activeTab = nextTabs.find((tab) => tab.active) ?? null
                  const next = {
                    ...prev,
                    ready: nextTabs.length > 0,
                    loading: Boolean(activeTab?.loading),
                    loadProgress: activeTab?.loadProgress ?? 1,
                    canGoBack: Boolean(activeTab?.canGoBack),
                    canGoForward: Boolean(activeTab?.canGoForward),
                    devToolsOpened: Boolean(activeTab?.devToolsOpened),
                    tabs: nextTabs,
                    currentUrl: activeTab?.url || prev.currentUrl,
                    title: activeTab?.title || prev.title,
                  }
                  return browserStatesEqual(prev, next) ? prev : next
                },
                {
                  activeTabId: activeCreatedTabId,
                  chunkCount,
                  orderedTabCount: result.snapshot.ids.length,
                  requestedCount,
                  traceId,
                },
              )
            })
          })
        }
        recordBenchmarkDuration('createActiveTabs.chunk', chunkStartedAtMs, {
          chunkCount,
          chunkIndex: Math.floor(offset / BLANK_TAB_BATCH_CREATE_CHUNK_SIZE),
          createdTabIds: chunkCreatedTabIds,
          requestedCount,
          tabCountAfterNative: result.snapshot.ids.length,
          traceId,
        })
        if (offset + chunkCount < requestedCount) {
          await new Promise<void>((resolve) => {
            window.requestAnimationFrame(() => resolve())
          })
        }
      }

      recordBenchmarkDuration('createActiveTabs.managerRequest', managerRequestsStartedAtMs, {
        acceptedLayoutRevision: lastResult?.acceptedLayoutRevision ?? 0,
        acceptedRevision: lastResult?.acceptedRevision ?? 0,
        chunkSize: BLANK_TAB_BATCH_CREATE_CHUNK_SIZE,
        requestedCount,
        tabCountAfterNative: lastResult?.snapshot.ids.length ?? manager.list().length,
        traceId,
      })
      if (!activeCreatedTab || !lastResult) {
        endBenchmarkInteractionTrace(traceId, {
          requestedCount,
          result: 'no-created-tabs',
        })
        return []
      }

      scheduleDeferredSyncTabs(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
        reason: 'create-active-tabs-native-snapshot',
        syncNativeHighlight: false,
      })
      scheduleBlankTabAddressBarFocus(activeCreatedTab.id, { traceId })
      recordBenchmarkEvent('deferredNewtab.nativeMaterializeScheduled', {
        delayMs: 0,
        tabId: activeCreatedTab.id,
        targetUrl: loadTarget,
        traceId,
      })
      recordBenchmarkDuration('createActiveTabs.total', interactionStartedAtMs, {
        activeTabId: activeCreatedTab.id,
        createdTabIds,
        chunkSize: BLANK_TAB_BATCH_CREATE_CHUNK_SIZE,
        requestedCount,
        tabCountAfter: lastResult.snapshot.ids.length,
        traceId,
      })
      endBenchmarkInteractionTrace(traceId, {
        activeTabId: activeCreatedTab.id,
        createdTabIds,
        requestedCount,
      })
      return createdTabIds
    },
    [
      activeContentViewRegistry,
      clearAutoLastTabReplacement,
      initialUrl,
      manager,
      newtabPresentationSeed,
      scheduleBlankTabAddressBarFocus,
      scheduleDeferredSyncTabs,
      setTabSlots,
      webContentsReady,
    ],
  )

  const createInactiveTabForSplit = React.useCallback(
    async (rawValue?: string) => {
      if (!webContentsReady) {
        return null
      }
      const target = resolveTargetUrl(rawValue?.trim() || '', initialUrl)
      if (!target) {
        return null
      }
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        newtabPresentationSeed,
      )
      clearAutoLastTabReplacement('split-tab-created')
      const wc = manager.open(loadTarget, { active: false })
      return wc
    },
    [clearAutoLastTabReplacement, initialUrl, manager, newtabPresentationSeed, webContentsReady],
  )

  const markSplitLayoutMutationQuietWindow = React.useCallback(() => {
    const nowMs = window.performance.now()
    const untilMs = nowMs + SPLIT_LAYOUT_MUTATION_SYNC_QUIET_MS
    splitLayoutMutationQuietUntilMsRef.current = Math.max(
      splitLayoutMutationQuietUntilMsRef.current,
      untilMs,
    )
  }, [])

  const switchTab = React.useCallback(
    async (tabId: number, options: BrowserTabSelectionOptions = {}) => {
      const switchStartedAtMs = window.performance.now()
      let handles = manager.list()
      let targetHandle = handles.find((wc) => wc.id === tabId) ?? null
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
      const nativeState = nativeSnapshotObservedStatesByIdRef.current.get(tabId)
      // A switch target needs the native materialize compatibility endpoint
      // when the renderer has no handle yet OR when an older snapshot reports
      // an unmaterialized tab: the viewport bind and per-tab event channel
      // both need a live holder. materializeTab is idempotent for already-live
      // holders.
      if (!targetHandle || nativeState?.materialized === false) {
        if (
          (targetHandle || nativeState) &&
          typeof getWebContentsNamespace().materializeTab === 'function'
        ) {
          activeSwitchSyncQuietUntilMsRef.current = Math.max(
            activeSwitchSyncQuietUntilMsRef.current,
            switchStartedAtMs + ACTIVE_SWITCH_SYNC_QUIET_MS,
          )
          const materializeStartedAtMs = window.performance.now()
          const materialized = getWebContentsNamespace().materializeTab(tabId)
          recordBenchmarkDuration('switchTab.materializeTab', materializeStartedAtMs, {
            acceptedRevision: materialized.acceptedRevision,
            success: materialized.success,
            tabId,
          })
          if (materialized.success && materialized.handle && !materialized.handle.isDestroyed) {
            if (!manager.has(materialized.handle)) {
              manager.adopt(materialized.handle)
            }
            reconcileNativeWindowHandles(materialized.snapshot.ids, materialized.snapshot)
            handles = manager.list()
            targetHandle = handles.find((wc) => wc.id === tabId) ?? materialized.handle
          }
        }
        if (!targetHandle) {
          recordBenchmarkDuration('switchTab.missing', switchStartedAtMs, {
            hadNativeSnapshotState: Boolean(nativeState),
            tabCount: handles.length,
            tabId,
          })
          return
        }
      }
      // Liveness self-heal: per-tab holder events (title/url updates, omnibox
      // session results) only flow over a WebContentsClient pipe this renderer
      // established. Tabs created by the main process (Cmd+T burst, restore)
      // or materialized after their handle was adopted can miss that binding;
      // a switch is the natural recovery point, converting any residual
      // binding race into a one-switch recovery instead of a permanently
      // event-dead tab. No-ops when the pipe is already live.
      ensureTabEventClientBinding(targetHandle)
      const deferredTargetUrl = prepareDeferredNewtabForNativeActivation(
        targetHandle,
        'switch-tab-native-activation',
      )
      if (
        activeTabIdRef.current === tabId &&
        (requestedFocusedCellId === null || tabSlotsRef.current.focusedCellId === requestedFocusedCellId)
      ) {
        if (deferredTargetUrl !== null) {
          const activation = getWebContentsNamespace().activateTab(targetHandle, {
            cause: { source: 'sol', label: 'runtime.switch-tab-noop-materialize' },
          })
          if (!activation.success) {
            console.warn('[browser-shell] failed to activate deferred native tab', {
              error: activation.error,
              tabId,
            })
            return
          }
          if (activation.activeTabId !== tabId) {
            console.warn('[browser-shell] native activation acknowledged the wrong tab', {
              acknowledgedTabId: activation.activeTabId,
              tabId,
            })
            return
          }
          pendingNativeActivationAckRef.current = {
            activeTabId: activation.activeTabId,
            revision: activation.acceptedRevision,
          }
          manager.foldNativeActivationAck(activation.activeTabId)
        }
        if (options.forceFocus) {
          scheduleActiveContentViewFocus({
            focusMode: options.focus,
            reason: 'tab-switch',
            targetTabId: tabId,
            targetUrl: deferredTargetUrl ?? targetHandle.url,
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
      const activationStartedAtMs = window.performance.now()
      const activation = getWebContentsNamespace().activateTab(targetHandle, {
        cause: { source: 'sol', label: 'runtime.switch-tab' },
      })
      recordBenchmarkDuration('switchTab.nativeActivation', activationStartedAtMs, {
        activeTabId: activation.activeTabId,
        acceptedRevision: activation.acceptedRevision,
        success: activation.success,
        tabId,
      })
      if (!activation.success) {
        console.warn('[browser-shell] failed to activate native tab', {
          error: activation.error,
          tabId,
        })
        return
      }
      if (activation.activeTabId !== tabId) {
        console.warn('[browser-shell] native activation acknowledged the wrong tab', {
          acknowledgedTabId: activation.activeTabId,
          tabId,
        })
        return
      }
      pendingNativeActivationAckRef.current = {
        activeTabId: activation.activeTabId,
        revision: activation.acceptedRevision,
      }
      manager.foldNativeActivationAck(activation.activeTabId)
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
      const projectedActiveTab = tabFromWebContents(
        targetHandle,
        tabId,
        manager.observedState(targetHandle),
        pinnedTabIdSetRef.current.has(tabId),
        tabDisplayMetadataRef.current[tabId],
        // Project with the last-known cached history instead of two sync
        // GetNavigationHistory mojo reads; the zero-delay refresh scheduled
        // below re-reads native history and patches the projection before
        // the tab-session save debounce fires.
        { suppliedNavigationHistory: { snapshot: lastKnownNavigationHistoryByTabIdRef.current.get(tabId) } },
      )
      const projectedBrowserState = browserStateWithProjectedActiveTab(
        browserDebugRef.current,
        projectedActiveTab,
      )
      // Native activation can publish its committed snapshot before React
      // renders this optimistic projection. Keep the synchronous comparison
      // ref aligned so that confirmation is folded as an unchanged revision
      // instead of scheduling a duplicate full tab/content-view commit.
      browserDebugRef.current = projectedBrowserState
      unstable_batchedUpdates(() => {
        activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
          deferNotificationUntilBound: true,
        })
        benchmarkTime('switchTab.setActiveTabId', () => {
          setActiveTabId(tabId)
        }, { tabId, tabCount: handles.length })
        setTabSlots(nextLayout)
        setBrowser(projectedBrowserState)
      })
      // Native activation focuses the corresponding layout cell through
      // FocusTabLayoutForEmbedder and publishes that revision through the
      // layout observer. Writing the same layout here would create a second
      // native commit and another renderer update for one logical switch.
      scheduleActiveTabNavigationHistoryRefresh(targetHandle, tabId)
      scheduleDeferredSyncTabs(ACTIVE_SWITCH_SYNC_QUIET_MS, {
        reason: 'switch-tab-quiet-window',
        syncNativeHighlight: false,
      })
      scheduleActiveContentViewFocus({
        focusMode: options.focus,
        reason: 'tab-switch',
        targetTabId: tabId,
        targetUrl: deferredTargetUrl ?? targetHandle.url,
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
      manager,
      prepareDeferredNewtabForNativeActivation,
      reconcileNativeWindowHandles,
      scheduleActiveContentViewFocus,
      scheduleActiveTabNavigationHistoryRefresh,
      scheduleDeferredSyncTabs,
      setTabSlots,
    ],
  )

  const recentlyClosedTabRequestForHandle = React.useCallback(
    (wc: WebContentsHandle, tabIndex: number): BrowserShellRecentlyClosedTabRecordRequest => {
      const requestStartedAtMs = window.performance.now()
      const typed = wc as BrowserWebContentsHandle
      const observed = manager.observedState(wc) as WebContentsObservedState & {
        muted?: boolean
        frozen?: boolean
        discarded?: boolean
        autoDiscardable?: boolean
      } | undefined
      const groupId = tabGroups.find((group) => group.tabIds.includes(wc.id))?.id
      const userFacingUrl = toUserFacingInternalPageUrl(observed?.url ?? wc.url) || 'about:blank'
      const title = observed?.title ?? wc.title ?? ''
      // Cmd+W must not synchronously ask Chromium for the complete navigation
      // controller state immediately before the native close. That sync Mojo
      // round trip scales with the page/session state and used to dominate the
      // compact close path. Prefer the history cache refreshed off interaction
      // paths, then the already-projected browser tab. The live-restore token
      // preserves the exact WebContents in the common reopen case; a one-entry
      // current-page snapshot is the durable fallback if no cache exists yet.
      const cachedNavigationHistory = lastKnownNavigationHistoryByTabIdRef.current.get(wc.id)
        ?? browserDebugRef.current.tabs.find((tab) => tab.tabId === wc.id)?.navigationHistory
      const navigationHistory = toUserFacingNavigationHistory(
        cachedNavigationHistory
          ?? fallbackNavigationHistoryForRecentlyClosedTab(userFacingUrl, title),
      )
      recordBenchmarkEvent('recentlyClosed.navigationHistory.cache', {
        entryCount: navigationHistory?.entries.length ?? 0,
        source: cachedNavigationHistory ? 'cached' : 'current-page-fallback',
        tabId: wc.id,
      })
      const liveRestoreSkipReason = liveRestoreSkipReasonForRecentlyClosedTab(userFacingUrl, navigationHistory)
      const restoreToken = liveRestoreSkipReason === null ? createLiveRestoreToken(wc.id) : undefined
      if (liveRestoreSkipReason !== null) {
        recordBenchmarkEvent('recentlyClosed.liveRestoreTokenSkipped', {
          reason: liveRestoreSkipReason,
          tabId: wc.id,
          url: userFacingUrl,
        })
      }
      const request: BrowserShellRecentlyClosedTabRecordRequest = {
        url: userFacingUrl,
        tabIndex,
        ...(restoreToken ? { restoreToken } : {}),
        active: activeTabId === wc.id,
        pinned: pinnedTabIdSetRef.current.has(wc.id) || typed.pinned === true,
        muted: typed.muted === true || observed?.muted === true,
        frozen: typed.frozen === true || observed?.frozen === true,
        discarded: typed.discarded === true || observed?.discarded === true,
        navigationHistory,
        ...(title ? { title } : {}),
        ...(typed.autoDiscardable === false || observed?.autoDiscardable === false
          ? { autoDiscardable: false }
          : {}),
        ...(typeof typed.openerTabId === 'number'
          ? { openerTabIndex: manager.list().findIndex((candidate) => candidate.id === typed.openerTabId) }
          : {}),
        ...(groupId ? { groupId } : {}),
      }
      recordBenchmarkDuration('recentlyClosed.requestFromCache', requestStartedAtMs, {
        historyEntryCount: navigationHistory?.entries.length ?? 0,
        historySource: cachedNavigationHistory ? 'cached' : 'current-page-fallback',
        tabId: wc.id,
      })
      return request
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
      const stashStartedAtMs = window.performance.now()
      try {
        stashForRestore.call(wc, request.restoreToken)
      } catch (error) {
        console.warn('[browser-shell] failed to stash recently closed tab for restore', error)
      } finally {
        recordBenchmarkDuration('recentlyClosed.stashForRestore', stashStartedAtMs, {
          tabId: wc.id,
        })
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
            const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot, newtabPresentationSeed), {
              partition: manager.partition,
              allowPopups: true,
              allowChromeHistory,
              allowChromeSettings,
              allowChromeWebUI,
              browserName: manager.browserName,
              browserLogo: manager.browserLogo,
              webPreferences: solContentWebPreferences(),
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

      const restored = getWebContentsNamespace().restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot, newtabPresentationSeed), {
        partition: manager.partition,
        allowPopups: true,
        allowChromeHistory,
        allowChromeSettings,
        allowChromeWebUI,
        browserName: manager.browserName,
        browserLogo: manager.browserLogo,
        webPreferences: solContentWebPreferences(),
        preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
        maxTabs: snapshot.tabs.length,
      })
      recordBenchmarkEvent('recentlyClosed.restore.nativeResult', {
        diagnostics: (restored as typeof restored & {
          diagnostics?: Record<string, unknown>
        }).diagnostics ?? null,
        errors: restored.errors,
        restoredIds: restored.handles.map((handle) => handle.id),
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
      normalizeRestoredSplitBlockOrder(
        manager,
        restored.snapshot.layout,
        didNormalizeRestoredSplitBlockOrderRef,
      )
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
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        restored.snapshot.layoutRevision,
      )
      const restoredPinnedTabIds = pinnedTabIdsFromNativeSnapshot(restored.snapshot)
      pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
      setPinnedTabIds([...pinnedTabIdSetRef.current])
      const restoredGroups = restoreTabGroupsFromSnapshot(snapshot, restoredIds)
      const restoredGroupsFromNative = restoredNativeTabGroupsFromSession(
        restored.snapshot.handles,
        restored.snapshot.groups,
      )
      setTabGroups((prev) => {
        const nextGroups = restored.snapshot.groups.length > 0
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
      setTabSlots(cloneTabSlotsState(restored.snapshot.layout as TabSlotsState))
      syncTabs({}, restoredActiveId)
      return restoredIds
    },
    [allowChromeHistory, allowChromeSettings, allowChromeWebUI, manager, newtabPresentationSeed, setTabSlots, syncTabs],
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

  const adoptNativeCloseSnapshot = React.useCallback(
    (
      result: BrowserShellElectronWebContentsCloseTabsResult,
      options: { activeTabId?: number | null; reason?: string } = {},
    ): number | null => {
      const snapshot = result.snapshot
      const closedTabIdSet = new Set(result.closedTabIds)
      const authoritativeIds = result.ids ?? snapshot?.ids ?? null
      if (authoritativeIds) {
        nativeSnapshotKnownRef.current = true
        nativeSnapshotIdsRef.current = [...authoritativeIds]
      } else if (nativeSnapshotKnownRef.current) {
        nativeSnapshotIdsRef.current = nativeSnapshotIdsRef.current.filter(
          (tabId) => !closedTabIdSet.has(tabId),
        )
      }
      nativeSnapshotRevisionRef.current = Math.max(
        nativeSnapshotRevisionRef.current,
        result.acceptedRevision,
        snapshot?.revision ?? 0,
      )
      nativeSnapshotObservedStatesByIdRef.current = snapshot
        ? new Map(
            snapshot.states.map((state) => [
              state.id,
              state as WebContentsObservedState,
            ]),
          )
        : new Map(
            [...nativeSnapshotObservedStatesByIdRef.current].filter(([tabId]) => !closedTabIdSet.has(tabId)),
          )
      const localSurvivorIds = authoritativeIds ?? manager.list().map((handle) => handle.id)
      const localSurvivorIdSet = new Set(localSurvivorIds)
      const currentActiveStillOpen = activeTabIdRef.current !== null &&
          localSurvivorIdSet.has(activeTabIdRef.current)
        ? activeTabIdRef.current
        : null
      const requestedActiveTabId = options.activeTabId !== undefined
        ? options.activeTabId
        : result.activeTabId ??
          (snapshot
            ? activeTabIdFromNativeSnapshot(snapshot, getFocusedLeaf(tabSlotsRef.current)?.tabId ?? null)
            : null) ??
          currentActiveStillOpen ??
          localSurvivorIds[0] ?? null
      const nextActiveTabId = requestedActiveTabId !== null && localSurvivorIdSet.has(requestedActiveTabId)
        ? requestedActiveTabId
        : localSurvivorIds[0] ?? null
      const nextPinnedTabIds = snapshot
        ? pinnedTabIdsFromNativeSnapshot(snapshot)
        : [...pinnedTabIdSetRef.current].filter((tabId) => !closedTabIdSet.has(tabId))
      pinnedTabIdSetRef.current = new Set(nextPinnedTabIds)
      setPinnedTabIds(nextPinnedTabIds)
      activeTabIdRef.current = nextActiveTabId
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        result.acceptedRevision,
        snapshot?.revision ?? 0,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        result.acceptedLayoutRevision,
        snapshot?.layoutRevision ?? 0,
      )
      let nextLayoutBase = tabSlotsRef.current
      for (const closedTabId of result.closedTabIds) {
        nextLayoutBase = removeTabFromSlots(nextLayoutBase, closedTabId, {
          closeEmptyWindow: false,
        }).state
      }
      const nextLayout = nextActiveTabId === null
        ? nextLayoutBase
        : setActiveTabSlot(nextLayoutBase, nextActiveTabId)
      tabSlotsRef.current = nextLayout
      activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
        deferNotificationUntilBound: true,
      })
      setActiveTabId(nextActiveTabId)
      setTabSlots(nextLayout)
      setBrowser((prev) => browserStateWithProjectedTabs(
        prev,
        projectClosedTabs(prev.tabs, result.closedTabIds, nextActiveTabId),
        nextActiveTabId,
      ))
      logTabSelectionDebug('adoptNativeCloseSnapshot.resolve-active', {
        chosenActiveTabId: nextActiveTabId,
        currentActiveStillOpen,
        optionsActiveTabId: options.activeTabId ?? null,
        reason: options.reason ?? 'native-close-snapshot',
        resultActiveTabId: result.activeTabId ?? null,
        snapshotHighlightedCount: snapshot
          ? snapshot.states.filter((state) => state.highlighted === true).length
          : null,
      })
      return nextActiveTabId
    },
    [activeContentViewRegistry, logTabSelectionDebug, manager, setTabSlots],
  )

  const adoptMainNativeCloseCommit = React.useCallback((
    payload: NativeActiveTabCloseCommittedPayload,
  ): void => {
    if (!enabled || !webContentsReady || payload.result.closed !== true) return
    const tabId = Number(payload.request.tabId)
    if (!Number.isInteger(tabId) || tabId <= 0) return
    const startedAtMs = window.performance.now()
    const orderedTabIds = Array.from(new Set(
      payload.orderedTabIds.filter((id): id is number => Number.isInteger(id) && id > 0),
    ))
    const activeTabId = Number.isInteger(payload.result.activeTabId) && payload.result.activeTabId > 0
      ? payload.result.activeTabId
      : null
    const serviceTotalMs = Number.isFinite(payload.result.serviceTotalMs)
      ? Math.max(0, Number(payload.result.serviceTotalMs))
      : 0
    recordBenchmarkDuration(
      'tabManager.closeActiveTab.nativeFastRequest',
      window.performance.now() - serviceTotalMs,
      {
        closedTabIds: [tabId],
        forkTiming: {
          serviceTotalMs: payload.result.serviceTotalMs,
          restoreRegistrationMs: payload.result.restoreRegistrationMs,
          nativeMutationMs: payload.result.nativeMutationMs,
          ackStateMs: payload.result.ackStateMs,
        },
        snapshotDeferred: true,
        transport: 'main-native-shortcut',
      },
    )

    manager.projectCompactNativeCloseAck([tabId], orderedTabIds, activeTabId)
    cancelActiveAddressBarForTabLifecycle('close-active-tab')
    recordBenchmarkEvent('closeActiveTab.nativeSuccessor', {
      acknowledgedSuccessorTabId: activeTabId,
      intendedSuccessorTabId: payload.request.activateTabId ?? null,
      source: 'main-native-shortcut',
      targetTabId: tabId,
    })
    adoptNativeCloseSnapshot({
      acceptedRevision: payload.result.revision,
      acceptedLayoutRevision: payload.result.layoutRevision,
      snapshotDeferred: true,
      activeTabId,
      closedTabIds: [tabId],
      blockedTabIds: [],
      ids: orderedTabIds,
      results: {
        [tabId]: { closed: true },
      },
      timing: {
        serviceTotalMs: payload.result.serviceTotalMs,
        restoreRegistrationMs: payload.result.restoreRegistrationMs,
        nativeMutationMs: payload.result.nativeMutationMs,
        ackStateMs: payload.result.ackStateMs,
        totalMs: payload.result.serviceTotalMs,
      },
    }, {
      activeTabId,
      reason: 'main-native-close-shortcut',
    })
    recordBenchmarkDuration('closeActiveTab.postCloseState', startedAtMs, {
      closedTabIds: [tabId],
      source: 'main-native-shortcut',
    })
    recordBenchmarkDuration('closeActiveTab.mainNativeCommit', startedAtMs, {
      activeTabId,
      closedTabId: tabId,
      orderedCount: orderedTabIds.length,
      revision: payload.result.revision,
    })
  }, [
    adoptNativeCloseSnapshot,
    cancelActiveAddressBarForTabLifecycle,
    enabled,
    manager,
    webContentsReady,
  ])

  React.useEffect(() => {
    const subscribe = window.browserShell.onNativeActiveTabCloseCommitted
    if (typeof subscribe !== 'function') return
    return subscribe(adoptMainNativeCloseCommit)
  }, [adoptMainNativeCloseCommit])

  const closeTab = React.useCallback(
    async (tabId: number): Promise<boolean> => {
      if (closingTabIdsRef.current.has(tabId)) {
        logSidebarDragDebug('runtime:close-tab:dedupe', { tabId })
        return false
      }
      closingTabIdsRef.current.add(tabId)
      const tabCloseGroupDebugEnabled = isTabCloseGroupDebugEnabled()
      const sidebarDragDebugEnabled = isSidebarDragDebugEnabled()
      const requestNativeClose = async (
        wc: WebContentsHandle,
        nextActiveTabAfterClose?: number | null,
      ): Promise<BrowserShellElectronWebContentsCloseTabsResult | null> => {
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
          const closeResult = await manager.requestCloseTabs([wc], {
            nextActiveTab: nextActiveTabAfterClose ?? undefined,
            cause: { source: 'sol', label: 'runtime.close-tab' },
          })
          const closed = closeResult.closedTabIds.includes(wc.id)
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
          return closed ? closeResult : null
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
          return null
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
            const closeResult = await requestNativeClose(onlyTab)
            if (!closeResult) {
              lastTabWindowCloseInFlightRef.current = false
              return false
            }
            autoLastTabReplacementIdRef.current = null
            adoptNativeCloseSnapshot(closeResult, {
              activeTabId: null,
              reason: 'close-auto-last-tab-window',
            })
            window.close()
            return true
          }
          if (closeWindowOnLastTab) {
            lastTabWindowCloseInFlightRef.current = true
            const closeResult = await requestNativeClose(onlyTab)
            if (!closeResult) {
              lastTabWindowCloseInFlightRef.current = false
              return false
            }
            adoptNativeCloseSnapshot(closeResult, {
              activeTabId: null,
              reason: 'close-last-tab-window',
            })
            window.close()
            return true
          }
          const recentlyClosedRequest = isPrintPreviewUrl(onlyTab.url)
            ? null
            : recentlyClosedTabRequestForHandle(onlyTab, 0)
          ownsLastTabReplacement = true
          lastTabReplacementOwnerRef.current = tabId
          stashRecentlyClosedTabForRestore(onlyTab, recentlyClosedRequest)
          const closeResult = await requestNativeClose(onlyTab)
          if (!closeResult) return false
          void recordRecentlyClosedTabRequest(recentlyClosedRequest)
          const existingReplacement = manager.list()[0] ?? null
          const replacementTabId = existingReplacement?.id ?? await createTab(undefined, true)
          if (replacementTabId === null) return true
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
        stashRecentlyClosedTabForRestore(wc, recentlyClosedRequest)
        const closeResult = await requestNativeClose(wc, nextActiveTabId)
        if (!closeResult) {
          clearPreseededEmptyGroupOrder()
          return false
        }
        void recordRecentlyClosedTabRequest(recentlyClosedRequest)
        if (sourceGroup?.tabIds.length === 1) {
          setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
        }
        // The close carried nextActiveTab, so native committed Sol's
        // successor atomically with the close — no post-adopt highlight
        // reconcile is needed.
        const nativeActiveTabId = adoptNativeCloseSnapshot(closeResult, {
          activeTabId: closingActiveTab ? undefined : activeTabIdRef.current,
          reason: 'close-tab',
        })
        if (sidebarDragDebugEnabled) {
          logSidebarDragDebug('runtime:close-tab:state-commit', {
            managerOrderAfterNativeClose: manager.list().map((handle) => handle.id),
            nextActiveTabId: nativeActiveTabId,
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
            nextActiveTabId: nativeActiveTabId,
            tabId,
          })
        }
        // #endregion DEBUG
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
      adoptNativeCloseSnapshot,
      closeWindowOnLastTab,
      createTab,
      logTabSelectionDebug,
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

  const flushPendingCloseActiveBurst = React.useCallback(
    async (reason: string): Promise<void> => {
      const burst = closeActiveBurstRef.current
      if (!burst || burst.handlesByTabId.size === 0) return
      if (burst.flushTimerId !== null) {
        window.clearTimeout(burst.flushTimerId)
        burst.flushTimerId = null
      }
      closeActiveBurstRef.current = null

      const flushStartedAtMs = window.performance.now()
      const handlesToClose = Array.from(burst.handlesByTabId.values())
        .filter((handle) => !handle.isDestroyed)
      const requestedTabIds = Array.from(burst.handlesByTabId.keys())
      recordBenchmarkEvent('closeActiveTab.burstFlush.start', {
        reason,
        requestedTabIds,
        tabCount: requestedTabIds.length,
      })
      let unclosedTabIds: number[] = []

      try {
        const bypassBeforeUnload = handlesToClose.length > 0 &&
          handlesToClose.every(shouldBypassBeforeUnloadForSolOwnedTabClose)
        // The optimistic projection already committed Sol's successor; carry
        // it into the native close so close + activation commit atomically.
        const projectedNextActiveTabId = activeTabIdRef.current !== null &&
            !requestedTabIds.includes(activeTabIdRef.current)
          ? activeTabIdRef.current
          : null
        const result = handlesToClose.length > 0
          ? await manager.requestCloseTabs(handlesToClose, {
              cause: { source: 'sol', label: 'runtime.close-active-tab-burst' },
              ...(bypassBeforeUnload ? {} : { chromePhase: 'fast-if-no-beforeunload' }),
              snapshotMode: 'deferred',
              deferredSnapshotDelayMs: BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS,
              waitForBeforeUnload: false,
              nextActiveTab: projectedNextActiveTabId ?? undefined,
            })
          : {
              acceptedRevision: 0,
              acceptedLayoutRevision: 0,
              snapshot: undefined,
              closedTabIds: requestedTabIds,
              blockedTabIds: [],
              results: Object.fromEntries(
                requestedTabIds.map((tabId) => [tabId, { closed: true, reason: 'already-destroyed' }]),
              ),
            } satisfies BrowserShellElectronWebContentsCloseTabsResult
        const closedTabIds = result.closedTabIds.filter((tabId) => burst.handlesByTabId.has(tabId))
        const closedTabIdSet = new Set(closedTabIds)
        unclosedTabIds = requestedTabIds.filter((tabId) => !closedTabIdSet.has(tabId))
        for (const closedTabId of closedTabIds) {
          void recordRecentlyClosedTabRequest(burst.recentlyClosedRequestsByTabId.get(closedTabId) ?? null)
          const sourceGroup = burst.sourceGroupsByTabId.get(closedTabId)
          if (sourceGroup?.tabIds.length === 1) {
            setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
          }
        }
        if (closedTabIds.length > 0) {
          setTabGroups((prev) => pruneTabGroupsAfterRemovingTabs(
            prev,
            burst.orderedTabIdsBeforeClose,
            closedTabIds,
          ))
          // The optimistic burst projection already committed Sol's chosen
          // successor to activeTabIdRef; keep that choice when it survived
          // the close instead of adopting native's index-based promotion.
          const projectedActiveTabId = activeTabIdRef.current
          const orderedTabIdsAfterClose = result.ids ?? result.snapshot?.ids ?? null
          const projectionStillOpen = projectedActiveTabId !== null &&
            !closedTabIdSet.has(projectedActiveTabId) &&
            (orderedTabIdsAfterClose === null || orderedTabIdsAfterClose.includes(projectedActiveTabId))
          // The close carried nextActiveTab, so native already committed the
          // projection atomically — no post-adopt highlight reconcile.
          adoptNativeCloseSnapshot(result, {
            ...(projectionStillOpen ? { activeTabId: projectedActiveTabId } : {}),
            reason: 'close-active-tab-burst',
          })
        } else {
          syncTabs({}, activeTabIdRef.current, {
            reason: 'close-active-tab-burst-noop',
            syncNativeHighlight: false,
          })
        }
        recordBenchmarkDuration('closeActiveTab.burstFlush.total', flushStartedAtMs, {
          blockedTabIds: result.blockedTabIds,
          closedTabIds,
          forkTiming: result.timing,
          reason,
          requestedTabIds,
          snapshotDeferred: result.snapshotDeferred === true,
          snapshotIdsCount: result.ids?.length ?? result.snapshot?.ids.length ?? null,
        })
      } catch (error) {
        console.warn('[browser-shell] failed to close active tab burst', error)
        recordBenchmarkDuration('closeActiveTab.burstFlush.total', flushStartedAtMs, {
          error: error instanceof Error ? error.message : String(error),
          reason,
          requestedTabIds,
          result: 'error',
        })
        syncTabs({}, activeTabIdRef.current, {
          reason: 'close-active-tab-burst-error',
          syncNativeHighlight: false,
        })
      } finally {
        for (const tabId of requestedTabIds) {
          closingTabIdsRef.current.delete(tabId)
          pendingOptimisticCloseTabIdsRef.current.delete(tabId)
        }
        if (unclosedTabIds.length > 0) {
          // Mirror closeTab's blocked path: a blocked tab is still open, so
          // active must return to it instead of staying on the neighbor the
          // optimistic projection promoted.
          const liveTabIds = new Set(manager.list().map((handle) => handle.id))
          const blockedActiveTabId = unclosedTabIds.find((tabId) => liveTabIds.has(tabId)) ?? null
          flushSync(() => {
            if (blockedActiveTabId !== null) {
              activeTabIdRef.current = blockedActiveTabId
              setActiveTabId(blockedActiveTabId)
            }
            syncTabs({}, blockedActiveTabId ?? activeTabIdRef.current, {
              reason: 'close-active-tab-burst-restore-unclosed',
              syncNativeHighlight: false,
            })
          })
          // The blocked close may have left native's highlight on the
          // projected successor while Sol restored the blocked tab; the idle
          // sync converges native back to Sol's active as a no-op otherwise.
          schedulePostInteractionNativeHighlightSync('close-active-tab-burst-restore-native-highlight-idle')
        }
      }
    },
    [
      adoptNativeCloseSnapshot,
      manager,
      recordRecentlyClosedTabRequest,
      schedulePostInteractionNativeHighlightSync,
      setTabGroups,
      syncTabs,
    ],
  )

  const queueCloseActiveBurstCandidate = React.useCallback(
    (traceId: string, interactionStartedAtMs: number): boolean => {
      const pendingCloseTabIds = pendingOptimisticCloseTabIdsRef.current
      const allHandles = manager.list()
      const effectiveHandles = pendingCloseTabIds.size > 0
        ? allHandles.filter((handle) => !pendingCloseTabIds.has(handle.id))
        : allHandles
      if (effectiveHandles.length <= 1) return false

      const closeTarget = resolveCloseActiveTabTarget(effectiveHandles, {
        allowNativeHighlightedFallback: false,
      })
      if (!closeTarget) {
        recordBenchmarkEvent('closeActiveTab.burstCandidate.skipped', {
          activeTabId: activeTabIdRef.current,
          focusedCellId: tabSlotsRef.current.focusedCellId,
          reason: 'missing-confident-target',
          tabCount: effectiveHandles.length,
          traceId,
        })
        return false
      }

      const activeWebContents = closeTarget.handle

      const projectedTab = browserDebugRef.current.tabs.find((tab) => tab.tabId === activeWebContents.id)
      const observedState = manager.observedState(activeWebContents)
      if (!isCloseActiveBurstCandidate(activeWebContents, observedState, projectedTab)) return false

      const orderedTabIdsBeforeClose = effectiveHandles.map((handle) => handle.id)
      const nextActiveTabId = tabToActivateAfterClosingTabSlot(
        tabSlotsRef.current,
        activeWebContents.id,
        orderedTabIdsBeforeClose,
      )
      if (nextActiveTabId === null) return false

      let burst = closeActiveBurstRef.current
      if (!burst) {
        burst = {
          flushTimerId: null,
          handlesByTabId: new Map(),
          orderedTabIdsBeforeClose,
          recentlyClosedRequestsByTabId: new Map(),
          sourceGroupsByTabId: new Map(),
        }
        closeActiveBurstRef.current = burst
      }

      if (!burst.handlesByTabId.has(activeWebContents.id)) {
        const request = isPrintPreviewUrl(activeWebContents.url)
          ? null
          : {
              ...recentlyClosedTabRequestForHandle(activeWebContents, closeTarget.index),
              active: true,
            }
        burst.handlesByTabId.set(activeWebContents.id, activeWebContents)
        burst.recentlyClosedRequestsByTabId.set(activeWebContents.id, request)
        burst.sourceGroupsByTabId.set(
          activeWebContents.id,
          tabGroups.find((group) => group.tabIds.includes(activeWebContents.id)) ?? null,
        )
        stashRecentlyClosedTabForRestore(activeWebContents, request)
      }

      closingTabIdsRef.current.add(activeWebContents.id)
      pendingCloseTabIds.add(activeWebContents.id)
      // Native pushes landing inside the burst window carry the
      // still-natively-highlighted closing tab as active; the closing-tab
      // eligibility guard in reconcileNativeWindowHandles excludes it, and
      // active resolution then holds the projected successor committed to
      // activeTabIdRef below. The idle highlight sync is the safety net that
      // converges native onto Sol's active if the flush errors out.
      schedulePostInteractionNativeHighlightSync('close-active-tab-burst-project-native-highlight-idle')
      flushSync(() => {
        activeTabIdRef.current = nextActiveTabId
        setActiveTabId(nextActiveTabId)
        syncTabs({}, nextActiveTabId, {
          reason: 'close-active-tab-burst-project',
          syncNativeHighlight: false,
        })
      })

      if (burst.flushTimerId !== null) {
        window.clearTimeout(burst.flushTimerId)
      }
      burst.flushTimerId = window.setTimeout(() => {
        void flushPendingCloseActiveBurst('timer')
      }, CLOSE_ACTIVE_BURST_FLUSH_DELAY_MS)

      recordBenchmarkDuration('closeActiveTab.total', interactionStartedAtMs, {
        closedTabIds: [activeWebContents.id],
        pendingBurstCount: burst.handlesByTabId.size,
        result: 'queued-burst',
        targetSource: closeTarget.source,
        traceId,
      })
      endBenchmarkInteractionTrace(traceId, {
        closedTabIds: [activeWebContents.id],
        pendingBurstCount: burst.handlesByTabId.size,
        result: 'queued-burst',
        targetSource: closeTarget.source,
      })
      return true
    },
    [
      flushPendingCloseActiveBurst,
      manager,
      recentlyClosedTabRequestForHandle,
      resolveCloseActiveTabTarget,
      schedulePostInteractionNativeHighlightSync,
      stashRecentlyClosedTabForRestore,
      syncTabs,
      tabGroups,
    ],
  )

  const closeActiveTab = React.useCallback(async (): Promise<boolean> => {
    const interactionStartedAtMs = window.performance.now()
    const tabsBeforeClose = manager.list()
      .filter((handle) => !pendingOptimisticCloseTabIdsRef.current.has(handle.id))
    const traceId = beginBenchmarkInteractionTrace('tabs.close-active', {
      activeTabId: activeTabIdRef.current,
      tabCountBefore: tabsBeforeClose.length,
    })
    if (CLOSE_ACTIVE_BURST_ENABLED && queueCloseActiveBurstCandidate(traceId, interactionStartedAtMs)) {
      // The burst candidate passed the fast precheck and the close has been
      // committed optimistically; cancelling here keeps the perceived-latency
      // benefit without cancelling for closes that come back blocked.
      cancelActiveAddressBarForTabLifecycle('close-active-tab')
      return true
    }
    if (pendingOptimisticCloseTabIdsRef.current.size > 0) {
      await flushPendingCloseActiveBurst('before-blocking-close')
    }
    const preflightStartedAtMs = window.performance.now()
    const refreshedTabsBeforeClose = manager.list()
      .filter((handle) => !pendingOptimisticCloseTabIdsRef.current.has(handle.id))
    const closeTarget = resolveCloseActiveTabTarget(refreshedTabsBeforeClose)
    recordBenchmarkDuration('closeActiveTab.localPreflight', preflightStartedAtMs, {
      activeContentViewTabId: closeTarget?.activeContentViewTabId ?? null,
      activeTabId: closeTarget?.activeTabId ?? activeTabIdRef.current,
      focusedCellId: closeTarget?.focusedCellId ?? tabSlotsRef.current.focusedCellId,
      focusedTabId: closeTarget?.focusedTabId ?? null,
      localTabCount: refreshedTabsBeforeClose.length,
      nativeHighlightedTabId: closeTarget?.nativeHighlightedTabId ?? null,
      targetSource: closeTarget?.source ?? null,
      targetTabId: closeTarget?.handle.id ?? null,
      traceId,
    })
    if (!closeTarget) {
      recordBenchmarkDuration('closeActiveTab.total', interactionStartedAtMs, {
        result: 'no-local-active-tab',
        traceId,
      })
      endBenchmarkInteractionTrace(traceId, { result: 'no-local-active-tab' })
      return false
    }
    const fallbackActiveTabId = closeTarget.handle.id
    const closingLastTab = refreshedTabsBeforeClose.length <= 1
    const closeWindowAfterLastTab = closingLastTab && (
      autoLastTabReplacementIdRef.current === fallbackActiveTabId || closeWindowOnLastTab
    )
    const createLastTabReplacement = closingLastTab && !closeWindowAfterLastTab
    if (createLastTabReplacement) {
      // Prevent zero-tab reconciliation from racing the compact replacement
      // create between the close ACK and the new active-tab ACK.
      lastTabReplacementOwnerRef.current = fallbackActiveTabId
    } else if (closeWindowAfterLastTab) {
      lastTabWindowCloseInFlightRef.current = true
    }

    // Compute Sol's intended successor BEFORE the native close: the close
    // command carries it as nextActiveTabId, so native commits the close and
    // the successor's activation atomically. Events arriving mid-close still
    // carry the closing tab as active; the closing-tab eligibility guard in
    // reconcileNativeWindowHandles excludes it and active stays put until the
    // close reply commits the successor.
    const openerTabId = typeof closeTarget.handle.openerTabId === 'number'
      ? closeTarget.handle.openerTabId
      : null
    const openerStillOpen = openerTabId !== null &&
      openerTabId !== fallbackActiveTabId &&
      refreshedTabsBeforeClose.some((handle) => handle.id === openerTabId)
    const intendedSuccessorTabId = closingLastTab
      ? null
      : openerStillOpen
        ? openerTabId
        : tabToActivateAfterClosingTabSlot(
            tabSlotsRef.current,
            fallbackActiveTabId,
            refreshedTabsBeforeClose.map((handle) => handle.id),
          )

    const recentlyClosedRequestsByTabId = new Map<number, BrowserShellRecentlyClosedTabRecordRequest | null>()
    const sourceGroupsByTabId = new Map<number, TabGroup | null>()
    let orderedTabIdsBeforeClose = tabsBeforeClose.map((tab) => tab.id)
    const closingTabIds = new Set<number>()
    let closeResult: BrowserShellElectronWebContentsCloseTabsResult
    try {
      const managerCloseStartedAtMs = window.performance.now()
      const result = await manager.requestCloseActiveTab({
        activeTabId: fallbackActiveTabId,
        nextActiveTabId: intendedSuccessorTabId,
        cause: { source: 'sol', label: 'runtime.close-active-tab', operationId: traceId },
        beforeClose: (wc, context) => {
          recordBenchmarkEvent('closeActiveTab.beforeClose', {
            phase: context.phase,
            tabId: wc.id,
            tabIndex: context.tabIndex,
            traceId,
          })
          orderedTabIdsBeforeClose = [...context.orderedTabIds]
          closingTabIds.add(wc.id)
          closingTabIdsRef.current.add(wc.id)
          const request = isPrintPreviewUrl(wc.url)
            ? null
            : {
                ...recentlyClosedTabRequestForHandle(wc, context.tabIndex),
                active: true,
              }
          recentlyClosedRequestsByTabId.set(wc.id, request)
          sourceGroupsByTabId.set(
            wc.id,
            tabGroups.find((group) => group.tabIds.includes(wc.id)) ?? null,
          )
          if (context.phase === 'beforeunload-retry') {
            // The native fast precheck clears the atomic token when a page
            // requires beforeunload. The dialog-bearing compatibility path
            // still needs the legacy stash immediately before Close().
            stashRecentlyClosedTabForRestore(wc, request)
          }
          return request?.restoreToken ? { restoreToken: request.restoreToken } : undefined
        },
      })
      closeResult = result.closeResult
      recordBenchmarkDuration('closeActiveTab.managerRequest', managerCloseStartedAtMs, {
        blockedTabIds: closeResult.blockedTabIds,
        closedTabIds: closeResult.closedTabIds,
        forkTiming: closeResult.timing,
        snapshotDeferred: closeResult.snapshotDeferred === true,
        snapshotIdsCount: closeResult.ids?.length ?? closeResult.snapshot?.ids.length ?? null,
        targetSource: closeTarget.source,
        targetTabId: fallbackActiveTabId,
        traceId,
      })
    } catch (error) {
      if (lastTabReplacementOwnerRef.current === fallbackActiveTabId) {
        lastTabReplacementOwnerRef.current = null
      }
      if (closeWindowAfterLastTab) {
        lastTabWindowCloseInFlightRef.current = false
      }
      console.warn('[browser-shell] failed to close active native tab', error)
      recordBenchmarkDuration('closeActiveTab.total', interactionStartedAtMs, {
        error: error instanceof Error ? error.message : String(error),
        result: 'error',
        traceId,
      })
      endBenchmarkInteractionTrace(traceId, {
        result: 'error',
      })
      return false
    } finally {
      for (const tabId of closingTabIds) {
        closingTabIdsRef.current.delete(tabId)
      }
    }

    const closedTabIds = closeResult.closedTabIds
    if (closedTabIds.length === 0) {
      if (lastTabReplacementOwnerRef.current === fallbackActiveTabId) {
        lastTabReplacementOwnerRef.current = null
      }
      if (closeWindowAfterLastTab) {
        lastTabWindowCloseInFlightRef.current = false
      }
      // Blocked close: the tab survives and Sol's active never moved off it,
      // so there is nothing to roll back.
      recordBenchmarkDuration('closeActiveTab.total', interactionStartedAtMs, {
        result: 'blocked',
        traceId,
      })
      endBenchmarkInteractionTrace(traceId, { result: 'blocked' })
      return false
    }

    // Only cancel the omnibox once the close is known to have proceeded so a
    // blocked close (e.g. beforeunload) keeps the address-bar state intact.
    cancelActiveAddressBarForTabLifecycle('close-active-tab')
    const postCloseStateStartedAtMs = window.performance.now()
    for (const closedTabId of closedTabIds) {
      void recordRecentlyClosedTabRequest(recentlyClosedRequestsByTabId.get(closedTabId) ?? null)
      const sourceGroup = sourceGroupsByTabId.get(closedTabId)
      if (sourceGroup?.tabIds.length === 1) {
        setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
      }
    }
    if (closedTabIds.some((closedTabId) => sourceGroupsByTabId.get(closedTabId) != null)) {
      setTabGroups((prev) => pruneTabGroupsAfterRemovingTabs(
        prev,
        orderedTabIdsBeforeClose,
        closedTabIds,
      ))
    }
    const acknowledgedSuccessorTabId = closeResult.activeTabId ?? intendedSuccessorTabId
    recordBenchmarkEvent('closeActiveTab.nativeSuccessor', {
      acknowledgedSuccessorTabId,
      intendedSuccessorTabId,
      targetTabId: fallbackActiveTabId,
      traceId,
    })
    // Native committed the close and successor atomically. Apply only that
    // acknowledged delta; the deferred canonical event owns convergence.
    adoptNativeCloseSnapshot(closeResult, {
      ...(acknowledgedSuccessorTabId !== null
        ? { activeTabId: acknowledgedSuccessorTabId }
        : {}),
      reason: 'close-active-tab',
    })
    recordBenchmarkDuration('closeActiveTab.postCloseState', postCloseStateStartedAtMs, {
      closedTabIds,
      traceId,
    })
    if (closeWindowAfterLastTab) {
      autoLastTabReplacementIdRef.current = null
      recordBenchmarkDuration('closeActiveTab.total', interactionStartedAtMs, {
        closedTabIds,
        result: 'closed-last-tab-window',
        traceId,
      })
      endBenchmarkInteractionTrace(traceId, {
        closedTabIds,
        result: 'closed-last-tab-window',
      })
      window.close()
      return true
    }
    if (createLastTabReplacement) {
      const replacementStartedAtMs = window.performance.now()
      try {
        const existingReplacement = manager.list()[0] ?? null
        const replacement = existingReplacement
          ? { outcome: 'adopted' as const, tabId: existingReplacement.id }
          : await createOrAdoptActiveTab(undefined, { source: 'last-tab-replacement' })
        const replacementTabId = replacement.tabId
        if (replacementTabId !== null) {
          autoLastTabReplacementIdRef.current = replacementTabId
          logTabSelectionDebug('auto-last-tab-replacement.mark', {
            replacementTabId,
            sourceTabId: fallbackActiveTabId,
          })
        }
        recordBenchmarkDuration('closeActiveTab.lastTabReplacement', replacementStartedAtMs, {
          replacementTabId,
          outcome: replacement.outcome,
          reusedExisting: existingReplacement !== null,
          traceId,
        })
      } finally {
        if (lastTabReplacementOwnerRef.current === fallbackActiveTabId) {
          lastTabReplacementOwnerRef.current = null
        }
      }
    }
    recordBenchmarkDuration('closeActiveTab.total', interactionStartedAtMs, {
      closedTabIds,
      result: createLastTabReplacement ? 'closed-last-tab-replaced' : 'closed',
      traceId,
    })
    endBenchmarkInteractionTrace(traceId, {
      closedTabIds,
      result: createLastTabReplacement ? 'closed-last-tab-replaced' : 'closed',
    })
    return true
  }, [
    adoptNativeCloseSnapshot,
    cancelActiveAddressBarForTabLifecycle,
    closeWindowOnLastTab,
    createOrAdoptActiveTab,
    flushPendingCloseActiveBurst,
    logTabSelectionDebug,
    manager,
    queueCloseActiveBurstCandidate,
    recentlyClosedTabRequestForHandle,
    recordRecentlyClosedTabRequest,
    resolveCloseActiveTabTarget,
    stashRecentlyClosedTabForRestore,
    tabGroups,
  ])

  closeBrowserTabFromInternalPageRef.current = (tabId) => {
    void closeTab(tabId)
  }

  const closeTabBatch = React.useCallback(
    async (
      tabIds: readonly number[],
      label: string,
    ): Promise<BrowserShellElectronWebContentsCloseTabsResult | null> => {
      const requestedTabIds = Array.from(new Set(tabIds))
      const alreadyClosingTabIds = requestedTabIds.filter((tabId) => closingTabIdsRef.current.has(tabId))
      if (alreadyClosingTabIds.length > 0) {
        logSidebarDragDebug('runtime:close-tab-batch:dedupe', {
          alreadyClosingTabIds,
          label,
        })
      }
      const closingTabIdSet = new Set(
        requestedTabIds.filter((tabId) => !closingTabIdsRef.current.has(tabId)),
      )
      if (closingTabIdSet.size === 0) return null

      const allHandles = manager.list()
      const orderedTabIdsBeforeClose = allHandles.map((handle) => handle.id)
      const handlesToClose = allHandles.filter((handle) => closingTabIdSet.has(handle.id))
      if (handlesToClose.length === 0) return null

      const recentlyClosedRequestsByTabId = new Map<number, BrowserShellRecentlyClosedTabRecordRequest | null>()
      handlesToClose.forEach((handle) => {
        const request = isPrintPreviewUrl(handle.url)
          ? null
          : recentlyClosedTabRequestForHandle(
              handle,
              allHandles.findIndex((candidate) => candidate.id === handle.id),
            )
        recentlyClosedRequestsByTabId.set(handle.id, request)
        stashRecentlyClosedTabForRestore(handle, request)
        closingTabIdsRef.current.add(handle.id)
      })

      try {
        const result = await manager.requestCloseTabs(handlesToClose, {
          nextActiveTab: activeTabIdRef.current !== null && !closingTabIdSet.has(activeTabIdRef.current)
            ? activeTabIdRef.current
            : undefined,
          cause: { source: 'sol', label },
        })
        const closedTabIds = result.closedTabIds.filter((tabId) => closingTabIdSet.has(tabId))
        for (const closedTabId of closedTabIds) {
          void recordRecentlyClosedTabRequest(recentlyClosedRequestsByTabId.get(closedTabId) ?? null)
        }
        if (closedTabIds.length > 0) {
          setTabGroups((prev) => pruneTabGroupsAfterRemovingTabs(
            prev,
            orderedTabIdsBeforeClose,
            closedTabIds,
          ))
          adoptNativeCloseSnapshot(result, { reason: label })
        }
        return result
      } catch (error) {
        console.warn('[browser-shell] failed to close tab batch', error)
        return null
      } finally {
        for (const tabId of closingTabIdSet) {
          closingTabIdsRef.current.delete(tabId)
        }
      }
    },
    [
      adoptNativeCloseSnapshot,
      manager,
      recentlyClosedTabRequestForHandle,
      recordRecentlyClosedTabRequest,
      stashRecentlyClosedTabForRestore,
    ],
  )

  const addSplitPairToExistingGroup = React.useCallback((
    anchorTabId: number,
    splitTabId: number,
    nativeSnapshot?: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  ): void => {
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

    const missingNativeGroupTabIds = missingGroupTabIds.filter((tabId) =>
      nativeSnapshot?.states.find((state) => state.id === tabId)?.groupId !== nativeGroupId)
    try {
      const nextGroupTabIds = [...targetGroup.tabIds]
      missingGroupTabIds.forEach((tabId, offset) => {
        nextGroupTabIds.splice(insertionIndex + offset, 0, tabId)
      })
      const operations: BrowserShellElectronWebContentsTabTransactionOperation[] = []
      if (missingNativeGroupTabIds.length > 0) {
        operations.push({
          type: 'groupTabs',
          tabs: missingNativeGroupTabIds,
          options: {
            groupId: nativeGroupId,
            index: insertionIndex,
          },
        })
      }
      operations.push({
        type: 'updateTabGroup',
        groupId: nativeGroupId,
        properties: nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(
          { ...targetGroup, nativeGroupId },
          nextGroupTabIds,
        )),
      })
      const result = applyNativeTabTransaction({
        label: 'runtime.add-split-pair-to-existing-group',
        operations,
      })
      manager.syncLocalOrderFromSnapshotIds(result.snapshot.ids)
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
      missingNativeGroupTabIds,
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
      await closeTabBatch(tabIds, 'runtime.close-other-tabs')
      if (manager.list().some((wc) => wc.id === tabId)) {
        await switchTab(tabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTabBatch, manager, switchTab],
  )

  const closeTabsToRight = React.useCallback(
    async (tabId: number) => {
      const allTabs = manager.list()
      const index = allTabs.findIndex((wc) => wc.id === tabId)
      if (index < 0) return
      const tabIds = allTabs.slice(index + 1).map((wc) => wc.id)
      await closeTabBatch(tabIds, 'runtime.close-tabs-to-right')
      if (manager.list().some((wc) => wc.id === tabId)) {
        await switchTab(tabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTabBatch, manager, switchTab],
  )

  const closeTabsOutsideGroup = React.useCallback(
    async (groupTabIds: readonly number[]) => {
      const groupTabIdSet = new Set(groupTabIds)
      const tabIds = manager
        .list()
        .map((wc) => wc.id)
        .filter((id) => !groupTabIdSet.has(id))
      await closeTabBatch(tabIds, 'runtime.close-tabs-outside-group')
      const firstLiveGroupTabId = manager.list().find((wc) => groupTabIdSet.has(wc.id))?.id
      if (firstLiveGroupTabId !== undefined) {
        await switchTab(firstLiveGroupTabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTabBatch, manager, switchTab],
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
      await closeTabBatch(tabIds, 'runtime.close-tabs-to-right-of-group')
      const firstLiveGroupTabId = manager.list().find((wc) => groupTabIdSet.has(wc.id))?.id
      if (firstLiveGroupTabId !== undefined) {
        await switchTab(firstLiveGroupTabId)
      }
      clearEditingTabGroupIfEmpty()
    },
    [clearEditingTabGroupIfEmpty, closeTabBatch, manager, switchTab],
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
      const sourceDropSlot = findSlotContainingTab(initialLayout, tabId)
      const anchorDropSlot = anchorTabId !== null
        ? findSlotContainingTab(initialLayout, anchorTabId)
        : null
      const commitSplitResult = (
        activeSplitTabId: number,
        result: BrowserShellElectronWebContentsTabTransactionResult,
      ) => {
        manager.syncLocalOrderFromSnapshotIds(result.snapshot.ids)
        const nextLayout = cloneTabSlotsState(result.snapshot.layout as TabSlotsState)
        acceptedNativeLayoutRevisionRef.current = Math.max(
          acceptedNativeLayoutRevisionRef.current,
          result.acceptedLayoutRevision,
          result.snapshot.layoutRevision,
        )
        activeTabIdRef.current = activeSplitTabId
        tabSlotsRef.current = nextLayout
        flushSync(() => {
          setTabSlots(nextLayout)
          setActiveTabId(activeSplitTabId)
        })
      }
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
        // The native split-drop intent names the side the dragged/source tab should
        // occupy; it stays anchored here, so the blank partner takes the opposite half.
        const result = applyNativeTabTransaction({
          label: 'runtime.split-tab-with-tab.blank-partner',
          operations: [{
            type: 'splitTabs',
            anchorTab: splitDropAnchorTabId,
            targetTab: splitTabId,
            options: { direction },
          }],
        })
        commitSplitResult(splitTabId, result)
        addSplitPairToExistingGroup(splitDropAnchorTabId, splitTabId, result.snapshot)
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
        }
      }
      const result = applyNativeTabTransaction({
        label: 'runtime.split-tab-with-tab',
        operations: [{
          type: 'splitTabs',
          anchorTab: anchorTabId,
          targetTab: tabId,
          options: { direction },
        }],
      })
      commitSplitResult(tabId, result)
      addSplitPairToExistingGroup(anchorTabId, tabId, result.snapshot)
      syncTabs({}, tabId)
    },
    [activeContentViewRegistry, addSplitPairToExistingGroup, createInactiveTabForSplit, manager, markSplitLayoutMutationQuietWindow, setTabSlots, syncTabs],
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
      addSplitPairToExistingGroup(anchorTabId, tabId, result.snapshot)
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
        addSplitPairToExistingGroup(anchorTabId, tabId, result.snapshot ?? undefined)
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
      const result = applyNativeTabTransaction({
        label: 'runtime.separate-tab-from-split',
        operations: [{
          type: 'unsplitTab',
          tab: tabId,
          options: { closeEmptyWindow: false },
        }],
      })
      manager.syncLocalOrderFromSnapshotIds(result.snapshot.ids)
      const nativeLayout = cloneTabSlotsState(result.snapshot.layout as TabSlotsState)
      let nextLayout = setActiveTabSlot(nativeLayout, tabId)
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        result.acceptedLayoutRevision,
        result.snapshot.layoutRevision,
      )
      activeTabIdRef.current = tabId
      tabSlotsRef.current = nextLayout
      flushSync(() => {
        setTabSlots(nextLayout)
        setActiveTabId(tabId)
      })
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
      markSplitLayoutMutationQuietWindow()
      const result = manager.moveSplitTab(targetHandle, { direction })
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
      syncSplitViewportRectsForLayout(
        nextLayout,
        activeContentViewRegistry.getCell,
      )
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          syncSplitViewportRectsForLayout(
            tabSlotsRef.current,
            activeContentViewRegistry.getCell,
          )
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
      if (!targetHandle) {
        recordBenchmarkDuration('focusSplitCell.missingTargetHandle', focusStartedAtMs, {
          cellId,
          tabCount: handles.length,
          tabId: targetTabId,
        })
        return
      }
      const activationStartedAtMs = window.performance.now()
      const activation = getWebContentsNamespace().activateTab(targetHandle, {
        cause: { source: 'sol', label: 'runtime.focus-split-cell' },
      })
      recordBenchmarkDuration('focusSplitCell.nativeActivation', activationStartedAtMs, {
        activeTabId: activation.activeTabId,
        acceptedRevision: activation.acceptedRevision,
        cellId,
        success: activation.success,
        tabId: targetTabId,
      })
      if (!activation.success || activation.activeTabId !== targetTabId) {
        recordBenchmarkDuration('focusSplitCell.nativeActivationRejected', focusStartedAtMs, {
          acknowledgedTabId: activation.activeTabId,
          cellId,
          success: activation.success,
          tabId: targetTabId,
        })
        return
      }
      pendingNativeActivationAckRef.current = {
        activeTabId: activation.activeTabId,
        revision: activation.acceptedRevision,
      }
      manager.foldNativeActivationAck(activation.activeTabId)
      tabSlotsRef.current = nextLayout
      activeTabIdRef.current = targetTabId
      const projectedActiveTab = tabFromWebContents(
        targetHandle,
        targetTabId,
        manager.observedState(targetHandle),
        pinnedTabIdSetRef.current.has(targetTabId),
        tabDisplayMetadataRef.current[targetTabId],
      )
      const projectedBrowserState = browserStateWithProjectedActiveTab(
        browserDebugRef.current,
        projectedActiveTab,
      )
      browserDebugRef.current = projectedBrowserState
      unstable_batchedUpdates(() => {
        activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
          deferNotificationUntilBound: true,
        })
        setTabSlots(nextLayout)
        benchmarkTime('focusSplitCell.setActiveTabId', () => {
          setActiveTabId(targetTabId)
        }, {
          cellId,
          tabCount: handles.length,
          tabId: targetTabId,
        })
        setBrowser(projectedBrowserState)
      })
      scheduleDeferredSyncTabs(ACTIVE_SWITCH_SYNC_QUIET_MS, {
        reason: 'focus-split-cell-quiet-window',
        syncNativeHighlight: false,
      })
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

  const applyNativeTabTransactionAndSync = React.useCallback((
    transaction: BrowserShellElectronWebContentsTabTransaction,
  ) => {
    const result = getWebContentsNamespace().applyTabTransaction({
      source: 'sol',
      ...transaction,
    })
    foldCommittedNativeSnapshotRef.current(result.snapshot)
    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      result.acceptedRevision,
      result.snapshot.revision,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      result.acceptedLayoutRevision,
      result.snapshot.layoutRevision,
    )
    return result
  }, [])

  const setSplitSizes = React.useCallback(
    (splitId: string, sizes: readonly number[]) => {
      const focusedLeaf = getFocusedLeaf(tabSlotsRef.current)
      const result = applyNativeTabTransactionAndSync({
        label: 'runtime.set-split-sizes',
        operations: [{
          type: 'setSplitSizes',
          splitId,
          sizes,
          anchor: focusedLeaf?.tabId ?? undefined,
        }],
      })
      setTabSlots(cloneTabSlotsState(result.snapshot.layout as TabSlotsState))
    },
    [applyNativeTabTransactionAndSync, setTabSlots],
  )

  React.useEffect(() => {
    const ensureSavedTabGroup = window.browserShell?.ensureSavedTabGroup
    if (typeof ensureSavedTabGroup !== 'function') return

    const projectGroups = tabGroups.filter(isProjectFolderTabGroup)
    const liveProjectIds = new Set(projectGroups.map((group) => group.projectId))
    for (const projectId of savedProjectGroupSyncSignaturesRef.current.keys()) {
      if (!liveProjectIds.has(projectId)) {
        savedProjectGroupSyncSignaturesRef.current.delete(projectId)
      }
    }

    const pinnedProjectGroups = projectGroups.filter((group) => group.pinned === true)
    projectGroups.forEach((group) => {
      const position = pinnedProjectGroups.findIndex((candidate) => candidate.projectId === group.projectId)
      const localGroupId = typeof group.nativeGroupId === 'number'
        ? group.nativeGroupId
        : group.tabIds.length === 0
          ? null
          : undefined
      const request = {
        ...(group.savedGroupId ? { id: group.savedGroupId } : {}),
        projectId: group.projectId,
        title: group.name,
        ...(group.color ? { color: group.color } : {}),
        pinned: group.pinned === true,
        ...(position >= 0 ? { position } : {}),
        ...(localGroupId !== undefined ? { localGroupId } : {}),
      }
      const signature = JSON.stringify(request)
      if (savedProjectGroupSyncSignaturesRef.current.get(group.projectId) === signature) {
        return
      }
      savedProjectGroupSyncSignaturesRef.current.set(group.projectId, signature)

      void ensureSavedTabGroup(request).then((savedGroup) => {
        if (!savedGroup) {
          if (savedProjectGroupSyncSignaturesRef.current.get(group.projectId) === signature) {
            savedProjectGroupSyncSignaturesRef.current.delete(group.projectId)
          }
          return
        }

        const linkedGroup = { ...group, savedGroupId: savedGroup.id }
        setTabGroups((prev) => {
          let changed = false
          const next = prev.map((candidate) => {
            if (!isProjectFolderTabGroup(candidate) || candidate.projectId !== group.projectId) {
              return candidate
            }
            if (candidate.savedGroupId === savedGroup.id) return candidate
            changed = true
            return { ...candidate, savedGroupId: savedGroup.id }
          })
          return changed ? next : prev
        })

        if (typeof group.nativeGroupId === 'number' && group.savedGroupId !== savedGroup.id) {
          try {
            applyNativeTabTransactionAndSync({
              label: 'runtime.link-project-saved-tab-group',
              operations: [{
                type: 'updateTabGroup',
                groupId: group.nativeGroupId,
                properties: nativeTabGroupTitleProperties(linkedGroup),
              }],
            })
          } catch (error) {
            console.warn('[browser-shell] failed to link native project group to saved group', error)
          }
        }
      }).catch((error) => {
        if (savedProjectGroupSyncSignaturesRef.current.get(group.projectId) === signature) {
          savedProjectGroupSyncSignaturesRef.current.delete(group.projectId)
        }
        console.warn('[browser-shell] failed to sync project saved tab group', error)
      })
    })
  }, [applyNativeTabTransactionAndSync, tabGroups])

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
      const result = applyNativeTabTransactionAndSync({
        label: 'runtime.create-group-with-tab',
        operations: [{
          type: 'groupTabs',
          tabs: groupTabIds,
          options: {
            title: groupName,
            ...(options?.collapsed !== undefined ? { collapsed: options.collapsed } : {}),
          },
          ref: 'group',
        }],
      })
      const createdNativeGroupId = result.groupIds.group ?? -1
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
        applyNativeTabTransactionAndSync({
          label: 'runtime.create-group-with-tab.metadata',
          operations: [{
            type: 'updateTabGroup',
            groupId: createdNativeGroupId,
            properties: {
              ...(options?.collapsed !== undefined ? { collapsed: options.collapsed } : {}),
              ...nativeTabGroupTitleProperties(createdGroup),
            },
          }],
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
  }, [applyNativeTabTransactionAndSync, manager, syncTabs, tabGroups, tabSlots])

  const renameTabGroup = React.useCallback((groupId: string, name: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    const renamedGroup = group
      ? renameTabGroupModel([group], groupId, name)[0] ?? group
      : null
    const nativeGroupId = resolveNativeTabGroupId(group ?? groupId)
    if (nativeGroupId !== null) {
      try {
        applyNativeTabTransactionAndSync({
          label: 'runtime.rename-tab-group',
          operations: [{
            type: 'updateTabGroup',
            groupId: nativeGroupId,
            properties: renamedGroup
              ? nativeTabGroupTitleProperties(renamedGroup)
              : { title: name.trim() },
          }],
        })
      } catch (error) {
        console.warn('[browser-shell] failed to rename native tab group', error)
      }
    }
    setTabGroups((prev) => renameTabGroupModel(prev, groupId, name))
  }, [applyNativeTabTransactionAndSync, tabGroups])

  const addTabToGroup = React.useCallback((
    tabId: number,
    groupId: string,
    tabIndex?: number,
    options: { pinned?: boolean } = {},
  ) => {
    const liveTabIds = manager.list().map((handle) => handle.id)
    const liveTabIdSet = new Set(liveTabIds)
    const groupTabIds = expandTabIdsToContainingSplitSlots(tabSlots, [tabId], liveTabIds)
      .filter((candidate) => liveTabIdSet.has(candidate))
    if (groupTabIds.length === 0) groupTabIds.push(tabId)
    const targetTabGroups = options.pinned === undefined
      ? tabGroups
      : setTabGroupPinnedModel(tabGroups, groupId, options.pinned)
    const sourceGroups = targetTabGroups.filter((group) =>
      group.id !== groupId && group.tabIds.some((candidate) => groupTabIds.includes(candidate)))
    const existing = targetTabGroups.find((candidate) => candidate.id === groupId)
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
    let nativeGroupId = resolveNativeTabGroupId(existing ?? groupId)
    let groupedMovingTabsWhileCreatingNativeGroup = false
    let committedNativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot | null = null
    if ((nativeGroupId === null || nativeGroupId <= 0) && existing) {
      const nativeGroupSeedTabIds = existing.tabIds.length > 0 ? existing.tabIds : groupTabIds
      const createResult = createNativeTabGroupTransactionForExistingGroup(existing, nativeGroupSeedTabIds)
      if (createResult) {
        nativeGroupId = createResult.nativeGroupId
        committedNativeSnapshot = createResult.result.snapshot
        noteAcceptedNativeTabTransaction(createResult.result)
        manager.syncLocalOrderFromSnapshotIds(createResult.result.snapshot.ids)
      }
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
        const operations: BrowserShellElectronWebContentsTabTransactionOperation[] = [
          {
            type: 'groupTabs',
            tabs: groupTabIds,
            options: { groupId: nativeGroupId, index: tabIndex },
            ref: 'group',
          },
        ]
        if (existing) {
          const projectedNativeGroupTabIds = manager.list()
            .filter((handle) => manager.observedState(handle)?.groupId === nativeGroupId)
            .map((handle) => handle.id)
          operations.push({
            type: 'updateTabGroup',
            groupId: nativeGroupId,
            properties: {
              ...nativeTabGroupTitleProperties(nativeTabGroupModelWithoutEmptyOrder(
                { ...existing, nativeGroupId },
                projectedNativeGroupTabIds.length > 0
                  ? projectedNativeGroupTabIds
                  : [...existing.tabIds, ...groupTabIds],
              )),
            },
          })
        }
        const result = applyNativeTabTransactionAndSync({
          label: 'runtime.add-tab-to-group',
          operations,
        })
        committedNativeSnapshot = result.snapshot
        logSidebarDragDebug('runtime:add-tab-to-group:native-complete', {
          groupId,
          groupTabIds,
          handlesAfterNativeGroup: summarizeTabHandlesForGroupDebug(manager, groupTabIds),
          nativeGroupId,
          nativeGroupsAfterNativeGroup: summarizeNativeTabGroupsForDebug(),
          result: {
            acceptedLayoutRevision: result.acceptedLayoutRevision,
            acceptedRevision: result.acceptedRevision,
            snapshot: summarizeTabReorderSnapshot(result.snapshot),
          },
          tabId,
          tabIndex: tabIndex ?? null,
        })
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
    const committedOrder = manager.list().map((handle) => handle.id)
    const nextSlotsState = orderTabSlotsByTabIds(tabSlotsRef.current, committedOrder)
    tabSlotsRef.current = nextSlotsState
    setTabSlots(nextSlotsState)
    setTabGroups((prev) => {
      let next = options.pinned === undefined
        ? prev
        : setTabGroupPinnedModel(prev, groupId, options.pinned)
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
    syncTabs(
      {},
      undefined,
      committedNativeSnapshot ? { nativeSnapshot: committedNativeSnapshot } : {},
    )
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
  }, [applyNativeTabTransactionAndSync, manager, noteAcceptedNativeTabTransaction, setTabSlots, syncTabs, tabGroups, tabSlots])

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

    const tabId = await createActiveTab(undefined, { placement })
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
  }, [addTabToGroup, createActiveTab, manager, setTabSlots, syncTabs, tabGroups])

  const addTab = React.useCallback(async (rawValue?: string): Promise<number | null> => {
    const result = await createOrAdoptActiveTab(rawValue, { source: 'runtime.add-tab' })
    return result.tabId
  }, [createOrAdoptActiveTab])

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
      }
    }
    const operations: BrowserShellElectronWebContentsTabTransactionOperation[] = []
    if (group && missingSplitTabIds.length > 0 && nativeGroupId !== null && nativeGroupId > 0) {
      // Place each adopted split partner immediately after its grouped anchor
      // (the member of its split slot that is already in the group) instead of
      // appending at the end of the group block, so split members stay
      // contiguous in the native strip order.
      const groupIndexByTabId = new Map(group.tabIds.map((groupTabId, index) => [groupTabId, index]))
      for (const missingTabId of missingSplitTabIds) {
        const missingTabSlot = findSlotContainingTab(tabSlots, missingTabId)
        const slotTabIds = missingTabSlot ? visibleTabIds(missingTabSlot.root) : []
        const anchorGroupIndex = slotTabIds
          .map((slotTabId) => groupIndexByTabId.get(slotTabId))
          .find((index): index is number => typeof index === 'number')
        operations.push({
          type: 'groupTabs',
          tabs: [missingTabId],
          options: {
            groupId: nativeGroupId,
            index: anchorGroupIndex !== undefined ? anchorGroupIndex + 1 : group.tabIds.length,
          },
        })
      }
    }
    if (nativeGroupId !== null) {
      operations.push({
        type: 'updateTabGroup',
        groupId: nativeGroupId,
        properties: {
          collapsed: !(effectiveGroup?.collapsed ?? false),
        },
      })
    }
    if (layoutToCommitAfterNativeGroupUpdate !== null) {
      operations.push({
        type: 'setLayout',
        layout: layoutToCommitAfterNativeGroupUpdate,
        anchor: targetActiveTabIdAfterNativeGroupUpdate ?? undefined,
      })
    }
    if (operations.length > 0) {
      try {
        const result = applyNativeTabTransactionAndSync({
          label: 'runtime.toggle-tab-group-collapsed',
          operations,
        })
        if (layoutToCommitAfterNativeGroupUpdate !== null) {
          acceptedNativeLayoutRevisionRef.current = Math.max(
            acceptedNativeLayoutRevisionRef.current,
            result.acceptedLayoutRevision,
            result.snapshot.layoutRevision,
          )
          setTabSlots(cloneTabSlotsState(result.snapshot.layout as TabSlotsState))
        }
      } catch (error) {
        console.warn('[browser-shell] failed to toggle native tab group', error)
      }
    }
    if (layoutToCommitAfterNativeGroupUpdate !== null) {
      syncTabs({}, targetActiveTabIdAfterNativeGroupUpdate, {
        reason: 'collapse-tab-group-layout-prune',
        syncNativeHighlight: true,
      })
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
  }, [activeTabId, applyNativeTabTransactionAndSync, manager, setTabSlots, syncTabs, tabGroups, tabSlots])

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
        applyNativeTabTransactionAndSync({
          label: 'runtime.set-tab-group-pinned-metadata',
          operations: [{
            type: 'updateTabGroup',
            groupId: nativeGroupId,
            properties: {
              metadata: nativeMetadataForGroup(nextGroup),
            },
          }],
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
  }, [applyNativeTabTransactionAndSync, manager, syncTabs, tabGroups])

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
      applyNativeTabTransactionAndSync({
        label: 'runtime.ungroup-tab',
        operations: [{ type: 'ungroupTabs', tabs: [tabId] }],
      })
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
  }, [applyNativeTabTransactionAndSync, manager, tabGroups])

  const ungroupTabGroup = React.useCallback((groupId: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) {
      setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    if (!deleteNativeTabGroupForGroup(group)) {
      try {
        applyNativeTabTransactionAndSync({
          label: 'runtime.ungroup-tab-group',
          operations: [{ type: 'ungroupTabs', tabs: group.tabIds }],
        })
      } catch (error) {
        console.warn('[browser-shell] failed to ungroup native tab group', error)
      }
    }
    setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
    setEditingTabGroupId((current) => (current === groupId ? null : current))
  }, [applyNativeTabTransactionAndSync, tabGroups])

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
      options: {
        anchorPosition?: 'after' | 'before'
        anchorTabId?: number | null
        index?: number | null
        order?: readonly number[]
        preserveOrder?: boolean
      } = {},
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
      const pinnedGroupTabIds = new Set(
        tabGroups
          .filter((group) => group.pinned)
          .flatMap((group) => group.tabIds),
      )
      const remainingPinnedAreaTabCount = handles.filter((handle) =>
        handle.id !== tabId &&
        (currentPinnedTabIds.has(handle.id) || pinnedGroupTabIds.has(handle.id)),
      ).length
      const targetNormalIndex = Math.max(
        remainingPinnedAreaTabCount,
        Math.min(
          Math.max(0, handles.length - 1),
          remainingPinnedAreaTabCount + Math.floor(options.index ?? 0),
        ),
      )
      const anchorHandle = options.anchorTabId === null || options.anchorTabId === undefined
        ? null
        : handles.find((handle) => handle.id === options.anchorTabId) ?? null
      const targetNormalPlacement = !pinned && anchorHandle && options.anchorPosition
        ? { [options.anchorPosition]: anchorHandle }
        : { index: targetNormalIndex }
      const requestedPinnedTabIds = (() => {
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
      const currentPinnedOrder = handles
        .map((handle) => handle.id)
        .filter((candidate) => currentPinnedTabIds.has(candidate))
      const pinnedOrderUnchanged =
        pinned &&
        requestedPinnedTabIds.length === currentPinnedOrder.length &&
        requestedPinnedTabIds.every((candidate, index) => candidate === currentPinnedOrder[index])
      if (isPinned === pinned && (!shouldReorderPinned || pinnedOrderUnchanged)) {
        logSidebarDragDebug('runtime:set-tab-pinned:skip', {
          currentPinnedOrder,
          isPinned,
          options,
          pinned,
          pinnedOrderUnchanged,
          requestedPinnedTabIds,
          tabId,
        })
        return
      }
      logSidebarDragDebug('runtime:set-tab-pinned:apply', {
        currentPinnedTabIds: [...currentPinnedTabIds],
        requestedPinnedTabIds,
        options,
        pinned,
        remainingPinnedTabIds,
        tabId,
        targetNormalIndex,
        targetPinnedIndex,
      })

      const nativePinnedOrder = pinned ? requestedPinnedTabIds : options.order
      let result: BrowserShellElectronWebContentsTabTransactionResult
      try {
        result = applyNativeTabTransactionAndSync({
          label: 'runtime.set-tab-pinned',
          operations: [{
            type: 'setPinned',
            tab: wc,
            pinned,
            options: {
              placement: !options.preserveOrder && !nativePinnedOrder
                ? pinned
                  ? { index: targetPinnedIndex }
                  : targetNormalPlacement
                : undefined,
              preserveOrder: options.preserveOrder || Boolean(nativePinnedOrder),
              order: nativePinnedOrder,
            },
          }],
        })
      } catch (error) {
        console.warn('[browser-shell] failed to sync native pinned tab state', error)
        return
      }
      if (pinned) {
        setTabGroups((prev) => ungroupTabModel(prev, tabId))
      }
      manager.updateObservedState(wc, { pinned })
      const committedPinnedTabIds = pinnedTabIdsFromNativeSnapshot(result.snapshot)
      pinnedTabIdSetRef.current = new Set(committedPinnedTabIds)
      setPinnedTabIds(committedPinnedTabIds)

      const nextHandleOrder = manager.list().map((handle) => handle.id)
      setTabSlots((prev) => {
        return orderTabSlotsByTabIds(prev, nextHandleOrder)
      })
      syncTabs({}, undefined, { nativeSnapshot: result.snapshot })
    },
    [applyNativeTabTransactionAndSync, manager, setTabSlots, syncTabs, tabGroups],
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
  }, [clearAutoLastTabReplacement, manager, setTabSlots, syncTabs, tabGroups])

  const addTabToRight = React.useCallback(async (tabId: number): Promise<number | null> => {
    const source = manager.list().find((candidate) => candidate.id === tabId)
    if (!source) return null
    const createdTabId = await createActiveTab(undefined, {
      placement: { after: source },
    })
    if (createdTabId === null) return createdTabId
    return createdTabId
  }, [createActiveTab, manager])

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
      stashRecentlyClosedTabForRestore(handle, recentlyClosedGroupRequest?.tabs[handleIndex])
      closingTabIdsRef.current.add(handle.id)
    }
    let closeResult: BrowserShellElectronWebContentsCloseTabsResult
    try {
      closeResult = await manager.requestCloseTabs(handlesToClose, {
        nextActiveTab: nextActiveTabId ?? undefined,
        cause: { source: 'sol', label: 'runtime.delete-tab-group.close-tabs' },
      })
    } catch (error) {
      console.warn('[browser-shell] failed to close tab group tabs', error)
      return
    } finally {
      for (const handle of handlesToClose) {
        closingTabIdsRef.current.delete(handle.id)
      }
    }

    const closedTabIds = closeResult.closedTabIds.filter((tabId) => closingTabIds.has(tabId))
    if (closedTabIds.length === 0) return
    const closedAllGroupTabs = handlesToClose.every((handle) => closeResult.closedTabIds.includes(handle.id))
    if (recentlyClosedGroupRequest && closedAllGroupTabs) {
      try {
        await window.browserShell.recordRecentlyClosedTabGroup(recentlyClosedGroupRequest)
      } catch (error) {
        console.warn('[browser-shell] failed to record recently closed tab group', error)
      }
    } else if (recentlyClosedGroupRequest) {
      for (const [handleIndex, handle] of handlesToClose.entries()) {
        const request = recentlyClosedGroupRequest.tabs[handleIndex]
        if (request && closeResult.closedTabIds.includes(handle.id)) {
          void recordRecentlyClosedTabRequest(request)
        }
      }
    }
    if (!closedAllGroupTabs) {
      setTabGroups((prev) => pruneTabGroupsAfterRemovingTabs(
        prev,
        allHandles.map((handle) => handle.id),
        closedTabIds,
      ))
      adoptNativeCloseSnapshot(closeResult, { reason: 'delete-tab-group-partial-close' })
      return
    }

    deleteNativeTabGroupForGroup(group)
    if (nextActiveTabId === null) {
      adoptNativeCloseSnapshot(closeResult, {
        activeTabId: null,
        reason: 'delete-tab-group-close-window',
      })
      window.close()
      return
    }
    adoptNativeCloseSnapshot(closeResult, {
      activeTabId: nextActiveTabId,
      reason: 'delete-tab-group',
    })
    setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
    setEditingTabGroupId((current) => (current === groupId ? null : current))
  }, [
    activeTabId,
    adoptNativeCloseSnapshot,
    manager,
    offTheRecord,
    recentlyClosedTabRequestForHandle,
    recordRecentlyClosedTabRequest,
    stashRecentlyClosedTabForRestore,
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
      // A split row tears out as a whole block: every leaf of the slot
      // containing the grabbed tab travels together, so the source split is
      // never silently collapsed and the target can rebuild the split from
      // the carried snapshots.
      const sourceSlot = findSlotContainingTab(tabSlots, tabId)
      const liveTabIdSet = new Set(manager.list().map((handle) => handle.id))
      const slotTabIds = (sourceSlot ? visibleTabIds(sourceSlot.root) : [tabId])
        .filter((candidate) => liveTabIdSet.has(candidate))
      const blockTabIds = slotTabIds.includes(tabId) ? slotTabIds : [tabId]
      const tabSnapshots = blockTabIds
        .map((blockTabId) => buildTearOutTabSnapshot(blockTabId))
        .filter((snapshot): snapshot is TearOutTabSnapshot => Boolean(snapshot))
      const tabSnapshot = tabSnapshots.find((snapshot) => snapshot.tabId === tabId)
        ?? tabSnapshots[0]
      if (!tabSnapshot) return
      const blockTabIdSet = new Set(tabSnapshots.map((snapshot) => snapshot.tabId))

      const originalHandles = manager.list()
      const originalHandleIds = originalHandles.map((handle) => handle.id)
      const originalActiveTabId = activeTabId
      const originalPinnedTabIds = pinnedTabIds
      const originalTabGroups = tabGroups
      const originalTabSlots = tabSlots
      const nextActiveTabId = activeTabId !== null && blockTabIdSet.has(activeTabId)
        ? (() => {
            const candidate = tabToActivateAfterClosingTabSlot(tabSlots, tabId, originalHandleIds)
            if (candidate !== null && !blockTabIdSet.has(candidate)) return candidate
            return originalHandleIds.find((handleId) => !blockTabIdSet.has(handleId)) ?? null
          })()
        : activeTabId
      const detachedEntries: Array<{ handle: WebContentsHandle; index: number }> = []
      const detachTearOutHandle = (wc: WebContentsHandle) => {
        const index = originalHandles.indexOf(wc)
        const detached = manager.removeWithoutDestroy(wc)
        if (detached) detachedEntries.push({ handle: detached, index })
      }
      for (const snapshot of tabSnapshots) {
        const handle = originalHandles.find((candidate) => candidate.id === snapshot.tabId)
        if (handle) detachTearOutHandle(handle)
      }
      if (detachedEntries.length === 0) return
      // In-flight guard: reconciles must not resurrect the departing block
      // while the target window's adoption ack is pending.
      for (const snapshot of tabSnapshots) {
        tearOutInFlightTabIdsRef.current.add(snapshot.tabId)
      }
      scheduleTearOutInFlightClear(tabSnapshots.map((snapshot) => snapshot.tabId))

      const remainingTabIds = manager.list().map((handle) => handle.id)
      const closeSourceWindow = remainingTabIds.length === 0
      if (closeSourceWindow) {
        tearOutSourceClosePendingRef.current = true
      }

      let nextSlots = tabSlots
      for (const snapshot of tabSnapshots) {
        nextSlots = removeTabFromSlots(nextSlots, snapshot.tabId).state
      }
      setTabSlots(nextSlots)
      setTabGroups((prev) => pruneTabGroups(prev, remainingTabIds))
      setPinnedTabIds((prev) => {
        const next = prev.filter((pinnedTabId) => !blockTabIdSet.has(pinnedTabId))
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
          ...(tabSnapshots.length > 1 ? { tabs: tabSnapshots } : {}),
          transferToken: `tab:${tabId}:${Date.now()}`,
        })
      } catch (error) {
        tearOutSourceClosePendingRef.current = false
        for (const snapshot of tabSnapshots) {
          tearOutInFlightTabIdsRef.current.delete(snapshot.tabId)
        }
        for (const entry of detachedEntries) {
          manager.adopt(entry.handle)
          manager.move(entry.handle, entry.index)
        }
        pinnedTabIdSetRef.current = new Set(originalPinnedTabIds)
        setPinnedTabIds(originalPinnedTabIds)
        setTabGroups(originalTabGroups)
        setTabSlots(originalTabSlots)
        setActiveTabId(originalActiveTabId)
        syncTabs({}, originalActiveTabId)
        throw error
      }
    },
    [activeTabId, buildTearOutTabSnapshot, manager, pinnedTabIds, scheduleTearOutInFlightClear, setTabSlots, syncTabs, tabGroups, tabSlots],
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

  const detachGroupAfterTearOutCommit = React.useCallback(
    (group: TearOutGroupSnapshot) => {
      const groupTabIds = new Set(group.tabs.map((tab) => tab.tabId))
      const handlesToDetach = manager.list().filter((handle) => groupTabIds.has(handle.id))
      for (const handle of handlesToDetach) {
        manager.removeWithoutDestroy(handle)
        // In-flight guard: reconciles must not resurrect the departing
        // group while the target window's adoption ack is pending.
        tearOutInFlightTabIdsRef.current.add(handle.id)
      }
      scheduleTearOutInFlightClear(handlesToDetach.map((handle) => handle.id))
      const remainingHandles = manager.list()
      const remainingIds = remainingHandles.map((handle) => handle.id)
      setTabGroups((prev) => pruneTabGroups(
        prev.filter((candidate) => candidate.id !== group.id),
        remainingIds,
      ))
      setTabSlots((prev) => {
        let next = prev
        for (const tabId of groupTabIds) {
          next = removeTabFromSlots(next, tabId).state
        }
        const ordered = orderTabSlotsByTabIds(next, remainingIds)
        tabSlotsRef.current = ordered
        return ordered
      })
      const nextActiveId = remainingHandles[0]?.id ?? null
      activeTabIdRef.current = nextActiveId
      if (nextActiveId !== null) {
        setActiveTabId(nextActiveId)
        syncTabs({}, nextActiveId)
      } else {
        syncTabs({}, null)
      }
    },
    [manager, scheduleTearOutInFlightClear, setTabSlots, syncTabs],
  )

  const commitTabGroupTearOut = React.useCallback(
    async (previewSessionId: string, groupId: string) => {
      const group = buildTearOutGroupSnapshot(groupId)
      if (!group) return
      const groupTabIds = new Set(group.tabs.map((tab) => tab.tabId))
      const remainingTabCount = manager.list().filter((handle) => !groupTabIds.has(handle.id)).length
      const closeSourceWindow = remainingTabCount === 0
      if (closeSourceWindow) {
        tearOutSourceClosePendingRef.current = true
      }
      try {
        await window.browserShell.commitTabTearOut({
          closeSourceWindow,
          group,
          previewSessionId,
          transferToken: `group:${group.id}:${Date.now()}`,
        })
      } catch (error) {
        if (closeSourceWindow) {
          tearOutSourceClosePendingRef.current = false
        }
        throw error
      }
      detachGroupAfterTearOutCommit(group)
    },
    [buildTearOutGroupSnapshot, detachGroupAfterTearOutCommit, manager],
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

  React.useEffect(() => {
    const wc = getActiveWebContents() as BrowserWebContentsHandle | null
    const activeIsTerminalPage = parseTerminalPopoutPageUrl(wc?.url) !== null
    const terminalFocused = Boolean(
      wc && (terminalShortcutFocusTabId === wc.id || activeIsTerminalPage),
    )
    if (reportedTerminalShortcutFocusRef.current === terminalFocused) return
    reportedTerminalShortcutFocusRef.current = terminalFocused
    window.browserShell?.setBrowserTabShortcutFocus?.({ terminal: terminalFocused })
  }, [activeTabId, getActiveWebContents, terminalShortcutFocusTabId])

  React.useEffect(() => {
    return () => {
      window.browserShell?.setBrowserTabShortcutFocus?.({ terminal: false })
    }
  }, [])

  const activeWebContents = getActiveWebContents()
  const activeBrowserTab = (() => {
    if (activeTabId === null) return null
    const existing = browser.tabs.find((tab) => tab.tabId === activeTabId) ?? null
    if (existing) return existing
    if (!activeWebContents || activeWebContents.id !== activeTabId) return null
    return tabFromWebContents(
      activeWebContents,
      activeTabId,
      manager.observedState(activeWebContents),
      pinnedTabIdSetRef.current.has(activeTabId),
      tabDisplayMetadataRef.current[activeTabId],
      { allowNativeFallback: false },
    )
  })()
  const exposedActiveWebContents = activeWebContents ?? null
  const tabSlotViewList = React.useMemo(() => tabSlotViews(tabSlots), [tabSlots])

  return React.useMemo(() => ({
    activeTabId,
    browser,
    activeBrowserTab,
    tabGroups,
    editingTabGroupId,
    activeWebContents: exposedActiveWebContents,
    activeCellId: tabSlots.focusedCellId,
    splitLayout: tabSlots,
    tabSlots: tabSlotViewList,
    getActiveTabId,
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
    createActiveTab,
    createBlankTabs,
    createTab,
    addTabToRight,
    duplicateTab,
    switchTab,
    closeTab,
    closeActiveTab,
    closeOtherTabs,
    closeTabsToRight,
    closeTabsOutsideGroup,
    closeTabsToRightOfGroup,
    flushPendingCloseBursts: flushPendingCloseActiveBurst,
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
    reorderTabEntryBlock,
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
    activeBrowserTab,
    exposedActiveWebContents,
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
    closeActiveTab,
    closeTab,
    closeTabsOutsideGroup,
    closeTabsToRight,
    closeTabsToRightOfGroup,
    commitTabGroupTearOut,
    commitTabTearOut,
    copyCurrentUrl,
    createGroupWithTab,
    createActiveTab,
    createBlankTabs,
    createTab,
    deleteTabGroup,
    discardTabTearOutPrime,
    duplicateTab,
    editingTabGroupId,
    focusSplitCell,
    flushPendingCloseActiveBurst,
    getActiveTabId,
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
    reorderTabEntryBlock,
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

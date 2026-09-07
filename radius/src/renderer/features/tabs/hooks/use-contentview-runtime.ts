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
import { acceptNewTabFocusOperation } from '@renderer/features/navigation/lib/new-tab-focus-operation-gate'
import {
  getBrowserFocusIntent,
  isCurrentBrowserFocusIntent,
  publishBrowserFocusIntent,
  requestBrowserFocus,
  subscribeBrowserFocusIntent,
} from '@renderer/features/navigation/lib/browser-focus-intent'
import type { BrowserFocusIntent } from '@shared/tabs/browser-focus-intent'
import {
  buildRadiusCoreTerminalPopoutPageUrl,
  isNewtabUrl,
  isPrintPreviewUrl,
  metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl,
  parseTerminalPopoutPageUrl,
  resolveInternalPageAlias,
  toUserFacingInternalPageUrl,
} from '@shared/internal-pages/urls'
import {
  withNewtabPresentationSeed,
  type NewtabPresentationSeed,
} from '@shared/internal-pages/newtab-presentation-seed'
import {
  parseRadiusCoreSurfaceUrl,
} from '@shared/radius-core-surfaces'
import { isChatPageUrl, withInitialChatComposerFocus } from '@shared/chat/chat-url'
import { agentPermissionSettingFromPermissionMode } from '@shared/chat/agent-permission-settings'
import type { BrowserShellPermissionMode } from '@shared/chat/contracts'
import type { PiCodexIntelligenceLevel } from '@shared/pi/codex-runtime-settings'
import type { NativeActiveTabCloseCommittedPayload } from '@shared/tabs/native-active-close'
import { worktreeOwnsGroupMetadata, worktreeOwnsProject } from '@shared/worktrees/tab-ownership'
import { closeWorktreeTabs } from '../lib/close-worktree-tabs'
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
  browserShellMetadataWithTabExtras,
  type BrowserShellTabExtras,
} from '@renderer/features/tabs/state/tab-extras-store'
import {
  archivedProjectsStore,
  recentProjectsStore,
} from '@renderer/features/tabs/state/recent-projects-store'
import {
  postAuthCompletedToNewtabPage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge'
import {
  dispatchNewtabAttachFiles,
  dispatchNewtabAttachProject,
  dispatchNewtabReady,
  dispatchNewtabRemoveProject,
  dispatchWorktreeFailureAction,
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
import { useTabManagerLifecycle } from './use-tab-manager-lifecycle'
import { useDevToolsModePreference } from './use-devtools-mode-preference'
import {
  TabManager,
  radiusContentWebPreferences,
  type TabManagerSnapshot,
  type WebContentsHandle,
  type WebContentsObservedState,
} from '@renderer/features/tabs/lib/tab-manager'
import { WarmNewtabSurfaceKeeper } from '@renderer/features/tabs/runtime/warm-newtab-surface'
import {
  projectClosedTabs,
  projectCreatedTabs,
} from '@renderer/features/tabs/runtime/native-tab-mutation-delta'
import { presentAcceptedSidebarTabClose } from '@renderer/features/tabs/lib/sidebar-close-presentation'
import { installRadiusCoreSurfaceHostApiBridge } from '@renderer/features/radius-core-surfaces/host-api-bridge'
import { settingsPreferencesStore } from '@renderer/features/settings/state/settings-preferences-store'
import { newtabPresentationSeedWithRuntimePatch } from '@renderer/features/tabs/runtime/newtab-presentation-seed'
import {
  createActiveContentViewRegistry,
  type ActiveContentViewRegistry,
} from '@renderer/features/tabs/state/active-contentview-registry'
import {
  EMPTY_TAB_SLOTS,
  cloneTabSlotsState,
  closeTabsPreservingActiveSlotIdentity,
  detachTabsPreservingSplitSlots,
  expandTabIdsToContainingSplitSlots,
  flattenLeaves,
  focusedLeaf as getFocusedLeaf,
  findLeaf,
  findSlotContainingTab,
  findSlotContainingCell,
  orderTabSlotsByTabIds,
  removeTabFromSlots,
  setActiveTab as setActiveTabSlot,
  tabSlotViews,
  tabSlotsFromTabIds,
  tabSlotsStateEqual,
  tabToActivateAfterClosingTabSlot,
  visibleTabIds,
  type SplitDirection,
  type TabSlotsState,
} from '@renderer/features/tabs/lib/tab-slots'
import {
  TabWorkspaceModel,
  type WorkspaceAdjacentActivationOutcome,
  type WorkspaceLastTabDisposition,
  type WorkspaceSnapshot,
  type WorkspaceTabSlotActivationOutcome,
} from '@renderer/features/tabs/workspace/tab-workspace-model'
import { TabAutomationAdapter } from '@renderer/features/tabs/automation/tab-automation-adapter'
import type { AutomationProjectChatOpenRequest } from '@renderer/features/tabs/automation/tab-automation-adapter'
import {
  isWorkspaceModelParityEnabled,
  workspaceModelParityMismatches,
} from '@renderer/features/tabs/workspace/workspace-model-parity'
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
  deleteTabGroup as deleteTabGroupModel,
  isProjectFolderTabGroup,
  mergeNativeAndProductTabGroups,
  nativeMetadataForGroup,
  nativeTabGroupTitleProperties,
  nativeIdFromTabGroupId,
  parseTabGroupsSnapshot,
  projectNativeTabSessionSnapshot,
  pruneTabGroups,
  pruneTabGroupsAfterRemovingTabs,
  radiusGroupIdFromNativeGroupMetadata,
  resolveEmptyProjectFolderGroupGlobalInsertionIndex,
  restoreTabGroupsFromSnapshot,
  serializeTabGroupsSnapshot,
  tabMetadataWithChatRestore,
  type PersistedTabChatRestoreMetadata,
  type PersistedTabEntry,
  type PersistedTabGroupsSnapshot,
  tabToActivateAfterClosingTabGroup,
  tabToActivateAfterTabGroupCollapse,
  tabGroupIdFromNativeId,
  toggleTabGroupCollapsed as toggleTabGroupCollapsedModel,
  ungroupTab as ungroupTabModel,
  orderPinnedTabGroupsBySection,
  projectChatGroupId,
  orderTabIdsWithPinnedGroups,
  type ReorderTabGroupOptions,
  type TabGroupMembershipTarget,
  type TabGroup,
  type NativeTabGroupSnapshot,
} from '@renderer/features/tabs/groups/tab-groups'
import {
  buildAttachedWorkspaceNewtabUrl,
  workspaceLabelForTabDescriptor,
  workspaceTabDescriptorForProjectPath,
  worktreeStatusForTabDescriptor,
  type WorkspaceTabDescriptor,
} from '@renderer/features/tabs/lib/workspace-tab-descriptor'
import {
  normalizeProjectRootPath,
  projectIdForRootPath,
} from '@renderer/features/chat/lib/chat-project-domain'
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
  getPreferredFaviconPixelSize,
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
  resolveActiveGuestFocusMode,
  shouldFocusActiveGuest,
  type ActiveGuestFocusMode,
  type ActiveGuestFocusReason,
} from '@renderer/features/tabs/lib/active-guest-focus'
import {
  focusNativeContentView,
  focusTerminalContentView,
} from '@renderer/features/tabs/lib/terminal-contentview-focus'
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
  isSidebarDragDebugAlwaysEnabled,
  isSidebarDragDebugEnabled,
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import {
  createProjectGroupOrderTraceId,
  logProjectGroupOrderDebug,
  projectGroupOrderTraceIdFromCause,
  summarizeProjectGroupNativeSnapshot,
  summarizeProjectGroupOrder,
} from '@renderer/features/tabs/lib/project-group-order-debug-log'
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
const NATIVE_RENDERED_STATE_COALESCE_MS = 24
const COMPACT_NATIVE_MUTATION_PROJECTION_QUIET_MS = 4
const COMPACT_NATIVE_MUTATION_PROJECTION_MAX_WAIT_MS = 32
const TAB_SESSION_SAVE_DEBOUNCE_MS = 350
const IMPORTED_TABS_RESTORE_PROBE_MS = 10000
const IMPORTED_TABS_RESTORE_LOG_PREFIX = '[browser-shell:imported-tabs]'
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

function isRadiusNativeNewTabShortcutCause(
  cause: BrowserShellElectronWebContentsCurrentWindowOperationCause | null | undefined,
): boolean {
  return (
    cause?.source === 'radius' &&
    (cause.label === 'main.shortcut.tabs.new' ||
      cause.label === 'main.shortcut.tabs.new-burst')
  )
}

function isRadiusNativeNewTabCreateCause(
  cause: BrowserShellElectronWebContentsCurrentWindowOperationCause | null | undefined,
): boolean {
  return isRadiusNativeNewTabShortcutCause(cause) ||
    cause?.label === 'runtime.adopt-warm-newtab' ||
    cause?.label === 'tab-manager.adopt-warm-newtab'
}

function isNativeTabMaterializedCause(
  cause: BrowserShellElectronWebContentsCurrentWindowOperationCause | null | undefined,
): boolean {
  return cause?.source === 'native' && cause.label === 'tab.materialized'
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


function areTabGroupsEqual(left: readonly TabGroup[], right: readonly TabGroup[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

function buildSplitTabUrl(rawValue: string): string {
  const terminalPayload = parseTerminalPopoutPageUrl(rawValue)
  if (!terminalPayload || terminalPayload.transferTerminalTabs) return rawValue
  return buildRadiusCoreTerminalPopoutPageUrl({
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
  return buildRadiusCoreTerminalPopoutPageUrl({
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
 * authoritative native state on rebind. This is a required fork contract.
 */
function ensureTabEventClientBinding(
  handle: WebContentsHandle | null | undefined,
): void {
  if (!handle || handle.isDestroyed) return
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
    // Restore is the one projection allowed to materialize preserved-empty
    // project groups from the snapshot's sidecar records; steady-state folds
    // must not, or a stale sidecar would resurrect a deleted group.
    { includePreservedEmptyProjectGroups: true },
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

function resolveLiveNativeTabGroupId(
  group: TabGroup | string | null | undefined,
  anchor?: WebContentsHandle | null,
): number | null {
  const nativeGroupId = resolveNativeTabGroupId(group)
  const nativeGroups = getNativeTabGroups(anchor)
  if (
    nativeGroupId !== null &&
    nativeGroupId > 0 &&
    nativeGroups.some((nativeGroup) => Number(nativeGroup.groupId ?? nativeGroup.id) === nativeGroupId)
  ) {
    return nativeGroupId
  }
  const workspaceGroupId = typeof group === 'string' ? group : group?.id
  if (!workspaceGroupId) return null
  const matchingGroup = nativeGroups.find((nativeGroup) =>
    radiusGroupIdFromNativeGroupMetadata(nativeGroup.metadata) === workspaceGroupId)
  const resolved = Number(matchingGroup?.groupId ?? matchingGroup?.id)
  return Number.isInteger(resolved) && resolved > 0 ? resolved : null
}

function nativeTabGroupColorFor(group: TabGroup): string | undefined {
  return group.color && group.color !== 'grey' ? group.color : undefined
}

function nativePinnedGroupMetadataUpdateOperations(
  groups: readonly TabGroup[],
  excludedGroupIds: ReadonlySet<string> = new Set(),
): BrowserShellElectronWebContentsTabTransactionOperation[] {
  const canonicalGroups = orderPinnedTabGroupsBySection(groups)
  const liveNativeGroupIds = new Set(getNativeTabGroups().map((group) =>
    Number(group.groupId ?? group.id)
  ))
  return canonicalGroups.flatMap((group) => {
    if (
      group.pinned !== true ||
      group.tabIds.length === 0 ||
      excludedGroupIds.has(group.id)
    ) {
      return []
    }
    const nativeGroupId = resolveNativeTabGroupId(group)
    if (nativeGroupId === null || !liveNativeGroupIds.has(nativeGroupId)) return []
    return [{
      type: 'updateTabGroup' as const,
      groupId: nativeGroupId,
      properties: {
        metadata: nativeMetadataForGroup(group, canonicalGroups),
      },
    }]
  })
}

function nativeTabGroupModelWithoutEmptyOrder(group: TabGroup, tabIds: readonly number[]): TabGroup {
  const nextGroup = {
    ...group,
    tabIds: [...tabIds],
  }
  if (nextGroup.tabIds.length > 0) delete nextGroup.emptyGroupOrderIndex
  return nextGroup
}

function nativeGroupPlacementIndex(
  group: TabGroup,
  tabIds: readonly number[],
  groups: readonly TabGroup[],
): number | undefined {
  if (tabIds.length === 0) return undefined
  const snapshot = getWebContentsNamespace().getCurrentWindowSnapshot()
  const projectedGroup = nativeTabGroupModelWithoutEmptyOrder(group, tabIds)
  const projectedGroups = orderPinnedTabGroupsBySection(
    groups.some((candidate) => candidate.id === group.id)
      ? groups.map((candidate) => candidate.id === group.id ? projectedGroup : candidate)
      : [...groups, projectedGroup],
  )
  const pinnedTabIds = snapshot.states
    .filter((state) => state.pinned === true)
    .map((state) => state.id)
  const desiredOrder = orderTabIdsWithPinnedGroups(
    snapshot.ids,
    pinnedTabIds,
    projectedGroups,
  )
  const tabIdSet = new Set(tabIds)
  const desiredIndex = desiredOrder.findIndex((tabId) => tabIdSet.has(tabId))
  return desiredIndex >= 0 ? desiredIndex : undefined
}

function applyNativeTabTransaction(
  transaction: BrowserShellElectronWebContentsTabTransaction,
): BrowserShellElectronWebContentsTabTransactionResult {
  const result = getWebContentsNamespace().applyTabTransaction({
    source: 'radius',
    ...transaction,
  })
  nativeTransactionWorkspaceFold?.(result)
  return result
}

let sidebarTabTransactionSequence = 0

// Bound by the runtime hook so module-level transaction helpers fold their
// accepted replies into the workspace model (one instance per window shell).
let nativeTransactionWorkspaceFold:
  | ((result: BrowserShellElectronWebContentsTabTransactionResult) => void)
  | null = null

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
      source: 'radius',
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
    nativeTransactionWorkspaceFold?.(result)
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


function pinnedTabIdsFromNativeSnapshot(
  snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
): number[] {
  return snapshot.states
    .filter((state) => state.pinned === true)
    .map((state) => state.id)
}

function pinnedTabIdsFromWorkspaceSnapshot(snapshot: WorkspaceSnapshot): number[] {
  return snapshot.orderedTabIds.filter((tabId) => {
    const state = snapshot.statesById.get(tabId) as { pinned?: boolean } | undefined
    return state?.pinned === true
  })
}

function workspaceSnapshotHasPinnedTab(snapshot: WorkspaceSnapshot, tabId: number): boolean {
  const state = snapshot.statesById.get(tabId) as { pinned?: boolean } | undefined
  return state?.pinned === true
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
  groups: readonly TabGroup[] = [group],
): {
  nativeGroupId: number
  result: BrowserShellElectronWebContentsTabTransactionResult
} | null {
  if (tabIds.length === 0) return null
  const color = nativeTabGroupColorFor(group)
  const groupPlacementIndex = nativeGroupPlacementIndex(group, tabIds, groups)
  try {
    const result = applyNativeTabTransaction({
      label: 'runtime.create-native-tab-group-for-existing-group',
      operations: [{
        type: 'groupTabs',
        tabs: tabIds,
        options: {
          collapsed: group.collapsed,
          ...nativeTabGroupTitleProperties(
            nativeTabGroupModelWithoutEmptyOrder(group, tabIds),
            groups,
          ),
          ...(color ? { color } : {}),
          ...(groupPlacementIndex !== undefined
            ? { groupPlacement: { index: groupPlacementIndex } }
            : {}),
        },
        ref: 'group',
      }, ...nativePinnedGroupMetadataUpdateOperations(groups, new Set([group.id]))],
    })
    const nativeGroupId = result.groupIds.group ?? -1
    return nativeGroupId > 0 ? { nativeGroupId, result } : null
  } catch (error) {
    console.warn('[browser-shell] failed to create native tab group', error)
    return null
  }
}


function deleteNativeGroupById(nativeGroupId: number): boolean {
  try {
    getWebContentsNamespace().deleteTabGroup(nativeGroupId)
    return true
  } catch (error) {
    console.warn('[browser-shell] failed to delete native tab group', error)
    return false
  }
}

function deleteNativeTabGroupForGroup(group: TabGroup | string | null | undefined): boolean {
  const nativeGroupId = resolveLiveNativeTabGroupId(group)
  if (nativeGroupId === null || nativeGroupId <= 0) return false
  return deleteNativeGroupById(nativeGroupId)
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
      const groupsWithRestoredGroup = restoredGroups.map((candidate) =>
        candidate.id === group.id ? restoredGroup : candidate)
      applyNativeTabTransaction({
        label: 'runtime.restore-native-tab-group-models.metadata',
        operations: [{
          type: 'updateTabGroup',
          groupId: nativeGroupId,
          properties: {
            collapsed: group.collapsed,
            ...nativeTabGroupTitleProperties(restoredGroup, groupsWithRestoredGroup),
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


function oppositeSplitDirection(direction: SplitDirection): SplitDirection {
  switch (direction) {
    case 'left': return 'right'
    case 'right': return 'left'
    case 'up': return 'down'
    case 'down': return 'up'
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

const CANCEL_ACTIVE_ADDRESS_BAR_EVENT = 'browser-shell:cancel-active-address-bar'

function createLiveRestoreToken(wcId: number): string {
  const uuid = globalThis.crypto?.randomUUID?.()
  const nonce = uuid || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return `radius-live-restore:${wcId}:${nonce}`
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
  /** Actual Electron WebContents id when the renderer can resolve it. */
  rendererWebContentsId?: number | null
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

type RefreshTabPresentationOptions = {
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
        tab.rendererWebContentsId === other.rendererWebContentsId &&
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

export type SplitCellFocusOptions = {
  origin?: 'host-intent' | 'native-guest-focus'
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

const SITE_DETAILS_SETTINGS_URL = 'radius://settings/content/siteDetails?site='
const LOG_NEWTAB_COMMANDS = import.meta.env.DEV

/** The warm newtab keeper's handle view: a tab handle + internal-page lane. */
type WarmNewtabRuntimeHandle = WebContentsHandle & {
  internalPages?: {
    onMessage?: (channel: string, listener: (payload: unknown) => void) => (() => void) | undefined
    postMessage?: (channel: string, payload?: unknown) => void
  }
}

type ActiveTabOpenOutcome = 'adopted' | 'created'

type ActiveGuestFocusRequest = {
  intent: BrowserFocusIntent
  focusMode: ActiveGuestFocusMode
  reason: ActiveGuestFocusReason
  requestId: number
  targetCellId?: string | null
  targetTabId?: number | null
  targetUrl?: string | null
}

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
  handle: WebContentsHandle,
  active: boolean,
  groupId = -1,
  nativeState?: WebContentsObservedState,
): WebContentsObservedState {
  const activeHistoryIndex = tab.navigationHistory?.activeIndex
  const historyLength = tab.navigationHistory?.entries.length ?? 0
  const browserTabId = typeof nativeState?.browserTabId === 'number'
    ? nativeState.browserTabId
    : browserTabIdForHandle(handle)
  const typedHandle = handle as BrowserWebContentsHandle
  let browserWindowId = typeof nativeState?.browserWindowId === 'number'
    ? nativeState.browserWindowId
    : typeof typedHandle.browserWindowId === 'number'
      ? typedHandle.browserWindowId
      : null
  if (browserWindowId === null) {
    try {
      const identity = typedHandle.getBrowserIdentity?.()
      browserWindowId = typeof identity?.browserWindowId === 'number'
        ? identity.browserWindowId
        : null
    } catch {
      browserWindowId = null
    }
  }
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
    ...(browserTabId !== null ? { browserTabId } : {}),
    ...(browserWindowId !== null ? { browserWindowId } : {}),
    openerTabId: nativeState?.openerTabId ?? -1,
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
  const preferredPixelSize = getPreferredFaviconPixelSize()
  for (const [index, handle] of handles.entries()) {
    const tab = tabs[index]
    if (!tab || handle.isDestroyed) continue
    const favicons = tab.favicons?.filter((favicon) => favicon.length > 0) ?? []
    for (const favicon of favicons) {
      registerFaviconSourceForWebContents(favicon, handle)
    }
    void ensureSavedPageFaviconDataUri(
      tab.url,
      handle,
      preferredPixelSize,
      favicons,
    ).then((dataUri) => {
      if (dataUri) return
      for (const favicon of favicons) {
        void ensureFaviconDataUri(favicon, preferredPixelSize)
      }
    })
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

function isRadiusCoreChatInPlaceRouteTransition(
  currentRawUrl: string | undefined,
  targetRawUrl: string,
): boolean {
  const currentSurface = parseRadiusCoreSurfaceUrl(currentRawUrl)
  const targetSurface = parseRadiusCoreSurfaceUrl(targetRawUrl)
  return currentSurface?.surfaceName === 'chat' && targetSurface?.surfaceName === 'chat'
}

function isNewtabCommandSubscriptionSurface(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  return isNewtabUrl(rawUrl) || isChatPageUrl(rawUrl) || Boolean(parseRadiusCoreSurfaceUrl(rawUrl))
}

function isNewtabCommandBridgeWaitTimeout(error: unknown): boolean {
  return error instanceof Error && /internal-page message bridge wait timed out/.test(error.message)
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
    const metadata = metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(tab.metadata, url)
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

function consumeInitialTabSessionSnapshot(): PersistedTabGroupsSnapshot | null {
  if (typeof window === 'undefined') return null
  if (typeof window.browserShell?.consumeInitialTabSession !== 'function') return null
  return parsePersistedSnapshotValue(window.browserShell.consumeInitialTabSession())
}

async function savePersistedTabGroupsSnapshot(snapshot: PersistedTabGroupsSnapshot): Promise<boolean> {
  if (typeof window === 'undefined') return false
  if (typeof window.browserShell?.saveTabSession !== 'function') {
    throw new Error('[browser-shell] required native tab session persistence API is unavailable')
  }
  try {
    return await window.browserShell.saveTabSession(snapshot)
  } catch (error) {
    console.warn('[browser-shell] failed to persist native tab session snapshot', error)
    return false
  }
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
  const titleOverride = tabTitleOverrideFromMetadata(metadata)
  const displayMetadataTitle = displayMetadata?.displayTitle?.trim() || null
  const displayTitle = titleOverride ?? displayMetadataTitle
  const displayTitleSource: BrowserTabDisplayTitleSource | null = titleOverride
    ? 'user'
    : displayMetadata?.displayTitleSource ?? null
  const url = rawUrl
  const rawTitle = observedState?.title ?? readNativeString(allowNativeRead, () => webContents.title)
  const title = rawTitle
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
    rendererWebContentsId: webContents.id,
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
  const titleOverride = tabTitleOverrideFromMetadata(metadata)
  const displayMetadataTitle = displayMetadata?.displayTitle?.trim() || null
  const displayTitle = titleOverride ?? displayMetadataTitle
  const displayTitleSource: BrowserTabDisplayTitleSource | null = titleOverride
    ? 'user'
    : displayMetadata?.displayTitleSource ?? null
  const url = rawUrl
  const rawTitle = observedState.title ?? ''
  const title = rawTitle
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
    rendererWebContentsId: null,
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

function automationFailure(
  code: import('@sandbox-technologies/radius-cli/protocol').RadiusAutomationErrorCode,
  message: string,
): Error & { code: import('@sandbox-technologies/radius-cli/protocol').RadiusAutomationErrorCode } {
  return Object.assign(new Error(message), { code })
}

async function resolveAutomationWorkspaceDescriptor(
  projectPath: string,
): Promise<WorkspaceTabDescriptor> {
  const normalizedPath = normalizeProjectRootPath(projectPath)
  const recentWorkspaces = recentProjectsStore.getSnapshot()
  const recentMatch = recentWorkspaces.find((workspace) =>
    normalizeProjectRootPath(workspace.path) === normalizedPath
  )
  if (recentMatch) {
    return workspaceTabDescriptorForProjectPath(normalizedPath, {
      recentWorkspaces: [recentMatch],
    })
  }

  try {
    const response = await window.browserShell.worktrees.list()
    return workspaceTabDescriptorForProjectPath(normalizedPath, {
      worktrees: response.success ? response.worktrees : [],
    })
  } catch {
    return workspaceTabDescriptorForProjectPath(normalizedPath)
  }
}

function workspaceTabExtras(workspace: WorkspaceTabDescriptor): BrowserShellTabExtras {
  return {
    projectPath: workspace.rootPath,
    projectLabel: workspaceLabelForTabDescriptor(workspace),
    persistenceRootPath: workspace.rootPath,
    workspaceKind: workspace.kind,
    workspaceId: workspace.workspaceId ?? workspace.id,
    sourceProjectPath: workspace.sourceProjectPath,
    worktreeStatus: worktreeStatusForTabDescriptor(workspace),
  }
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

function useManagedWebContentsEvent(
  manager: TabManager,
  eventName: string,
  listener: (webContents: WebContentsHandle, event: Event) => void,
) {
  const listenerRef = React.useRef(listener)
  listenerRef.current = listener

  React.useEffect(() => {
    const handlers = new Map<WebContentsHandle, EventListener>()

    const subscribe = (webContents: WebContentsHandle) => {
      if (handlers.has(webContents)) return
      const handler: EventListener = (event) => listenerRef.current(webContents, event)
      handlers.set(webContents, handler)
      webContents.addEventListener(eventName, handler)
    }
    const unsubscribe = (webContents: WebContentsHandle) => {
      const handler = handlers.get(webContents)
      if (!handler) return
      handlers.delete(webContents)
      webContents.removeEventListener(eventName, handler)
    }

    for (const webContents of manager.list()) subscribe(webContents)
    const offTabAdded = manager.onTabAdded(subscribe)
    const offTabRemoved = manager.onTabRemoved(unsubscribe)

    return () => {
      offTabAdded()
      offTabRemoved()
      for (const webContents of [...handlers.keys()]) unsubscribe(webContents)
    }
  }, [eventName, manager])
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
  onAutomationProjectChatCreated?: (
    browserTabId: number,
    workspace: WorkspaceTabDescriptor,
  ) => void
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
    onAutomationProjectChatCreated,
    newtabPresentationSeed = null,
  } = options
  const currentNewtabPresentationSeedRef = React.useRef(newtabPresentationSeed)
  React.useLayoutEffect(() => {
    currentNewtabPresentationSeedRef.current = newtabPresentationSeed
  }, [newtabPresentationSeed])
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
  const isTabClosing = React.useCallback(
    (tabId: number): boolean => closingTabIdsRef.current.has(tabId),
    [],
  )
  const [terminalShortcutFocusTabId, setTerminalShortcutFocusTabId] = React.useState<number | null>(null)
  const terminalShortcutFocusTabIdRef = React.useRef<number | null>(null)
  terminalShortcutFocusTabIdRef.current = terminalShortcutFocusTabId
  const reportedTerminalShortcutFocusRef = React.useRef<boolean | null>(null)
  const blankNewtabFocusTabIdRef = React.useRef<number | null>(null)
  const handledNewTabFocusOperationIdsRef = React.useRef(new Set<string>())
  const openUrlInSplitRef = React.useRef<(
    (url: string, options?: { anchorTabId?: number | null }) => Promise<number | null>
  ) | null>(null)
  const openUrlInTabRef = React.useRef<((url: string) => Promise<number | null>) | null>(null)
  const didAttemptRestoreRef = React.useRef(false)
  const didNormalizeRestoredSplitBlockOrderRef = React.useRef(false)
  const hostedPrintPreviewIdsRef = React.useRef<Set<number>>(new Set())
  const workspaceModelRef = React.useRef<TabWorkspaceModel | null>(null)
  workspaceModelRef.current ??= new TabWorkspaceModel()
  const workspaceModel = workspaceModelRef.current
  const workspaceSnapshot = React.useSyncExternalStore(
    workspaceModel.subscribe,
    workspaceModel.getSnapshot,
    workspaceModel.getSnapshot,
  )
  const activeTabId = workspaceSnapshot.activeTabId
  const activeTabIdStateDebugRef = React.useRef<number | null>(null)
  activeTabIdStateDebugRef.current = activeTabId
  const activeTabIdRef = React.useRef<number | null>(null)
  activeTabIdRef.current = activeTabId
  const tabSlotsRef = React.useRef<TabSlotsState>(EMPTY_TAB_SLOTS)
  const tabSlots = workspaceSnapshot.splits
  tabSlotsRef.current = tabSlots
  const tabGroups = workspaceSnapshot.groups as TabGroup[]
  const tabGroupsRef = React.useRef<readonly TabGroup[]>(tabGroups)
  tabGroupsRef.current = tabGroups
  // Chromium owns active identity. Imperative command handlers may stage the
  // active id they are submitting before the accepted native commit is folded,
  // but this cursor never publishes or schedules React work.
  const stageActiveTabCursor = React.useCallback((
    value: number | null | ((previous: number | null) => number | null),
  ) => {
    activeTabIdRef.current = typeof value === 'function'
      ? value(activeTabIdRef.current)
      : value
  }, [])

  // Radius owns split geometry and product group metadata. All mutations of
  // those containers are folded into TabWorkspaceModel; the refs below are
  // command cursors synchronized to the model's latest accepted generation,
  // never an independent render authority.
  const foldWorkspaceSplits = React.useCallback((
    value: TabSlotsState | ((previous: TabSlotsState) => TabSlotsState),
  ) => {
    const previous = workspaceModel.getLatest().splits
    const candidate = typeof value === 'function'
      ? value(previous)
      : value
    const next = tabSlotsStateEqual(previous, candidate) ? previous : candidate
    tabSlotsRef.current = next
    if (next !== previous) {
      workspaceModel.foldWorkspaceChange(
        { splits: next },
        { source: 'radius', label: 'runtime.fold-workspace-splits' },
      )
    }
  }, [workspaceModel])
  const foldWorkspaceGroups = React.useCallback((
    value: TabGroup[] | ((previous: TabGroup[]) => TabGroup[]),
  ) => {
    const previous = workspaceModel.getLatest().groups as TabGroup[]
    const candidate = typeof value === 'function' ? value([...previous]) : value
    const next = areTabGroupsEqual(previous, candidate) ? previous : candidate
    tabGroupsRef.current = next
    if (next !== previous) {
      workspaceModel.foldWorkspaceChange(
        { groups: next },
        { source: 'radius', label: 'runtime.fold-workspace-groups' },
      )
    }
  }, [workspaceModel])
  const savedProjectGroupSyncSignaturesRef = React.useRef<Map<string, string>>(new Map())
  const pinnedTabIds = React.useMemo(
    () => pinnedTabIdsFromWorkspaceSnapshot(workspaceSnapshot),
    [workspaceSnapshot],
  )
  const pinnedTabIdSet = React.useMemo<ReadonlySet<number>>(
    () => new Set(pinnedTabIds),
    [pinnedTabIds],
  )
  const latestPinnedTabIds = React.useCallback(
    () => pinnedTabIdsFromWorkspaceSnapshot(workspaceModel.getLatest()),
    [workspaceModel],
  )
  const latestPinnedTabIdSet = React.useCallback(
    () => new Set(latestPinnedTabIds()) as ReadonlySet<number>,
    [latestPinnedTabIds],
  )
  const isLatestWorkspaceTabPinned = React.useCallback(
    (tabId: number) => workspaceSnapshotHasPinnedTab(workspaceModel.getLatest(), tabId),
    [workspaceModel],
  )
  const [editingTabGroupId, setEditingTabGroupId] = React.useState<string | null>(null)
  const [webContentsReady, setWebContentsReady] = React.useState(hasWebContentsNamespace)
  const [browser, setBrowser] = React.useState<BrowserState>(() => createInitialBrowserState(initialUrl))
  const browserDebugRef = React.useRef<BrowserState>(browser)
  const compactNativeMutationProjectionFrameRef = React.useRef<number | null>(null)
  const compactNativeMutationProjectionPendingRef = React.useRef(false)
  const compactNativeMutationProjectionLastAckAtRef = React.useRef(0)
  // A compact background burst may have accepted native/model truth that is
  // intentionally waiting for the next display frame. Do not let an unrelated
  // render replace that newer command cursor with the last painted state.
  if (!compactNativeMutationProjectionPendingRef.current) {
    browserDebugRef.current = browser
  }
  const tabDisplayMetadataRef = React.useRef<Record<number, BrowserTabDisplayMetadata>>({})
  const [tabDisplayMetadataVersion, setTabDisplayMetadataVersion] = React.useState(0)
  const previousManagerSnapshotRef = React.useRef<TabManagerSnapshot | null>(null)
  const backgroundManagerSnapshotSyncTimerRef = React.useRef<number | null>(null)
  const nativeLayoutChangeSyncTimerRef = React.useRef<number | null>(null)
  const activeTabNavigationHistoryRefreshTimerRef = React.useRef<number | null>(null)
  const lastKnownNavigationHistoryByTabIdRef = React.useRef<Map<number, BrowserShellPersistedNavigationHistory>>(
    new Map(),
  )
  const tabSessionSaveTimerRef = React.useRef<number | null>(null)
  const acceptedNativeTabRevisionRef = React.useRef(0)
  const acceptedNativeLayoutRevisionRef = React.useRef(0)
  const foldedNativeSnapshotRevisionRef = React.useRef(0)
  const hasFoldedNativeSnapshotRef = React.useRef(false)
  const foldCommittedNativeSnapshotRef = React.useRef<(
    snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot,
  ) => void>(() => {})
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
  // TabWorkspaceModel (specs/tab-workspace-model-spec.md §10).
  // Fed at every native-commit acceptance point (reconcile, fast-path accept,
  // close adopt, tear-out adopt, and both transaction funnels below); the
  // post-commit layout effect is its single coherent publish point.
  const foldAcceptedNativeTransactionIntoWorkspace = React.useCallback(
    (result: BrowserShellElectronWebContentsTabTransactionResult) => {
      workspaceModelRef.current?.foldNativeCommit({
        revision: result.snapshot.revision,
        layoutRevision: result.snapshot.layoutRevision,
        ids: result.snapshot.ids,
        statesById: new Map(result.snapshot.states.map((state) => [state.id, state])),
        // Order/group transactions do not change activation; paths that do
        // (closes, switches) fold an explicit active at their own acceptance
        // points. null = retain the previous active while it is live.
        activeTabId: null,
      })
    },
    [],
  )
  nativeTransactionWorkspaceFold = foldAcceptedNativeTransactionIntoWorkspace
  const flushCompactNativeMutationProjection = React.useCallback((reason: string) => {
    if (compactNativeMutationProjectionFrameRef.current !== null) {
      window.cancelAnimationFrame(compactNativeMutationProjectionFrameRef.current)
      compactNativeMutationProjectionFrameRef.current = null
    }
    const hadPendingProjection = compactNativeMutationProjectionPendingRef.current
    compactNativeMutationProjectionPendingRef.current = false
    if (!hadPendingProjection && !workspaceModel.isCoherentPublishDeferred()) return
    const projectedBrowserState = browserDebugRef.current
    const startedAtMs = window.performance.now()
    unstable_batchedUpdates(() => {
      workspaceModel.publishCoherent()
      setBrowser(projectedBrowserState)
    })
    recordBenchmarkDuration('nativeTabMutationAck.create.visualProjectionPublished', startedAtMs, {
      reason,
      tabCount: projectedBrowserState.tabs.length,
    })
  }, [workspaceModel])
  const scheduleCompactNativeMutationProjection = React.useCallback(() => {
    compactNativeMutationProjectionPendingRef.current = true
    compactNativeMutationProjectionLastAckAtRef.current = window.performance.now()
    if (compactNativeMutationProjectionFrameRef.current !== null) return
    const scheduledAtMs = window.performance.now()
    const publishOnFrame = () => {
      compactNativeMutationProjectionFrameRef.current = null
      const now = window.performance.now()
      const quietForMs = now - compactNativeMutationProjectionLastAckAtRef.current
      const waitingForMs = now - scheduledAtMs
      // A background ACK arriving immediately before vsync is evidence that a
      // shortcut burst is still draining. Publishing that partial cardinality
      // and then publishing again on the following 120 Hz frame creates two
      // root commits without making the active tab feel more immediate. The
      // active-created projection has already painted synchronously; give the
      // background tail one frame of quiet so it converges in one paint.
      if (
        quietForMs < COMPACT_NATIVE_MUTATION_PROJECTION_QUIET_MS &&
        waitingForMs < COMPACT_NATIVE_MUTATION_PROJECTION_MAX_WAIT_MS
      ) {
        recordBenchmarkDuration(
          'nativeTabMutationAck.create.visualProjectionFrameDeferredForBurst',
          now,
          { quietForMs, waitingForMs, tabCount: browserDebugRef.current.tabs.length },
        )
        compactNativeMutationProjectionFrameRef.current = window.requestAnimationFrame(publishOnFrame)
        return
      }
      recordBenchmarkDuration('nativeTabMutationAck.create.visualProjectionFrameDelay', scheduledAtMs, {
        tabCount: browserDebugRef.current.tabs.length,
      })
      flushCompactNativeMutationProjection('animation-frame')
    }
    compactNativeMutationProjectionFrameRef.current = window.requestAnimationFrame(publishOnFrame)
  }, [flushCompactNativeMutationProjection])
  React.useEffect(() => () => {
    if (compactNativeMutationProjectionFrameRef.current !== null) {
      window.cancelAnimationFrame(compactNativeMutationProjectionFrameRef.current)
      compactNativeMutationProjectionFrameRef.current = null
    }
    compactNativeMutationProjectionPendingRef.current = false
    compactNativeMutationProjectionLastAckAtRef.current = 0
  }, [])
  // No secondary React containers write back into the model. The model
  // schedules one microtask-coalesced publication for its own folds;
  // this layout effect is only an eager before-paint flush and parity probe.
  React.useLayoutEffect(() => {
    if (!workspaceModel.isCoherentPublishDeferred()) {
      workspaceModel.publishCoherent()
    }
    if (isWorkspaceModelParityEnabled()) {
      const snapshot = workspaceModel.getSnapshot()
      const renderedIds = browser.tabs.map((tab) => tab.tabId)
      const mismatches = workspaceModelParityMismatches(snapshot, {
        orderedTabIds: renderedIds,
        activeTabId,
        groups: tabGroups,
        splits: tabSlots,
      })
      if (mismatches.length > 0) {
        // Stringified so the payload survives Electron's console forwarding
        // (object arguments log as [object Object] in the main-process log).
        console.warn(`[workspace-model-parity] ${JSON.stringify({
          mismatches,
          workspaceRevision: snapshot.workspaceRevision,
          nativeRevision: snapshot.nativeRevision,
          modelIds: snapshot.orderedTabIds,
          modelDisplayIds: snapshot.displayTabIds,
          renderedIds,
          modelActive: snapshot.activeTabId,
          renderedActive: activeTabId,
        })}`)
      }
    }
  }, [activeTabId, browser, tabGroups, tabSlots, workspaceModel])
  /**
   * Fold a Radius-authored transaction's complete committed snapshot before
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
  const pendingActiveGuestFocusRequestRef = React.useRef<ActiveGuestFocusRequest | null>(null)
  const activeGuestFocusAttemptRequestIdRef = React.useRef<number | null>(null)
  // A cold grouped-chat create presents/focuses the provisional active
  // surface before its first observed URL notification. That notification is
  // confirmation of the same create operation, not a second navigation focus
  // intent. Consume the tab identity once instead of replaying the handoff.
  const createdChatFocusAwaitingObservedUrlRef = React.useRef(new Set<number>())
  const blankTabAddressBarFocusRequestIdRef = React.useRef(0)
  const observedActiveTabUrlByIdRef = React.useRef(new Map<number, string>())

  const clearScheduledActiveGuestFocus = React.useCallback(() => {
    activeGuestFocusRequestIdRef.current += 1
    pendingActiveGuestFocusRequestRef.current = null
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
    async (request: ActiveGuestFocusRequest): Promise<boolean> => {
      if (
        request.requestId !== activeGuestFocusRequestIdRef.current ||
        pendingActiveGuestFocusRequestRef.current !== request
      ) return true

      const targetIsCurrent = (): boolean => {
        if (
          !isCurrentBrowserFocusIntent(request.intent) ||
          request.requestId !== activeGuestFocusRequestIdRef.current ||
          pendingActiveGuestFocusRequestRef.current !== request
        ) return false

        const activeTabIdNow = activeTabIdRef.current
        if (
          typeof request.targetTabId === 'number' &&
          activeTabIdNow !== request.targetTabId
        ) return false

        if (
          typeof request.targetCellId === 'string' &&
          tabSlotsRef.current.focusedCellId !== request.targetCellId
        ) return false

        if (typeof request.targetCellId === 'string' && typeof request.targetTabId === 'number') {
          const targetSlot = findSlotContainingCell(tabSlotsRef.current, request.targetCellId)
          const targetLeaf = targetSlot ? findLeaf(targetSlot.root, request.targetCellId) : null
          if (targetLeaf?.tabId !== request.targetTabId) return false
        }

        return true
      }

      if (!targetIsCurrent()) {
        pendingActiveGuestFocusRequestRef.current = null
        recordBenchmarkEvent('activeGuestFocus.cancelled', {
          activeTabId: activeTabIdRef.current,
          focusedCellId: tabSlotsRef.current.focusedCellId,
          focusMode: request.focusMode,
          reason: request.reason,
          targetCellId: request.targetCellId ?? null,
          targetTabId: request.targetTabId ?? null,
          targetUrl: request.targetUrl ?? null,
        })
        return true
      }

      const activeContentView = typeof request.targetCellId === 'string'
        ? activeContentViewRegistry.getCell(request.targetCellId)
        : activeContentViewRegistry.getActive()
      if (!activeContentView) return false

      const boundWebContentsId = activeContentView.getBoundWebContentsId?.()
      if (
        typeof request.targetTabId === 'number' &&
        boundWebContentsId !== undefined &&
        boundWebContentsId !== request.targetTabId
      ) return false

      if (activeGuestFocusAttemptRequestIdRef.current === request.requestId) return false
      activeGuestFocusAttemptRequestIdRef.current = request.requestId
      const focusStartedAtMs = window.performance.now()
      try {
        if (!targetIsCurrent()) {
          if (pendingActiveGuestFocusRequestRef.current === request) {
            pendingActiveGuestFocusRequestRef.current = null
          }
          return true
        }
        const currentContentView = typeof request.targetCellId === 'string'
          ? activeContentViewRegistry.getCell(request.targetCellId)
          : activeContentViewRegistry.getActive()
        if (currentContentView !== activeContentView) return false
        const readyBoundWebContentsId = activeContentView.getBoundWebContentsId?.()
        if (
          typeof request.targetTabId === 'number' &&
          readyBoundWebContentsId !== undefined &&
          readyBoundWebContentsId !== request.targetTabId
        ) return false

        // Registry binding plus the native WebContents-id match is the
        // readiness boundary for input ownership. Do not await the element's
        // structural whenReady(): a reused contentview can already be bound
        // and guest-ready while that creation-time promise remains pending.
        // Terminal focus uses the same synchronous ownership handoff.
        const focusedGuest = focusTerminalContentView(
          asTerminalFocusTarget(activeContentView),
          request.targetUrl,
          { expectedWebContentsId: request.targetTabId ?? activeTabIdRef.current },
        ) || focusNativeContentView(activeContentView)
        if (!focusedGuest) return false
        let postedComposerFocus = false
        if (request.focusMode === 'chat-composer') {
          const targetHandle = typeof request.targetTabId === 'number'
            ? managerRef.current?.list().find((handle) => handle.id === request.targetTabId) ?? null
            : null
          if (targetHandle && !targetHandle.isDestroyed) {
            publishBrowserFocusIntent(targetHandle, request.intent)
            postedComposerFocus = true
          }
        }
        if (pendingActiveGuestFocusRequestRef.current === request) {
          pendingActiveGuestFocusRequestRef.current = null
        }
        recordBenchmarkDuration('activeGuestFocus.readyHandoff', focusStartedAtMs, {
          focusMode: request.focusMode,
          focusedGuest,
          postedComposerFocus,
          reason: request.reason,
          targetCellId: request.targetCellId ?? null,
          targetTabId: request.targetTabId ?? null,
        })
        recordBenchmarkEvent('activeGuestFocus.attempt', {
          activeTabId: activeTabIdRef.current,
          focusMode: request.focusMode,
          focusedGuest,
          hasContentView: true,
          postedComposerFocus,
          reason: request.reason,
          targetCellId: request.targetCellId ?? null,
          targetTabId: request.targetTabId ?? null,
          targetUrl: request.targetUrl ?? null,
        })
        return true
      } finally {
        if (activeGuestFocusAttemptRequestIdRef.current === request.requestId) {
          activeGuestFocusAttemptRequestIdRef.current = null
        }
      }
    },
    [activeContentViewRegistry],
  )

  const scheduleActiveContentViewFocus = React.useCallback(
    (request: {
      intent?: BrowserFocusIntent
      focusMode?: ActiveGuestFocusMode
      reason: ActiveGuestFocusReason
      targetCellId?: string | null
      targetTabId?: number | null
      targetUrl?: string | null
    }) => {
      if (request.intent && !isCurrentBrowserFocusIntent(request.intent)) return
      const activeTabIdNow = activeTabIdRef.current
      const focusMode = resolveActiveGuestFocusMode(request.focusMode, request.targetUrl)
      const currentFocus = getBrowserFocusIntent()
      const isObservedNavigation = request.reason === 'observed-active-tab-navigation'
      if (isObservedNavigation && currentFocus) {
        const pendingFocus = pendingActiveGuestFocusRequestRef.current
        if (
          currentFocus.targetTabId !== (request.targetTabId ?? activeTabIdNow) ||
          (currentFocus.target !== 'page' && currentFocus.target !== 'chat-composer') ||
          (pendingFocus && isCurrentBrowserFocusIntent(pendingFocus.intent))
        ) return
      }
      const targetCellId = request.targetCellId === undefined
        ? tabSlotsRef.current.focusedCellId
        : request.targetCellId
      activeGuestFocusRequestIdRef.current += 1
      const requestId = activeGuestFocusRequestIdRef.current
      pendingActiveGuestFocusRequestRef.current = null

      if (!shouldFocusActiveGuest({
        activeTabId: activeTabIdNow,
        focusMode,
        targetTabId: request.targetTabId,
        targetUrl: request.targetUrl,
      })) {
        recordBenchmarkEvent('activeGuestFocus.skipped', {
          activeTabId: activeTabIdNow,
          focusMode,
          reason: request.reason,
          targetCellId,
          targetTabId: request.targetTabId ?? null,
          targetUrl: request.targetUrl ?? null,
        })
        return
      }

      const focusRequest: ActiveGuestFocusRequest = {
        intent: request.intent ?? (isObservedNavigation ? currentFocus : null) ?? requestBrowserFocus(
          request.targetTabId ?? activeTabIdNow,
          focusMode === 'chat-composer' ? 'chat-composer' : 'page',
        ),
        focusMode,
        reason: request.reason,
        requestId,
        targetCellId,
        targetTabId: request.targetTabId,
        targetUrl: request.targetUrl,
      }
      pendingActiveGuestFocusRequestRef.current = focusRequest
      void tryFocusActiveContentView(focusRequest)
    },
    [tryFocusActiveContentView],
  )

  React.useEffect(() => activeContentViewRegistry.subscribeActiveChange((element) => {
    if (!element) return
    const request = pendingActiveGuestFocusRequestRef.current
    if (request) void tryFocusActiveContentView(request)
  }), [activeContentViewRegistry, tryFocusActiveContentView])

  React.useEffect(() => subscribeBrowserFocusIntent((intent, previous) => {
    if (intent.target !== 'address-bar') clearAddressBarFocusIntent()
    const handles = managerRef.current?.list() ?? []
    const targetIds = new Set([previous?.targetTabId, intent.targetTabId])
    for (const handle of handles) {
      if (targetIds.has(handle.id) && !handle.isDestroyed) publishBrowserFocusIntent(handle, intent)
    }
    const pending = pendingActiveGuestFocusRequestRef.current
    if (pending && !isCurrentBrowserFocusIntent(pending.intent)) clearScheduledActiveGuestFocus()
  }), [clearScheduledActiveGuestFocus])

  React.useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const contentView = event.target instanceof Element ? event.target.closest('contentview') : null
      const activeContentView = activeContentViewRegistry.getActive()
      const targetTabId = activeTabIdRef.current
      const isActiveGuest = contentView !== null && contentView === activeContentView &&
        targetTabId !== null && activeContentView?.getBoundWebContentsId?.() === targetTabId
      requestBrowserFocus(targetTabId, isActiveGuest ? 'page' : 'browser-chrome')
    }
    const onFocusIn = (event: FocusEvent) => {
      if (
        event.target === document.body ||
        event.target === document.documentElement ||
        event.target === activeContentViewRegistry.getActive()
      ) return
      const current = getBrowserFocusIntent()
      const contentView = event.target instanceof Element
        ? event.target.closest('contentview') as ContentViewElement | null
        : null
      if (contentView && (
        contentView.getBoundWebContentsId?.() === activeTabIdRef.current ||
        (current?.targetTabId === null && (current.target === 'page' || current.target === 'chat-composer'))
      )) return
      if (!current || current.target === 'page' || current.target === 'chat-composer') {
        requestBrowserFocus(activeTabIdRef.current, 'browser-chrome')
      }
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('focusin', onFocusIn, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('focusin', onFocusIn, true)
    }
  }, [activeContentViewRegistry])

  const focusActiveTabSurface = React.useCallback((focusMode: ActiveGuestFocusMode = 'page') => {
    const targetTabId = activeTabIdRef.current
    if (targetTabId === null) return
    const targetHandle = managerRef.current?.list().find((handle) => handle.id === targetTabId) ?? null
    if (!targetHandle || targetHandle.isDestroyed) return
    scheduleActiveContentViewFocus({
      focusMode,
      reason: 'explicit-active-tab-focus',
      targetTabId,
      targetUrl: targetHandle.url,
    })
  }, [scheduleActiveContentViewFocus])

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

  const scheduleAcceptedNewTabAddressBarFocus = React.useCallback((
    targetTabId: number,
    operationId: string | null | undefined,
    traceId: string,
  ): boolean => {
    if (
      !Number.isInteger(targetTabId) ||
      targetTabId <= 0 ||
      !acceptNewTabFocusOperation(
        handledNewTabFocusOperationIdsRef.current,
        operationId,
      )
    ) {
      return false
    }
    blankNewtabFocusTabIdRef.current = targetTabId
    scheduleBlankTabAddressBarFocus(targetTabId, { traceId })
    return true
  }, [scheduleBlankTabAddressBarFocus])

  React.useEffect(() => {
    return window.browserShell?.onNewTabAddressBarFocusRequested?.((payload) => {
      scheduleAcceptedNewTabAddressBarFocus(
        Number(payload?.targetTabId),
        payload?.operationId,
        'main-native-tab-create',
      )
    })
  }, [scheduleAcceptedNewTabAddressBarFocus])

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
    managerRef.current = new TabManager({
      defaultUrl: initialLoadUrl,
      ...managerConfig,
      onNativeTransactionAccepted: foldAcceptedNativeTransactionIntoWorkspace,
    })
    managerConfigRef.current = managerConfig
  }

  const manager = managerRef.current
  useTabManagerLifecycle(manager)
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

  const materializeTab = React.useCallback(async (tabId: number): Promise<WebContentsHandle | null> => {
    try {
      const result = getWebContentsNamespace().materializeTab(tabId)
      if (!result.success || !result.handle || result.handle.isDestroyed) return null
      return result.handle
    } catch (error) {
      console.warn('[browser-shell] failed to materialize background agent tab', { tabId, error })
      return null
    }
  }, [])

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
    // it runs on the hottest tab paths (switchTab, refreshTabPresentation, closes). Bail
    // before any of that work when flicker debug logging is off —
    // `logTabFlickerDebug` would drop the payload anyway.
    if (!isTabFlickerDebugEnabled()) return
    const handles = manager.list()
    const browserSnapshot = browserDebugRef.current

    logTabFlickerDebug(event, {
      ...detail,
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
      tabSlots: summarizeTabSlotsForFlickerDebug(tabSlotsRef.current),
    })
  }, [manager])

  const clearAutoLastTabReplacement = React.useCallback((reason: string, tabId?: number | null) => {
    workspaceModel.clearAutoLastTabReplacement(tabId)
    logTabSelectionDebug('auto-last-tab-replacement.clear', {
      reason,
      tabId: tabId ?? null,
    })
  }, [logTabSelectionDebug, workspaceModel])

  const refreshTabPresentation = React.useCallback(
    (
      overrides: Partial<Pick<BrowserTab, 'loading' | 'canGoBack' | 'canGoForward'>> = {},
      activeTabIdOverride?: number | null,
      syncOptions: RefreshTabPresentationOptions = {},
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
      const workspace = workspaceModel.getLatest()
      const displayIds = workspace.displayTabIds
      const currentActiveId = workspace.activeTabId
      const handles = manager.list()
      const handleById = new Map(handles.map((handle) => [handle.id, handle]))
      if (activeTabIdOverride !== undefined && activeTabIdOverride !== currentActiveId) {
        recordBenchmarkEvent('refreshTabPresentation.activeOverrideIgnored', {
          activeTabIdOverride,
          modelActiveTabId: currentActiveId,
          reason: syncOptions.reason ?? 'unspecified',
        })
      }
      logTabSelectionDebug('refreshTabPresentation.read-model', {
        activeTabIdOverride: activeTabIdOverride ?? null,
        currentActiveId,
        displayIds,
        reason: syncOptions.reason ?? 'unspecified',
      })

      const orderedTabs = benchmarkTime(
        'refreshTabPresentation.deriveOrderedTabs',
        () => displayIds
          .map((tabId) => {
            const handle = handleById.get(tabId)
            const nativeState = workspace.statesById.get(tabId) as WebContentsObservedState | undefined
            if (handle) {
              return tabFromWebContents(
                handle,
                currentActiveId,
                observedStateWithNativeSnapshotSeed(manager.observedState(handle), nativeState),
                nativeState?.pinned ?? false,
                tabDisplayMetadataRef.current[tabId],
                { allowNativeFallback: false },
              )
            }
            if (nativeState) {
              return tabFromNativeSnapshotState(
                { ...nativeState, id: tabId },
                currentActiveId,
                nativeState.pinned ?? false,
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

      const previousBrowserState = browserDebugRef.current
      const projectedBrowserState = benchmarkTime(
        'refreshTabPresentation.setBrowser.reducer',
        () => {
          const activeTab = orderedTabs.find((tab) => tab.active) ?? null
          const next = {
            ...previousBrowserState,
            ready: orderedTabs.length > 0,
            loading: Boolean(activeTab ? (overrides.loading ?? activeTab.loading) : false),
            loadProgress: activeTab?.loadProgress ?? 1,
            canGoBack: Boolean(activeTab ? (overrides.canGoBack ?? activeTab.canGoBack) : false),
            canGoForward: Boolean(activeTab ? (overrides.canGoForward ?? activeTab.canGoForward) : false),
            devToolsOpened: Boolean(activeTab?.devToolsOpened),
            tabs: orderedTabs,
            currentUrl: activeTab?.url || previousBrowserState.currentUrl,
            title: activeTab?.title || previousBrowserState.title,
          }
          return browserStatesEqual(previousBrowserState, next) ? previousBrowserState : next
        },
        { activeTabId: currentActiveId, tabCount: orderedTabs.length },
      )
      if (projectedBrowserState !== previousBrowserState) {
        browserDebugRef.current = projectedBrowserState
        setBrowser(projectedBrowserState)
      }

      benchmarkTime(
        'refreshTabPresentation.pruneCaches',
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
        'refreshTabPresentation.total',
        syncStartedAtMs,
        {
          activeTabId: currentActiveId,
          handleCount: handles.length,
          nativeSnapshotStateCount: workspace.statesById.size,
          rawTabCount: handles.length,
          reason: syncOptions.reason ?? 'unspecified',
          tabCount: orderedTabs.length,
        },
      )
    },
    [logTabSelectionDebug, manager, workspaceModel],
  )
  const refreshTabPresentationRef = React.useRef(refreshTabPresentation)
  refreshTabPresentationRef.current = refreshTabPresentation

  const scheduleDeferredTabPresentationRefresh = React.useCallback((delayMs: number, syncOptions: RefreshTabPresentationOptions) => {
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
        recordBenchmarkEvent('refreshTabPresentation.deferredNativeSnapshotSuperseded', {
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
      refreshTabPresentationRef.current({}, undefined, syncOptions)
    }, delayMs)
  }, [])

  const warmNewtabKeeperRef = React.useRef<WarmNewtabSurfaceKeeper<WarmNewtabRuntimeHandle> | null>(null)

  const adoptNativeTabMutationAck = React.useCallback((
    ack: BrowserShellElectronWebContentsTabMutationAck,
  ): boolean => {
    const isKnownNewtabCreate = isRadiusNativeNewTabCreateCause(ack.cause)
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
    const metadata = metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(undefined, targetUrl)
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
    manager.foldNativeSnapshotOrder(orderedTabIds, activeHandles ?? [])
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
    // The workspace model owns sidebar membership/order. Compact create ACKs
    // arrive before the deferred canonical snapshot, so fold the accepted
    // native order here instead of leaving the sidebar one mutation behind.
    // The canonical snapshot will shortly advance the native revision tuple;
    // until then this same-revision fold is the committed delta projection.
    const latestWorkspace = workspaceModel.getLatest()
    workspaceModel.foldNativeCommit({
      revision: Math.max(nativeSnapshotRevisionRef.current, latestWorkspace.nativeRevision),
      layoutRevision: Math.max(
        acceptedNativeLayoutRevisionRef.current,
        latestWorkspace.nativeLayoutRevision,
      ),
      ids: orderedTabIds,
      statesById: nextNativeStates,
      activeTabId,
      cause: ack.cause,
    }, {
      splits: nextLayout,
    }, {
      publication: 'manual',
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
    const stageCreatedTabsProjection = () => {
      stageActiveTabCursor(activeTabId)
      foldWorkspaceSplits(nextLayout)
      const projectedBrowserState = browserStateWithProjectedTabs(
        browserDebugRef.current,
        projectCreatedTabs(browserDebugRef.current.tabs, createdTabs, activeTabId),
        activeTabId,
      )
      browserDebugRef.current = projectedBrowserState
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
      flushCompactNativeMutationProjection('warm-owned')
      commitMode = 'warm-owned'
    } else if (activeCreated) {
      // Native selection/presentation is already committed. Pulling the
      // entire React root through flushSync inside the associated Mojo ACK
      // turns a ~1 ms delta fold into a 400-500 ms IPC delivery at 30+ tabs.
      // Enqueue the accepted projection once and let React commit it after the
      // ACK unwinds.
      const enqueueStartedAtMs = window.performance.now()
      stageCreatedTabsProjection()
      flushCompactNativeMutationProjection('active-created')
      recordBenchmarkDuration('nativeTabMutationAck.create.activeCommitEnqueued', enqueueStartedAtMs, {
        createdCount: createdTabs.length,
      })
      commitMode = 'active-enqueued'
    } else {
      // An accepted native mutation is user-blocking state, even when every
      // created tab is backgrounded. A timer + transition lets unrelated
      // renderer work starve strip cardinality for hundreds of milliseconds.
      // Accept every delta immediately in the native/model command cursors,
      // but publish only the newest projection on the next display frame.
      // Rendering more than one intermediate background cardinality per frame
      // cannot make the UI more immediate; it only creates repeated root and
      // passive-effect commits inside the same user-visible frame.
      const enqueueStartedAtMs = window.performance.now()
      stageCreatedTabsProjection()
      scheduleCompactNativeMutationProjection()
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
      scheduleAcceptedNewTabAddressBarFocus(
        activeTabId,
        ack.cause.operationId,
        'native-tab-create-ack',
      )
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
  }, [enabled, webContentsReady, manager, initialUrl, newtabPresentationSeed, clearAutoLastTabReplacement, workspaceModel, activeContentViewRegistry, stageActiveTabCursor, foldWorkspaceSplits, scheduleAcceptedNewTabAddressBarFocus, flushCompactNativeMutationProjection, scheduleCompactNativeMutationProjection])

  React.useEffect(() => {
    return getWebContentsNamespace().onCurrentWindowTabMutationAck((ack) => {
      adoptNativeTabMutationAck(ack)
    })
  }, [adoptNativeTabMutationAck])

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
      foldWorkspaceSplits(snapshot.layout)
    }, delayMs)
  }, [foldWorkspaceSplits])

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
        foldWorkspaceSplits((prev) => removeTabFromSlots(prev, previewHandle.id).state)
        if (ownerHandle && !ownerHandle.isDestroyed) {
          stageActiveTabCursor(ownerHandle.id)
          refreshTabPresentation({}, ownerHandle.id)
        } else {
          refreshTabPresentation()
        }
        return true
      } catch (error) {
        cleanupHostedPreviewListeners?.()
        hostedPrintPreviewIdsRef.current.delete(previewHandle.id)
        console.error('[browser-shell] print preview surface failed', error)
        return false
      }
    },
    [manager, foldWorkspaceSplits, stageActiveTabCursor, refreshTabPresentation],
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
    refreshTabPresentationRef.current({}, undefined, { reason: 'tab-display-metadata-version' })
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
    refreshTabPresentationRef.current({}, undefined, { reason: 'tab-title-override' })
    return true
  }, [getWebContentsById, manager])

  const setTabAutoDiscardable = React.useCallback((
    tabId: number,
    autoDiscardable: boolean,
  ): boolean => {
    const webContents = getWebContentsById(tabId)
    if (!webContents || webContents.isDestroyed) return false

    const handle = webContents as BrowserWebContentsHandle
    const observed = manager.observedState(webContents)
    if ((observed?.autoDiscardable ?? handle.autoDiscardable ?? true) === autoDiscardable) {
      return true
    }
    if (typeof handle.setAutoDiscardable !== 'function') {
      console.warn('[browser-shell] cannot update tab discard protection; native API is unavailable', { tabId })
      return false
    }

    try {
      if (handle.setAutoDiscardable(autoDiscardable) === false) return false
    } catch (error) {
      console.warn('[browser-shell] failed to update native tab discard protection', { error, tabId })
      return false
    }

    manager.updateObservedState(webContents, { autoDiscardable })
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
      manager.foldNativeSnapshotOrder(result.snapshot.ids, [wc])
      const committedOrder = manager.list().map((handle) => handle.id)
      foldWorkspaceSplits((prev) => orderTabSlotsByTabIds(prev, committedOrder))
      foldWorkspaceGroups((prev) => pruneTabGroups(prev, committedOrder))
      refreshTabPresentation({}, undefined, { nativeSnapshot: result.snapshot })
    },
    [manager, noteAcceptedNativeTabTransaction, foldWorkspaceSplits, foldWorkspaceGroups, refreshTabPresentation],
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
      manager.foldNativeSnapshotOrder(result.snapshot.ids, movingHandles)
      const committedOrder = manager.list().map((handle) => handle.id)

      foldWorkspaceSplits((prev) => orderTabSlotsByTabIds(prev, committedOrder))
      foldWorkspaceGroups((prev) => pruneTabGroups(prev, committedOrder))
      refreshTabPresentation({}, undefined, { nativeSnapshot: result.snapshot })
    },
    [manager, noteAcceptedNativeTabTransaction, foldWorkspaceSplits, foldWorkspaceGroups, refreshTabPresentation],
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

  // Stage-B write-through (spec §10): the workspace model owns group
  // placement — empty-slot moves, lazy materialization, and the block move
  // with the canonical pinned-band metadata refresh. The delegate keeps the
  // split-layout tail and refreshTabPresentation.
  const reorderTabGroup = React.useCallback(
    (groupId: string, newIndex: number, options: ReorderTabGroupOptions = {}) => {
      const model = workspaceModelRef.current
      if (!model) return
      logSidebarDragDebugAlways('runtime:reorder-tab-group:start', {
        groupId,
        newIndex,
        tabGroups: summarizeRuntimeTabGroupsDetailed(tabGroupsRef.current),
      })
      const committed = model.reorderGroup(groupId, newIndex, options)
      if (!committed) return
      if (committed.kind === 'empty') {
        tabGroupsRef.current = committed.groups as TabGroup[]
        foldWorkspaceGroups(committed.groups as TabGroup[])
        refreshTabPresentation()
        return
      }
      const nextSlotsState = orderTabSlotsByTabIds(
        tabSlotsRef.current,
        [...committed.committedOrderedTabIds],
      )
      tabSlotsRef.current = nextSlotsState
      foldWorkspaceSplits(nextSlotsState)
      tabGroupsRef.current = committed.groups as TabGroup[]
      foldWorkspaceGroups(committed.groups as TabGroup[])
      refreshTabPresentation(
        {},
        undefined,
        committed.committedSnapshot ? { nativeSnapshot: committed.committedSnapshot } : {},
      )
    },
    [foldWorkspaceGroups, foldWorkspaceSplits, refreshTabPresentation],
  )

  // Stage-B write-through (spec §10): the workspace model owns the drag
  // commit's native phase (commit-base read, drop resolution, JOIN with lazy
  // materialization, conditional ungroup + block move, read-your-writes
  // member capture); the delegate keeps the event-quarantine gate and the
  // flushSync presentation commit.
  const moveTabToSidebarSlot = React.useCallback(
    async (
      tabIds: readonly number[],
      newIndex: number,
      targetGroup: TabGroupMembershipTarget,
      options: MoveTabToSidebarSlotOptions = {},
    ) => {
      const model = workspaceModelRef.current
      if (!model) return null
      const uniqueTabIds = Array.from(new Set(tabIds))
      const primaryTabId = uniqueTabIds[0]
      if (primaryTabId === undefined) return null
      const operationId = options.operationId ?? nextSidebarTabTransactionOperationId(primaryTabId)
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
      logSidebarDragDebug('runtime:move-tab-to-sidebar-slot', {
        anchorTabId: options.anchorTabId ?? null,
        newIndex,
        targetGroup,
        uniqueTabIds,
      })
      const outcome = await model.moveTabsToSlot(uniqueTabIds, newIndex, targetGroup, {
        operationId,
        liveHandleIds: new Set(manager.list().map((handle) => handle.id)),
        anchorTabId: options.anchorTabId,
        anchorPosition: options.anchorPosition,
      })
      if (!outcome) {
        releaseFailedTransactionSnapshot()
        return null
      }
      const committedNativeSnapshot = outcome.committedSnapshot
      // The native Promise is only the Chromium commit fence. Complete the
      // renderer-side handoff before resolving this semantic command so a
      // 100 Hz follow-up gesture cannot snapshot the pre-commit DOM order.
      flushSync(() => {
        options.onBeforeAuthoritativeSnapshotFold?.()
        noteAcceptedNativeTabTransaction(outcome.committedResult)
        manager.foldNativeSnapshotOrder(committedNativeSnapshot.ids)
        tabSlotsRef.current = outcome.snapshot.splits
        foldWorkspaceSplits(outcome.snapshot.splits)
        tabGroupsRef.current = outcome.groups
        foldWorkspaceGroups(outcome.groups as TabGroup[])
        refreshTabPresentation({}, undefined, { nativeSnapshot: committedNativeSnapshot })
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
        acceptedRevision: committedNativeSnapshot.revision ?? 0,
      }
    },
    [manager, noteAcceptedNativeTabTransaction, foldWorkspaceSplits, foldWorkspaceGroups, refreshTabPresentation],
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
    logTabSelectionDebug('managerSnapshot.effect', {
      nextIds: managerSnapshot.tabs.map((handle) => handle.id),
      previousIds: previousSnapshot?.tabs.map((handle) => handle.id) ?? null,
      syncImmediately,
    })
    if (!syncImmediately) {
      scheduleDeferredTabPresentationRefresh(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
        reason: 'background-manager-snapshot',
        syncNativeHighlight: false,
      })
      return undefined
    }

    if (backgroundManagerSnapshotSyncTimerRef.current !== null) {
      window.clearTimeout(backgroundManagerSnapshotSyncTimerRef.current)
      backgroundManagerSnapshotSyncTimerRef.current = null
    }

    const frameId = window.requestAnimationFrame(() => {
      refreshTabPresentationRef.current()
    })
    return () => window.cancelAnimationFrame(frameId)
  }, [activeTabId, logTabSelectionDebug, managerSnapshot, scheduleDeferredTabPresentationRefresh])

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
      if (activeTabNavigationHistoryRefreshTimerRef.current !== null) {
        window.clearTimeout(activeTabNavigationHistoryRefreshTimerRef.current)
        activeTabNavigationHistoryRefreshTimerRef.current = null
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
        activeTabIdRef.current = webContents.id
        stageActiveTabCursor(webContents.id)
      }
      const nextLayout = tabSlotsFromTabIds(
        manager.list().map((handle) => handle.id),
        activeId,
        tabSlotsRef.current,
      )
      const activeLayout = activate ? setActiveTabSlot(nextLayout, webContents.id) : nextLayout
      tabSlotsRef.current = activeLayout
      foldWorkspaceSplits(activeLayout)
      refreshTabPresentation({}, activeId)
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
  }, [activeTabId, logTabSelectionDebug, manager, foldWorkspaceSplits, refreshTabPresentation, stageActiveTabCursor])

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
      stageActiveTabCursor(null)
      foldWorkspaceSplits(EMPTY_TAB_SLOTS)
      foldWorkspaceGroups([])
      setEditingTabGroupId(null)
      tearOutSourceClosePendingRef.current = false
      workspaceModel.clearAutoLastTabReplacement()
      didAttemptRestoreRef.current = false
      return
    }
    if (!webContentsReady) return
    if (window.browserShell.hasPendingTabTearOut()) return
    if (tearOutSourceClosePendingRef.current) return
    if (manager.size() > 0) {
      // A native create can populate TabManager before this startup effect
      // gets its first ready commit. If that create's snapshot/layout event
      // also arrived before the subscriptions below were installed, the
      // sidebar has a tab but the workspace still has no active slot. Fold a
      // fresh authoritative snapshot here so the ContentView can mount.
      if (workspaceModel.getLatest().splits.slots.length > 0) return
      const managedHandles = manager.list()
      const nativeWindowSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot(
        managedHandles[0],
      )
      didAttemptRestoreRef.current = true
      foldCommittedNativeSnapshotRef.current(nativeWindowSnapshot)
      return
    }
    const initialSnapshot = consumeInitialTabSessionSnapshot()
    const rawExplicitSnapshot = initialSnapshot ?? parsePersistedSnapshotValue(restoreSnapshot)
    const explicitSnapshot = rawExplicitSnapshot
      ? resolvePersistedSnapshotLoadUrls(rawExplicitSnapshot, newtabPresentationSeed)
      : null
    const nativeWindowHandles = getCurrentWindowWebContentsHandles()
    if (nativeWindowHandles && nativeWindowHandles.length > 0) {
      const initialNativeWindowSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot(nativeWindowHandles[0])
      const nativeStateById = new Map(initialNativeWindowSnapshot.states.map((state) => [state.id, state]))
      didAttemptRestoreRef.current = true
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
                  handle,
                  index === normalizedExplicitActiveIndex,
                  nativeGroupIdForHandle(handle),
                  nativeStateById.get(handle.id),
                )
              : undefined,
            seedFromNative: !tab,
          })
        }
        manager.foldNativeSnapshotOrder(
          nativeWindowHandles.map((handle) => handle.id),
          nativeWindowHandles,
        )
      })
      if (explicitSnapshot?.tabs.length) {
        warmRestoredTabFavicons(explicitSnapshot.tabs, nativeWindowHandles)
      }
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
      stageActiveTabCursor(restoredActiveId)
      tabSlotsRef.current = restoredLayout
      foldWorkspaceSplits(restoredLayout)
      const restoredPinnedTabIds = pinnedTabIdsFromNativeSnapshot(nativeWindowSnapshot)
      const nativeGroupsForAdoptedHandles = nativeWindowSnapshot.groups
      let restoredGroups: TabGroup[]
      if (nativeGroupsForAdoptedHandles.length > 0) {
        restoredGroups = restoredNativeTabGroupsFromSession(
          nativeWindowSnapshot.handles,
          nativeGroupsForAdoptedHandles,
          tabGroupsRef.current,
        )
        logSidebarDragDebug('restore:adopt-native-handles:native-groups', {
          nativeGroupCount: nativeGroupsForAdoptedHandles.length,
          nativeNextGroups: summarizeRuntimeTabGroups(restoredGroups),
          previousGroupCount: tabGroupsRef.current.length,
          restoredActiveId,
          restoredIds: summarizeRuntimeTabIds(restoredIds),
          restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
        })
      } else if (explicitSnapshot?.tabs.length && explicitSnapshot.groups.length > 0) {
        const restoredGroupsFromSnapshot = restoreTabGroupsFromSnapshot(explicitSnapshot, restoredIds)
        restoredGroups = restoreNativeTabGroupModels(restoredGroupsFromSnapshot)
        logSidebarDragDebug('restore:adopt-native-handles:explicit-groups', {
          restoredActiveId,
          restoredGroups: summarizeRuntimeTabGroups(restoredGroups),
          restoredGroupCount: restoredGroups.length,
          restoredIds: summarizeRuntimeTabIds(restoredIds),
          restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
        })
      } else {
        restoredGroups = pruneTabGroups(tabGroupsRef.current, restoredIds)
        logSidebarDragDebug('restore:adopt-native-handles:native-groups', {
          nativeGroupCount: 0,
          nativeNextGroups: summarizeRuntimeTabGroups(restoredGroups),
          previousGroupCount: tabGroupsRef.current.length,
          restoredActiveId,
          restoredIds: summarizeRuntimeTabIds(restoredIds),
          restoredPinnedTabIds: summarizeRuntimeTabIds(restoredPinnedTabIds),
        })
      }
      tabGroupsRef.current = restoredGroups
      foldWorkspaceGroups((current) => areTabGroupsEqual(current, restoredGroups) ? current : restoredGroups)
      workspaceModel.restoreCommittedSnapshot(nativeWindowSnapshot, {
        activeTabId: restoredActiveId,
        groups: restoredGroups,
        splits: restoredLayout,
        cause: { source: 'native', label: 'workspace.restore.adopt-native-handles' },
      })
      refreshTabPresentation({}, restoredActiveId)
      const restoredActiveHandle = nativeWindowHandles.find(
        (handle) => handle.id === restoredActiveId,
      ) ?? null
      if (
        restoredActiveHandle &&
        (isNewtabUrl(restoredActiveHandle.url) || isChatPageUrl(restoredActiveHandle.url))
      ) {
        scheduleActiveContentViewFocus({
          focusMode: 'chat-composer',
          reason: 'window-restore',
          targetTabId: restoredActiveId,
          targetUrl: restoredActiveHandle.url,
        })
      }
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
    if (!offTheRecord && explicitSnapshot?.tabs.length) {
      didAttemptRestoreRef.current = true
      throw new Error(
        `[browser-shell] native startup restore invariant failed: expected ${explicitSnapshot.tabs.length} ` +
        'constructor-precreated tabs but the authoritative native model is empty',
      )
    }
    if (!offTheRecord && explicitSnapshot?.groups.length) {
      const restoredGroups = restoreTabGroupsFromSnapshot(explicitSnapshot, [])
      tabGroupsRef.current = restoredGroups
      foldWorkspaceGroups((current) => areTabGroupsEqual(current, restoredGroups) ? current : restoredGroups)
      workspaceModel.foldWorkspaceChange(
        { groups: restoredGroups },
        { source: 'native', label: 'workspace.restore.empty-product-groups' },
      )
      onRestoreSnapshotConsumed?.()
    }
    didAttemptRestoreRef.current = true
    const wc = manager.open(initialLoadUrl)
    // TabManager.open commits the native create before the current-window
    // snapshot subscriptions are mounted. Do not rely on that one-time event
    // to project the first tab into the workspace split layout.
    const nativeWindowSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot(wc)
    foldCommittedNativeSnapshotRef.current(nativeWindowSnapshot)
    stageActiveTabCursor(wc.id)
    refreshTabPresentation({}, wc.id, {
      nativeSnapshot: nativeWindowSnapshot,
      reason: 'startup-create-initial-tab',
      syncNativeHighlight: false,
    })
    if (isNewtabUrl(initialLoadUrl)) {
      scheduleBlankTabAddressBarFocus(wc.id)
    } else {
      scheduleActiveContentViewFocus({
        reason: 'active-tab-create',
        targetTabId: wc.id,
        targetUrl: initialLoadUrl,
      })
    }
    return undefined
  }, [allowChromeHistory, allowChromeSettings, allowChromeWebUI, enabled, initialLoadUrl, initialUrl, manager, newtabPresentationSeed, offTheRecord, onRestoreSnapshotConsumed, onRestoredTabSnapshotEntries, restoreSnapshot, foldWorkspaceSplits, refreshTabPresentation, scheduleActiveContentViewFocus, scheduleBlankTabAddressBarFocus, webContentsReady, workspaceModel, stageActiveTabCursor, foldWorkspaceGroups])

  const promoteTabToFullscreenSlot = React.useCallback((tabId: number) => {
    const orderedTabIds = manager.list().map((handle) => handle.id)
        if (!orderedTabIds.includes(tabId)) {
            return
    }
    foldWorkspaceSplits((prev) => {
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
    stageActiveTabCursor(tabId)
    refreshTabPresentation({}, tabId)
  }, [manager, foldWorkspaceSplits, stageActiveTabCursor, refreshTabPresentation])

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

  const applyOptimisticNewtabRuntimePatch = React.useCallback((
    patch: Parameters<typeof newtabPresentationSeedWithRuntimePatch>[1],
  ) => {
    const currentPresentationSeed = currentNewtabPresentationSeedRef.current
    const optimisticPresentationSeed = currentPresentationSeed
      ? newtabPresentationSeedWithRuntimePatch(currentPresentationSeed, patch)
      : null
    currentNewtabPresentationSeedRef.current = optimisticPresentationSeed

    // Cmd+T is owned by main and can run before an asynchronous renderer IPC
    // sent later in this event reaches it. Publish the new seed synchronously
    // so the immediately following tab cannot be created with stale defaults.
    if (optimisticPresentationSeed) {
      window.browserShell.warmNewtabSurface?.stagePresentationSeedSync?.(
        optimisticPresentationSeed,
      )
    }

    // A waiting warm surface was prepared from the previous generation.
    // Withdraw it synchronously so native or renderer Cmd+T cannot promote it;
    // React refills the keeper from the optimistic snapshot off the hot path.
    const staleKeeper = warmNewtabKeeperRef.current
    if (staleKeeper) {
      staleKeeper.dispose()
      warmNewtabKeeperRef.current = null
    }
    window.browserShell.warmNewtabSurface?.notifyAvailability?.({
      ready: false,
      ...(optimisticPresentationSeed
        ? { presentationSeed: optimisticPresentationSeed }
        : {}),
    })
  }, [])

  const setDefaultChatPermissions = React.useCallback((permissionMode: BrowserShellPermissionMode) => {
    const permissions = agentPermissionSettingFromPermissionMode(permissionMode)
    if (!permissions) return Promise.resolve({})

    // Publish the renderer-owned default before crossing IPC. A tab created in
    // the same event turn therefore receives the selected generation without
    // waiting for settings persistence or a React render.
    const mutationId = settingsPreferencesStore
      .optimisticallySetDefaultChatPermissions(permissions)
    applyOptimisticNewtabRuntimePatch({ permissionMode })

    return window.browserShell.setDefaultChatPermissions(permissionMode)
      .then((preferences) => {
        settingsPreferencesStore.reconcileDefaultChatPermissions(
          mutationId,
          preferences,
        )
        return preferences
      })
      .catch((error: unknown) => {
        settingsPreferencesStore.rollbackDefaultChatPermissions(mutationId)
        throw error
      })
  }, [applyOptimisticNewtabRuntimePatch])

  const setDefaultChatEffort = React.useCallback((effort: PiCodexIntelligenceLevel) => {
    const mutationId = settingsPreferencesStore.optimisticallySetDefaultChatEffort(effort)
    applyOptimisticNewtabRuntimePatch({ intelligenceLevel: effort })

    return window.browserShell.setDefaultChatEffort(effort)
      .then((preferences) => {
        settingsPreferencesStore.reconcileDefaultChatEffort(mutationId, preferences)
        return preferences
      })
      .catch((error: unknown) => {
        settingsPreferencesStore.rollbackDefaultChatEffort(mutationId)
        throw error
      })
  }, [applyOptimisticNewtabRuntimePatch])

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
        onWorktreeFailureAction: dispatchWorktreeFailureAction,
        onArchiveRecentProject: ({ path }) => {
          recentProjectsStore.remove(path)
        },
        onRestoreArchivedProject: ({ path }) => {
          archivedProjectsStore.restore(path)
        },
        onDeleteArchivedProject: ({ path }) => {
          archivedProjectsStore.deleteArchived(path)
        },
        onSelectRecentProject: dispatchNewtabSelectRecentProject,
        onDefaultBrowserStatusRequest: getCachedDefaultBrowserStatus,
        onSetDefaultBrowser: setDefaultBrowserAndRefreshStatus,
        onSetDefaultChatEffort: setDefaultChatEffort,
        onSetDefaultChatPermissions: setDefaultChatPermissions,
        onReady: (request) => {
          const intent = getBrowserFocusIntent()
          if (intent) publishBrowserFocusIntent(activeWebContents, intent)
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
      setDefaultChatEffort,
      setDefaultChatPermissions,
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
      manager.foldNativeSnapshotOrder(snapshot.ids, snapshotHandles)

      const nextActiveTabId = activeTabIdFromNativeSnapshot(
        snapshot,
        getFocusedLeaf(tabSlotsRef.current)?.tabId ?? null,
      ) ?? snapshot.ids[0] ?? null
      activeTabIdRef.current = nextActiveTabId
      stageActiveTabCursor(nextActiveTabId)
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
      foldWorkspaceSplits(nextLayout)
      workspaceModelRef.current?.foldNativeCommit({
        revision: snapshot.revision,
        layoutRevision: Math.max(acceptedLayoutRevision, snapshot.layoutRevision),
        ids: snapshot.ids,
        statesById: new Map(snapshot.states.map((state) => [state.id, state])),
        activeTabId: nextActiveTabId,
      }, { splits: nextLayout })
      refreshTabPresentation({}, nextActiveTabId, {
        reason,
        syncNativeHighlight: false,
      })
      foldWorkspaceGroups((prev) => {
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
    [manager, stageActiveTabCursor, foldWorkspaceSplits, refreshTabPresentation, foldWorkspaceGroups],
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
            cause: { source: 'radius', label: 'runtime.adopt-pending-native-group' },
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
                ...nativeTabGroupTitleProperties(movedGroup, [...tabGroupsRef.current, movedGroup]),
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
              cause: { source: 'radius', label: 'runtime.adopt-pending-group-tabs' },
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
                  ...nativeTabGroupTitleProperties(nextGroup, [...tabGroupsRef.current, nextGroup]),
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
        cause: { source: 'radius', label: 'runtime.adopt-pending-tearout-tab' },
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
        workspaceModel.foldNativeCommit({
          revision: result.snapshot.revision,
          layoutRevision: result.snapshot.layoutRevision,
          ids: result.snapshot.ids,
          statesById: new Map(result.snapshot.states.map((state) => [state.id, state])),
          activeTabId: result.snapshot.activeTabId,
          cause: { source: 'radius', label: 'runtime.adopt-pending-tearout-tab' },
        }, {
          groups: tabGroupsRef.current,
          splits: cloneTabSlotsState(result.snapshot.layout as TabSlotsState),
        })
        const splitOutcome = workspaceModel.splitTabs(
          adoptedTab.id,
          adoptedHandles.slice(1).map((handle) => handle.id),
          {
            direction: 'right',
            activeTabId: adoptedTab.id,
            cause: { source: 'radius', label: 'runtime.adopt-pending-tearout-resplit' },
          },
        )
        if (splitOutcome) {
          result.snapshot = splitOutcome.nativeResult.snapshot
          result.acceptedLayoutRevision = splitOutcome.nativeResult.acceptedLayoutRevision
        }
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
    workspaceModel,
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
      changed = manager.foldNativeSnapshotOrder(nativeIdList, nativeHandles) || changed
    }

    if (!changed && !nativeSnapshot) {
      logTabSelectionDebug('reconcileNativeWindowHandles.no-change', {
        orderChanged,
      })
      return
    }

    const reconciledHandles = manager.list()
    const reconciledIds = nativeIdList
    if (snapshotStatesById.size > 0) {
      // This reducer already owns the React projection for the canonical
      // snapshot. Fold observer state into the manager cache without a second
      // useSyncExternalStore publication, which would force the otherwise
      // concurrent tab/sidebar update back onto React's SyncLane.
      manager.foldNativeSnapshotStates(
        [...snapshotStatesById].map(([id, state]) => ({ ...state, id })),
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
    // A tab Radius is in the middle of a native close may
    // still be natively highlighted; treating it as the highlight anchor
    // would re-activate a disappearing tab and cascade to a first-id
    // fallback. Skip closing tabs when resolving the native highlight.
    // Prefer the event's explicit activeTabId (captured atomically with the
    // event's state by native) over deriving from per-tab states.
    const eligibleAsNativeActive = (tabId: number): boolean =>
      nativeIds.has(tabId) &&
      !closingTabIdsRef.current.has(tabId)
    const snapshotActiveTabId = nativeSnapshot?.activeTabId
    const highlightedId =
      typeof eventActiveTabId === 'number' && eligibleAsNativeActive(eventActiveTabId)
        ? eventActiveTabId
        : typeof snapshotActiveTabId === 'number' && eligibleAsNativeActive(snapshotActiveTabId)
          ? snapshotActiveTabId
        : reconciledIds.find((tabId) =>
            observedStateForId(tabId)?.highlighted === true &&
            eligibleAsNativeActive(tabId),
          ) ?? null
    const currentActiveTabId = activeTabIdRef.current
    const currentActiveStillPresent =
      currentActiveTabId !== null && nativeIds.has(currentActiveTabId)
    // Resolution order: eligible native active > live local active > unknown.
    // Native commits closes atomically with their successor and user
    // switches push the native highlight synchronously at commit, so an
    // eligible event/native active is authoritative. The local active only
    // fills in when the event carries no eligible active (e.g. the natively
    // highlighted tab is one Radius is mid-close on). There is deliberately no
    // strip-head fallback: unknown selection stays unknown instead of flashing.
    let nextActiveId: number | null
    if (highlightedId !== null) {
      nextActiveId = highlightedId
    } else if (currentActiveStillPresent) {
      nextActiveId = currentActiveTabId
    } else {
      nextActiveId = null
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
      if (activeChanged) stageActiveTabCursor(nextActiveId)
      if (layoutChanged) foldWorkspaceSplits(reconciledLayout)
      foldWorkspaceGroups((prev) => {
        const nativeGroups = nativeSnapshot?.groups ?? getNativeTabGroups(reconciledHandles[0] ?? null)
        const nativeSnapshots = reconciledIds.map((tabId) => ({
          tabId,
          groupId: observedStateForId(tabId)?.groupId ?? -1,
        }))
        const nativeNext = nativeGroups.length > 0
          ? buildTabGroupsFromNativeSnapshots(nativeSnapshots, nativeGroups, prev)
          : pruneTabGroups(prev, reconciledIds)
        const next = mergeNativeAndProductTabGroups(prev, nativeNext, reconciledIds)
        return areTabGroupsEqual(prev, next) ? prev : next
      })
      refreshTabPresentation({}, nextActiveId, {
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
      workspaceModelRef.current?.foldNativeCommit({
        revision: nativeSnapshot.revision,
        layoutRevision: nativeSnapshot.layoutRevision,
        ids: reconciledIds,
        statesById: snapshotStatesById,
        activeTabId: nextActiveId,
      }, { splits: reconciledLayout })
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
  }, [enabled, webContentsReady, manager, logTabSelectionDebug, activeContentViewRegistry, stageActiveTabCursor, foldWorkspaceSplits, foldWorkspaceGroups, refreshTabPresentation])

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
        isRadiusNativeNewTabShortcutCause(details?.cause)
          ? 'nativeWindowChanged.event.radiusNewTabShortcut'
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
      // is an echo of state Radius already accepted (its own transaction, an
      // accepted snapshot, or an earlier reconcile). Re-entering the full
      // reconcile for it can clobber newer local state (e.g. right after a
      // drag-drop FLIP settles).
      const eventRevision = typeof details?.revision === 'number' ? details.revision : 0
      const eventLayoutRevision = typeof details?.layoutRevision === 'number' ? details.layoutRevision : 0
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
  }, [enabled, webContentsReady])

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
      workspaceModelRef.current?.foldNativeCommit({
        revision: snapshot.revision,
        layoutRevision: snapshot.layoutRevision,
        ids: snapshot.ids,
        statesById: new Map(snapshot.states.map((state) => [state.id, state])),
        activeTabId: activeTabIdRef.current,
      })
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
      const projectGroupOrderTraceId = projectGroupOrderTraceIdFromCause(snapshot.cause)
      logProjectGroupOrderDebug(projectGroupOrderTraceId, 'runtime-reconcile', 'snapshot-projected', {
        currentGroups: summarizeProjectGroupOrder(tabGroupsRef.current, currentIds),
        nativeSnapshot: summarizeProjectGroupNativeSnapshot(snapshot),
        projectedGroups: summarizeProjectGroupOrder(projectedGroups, snapshot.ids),
      })
      if (projectGroupOrderTraceId) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            logProjectGroupOrderDebug(
              projectGroupOrderTraceId,
              'sidebar-render',
              'post-snapshot-frame',
              {
                browserTabIds: browserDebugRef.current.tabs.map((tab) => tab.tabId),
                modelGroups: summarizeProjectGroupOrder(
                  tabGroupsRef.current,
                  browserDebugRef.current.tabs.map((tab) => tab.tabId),
                ),
                visualRows: captureSidebarVisualDebugState(),
              },
            )
          })
        })
      }
      if (!areTabGroupsEqual(tabGroupsRef.current, projectedGroups)) return false
      const snapshotPinnedTabIds = snapshot.states
        .filter((state) => state.pinned === true)
        .map((state) => state.id)
      return orderedNumberListsEqual(
        snapshotPinnedTabIds,
        pinnedTabIdsFromWorkspaceSnapshot(workspaceModel.getLatest()),
      )
    }
    const reconcile = (snapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot) => {
      const acceptedTabRevision = acceptedNativeTabRevisionRef.current
      const acceptedLayoutRevision = acceptedNativeLayoutRevisionRef.current
      const lastFoldedRevision = foldedNativeSnapshotRevisionRef.current
      const workspaceNativeRevision = workspaceModel.getLatest().nativeRevision
      const staleFoldedSnapshot =
        snapshot.revision <= Math.max(
          hasFoldedNativeSnapshotRef.current ? lastFoldedRevision : 0,
          workspaceNativeRevision,
        )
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
          workspaceNativeRevision,
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          pendingRevision: pendingSnapshot?.revision ?? null,
          revision: snapshot.revision,
        })
        return
      }
      const currentIds = browserDebugRef.current.tabs.map((tab) => tab.tabId)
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
      const lifecycleChangedFields = new Set<string>()
      const renderedChangedFields = new Set<string>()
      for (const state of snapshot.states) {
        const tab = currentTabsById.get(state.id)
        if (!tab) {
          authoritativeTabStateChanged = true
          renderedTabStateChanged = true
          renderedChangedFields.add('missing-tab')
          continue
        }
        const metadataChanged = state.metadata !== undefined &&
          JSON.stringify(tab.metadata) !== JSON.stringify(state.metadata)
        const lifecycleProjectionChanged =
          tab.frozen !== state.frozen ||
          tab.discarded !== state.discarded ||
          tab.autoDiscardable !== state.autoDiscardable
        if (tab.frozen !== state.frozen) lifecycleChangedFields.add('frozen')
        if (tab.discarded !== state.discarded) lifecycleChangedFields.add('discarded')
        if (tab.autoDiscardable !== state.autoDiscardable) lifecycleChangedFields.add('autoDiscardable')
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
        if (tab.active !== (state.id === snapshotActiveTabId)) renderedChangedFields.add('active')
        if (tab.highlighted !== state.highlighted) renderedChangedFields.add('highlighted')
        if (tab.pinned !== state.pinned) renderedChangedFields.add('pinned')
        if (tab.groupId !== state.groupId) renderedChangedFields.add('groupId')
        if (tab.needsAttention !== state.needsAttention) renderedChangedFields.add('needsAttention')
        if (tab.audible !== state.audible) renderedChangedFields.add('audible')
        if (tab.muted !== state.muted) renderedChangedFields.add('muted')
        if ((tab.materialized ?? true) !== (state.materialized ?? true)) renderedChangedFields.add('materialized')
        if (tab.loading !== state.loading) renderedChangedFields.add('loading')
        if (tab.canGoBack !== state.canGoBack) renderedChangedFields.add('canGoBack')
        if (tab.canGoForward !== state.canGoForward) renderedChangedFields.add('canGoForward')
        if (tab.browserTabId !== state.browserTabId) renderedChangedFields.add('browserTabId')
        if (tab.browserWindowId !== state.browserWindowId) renderedChangedFields.add('browserWindowId')
        if (tab.openerTabId !== state.openerTabId) renderedChangedFields.add('openerTabId')
        if (tab.url !== state.url) renderedChangedFields.add('url')
        if (tab.title !== state.title) renderedChangedFields.add('title')
        if (metadataChanged) renderedChangedFields.add('metadata')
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
      const projectGroupOrderTraceId = projectGroupOrderTraceIdFromCause(snapshot.cause)
      logProjectGroupOrderDebug(
        projectGroupOrderTraceId,
        'runtime-reconcile',
        'canonical-snapshot-projected',
        {
          currentGroups: summarizeProjectGroupOrder(tabGroupsRef.current, currentIds),
          nativeSnapshot: summarizeProjectGroupNativeSnapshot(snapshot),
          projectedGroups: summarizeProjectGroupOrder(projectedGroups, snapshot.ids),
        },
      )
      if (projectGroupOrderTraceId) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            logProjectGroupOrderDebug(
              projectGroupOrderTraceId,
              'sidebar-render',
              'post-canonical-snapshot-frame',
              {
                browserTabIds: browserDebugRef.current.tabs.map((tab) => tab.tabId),
                modelGroups: summarizeProjectGroupOrder(
                  tabGroupsRef.current,
                  browserDebugRef.current.tabs.map((tab) => tab.tabId),
                ),
                visualRows: captureSidebarVisualDebugState(),
              },
            )
          })
        })
      }
      const idsMatch = orderedNumberListsEqual(snapshot.ids, currentIds)
      const activeMatches = snapshotActiveTabId === activeTabIdRef.current
      const layoutMatches = tabSlotsStateEqual(tabSlotsRef.current, projectedLayout)
      const groupsMatch = areTabGroupsEqual(tabGroupsRef.current, projectedGroups)
      const snapshotPinnedTabIds = snapshot.states
        .filter((state) => state.pinned === true)
        .map((state) => state.id)
      const pinnedProjectionMatches = orderedNumberListsEqual(
        snapshotPinnedTabIds,
        pinnedTabIdsFromWorkspaceSnapshot(workspaceModel.getLatest()),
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
        manager.foldNativeSnapshotStates(snapshot.states)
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
        manager.foldNativeSnapshotStates(snapshot.states)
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
        manager.foldNativeSnapshotStates(snapshot.states)
        acceptSnapshotRevision(snapshot)
        scheduleDeferredTabPresentationRefresh(NATIVE_RENDERED_STATE_COALESCE_MS, {
          nativeSnapshot: snapshot,
          reason: 'native-rendered-state-coalesced',
          syncNativeHighlight: false,
        })
        recordBenchmarkEvent('nativeWindowSnapshot.renderedStateFoldedDeferred', {
          delayMs: NATIVE_RENDERED_STATE_COALESCE_MS,
          idsCount: snapshot.ids.length,
          layoutRevision: snapshot.layoutRevision,
          lifecycleChangedFields: [...lifecycleChangedFields],
          renderedChangedFields: [...renderedChangedFields],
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
          manager.foldNativeSnapshotStates(snapshot.states)
          acceptSnapshotRevision(snapshot)
          scheduleDeferredTabPresentationRefresh(NATIVE_RENDERED_STATE_COALESCE_MS, {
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
    scheduleDeferredTabPresentationRefresh,
    webContentsReady,
    workspaceModel,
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
      acceptedNativeLayoutRevisionRef.current = decision.nextAcceptedRevision
            if (!decision.wouldChangeState) return
      logTabSelectionDebug('native.layoutChanged.apply', {
        nextLayout: summarizeTabSlotsForFlickerDebug(nextLayout),
        revision,
      })
      foldWorkspaceSplits(nextLayout)
    })
  }, [enabled, logTabSelectionDebug, reconcileNativeWindowHandles, scheduleDeferredNativeLayoutSync, foldWorkspaceSplits, webContentsReady])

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
        tab.metadata,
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
        metadata: metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(metadata, tab.url),
      }
    })

    const excludedTabIds = agentTabsOwnershipStore.ownedTabIds()
    const projection = projectNativeTabSessionSnapshot(
      {
        ids: nativeSnapshot.ids,
        activeTabId: nativeSnapshot.activeTabId,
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
  }, [agentTabOwnershipVersion, scheduleTabSessionSnapshotSave, workspaceSnapshot.workspaceRevision])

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
      const projectedObservedUrl = observedUrl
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

      recordBenchmarkEvent('activeWebContents.observeState.received', {
        canGoBack: Boolean(state.canGoBack),
        canGoForward: Boolean(state.canGoForward),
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
      const currentTitle = state.title || currentBrowser.title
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
            recordBenchmarkEvent('activeWebContents.observeState.browserUpdate.changed', {
              tabId: currentActiveTabId,
              tabCount: prev.tabs.length,
              tabChanged,
              summaryChanged,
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
        const confirmsCreatedChatFocus =
          createdChatFocusAwaitingObservedUrlRef.current.delete(currentActiveTabId) &&
          resolveActiveGuestFocusMode(undefined, observedUrl) === 'chat-composer'
        if (confirmsCreatedChatFocus) {
          recordBenchmarkEvent('activeGuestFocus.observedCreateConfirmationSkipped', {
            tabId: currentActiveTabId,
            targetUrl: observedUrl,
          })
        } else {
          scheduleActiveContentViewFocus({
            reason: 'observed-active-tab-navigation',
            targetTabId: currentActiveTabId,
            targetUrl: observedUrl,
          })
        }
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
    refreshTabPresentation,
  ])

  const loadAddress = React.useCallback(
    async (rawValue: string, options?: BrowserTabActionOptions) => {
      const wc = getTargetWebContents(options)
      if (!wc || wc.isDestroyed) return null

      const target = resolveTargetUrl(rawValue, initialUrl)
      if (!target) return null
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        currentNewtabPresentationSeedRef.current,
      )
      const displayTarget = toUserFacingInternalPageUrl(loadTarget)
      clearAutoLastTabReplacement('tab-address-load', wc.id)
      const focusMode = resolveActiveGuestFocusMode(options?.focus, loadTarget)
      const focusIntent = shouldFocusActiveGuest({
        activeTabId: activeTabIdRef.current,
        focusMode,
        targetTabId: wc.id,
        targetUrl: loadTarget,
      }) ? requestBrowserFocus(wc.id, focusMode === 'chat-composer' ? 'chat-composer' : 'page') : null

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
      if (focusIntent) {
        scheduleActiveContentViewFocus({
          focusMode: options?.focus,
          reason: 'active-tab-navigation',
          intent: focusIntent,
          targetTabId: wc.id,
          targetUrl: loadTarget,
        })
      }
      return displayTarget
    },
    [
      activeTabId,
      clearAutoLastTabReplacement,
      getTargetWebContents,
      initialUrl,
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
      const isChatRouteTransition = isRadiusCoreChatInPlaceRouteTransition(wc.url, loadTarget)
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
      refreshTabPresentation({ loading: false }, wc.id)
      scheduleActiveContentViewFocus({
        focusMode: options?.focus,
        reason: 'active-tab-navigation',
        targetTabId: wc.id,
        targetUrl: loadTarget,
      })
      return isChatRouteTransition ? toUserFacingInternalPageUrl(wc.url) : displayTarget
    },
    [activeTabId, clearAutoLastTabReplacement, getTargetWebContents, initialUrl, loadAddress, newtabPresentationSeed, scheduleActiveContentViewFocus, refreshTabPresentation],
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
  const adoptWarmNewtabSurfaceNow = React.useCallback((
    handle: WebContentsHandle,
    options: {
      focus?: ActiveGuestFocusMode
      placement?: BrowserShellElectronWebContentsPlacement
    } = {},
  ) => {
    const adoptStartedAtMs = window.performance.now()
    clearAutoLastTabReplacement('tab-created')
    const promoteOutcome = workspaceModel.promoteActiveTab(handle.id, {
      cause: {
        source: 'radius',
        label: 'runtime.adopt-warm-newtab',
      },
      placement: options.placement,
    })
    if (!promoteOutcome) {
      throw new Error('workspace warm promotion is unavailable')
    }
    const result = promoteOutcome.nativeResult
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
    const nextLayout = promoteOutcome.snapshot.splits
    tabSlotsRef.current = nextLayout
    activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
      deferNotificationUntilBound: true,
    })
    const createdTab = tabFromWebContents(
      handle,
      handle.id,
      manager.observedState(handle),
      isLatestWorkspaceTabPinned(handle.id),
      tabDisplayMetadataRef.current[handle.id],
      { allowNativeFallback: false },
    )
    // The native viewport has already switched to the warm surface. Enqueue
    // the accepted identity at normal priority so it can reach the next frame
    // before the background repeat-tab batch; do not force a root flush and
    // do not demote the user-visible mutation to a starvable transition.
    const projectionEnqueueStartedAtMs = window.performance.now()
    stageActiveTabCursor(handle.id)
    foldWorkspaceSplits(nextLayout)
    if (!areTabGroupsEqual(tabGroupsRef.current, promoteOutcome.snapshot.groups)) {
      tabGroupsRef.current = promoteOutcome.snapshot.groups
      foldWorkspaceGroups([...promoteOutcome.snapshot.groups])
    }
    setBrowser((prev) => browserStateWithProjectedTabs(
      prev,
      projectCreatedTabs(prev.tabs, [{ tab: createdTab, index: result.index }], handle.id),
      handle.id,
    ))
    recordBenchmarkDuration('warmNewtab.adopt.projectionEnqueued', projectionEnqueueStartedAtMs, {
      tabId: handle.id,
    })
    if (options.focus === 'chat-composer') {
      cancelActiveAddressBarForTabLifecycle('warm-newtab-chat-composer')
      scheduleActiveContentViewFocus({
        focusMode: 'chat-composer',
        reason: 'active-tab-create',
        targetTabId: handle.id,
        targetUrl: handle.url,
      })
    } else if (options.focus !== 'preserve') {
      blankNewtabFocusTabIdRef.current = handle.id
      scheduleBlankTabAddressBarFocus(handle.id, { traceId: 'warm-newtab-adopt' })
    }
    recordBenchmarkDuration('warmNewtab.adopt.present', adoptStartedAtMs, {
      activeTabIdAfter: activeTabIdRef.current,
      tabId: handle.id,
    })
  }, [activeContentViewRegistry, cancelActiveAddressBarForTabLifecycle, clearAutoLastTabReplacement, foldWorkspaceGroups, foldWorkspaceSplits, isLatestWorkspaceTabPinned, manager, scheduleActiveContentViewFocus, scheduleBlankTabAddressBarFocus, stageActiveTabCursor, workspaceModel])

  const createTab = React.useCallback(
    async (
      rawValue?: string,
      activate = true,
      options: {
        focus?: ActiveGuestFocusMode
        placement?: BrowserShellElectronWebContentsPlacement
        group?: BrowserShellElectronWebContentsCreateTabGroup
        pinned?: boolean
        expectedRevision?: number
        onTabCreated?: (tabId: number) => void
        tabExtras?: BrowserShellTabExtras
        workspaceGroupId?: string
        cause?: BrowserShellElectronWebContentsCurrentWindowOperationCause
      } = {},
    ) => {
      if (!webContentsReady) return null
      const trimmedRawValue = rawValue?.trim() ?? ''
      const isBlankTabCreation = trimmedRawValue.length === 0
      const target = resolveTargetUrl(trimmedRawValue, initialUrl)
      if (!target) return null
      const loadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        currentNewtabPresentationSeedRef.current,
      )
      // Active newtab creates use the same native model as Cmd+T: the tab is
      // born at the resolved newtab URL with its surface metadata already
      // stamped. Do not route active tabs through the blank prewarm/deferred
      // load path; a missed highlight gate leaves the selected tab blank.
      const isActiveBlankNewtabCreate = activate && isBlankTabCreation
      const nativeLoadTarget = loadTarget
      const baseNewtabMetadata = isActiveBlankNewtabCreate
        ? metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(undefined, loadTarget)
        : undefined
      const newtabMetadata = options.tabExtras || options.workspaceGroupId
        ? browserShellMetadataWithTabExtras(
            baseNewtabMetadata,
            options.tabExtras,
            false,
            options.workspaceGroupId,
          )
        : baseNewtabMetadata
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
        ...(options.expectedRevision !== undefined ? { expectedRevision: options.expectedRevision } : {}),
        ...(options.cause ? { cause: options.cause } : {}),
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
      if (options.onTabCreated) {
        unstable_batchedUpdates(() => options.onTabCreated?.(wc.id))
      }
      if (activate) {
        activeTabIdRef.current = wc.id
        stageActiveTabCursor(wc.id)
      }
      refreshTabPresentation({}, activate ? wc.id : undefined)
      if (
        activate &&
        isBlankTabCreation &&
        options.focus !== 'chat-composer' &&
        options.focus !== 'preserve'
      ) {
        scheduleBlankTabAddressBarFocus(wc.id)
      }
      if (
        activate &&
        options.focus !== 'preserve' &&
        (!isBlankTabCreation || options.focus === 'chat-composer')
      ) {
        scheduleActiveContentViewFocus({
          focusMode: options.focus,
          reason: 'active-tab-create',
          targetTabId: wc.id,
          targetUrl: loadTarget,
        })
      }
      return wc.id
    },
    [webContentsReady, initialUrl, clearAutoLastTabReplacement, manager, logTabSelectionDebug, refreshTabPresentation, stageActiveTabCursor, scheduleBlankTabAddressBarFocus, scheduleActiveContentViewFocus],
  )
  openUrlInTabRef.current = (url: string) => createTab(url, true)

  const scheduleGroupedTabFocus = React.useCallback((request: {
    intent: BrowserFocusIntent
    focusMode?: ActiveGuestFocusMode
    targetTabId: number
    targetUrl: string | null
  }) => {
    if (
      !isCurrentBrowserFocusIntent(request.intent) ||
      activeTabIdRef.current !== request.targetTabId
    ) return
    cancelActiveAddressBarForTabLifecycle('grouped-tab-stable-focus')
    activeContentViewRegistry.setActiveCellId(tabSlotsRef.current.focusedCellId, {
      deferNotificationUntilBound: true,
    })
    if (!isCurrentBrowserFocusIntent(request.intent)) return
    const focusMode = resolveActiveGuestFocusMode(request.focusMode, request.targetUrl)
    if (focusMode === 'chat-composer') {
      createdChatFocusAwaitingObservedUrlRef.current.add(request.targetTabId)
    }
    scheduleActiveContentViewFocus({
      focusMode,
      reason: 'active-tab-create',
      targetCellId: null,
      targetTabId: request.targetTabId,
      targetUrl: request.targetUrl,
    })
  }, [activeContentViewRegistry, cancelActiveAddressBarForTabLifecycle, scheduleActiveContentViewFocus])

  const createTabInNewGroup = React.useCallback(async (
    rawValue: string,
    activate: boolean,
    groupOptions: {
      name: string
      kind?: TabGroup['kind']
      managed?: boolean
      collapsed?: boolean
      pinned?: boolean
      pinnedGroupIndex?: number
      projectId?: string
      workspaceKind?: TabGroup['workspaceKind']
      operationId?: string
      tabExtras?: BrowserShellTabExtras
    },
  ): Promise<{ tabId: number; groupId: string } | null> => {
    if (!webContentsReady) return null
    const target = resolveTargetUrl(rawValue.trim(), initialUrl)
    if (!target) return null
    const loadTarget = withCurrentNewtabPresentation(
      resolveInternalPageAlias(target),
      currentNewtabPresentationSeedRef.current,
    )
    const baseMetadata = metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(undefined, loadTarget)
    const metadata = browserShellMetadataWithTabExtras(
      baseMetadata,
      groupOptions.tabExtras,
      false,
    )
    const initialObservedState = {
      url: loadTarget,
      title: DEFAULT_CHAT_CHROME_TITLE,
      loading: false,
      loadProgress: 1,
      canGoBack: false,
      canGoForward: false,
      ...(metadata !== undefined ? { metadata } : {}),
    } satisfies WebContentsObservedState
    clearAutoLastTabReplacement('tab-created')

    const { tabExtras: _tabExtras, ...workspaceGroupOptions } = groupOptions
    const focusIntent = activate ? requestBrowserFocus(
      null,
      resolveActiveGuestFocusMode(undefined, loadTarget) === 'chat-composer' ? 'chat-composer' : 'page',
    ) : null
    const committed = workspaceModel.createTabInNewGroup({
      createTab: {
        url: loadTarget,
        partition: manager.partition,
        allowPopups: true,
        allowChromeHistory: manager.allowChromeHistory,
        allowChromeSettings: manager.allowChromeSettings,
        allowChromeWebUI: manager.allowChromeWebUI,
        browserName: manager.browserName,
        browserLogo: manager.browserLogo,
        webPreferences: radiusContentWebPreferences(),
        preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
        active: activate,
        initialHydration: 'none',
        initialObservedState,
        ...(metadata !== undefined ? { metadata } : {}),
      },
      ...workspaceGroupOptions,
    })
    if (!committed) return null

    const handle = manager.list().find((candidate) => candidate.id === committed.tabId)
      ?? getWebContentsNamespace().fromId(committed.tabId, { adopt: true })
    if (handle && !manager.has(handle)) manager.adopt(handle)
    manager.foldNativeSnapshotOrder(
      committed.snapshot.orderedTabIds,
      handle ? [handle] : [],
    )
    tabGroupsRef.current = committed.groups as TabGroup[]
    foldWorkspaceGroups(committed.groups as TabGroup[])
    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      committed.nativeResult.acceptedRevision,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      committed.nativeResult.acceptedLayoutRevision,
    )
    if (activate) {
      activeTabIdRef.current = committed.tabId
      stageActiveTabCursor(committed.tabId)
    }
    foldWorkspaceSplits(committed.snapshot.splits)
    refreshTabPresentation({}, activate ? committed.tabId : undefined)
    if (focusIntent) {
      scheduleGroupedTabFocus({ intent: focusIntent, targetTabId: committed.tabId, targetUrl: loadTarget })
    }
    scheduleDeferredTabPresentationRefresh(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
      reason: 'create-tab-in-new-group-native-snapshot',
      syncNativeHighlight: false,
    })
    return { tabId: committed.tabId, groupId: committed.groupId }
  }, [
    clearAutoLastTabReplacement,
    foldWorkspaceGroups,
    foldWorkspaceSplits,
    initialUrl,
    manager,
    refreshTabPresentation,
    scheduleDeferredTabPresentationRefresh,
    scheduleGroupedTabFocus,
    stageActiveTabCursor,
    webContentsReady,
    workspaceModel,
  ])

  const createTabInExistingGroup = React.useCallback(async (
    rawValue: string,
    activate: boolean,
    groupId: string,
    operationId?: string,
    tabExtras?: BrowserShellTabExtras,
  ): Promise<{ tabId: number; groupId: string } | null> => {
    if (!webContentsReady) return null
    const target = resolveTargetUrl(rawValue.trim(), initialUrl)
    if (!target) return null
    const loadTarget = withCurrentNewtabPresentation(
      resolveInternalPageAlias(target),
      currentNewtabPresentationSeedRef.current,
    )
    const baseMetadata = metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(undefined, loadTarget)
    const metadata = browserShellMetadataWithTabExtras(baseMetadata, tabExtras, false)
    const initialObservedState = {
      url: loadTarget,
      title: DEFAULT_CHAT_CHROME_TITLE,
      loading: false,
      loadProgress: 1,
      canGoBack: false,
      canGoForward: false,
      ...(metadata !== undefined ? { metadata } : {}),
    } satisfies WebContentsObservedState
    clearAutoLastTabReplacement('tab-created')

    const focusIntent = activate ? requestBrowserFocus(
      null,
      resolveActiveGuestFocusMode(undefined, loadTarget) === 'chat-composer' ? 'chat-composer' : 'page',
    ) : null
    const committed = workspaceModel.createTabInExistingGroup({
      createTab: {
        url: loadTarget,
        partition: manager.partition,
        allowPopups: true,
        allowChromeHistory: manager.allowChromeHistory,
        allowChromeSettings: manager.allowChromeSettings,
        allowChromeWebUI: manager.allowChromeWebUI,
        browserName: manager.browserName,
        browserLogo: manager.browserLogo,
        webPreferences: radiusContentWebPreferences(),
        preloadPath: window.browserShell.getContentViewKeybindingsPreloadPath?.(),
        active: activate,
        initialHydration: 'none',
        initialObservedState,
        ...(metadata !== undefined ? { metadata } : {}),
      },
      groupId,
      ...(operationId ? { operationId } : {}),
    })
    if (!committed) return null

    const handle = manager.list().find((candidate) => candidate.id === committed.tabId)
      ?? getWebContentsNamespace().fromId(committed.tabId, { adopt: true })
    if (handle && !manager.has(handle)) manager.adopt(handle)
    manager.foldNativeSnapshotOrder(committed.snapshot.orderedTabIds, handle ? [handle] : [])
    tabGroupsRef.current = committed.groups as TabGroup[]
    foldWorkspaceGroups(committed.groups as TabGroup[])
    foldWorkspaceSplits(committed.snapshot.splits)
    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      committed.nativeResult.acceptedRevision,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      committed.nativeResult.acceptedLayoutRevision,
    )
    if (activate) {
      activeTabIdRef.current = committed.tabId
      stageActiveTabCursor(committed.tabId)
    }
    refreshTabPresentation({}, activate ? committed.tabId : undefined)
    if (focusIntent) {
      scheduleGroupedTabFocus({ intent: focusIntent, targetTabId: committed.tabId, targetUrl: loadTarget })
    }
    scheduleDeferredTabPresentationRefresh(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
      reason: 'create-tab-in-existing-group-native-snapshot',
      syncNativeHighlight: false,
    })
    return { tabId: committed.tabId, groupId: committed.groupId }
  }, [
    clearAutoLastTabReplacement,
    foldWorkspaceGroups,
    foldWorkspaceSplits,
    initialUrl,
    manager,
    refreshTabPresentation,
    scheduleDeferredTabPresentationRefresh,
    scheduleGroupedTabFocus,
    stageActiveTabCursor,
    webContentsReady,
    workspaceModel,
  ])

  const createActiveTab = React.useCallback(
    async (
      rawValue?: string,
      options: {
        expectedRevision?: number
        focus?: ActiveGuestFocusMode
        initialComposerFocus?: boolean
        onTabCreated?: (tabId: number) => void
        placement?: BrowserShellElectronWebContentsPlacement
        group?: BrowserShellElectronWebContentsCreateTabGroup
        pinned?: boolean
        tabExtras?: BrowserShellTabExtras
        workspaceGroup?: TabGroup
        workspaceGroupId?: string
      } = {},
    ) => {
      if (!webContentsReady) return null
      const trimmedRawValue = rawValue?.trim() ?? ''
      const isBlankTabCreation = trimmedRawValue.length === 0
      const target = resolveTargetUrl(trimmedRawValue, initialUrl)
      if (!target) return null
      const presentedLoadTarget = withCurrentNewtabPresentation(
        resolveInternalPageAlias(target),
        currentNewtabPresentationSeedRef.current,
      )
      const loadTarget = options.initialComposerFocus
        ? withInitialChatComposerFocus(presentedLoadTarget)
        : presentedLoadTarget
      // Active newtab creates use the same native model as Cmd+T: the tab is
      // born at the resolved newtab URL with its surface metadata already
      // stamped. Do not route active tabs through the blank prewarm/deferred
      // load path; a missed highlight gate leaves the selected tab blank.
      const isActiveBlankNewtabCreate = isBlankTabCreation
      const nativeLoadTarget = loadTarget
      const baseNewtabMetadata = isActiveBlankNewtabCreate
        ? metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(undefined, loadTarget)
        : undefined
      const newtabMetadata = options.workspaceGroupId
        ? browserShellMetadataWithTabExtras(
            baseNewtabMetadata,
            options.tabExtras,
            false,
            options.workspaceGroupId,
          )
        : baseNewtabMetadata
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
      const managerRequestStartedAtMs = window.performance.now()
      const focusIntent = options.focus === 'preserve' ? null : requestBrowserFocus(
        null,
        isBlankTabCreation && options.focus !== 'chat-composer'
          ? 'address-bar'
          : resolveActiveGuestFocusMode(options.focus, loadTarget) === 'chat-composer' ? 'chat-composer' : 'page',
      )
      const createOutcome = await workspaceModel.createActiveTab(nativeLoadTarget, {
        cause: { source: 'radius', label: 'runtime.create-active-tab', operationId: traceId },
        placement: options.placement,
        group: options.group,
        pinned: options.pinned,
        workspaceGroup: options.workspaceGroup,
        workspaceGroupId: options.workspaceGroupId,
        ...(options.expectedRevision !== undefined ? { expectedRevision: options.expectedRevision } : {}),
        ...(newtabMetadata !== undefined ? { metadata: newtabMetadata } : {}),
        ...(newtabInitialObservedState ? { initialObservedState: newtabInitialObservedState } : {}),
      })
      if (!createOutcome) {
        endBenchmarkInteractionTrace(traceId, { result: 'workspace-create-unavailable' })
        return null
      }
      const result = createOutcome.nativeResult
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
      const wc = manager.list().find((handle) => handle.id === createOutcome.tabId) ?? null
      if (!wc) {
        throw new Error('workspace active create did not attach its renderer handle')
      }
      const orderedTabIds = createOutcome.snapshot.orderedTabIds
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
        return createOutcome.snapshot.splits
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
        isLatestWorkspaceTabPinned(wc.id),
        tabDisplayMetadataRef.current[wc.id],
        { allowNativeFallback: false },
      )

      const reactCommitStartedAtMs = window.performance.now()
      unstable_batchedUpdates(() => {
        options.onTabCreated?.(wc.id)
        stageActiveTabCursor(wc.id)
        foldWorkspaceSplits(nextLayout)
        if (!areTabGroupsEqual(tabGroupsRef.current, createOutcome.snapshot.groups)) {
          tabGroupsRef.current = createOutcome.snapshot.groups
          foldWorkspaceGroups([...createOutcome.snapshot.groups])
        }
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
      scheduleDeferredTabPresentationRefresh(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, {
        reason: 'create-active-tab-native-snapshot',
        syncNativeHighlight: false,
      })
      recordBenchmarkEvent('createActiveTab.deferredSyncScheduled', {
        delayMs: BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS,
        tabId: wc.id,
        traceId,
      })
      if (
        focusIntent && isCurrentBrowserFocusIntent(focusIntent) &&
        isBlankTabCreation &&
        options.focus !== 'chat-composer' &&
        options.focus !== 'preserve'
      ) {
        scheduleBlankTabAddressBarFocus(wc.id, { traceId })
        recordBenchmarkEvent('createActiveTab.focusScheduled', {
          focusTarget: 'address-bar',
          tabId: wc.id,
          traceId,
        })
      } else if (focusIntent && isCurrentBrowserFocusIntent(focusIntent)) {
        scheduleActiveContentViewFocus({
          focusMode: options.focus,
          reason: 'active-tab-create',
          targetTabId: wc.id,
          targetUrl: loadTarget,
        })
        recordBenchmarkEvent('createActiveTab.focusScheduled', {
          focusTarget: options.focus === 'chat-composer' ? 'chat-composer' : 'content-view',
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
    [webContentsReady, initialUrl, clearAutoLastTabReplacement, manager, workspaceModel, logTabSelectionDebug, activeContentViewRegistry, isLatestWorkspaceTabPinned, scheduleDeferredTabPresentationRefresh, stageActiveTabCursor, foldWorkspaceSplits, foldWorkspaceGroups, scheduleBlankTabAddressBarFocus, scheduleActiveContentViewFocus],
  )

  const createOrAdoptActiveTab = React.useCallback(
    async (
      rawValue?: string,
      options: {
        focus?: ActiveGuestFocusMode
        placement?: BrowserShellElectronWebContentsPlacement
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
          if (await keeper.adopt({
            onReserved: acceptOwnership,
            adoptSurface: (handle) => adoptWarmNewtabSurfaceNow(handle, {
              focus: options.focus,
              placement: options.placement,
            }),
          })) {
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
      const tabId = await createActiveTab(rawValue, {
        focus: options.focus,
        placement: options.placement,
      })
      options.onOutcome?.('created')
      recordBenchmarkEvent('warmNewtab.createOrAdopt.complete', {
        outcome: 'created',
        source: options.source ?? 'runtime',
        tabId,
      })
      return { outcome: 'created', tabId }
    },
    [adoptWarmNewtabSurfaceNow, createActiveTab],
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
    // Only the radius-core chat surface participates: the handshake resets a
    // stateful chat app, so shells whose newtab target is anything else
    // keep the cold path.
    const newtabTarget = withCurrentNewtabPresentation(
      resolveInternalPageAlias(initialUrl || ''),
      newtabPresentationSeed,
    )
    if (parseRadiusCoreSurfaceUrl(newtabTarget)?.surfaceName !== 'chat') return

    const keeper = new WarmNewtabSurfaceKeeper<WarmNewtabRuntimeHandle>({
      createSurface: () => manager.createDetachedWarmNewtabSurface(newtabTarget) as WarmNewtabRuntimeHandle,
      adoptSurface: (handle) => warmNewtabDepsRef.current.adoptWarmNewtabSurfaceNow(handle),
      installHostBridge: (handle) => installRadiusCoreSurfaceHostApiBridge(
        handle as Parameters<typeof installRadiusCoreSurfaceHostApiBridge>[0],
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
      const activationStartedAtMs = window.performance.now()
      const activationOutcome = workspaceModel.activateTab(tabId, {
        focusedCellId: requestedFocusedCellId,
        cause: { source: 'radius', label: 'runtime.switch-tab' },
      })
      const activation = activationOutcome?.nativeResult
      recordBenchmarkDuration('switchTab.nativeActivation', activationStartedAtMs, {
        activeTabId: activation?.activeTabId ?? null,
        acceptedRevision: activation?.acceptedRevision ?? null,
        success: activation?.success === true,
        tabId,
      })
      if (!activation?.success) {
        console.warn('[browser-shell] failed to activate native tab', {
          error: activation?.error,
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
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        activation.acceptedRevision,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        activation.acceptedLayoutRevision,
      )
      const nextLayout = benchmarkTime('switchTab.foldWorkspaceSplits.reducer', () => {
        return activationOutcome.snapshot.splits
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
        isLatestWorkspaceTabPinned(tabId),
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
        benchmarkTime('switchTab.stageActiveTabCursor', () => {
          stageActiveTabCursor(tabId)
        }, { tabId, tabCount: handles.length })
        foldWorkspaceSplits(nextLayout)
        setBrowser(projectedBrowserState)
      })
      // Native activation focuses the corresponding layout cell through
      // FocusTabLayoutForEmbedder and publishes that revision through the
      // layout observer. Writing the same layout here would create a second
      // native commit and another renderer update for one logical switch.
      scheduleActiveTabNavigationHistoryRefresh(targetHandle, tabId)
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
    [manager, logTabSelectionDebug, workspaceModel, isLatestWorkspaceTabPinned, scheduleActiveTabNavigationHistoryRefresh, scheduleActiveContentViewFocus, reconcileNativeWindowHandles, activeContentViewRegistry, foldWorkspaceSplits, stageActiveTabCursor],
  )

  const commitTabSlotActivation = React.useCallback((
    activationOutcome: WorkspaceAdjacentActivationOutcome | WorkspaceTabSlotActivationOutcome | null,
    switchStartedAtMs: number,
    benchmarkPrefix: 'switchAdjacentTabSlot' | 'switchIndexedTabSlot',
    focusReason: ActiveGuestFocusReason,
    detail: Record<string, unknown>,
  ) => {
    const activation = activationOutcome?.nativeResult
    recordBenchmarkDuration(`${benchmarkPrefix}.nativeActivation`, switchStartedAtMs, {
      activeTabId: activation?.activeTabId ?? null,
      acceptedRevision: activation?.acceptedRevision ?? null,
      changed: activation?.changed === true,
      ...detail,
      focusedCellId: activation?.focusedCellId ?? null,
      success: activation?.success === true,
    })
    if (!activation?.success || activation.activeTabId === null || !activationOutcome) {
      console.warn('[browser-shell] failed to activate native tab slot', {
        ...detail,
        error: activation?.error,
      })
      return
    }

    const tabId = activation.activeTabId
    const targetHandle = activation.handle
      ?? manager.list().find((handle) => handle.id === tabId)
      ?? null
    if (!targetHandle || targetHandle.isDestroyed) {
      console.warn('[browser-shell] native tab slot activation returned an unavailable tab', {
        ...detail,
        tabId,
      })
      return
    }
    ensureTabEventClientBinding(targetHandle)
    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      activation.acceptedRevision,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      activation.acceptedLayoutRevision,
    )

    const requestedCellId = activation.focusedCellId
    const nextLayout = benchmarkTime(`${benchmarkPrefix}.foldWorkspaceSplits.reducer`, () => {
      return activationOutcome.snapshot.splits
    }, {
      ...detail,
      focusedCellId: requestedCellId,
      tabId,
      tabCount: manager.list().length,
    })
    activeTabIdRef.current = tabId
    tabSlotsRef.current = nextLayout

    const projectedActiveTab = tabFromWebContents(
      targetHandle,
      tabId,
      manager.observedState(targetHandle),
      isLatestWorkspaceTabPinned(tabId),
      tabDisplayMetadataRef.current[tabId],
      { suppliedNavigationHistory: { snapshot: lastKnownNavigationHistoryByTabIdRef.current.get(tabId) } },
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
      stageActiveTabCursor(tabId)
      foldWorkspaceSplits(nextLayout)
      setBrowser(projectedBrowserState)
    })
    scheduleActiveTabNavigationHistoryRefresh(targetHandle, tabId)
    scheduleActiveContentViewFocus({
      reason: focusReason,
      targetTabId: tabId,
      targetUrl: targetHandle.url,
    })
    recordBenchmarkDuration(`${benchmarkPrefix}.total`, switchStartedAtMs, {
      ...detail,
      focusedCellId: nextLayout.focusedCellId,
      tabId,
      tabCount: manager.list().length,
    })
  }, [manager, isLatestWorkspaceTabPinned, scheduleActiveTabNavigationHistoryRefresh, scheduleActiveContentViewFocus, activeContentViewRegistry, stageActiveTabCursor, foldWorkspaceSplits])

  const switchToAdjacentTabSlot = React.useCallback((direction: -1 | 1) => {
    const switchStartedAtMs = window.performance.now()
    const activationOutcome = workspaceModel.activateAdjacentTabSlot(
      direction < 0 ? 'previous' : 'next',
    )
    commitTabSlotActivation(
      activationOutcome,
      switchStartedAtMs,
      'switchAdjacentTabSlot',
      'adjacent-slot-switch',
      { direction },
    )
  }, [commitTabSlotActivation, workspaceModel])

  const switchToTabSlot = React.useCallback((target: number | 'last') => {
    const switchStartedAtMs = window.performance.now()
    const activationOutcome = workspaceModel.activateTabSlot(target)
    commitTabSlotActivation(
      activationOutcome,
      switchStartedAtMs,
      'switchIndexedTabSlot',
      'indexed-slot-switch',
      { target },
    )
  }, [commitTabSlotActivation, workspaceModel])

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
        pinned: isLatestWorkspaceTabPinned(wc.id) || typed.pinned === true,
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
    [activeTabId, manager, tabGroups, isLatestWorkspaceTabPinned],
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
              webPreferences: radiusContentWebPreferences(),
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
        foldWorkspaceGroups((prev) => {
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
        webPreferences: radiusContentWebPreferences(),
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
                  handle,
                  index === restored.activeIndex,
                  nativeGroupIdForHandle(handle),
                  restored.snapshot.states.find((state) => state.id === handle.id),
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
        stageActiveTabCursor(restoredActiveId)
      }
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        restored.snapshot.layoutRevision,
      )
      const restoredGroups = restoreTabGroupsFromSnapshot(snapshot, restoredIds)
      const restoredGroupsFromNative = restoredNativeTabGroupsFromSession(
        restored.snapshot.handles,
        restored.snapshot.groups,
      )
      foldWorkspaceGroups((prev) => {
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
      foldWorkspaceSplits(cloneTabSlotsState(restored.snapshot.layout as TabSlotsState))
      refreshTabPresentation({}, restoredActiveId)
      return restoredIds
    },
    [newtabPresentationSeed, manager, allowChromeHistory, allowChromeSettings, allowChromeWebUI, foldWorkspaceGroups, foldWorkspaceSplits, refreshTabPresentation, stageActiveTabCursor],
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

  const projectTabGroupsAfterClose = React.useCallback((
    orderedTabIdsBeforeClose: readonly number[],
    closedTabIds: readonly number[],
  ): TabGroup[] => {
    if (closedTabIds.length === 0) return [...tabGroupsRef.current]
    const nextGroups = pruneTabGroupsAfterRemovingTabs(
      tabGroupsRef.current,
      orderedTabIdsBeforeClose,
      closedTabIds,
    )
    // Group mutations and close commands can occur within one render turn.
    // Keep the command cursor on the folded workspace generation so a
    // following Cmd+W cannot observe the previous membership/group order.
    tabGroupsRef.current = nextGroups
    foldWorkspaceGroups((current) => areTabGroupsEqual(current, nextGroups) ? current : nextGroups)
    return nextGroups
  }, [foldWorkspaceGroups])

  const presentAcceptedClose = React.useCallback((
    previousGroups: readonly TabGroup[],
    nextGroups: readonly TabGroup[],
    closedTabIds: readonly number[],
  ) => {
    const nextGroupIds = new Set(nextGroups.map((group) => group.id))
    presentAcceptedSidebarTabClose({
      activeTabId: activeTabIdRef.current,
      closedTabIds,
      removedGroupIds: previousGroups
        .filter((group) => !nextGroupIds.has(group.id))
        .map((group) => group.id),
    })
  }, [])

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

  const adoptNativeCloseSnapshot = React.useCallback(
    (
      result: BrowserShellElectronWebContentsCloseTabsResult,
      options: {
        activeTabId?: number | null
        reason?: string
        workspaceSnapshot?: WorkspaceSnapshot
      } = {},
    ): number | null => {
      const snapshot = result.snapshot
      const latestWorkspace = workspaceModelRef.current?.getLatest()
      const revision = Math.max(result.acceptedRevision, snapshot?.revision ?? 0)
      const layoutRevision = Math.max(result.acceptedLayoutRevision, snapshot?.layoutRevision ?? 0)
      if (latestWorkspace && (
        revision < latestWorkspace.nativeRevision ||
        (revision === latestWorkspace.nativeRevision && layoutRevision < latestWorkspace.nativeLayoutRevision)
      )) return activeTabIdRef.current
      const closedTabIdSet = new Set(result.closedTabIds)
      const authoritativeIds = options.workspaceSnapshot?.orderedTabIds ?? result.ids ?? snapshot?.ids ?? null
      if (result.closedTabIds.length > 0 && !authoritativeIds) {
        console.error('[browser-shell] rejected native close acknowledgement without authoritative order', {
          closedTabIds: result.closedTabIds,
          reason: options.reason ?? 'native-close-snapshot',
        })
        return activeTabIdRef.current
      }
      if (!authoritativeIds) return activeTabIdRef.current
      nativeSnapshotKnownRef.current = true
      nativeSnapshotIdsRef.current = [...authoritativeIds]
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
      const localSurvivorIds = authoritativeIds
      const localSurvivorIdSet = new Set(localSurvivorIds)
      const currentActiveStillOpen = activeTabIdRef.current !== null &&
          localSurvivorIdSet.has(activeTabIdRef.current)
        ? activeTabIdRef.current
        : null
      const requestedActiveTabId = options.workspaceSnapshot
        ? options.workspaceSnapshot.activeTabId
        : options.activeTabId !== undefined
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
      const activeProjectionChanged = activeTabIdRef.current !== nextActiveTabId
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
      const projectedLayout = options.workspaceSnapshot?.splits ??
        closeTabsPreservingActiveSlotIdentity(
          tabSlotsRef.current,
          result.closedTabIds,
          localSurvivorIds,
          nextActiveTabId,
        )
      const nextLayout = tabSlotsStateEqual(tabSlotsRef.current, projectedLayout)
        ? tabSlotsRef.current
        : projectedLayout
      const layoutProjectionChanged = nextLayout !== tabSlotsRef.current
      tabSlotsRef.current = nextLayout
      if (!options.workspaceSnapshot) {
        workspaceModelRef.current?.foldNativeCommit({
          revision: Math.max(result.acceptedRevision, snapshot?.revision ?? 0),
          layoutRevision: Math.max(result.acceptedLayoutRevision, snapshot?.layoutRevision ?? 0),
          ids: authoritativeIds,
          ...(snapshot ? { statesById: nativeSnapshotObservedStatesByIdRef.current } : {}),
          activeTabId: nextActiveTabId,
        }, { splits: nextLayout })
      }
      const projectedBrowserState = browserStateWithProjectedTabs(
        browserDebugRef.current,
        projectClosedTabs(browserDebugRef.current.tabs, result.closedTabIds, nextActiveTabId),
        nextActiveTabId,
      )
      browserDebugRef.current = projectedBrowserState
      unstable_batchedUpdates(() => {
        activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
          deferNotificationUntilBound: true,
        })
        if (activeProjectionChanged) stageActiveTabCursor(nextActiveTabId)
        if (layoutProjectionChanged) foldWorkspaceSplits(nextLayout)
        setBrowser(projectedBrowserState)
      })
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
    [logTabSelectionDebug, activeContentViewRegistry, stageActiveTabCursor, foldWorkspaceSplits],
  )

  const adoptMainNativeCloseCommit = React.useCallback((
    payload: NativeActiveTabCloseCommittedPayload,
  ): void => {
    if (!enabled || !webContentsReady || payload.result.closed !== true) return
    const tabId = Number(payload.request.tabId)
    if (!Number.isInteger(tabId) || tabId <= 0) return
    const startedAtMs = window.performance.now()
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

    // The manager is deliberately sparse: background successors may not have
    // a materialized renderer handle yet. Validate and project the compact
    // main-process ACK against the workspace model's complete native
    // membership instead of dropping it until the later canonical snapshot.
    const orderedTabIds = workspaceModel.getLatest().orderedTabIds
      .filter((id) => id !== tabId)
    if (activeTabId !== null && !orderedTabIds.includes(activeTabId)) {
      return
    }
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
    // Publish the model's accepted close before detaching the capability
    // handle. Any render caused by the normal manager fold therefore sees the
    // new workspace generation and cannot resolve the removed leaf.
    workspaceModel.publishCoherent()
    if (!manager.foldNativeSnapshotOrder(orderedTabIds)) {
      return
    }
    presentAcceptedSidebarTabClose({
      activeTabId,
      closedTabIds: [tabId],
      removedGroupIds: [],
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
    workspaceModel,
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
      const orderTraceId = createProjectGroupOrderTraceId('close-tab')
      const tabCloseGroupDebugEnabled = isTabCloseGroupDebugEnabled()
      const sidebarDragDebugEnabled = isSidebarDragDebugEnabled()
      try {
        // The manager deliberately keeps a sparse set of materialized
        // handles. Window cardinality and ordering belong to Chromium, so use
        // one native snapshot for the entire close decision. Counting local
        // handles here made an active project tab look like the final window
        // tab and incorrectly created an ungrouped replacement.
        const closeBaseSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot()
        const orderedTabIdsBeforeClose = [...closeBaseSnapshot.ids]
        if (!orderedTabIdsBeforeClose.includes(tabId)) return false
        logProjectGroupOrderDebug(orderTraceId, 'runtime-command', 'close-tab:start', {
          groupsBefore: summarizeProjectGroupOrder(tabGroupsRef.current, orderedTabIdsBeforeClose),
          nativeSnapshotBefore: summarizeProjectGroupNativeSnapshot(closeBaseSnapshot),
          tabId,
        })
        const knownTabs = manager.list()
        const snapshotStatesById = new Map<number, WebContentsObservedState>(
          closeBaseSnapshot.states.map((state) => [
            state.id,
            state as WebContentsObservedState,
          ]),
        )
        const targetTab = knownTabs.find((wc) => wc.id === tabId) ??
          getCurrentWindowWebContentsHandlesById(
            [tabId],
            knownTabs,
            snapshotStatesById,
          )?.[0] ?? null

        if (orderedTabIdsBeforeClose.length <= 1) {
          const onlyTab = targetTab
          if (!onlyTab) return false
          const recentlyClosedRequest = isPrintPreviewUrl(onlyTab.url)
            ? null
            : recentlyClosedTabRequestForHandle(onlyTab, 0)
          const closeOutcome = await workspaceModel.closeActiveTab({
            activeTabId: tabId,
            cause: {
              source: 'radius',
              label: 'runtime.close-tab.last',
              ...(orderTraceId ? { operationId: orderTraceId } : {}),
            },
            closeWindowOnLastTab,
            beforeClose: (_closingTabId, context) => {
              if (context.phase === 'beforeunload-retry') {
                stashRecentlyClosedTabForRestore(onlyTab, recentlyClosedRequest)
              }
              return recentlyClosedRequest?.restoreToken
                ? { restoreToken: recentlyClosedRequest.restoreToken }
                : undefined
            },
          })
          if (!closeOutcome || !closeOutcome.closedTabIds.includes(tabId)) return false
          void recordRecentlyClosedTabRequest(recentlyClosedRequest)
          adoptNativeCloseSnapshot(closeOutcome.closeResult, {
            reason: 'close-last-tab',
            workspaceSnapshot: closeOutcome.snapshot,
          })
          const previousGroups = tabGroupsRef.current
          const nextGroups = closeOutcome.snapshot.groups
          tabGroupsRef.current = nextGroups
          foldWorkspaceGroups((current) => areTabGroupsEqual(current, nextGroups) ? current : [...nextGroups])
          presentAcceptedClose(previousGroups, nextGroups, [tabId])
          logProjectGroupOrderDebug(orderTraceId, 'runtime-command', 'close-tab:committed', {
            closedTabIds: closeOutcome.closedTabIds,
            groupsAfter: summarizeProjectGroupOrder(nextGroups, closeOutcome.snapshot.orderedTabIds),
            tabId,
          })
          if (closeOutcome.lastTabDisposition === 'close-window') {
            window.close()
            return true
          }
          const existingReplacement = manager.list()[0] ?? null
          const replacement = existingReplacement
            ? { outcome: 'adopted' as const, tabId: existingReplacement.id }
            : await createOrAdoptActiveTab(undefined, { source: 'last-tab-replacement' })
          const replacementTabId = replacement.tabId
          if (replacementTabId === null) return true
          workspaceModel.markAutoLastTabReplacement(replacementTabId)
          logTabSelectionDebug('auto-last-tab-replacement.mark', {
            replacementTabId,
            sourceTabId: tabId,
          })
          setEditingTabGroupId((current) => {
            const sourceGroup = tabGroupsRef.current.find((group) => group.tabIds.includes(tabId))
            return current === sourceGroup?.id ? null : current
          })
          return true
        }

        const index = orderedTabIdsBeforeClose.indexOf(tabId)
        const wc = targetTab
        if (!wc) {
          return false
        }
        const currentActiveTabId = activeTabIdRef.current
        const currentTabSlots = tabSlotsRef.current
        const currentTabGroups = tabGroupsRef.current
        const closingActiveTab = currentActiveTabId === tabId
        let nextActiveTabId = currentActiveTabId
        const sourceGroup = currentTabGroups.find((group) => group.tabIds.includes(tabId))
        // #region DEBUG
        const closingSlotBeforeClose = tabCloseGroupDebugEnabled
          ? summarizeTabSlotForCloseGroupDebug(currentTabSlots, tabId)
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
            activeTabId: currentActiveTabId,
            closingActiveTab,
            closingSlotBeforeClose,
            handlesBefore: summarizeTabHandlesForGroupDebug(manager, closeDebugFocusTabIds),
            modelGroupsBefore: summarizeTabGroupsForCloseGroupDebug(currentTabGroups, closeDebugFocusTabIds),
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
        if (sidebarDragDebugEnabled) {
          logSidebarDragDebug('runtime:close-tab:start', {
            activeTabId: currentActiveTabId,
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
        const closeOutcome = await workspaceModel.closeTabs([tabId], {
          cause: {
            source: 'radius',
            label: 'runtime.close-tab',
            ...(orderTraceId ? { operationId: orderTraceId } : {}),
          },
        })
        if (!closeOutcome || !closeOutcome.closedTabIds.includes(tabId)) return false
        const closeResult = closeOutcome.closeResult
        nextActiveTabId = closeOutcome.snapshot.activeTabId
        void recordRecentlyClosedTabRequest(recentlyClosedRequest)
        if (sourceGroup?.tabIds.length === 1) {
          setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
        }
        // The close carried nextActiveTab, so native committed Radius's
        // successor atomically with the close — no post-adopt highlight
        // reconcile is needed.
        const nativeActiveTabId = adoptNativeCloseSnapshot(closeResult, {
          reason: 'close-tab',
          workspaceSnapshot: closeOutcome.snapshot,
        })
        if (sidebarDragDebugEnabled) {
          logSidebarDragDebug('runtime:close-tab:state-commit', {
            managerOrderAfterNativeClose: manager.list().map((handle) => handle.id),
            nextActiveTabId: nativeActiveTabId,
            sourceGroup: sourceGroup ? summarizeRuntimeTabGroupsDetailed([sourceGroup])[0] : null,
            tabId,
          })
        }
        const previousGroups = tabGroupsRef.current
        const nextGroups = closeOutcome.snapshot.groups
        tabGroupsRef.current = nextGroups
        foldWorkspaceGroups((current) => areTabGroupsEqual(current, nextGroups) ? current : [...nextGroups])
        presentAcceptedClose(previousGroups, nextGroups, [tabId])
        logProjectGroupOrderDebug(orderTraceId, 'runtime-command', 'close-tab:committed', {
          closedTabIds: closeOutcome.closedTabIds,
          groupsAfter: summarizeProjectGroupOrder(nextGroups, closeOutcome.snapshot.orderedTabIds),
          nativeCloseResult: summarizeProjectGroupNativeSnapshot(closeOutcome.closeResult.snapshot),
          tabId,
        })
        if (tabCloseGroupDebugEnabled) {
          // #region DEBUG
          logTabCloseGroupDebug('H2', 'close-tab:prune-groups-after-native-close', {
            handlesAfterNativeClose: summarizeTabHandlesForGroupDebug(manager, closeDebugFocusTabIds),
            modelGroupsAfterPrune: summarizeTabGroupsForCloseGroupDebug(nextGroups, closeDebugFocusTabIds),
            modelGroupsBeforePrune: summarizeTabGroupsForCloseGroupDebug(currentTabGroups, closeDebugFocusTabIds),
            nativeGroupsAfterNativeClose: summarizeNativeTabGroupsForDebug(manager.list()[0] ?? null),
            orderedTabIdsBeforeClose,
            removedTabIds: [tabId],
            splitMateTabIdsBeforeClose,
            tabId,
          })
          // #endregion DEBUG
        }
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
        closingTabIdsRef.current.delete(tabId)
      }
    },
    [adoptNativeCloseSnapshot, closeWindowOnLastTab, createOrAdoptActiveTab, foldWorkspaceGroups, logTabSelectionDebug, manager, presentAcceptedClose, recentlyClosedTabRequestForHandle, recordRecentlyClosedTabRequest, stashRecentlyClosedTabForRestore, workspaceModel],
  )

  const closeActiveTab = React.useCallback(async (): Promise<boolean> => {
    const interactionStartedAtMs = window.performance.now()
    const tabsBeforeClose = manager.list()
    const orderTraceId = createProjectGroupOrderTraceId('close-active-tab')
    const traceId = beginBenchmarkInteractionTrace('tabs.close-active', {
      activeTabId: activeTabIdRef.current,
      tabCountBefore: tabsBeforeClose.length,
    })
    const preflightStartedAtMs = window.performance.now()
    const refreshedTabsBeforeClose = manager.list()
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
    logProjectGroupOrderDebug(orderTraceId, 'runtime-command', 'close-active-tab:start', {
      groupsBefore: summarizeProjectGroupOrder(
        tabGroupsRef.current,
        browserDebugRef.current.tabs.map((tab) => tab.tabId),
      ),
      tabId: fallbackActiveTabId,
    })
    let lastTabDisposition: WorkspaceLastTabDisposition = 'none'

    const recentlyClosedRequestsByTabId = new Map<number, BrowserShellRecentlyClosedTabRecordRequest | null>()
    const sourceGroupsByTabId = new Map<number, TabGroup | null>()
    let intendedSuccessorTabId: number | null = null
    let workspaceCloseOutcome: Awaited<ReturnType<TabWorkspaceModel['closeActiveTab']>> = null
    const closingTabIds = new Set<number>()
    let closeResult: BrowserShellElectronWebContentsCloseTabsResult
    try {
      const managerCloseStartedAtMs = window.performance.now()
      workspaceCloseOutcome = await workspaceModel.closeActiveTab({
        activeTabId: fallbackActiveTabId,
        cause: {
          source: 'radius',
          label: 'runtime.close-active-tab',
          operationId: orderTraceId ?? traceId,
        },
        closeWindowOnLastTab,
        beforeClose: (tabId, context) => {
          const wc = manager.list().find((candidate) => candidate.id === tabId) ?? closeTarget.handle
          recordBenchmarkEvent('closeActiveTab.beforeClose', {
            phase: context.phase,
            tabId,
            tabIndex: context.tabIndex,
            traceId,
          })
          closingTabIds.add(tabId)
          closingTabIdsRef.current.add(tabId)
          const request = isPrintPreviewUrl(wc.url)
            ? null
            : {
                ...recentlyClosedTabRequestForHandle(wc, context.tabIndex),
                active: true,
              }
          recentlyClosedRequestsByTabId.set(tabId, request)
          sourceGroupsByTabId.set(
            tabId,
            tabGroupsRef.current.find((group) => group.tabIds.includes(tabId)) ?? null,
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
      if (!workspaceCloseOutcome) {
        throw new Error('workspace model could not resolve the active close command')
      }
      closeResult = workspaceCloseOutcome.closeResult
      intendedSuccessorTabId = workspaceCloseOutcome.plannedSuccessorTabId
      lastTabDisposition = workspaceCloseOutcome.lastTabDisposition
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
      // Blocked close: the tab survives and Radius's active never moved off it,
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
      ...(workspaceCloseOutcome ? { workspaceSnapshot: workspaceCloseOutcome.snapshot } : {}),
    })
    const previousGroups = tabGroupsRef.current
    const nextGroups = workspaceCloseOutcome?.snapshot.groups ?? previousGroups
    tabGroupsRef.current = nextGroups
    foldWorkspaceGroups((current) => areTabGroupsEqual(current, nextGroups) ? current : [...nextGroups])
    presentAcceptedClose(previousGroups, nextGroups, closedTabIds)
    logProjectGroupOrderDebug(orderTraceId, 'runtime-command', 'close-active-tab:committed', {
      closedTabIds,
      groupsAfter: summarizeProjectGroupOrder(
        nextGroups,
        workspaceCloseOutcome?.snapshot.orderedTabIds ?? [],
      ),
      nativeCloseResult: summarizeProjectGroupNativeSnapshot(closeResult.snapshot),
      tabId: fallbackActiveTabId,
    })
    recordBenchmarkDuration('closeActiveTab.postCloseState', postCloseStateStartedAtMs, {
      closedTabIds,
      traceId,
    })
    if (lastTabDisposition === 'close-window') {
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
    if (lastTabDisposition === 'replace') {
      const replacementStartedAtMs = window.performance.now()
      const existingReplacement = manager.list()[0] ?? null
      const replacement = existingReplacement
        ? { outcome: 'adopted' as const, tabId: existingReplacement.id }
        : await createOrAdoptActiveTab(undefined, { source: 'last-tab-replacement' })
      const replacementTabId = replacement.tabId
      if (replacementTabId !== null) {
        workspaceModel.markAutoLastTabReplacement(replacementTabId)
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
    }
    recordBenchmarkDuration('closeActiveTab.total', interactionStartedAtMs, {
      closedTabIds,
      result: lastTabDisposition === 'replace' ? 'closed-last-tab-replaced' : 'closed',
      traceId,
    })
    endBenchmarkInteractionTrace(traceId, {
      closedTabIds,
      result: lastTabDisposition === 'replace' ? 'closed-last-tab-replaced' : 'closed',
    })
    return true
  }, [adoptNativeCloseSnapshot, cancelActiveAddressBarForTabLifecycle, closeWindowOnLastTab, createOrAdoptActiveTab, foldWorkspaceGroups, logTabSelectionDebug, manager, presentAcceptedClose, recentlyClosedTabRequestForHandle, recordRecentlyClosedTabRequest, resolveCloseActiveTabTarget, stashRecentlyClosedTabForRestore, workspaceModel])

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

      const workspaceBeforeClose = workspaceModel.getLatest()
      const nativeSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot()
      const observedStatesById = new Map<number, WebContentsObservedState>(
        nativeSnapshot.states.map((state) => [state.id, state as WebContentsObservedState]),
      )
      const liveClosingTabIds = workspaceBeforeClose.orderedTabIds.filter((tabId) =>
        closingTabIdSet.has(tabId))
      const handlesToClose = getCurrentWindowWebContentsHandlesById(
        liveClosingTabIds,
        manager.list(),
        observedStatesById,
      )
      if (!handlesToClose || handlesToClose.length === 0) return null

      const recentlyClosedRequestsByTabId = new Map<number, BrowserShellRecentlyClosedTabRecordRequest | null>()
      handlesToClose.forEach((handle) => {
        const request = isPrintPreviewUrl(handle.url)
          ? null
          : recentlyClosedTabRequestForHandle(
              handle,
              workspaceBeforeClose.orderedTabIds.indexOf(handle.id),
            )
        recentlyClosedRequestsByTabId.set(handle.id, request)
        stashRecentlyClosedTabForRestore(handle, request)
        closingTabIdsRef.current.add(handle.id)
      })

      try {
        const outcome = await workspaceModel.closeTabs(liveClosingTabIds, {
          cause: { source: 'radius', label },
        })
        if (!outcome) return null
        const result = outcome.closeResult
        const closedTabIds = result.closedTabIds.filter((tabId) => closingTabIdSet.has(tabId))
        for (const closedTabId of closedTabIds) {
          void recordRecentlyClosedTabRequest(recentlyClosedRequestsByTabId.get(closedTabId) ?? null)
        }
        if (closedTabIds.length > 0) {
          adoptNativeCloseSnapshot(result, {
            reason: label,
            workspaceSnapshot: outcome.snapshot,
          })
          const previousGroups = tabGroupsRef.current
          const nextGroups = outcome.snapshot.groups
          tabGroupsRef.current = nextGroups
          foldWorkspaceGroups((current) => areTabGroupsEqual(current, nextGroups) ? current : [...nextGroups])
          presentAcceptedClose(previousGroups, nextGroups, closedTabIds)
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
    [adoptNativeCloseSnapshot, foldWorkspaceGroups, manager, presentAcceptedClose, recentlyClosedTabRequestForHandle, recordRecentlyClosedTabRequest, stashRecentlyClosedTabForRestore, workspaceModel],
  )

  useManagedWebContentsEvent(manager, 'close', (wc) => {
    void closeTab(wc.id)
  })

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

  const presentWorkspaceSplitSnapshot = React.useCallback((
    snapshot: ReturnType<TabWorkspaceModel['getLatest']>,
  ) => {
    manager.foldNativeSnapshotOrder(snapshot.orderedTabIds)
    acceptedNativeTabRevisionRef.current = Math.max(
      acceptedNativeTabRevisionRef.current,
      snapshot.nativeRevision,
    )
    acceptedNativeLayoutRevisionRef.current = Math.max(
      acceptedNativeLayoutRevisionRef.current,
      snapshot.nativeLayoutRevision,
    )
    const nextLayout = snapshot.splits
    const nextGroups = snapshot.groups as TabGroup[]
    const nextActiveTabId = snapshot.activeTabId
    tabSlotsRef.current = nextLayout
    tabGroupsRef.current = nextGroups
    activeTabIdRef.current = nextActiveTabId
    flushSync(() => {
      foldWorkspaceSplits(nextLayout)
      foldWorkspaceGroups(nextGroups)
      stageActiveTabCursor(nextActiveTabId)
    })
  }, [manager, foldWorkspaceSplits, foldWorkspaceGroups, stageActiveTabCursor])

  const splitTabWithTab = React.useCallback(
    async (tabId: number, direction: SplitDirection = 'right', options: SplitTabWithTabOptions = {}) => {
      const hasTab = manager.list().some((wc) => wc.id === tabId)
      const initialLayout = tabSlotsRef.current
      const focusedBefore = getFocusedLeaf(initialLayout)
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
        const target = resolveTargetUrl('', initialUrl)
        if (!target) return
        const loadTarget = withCurrentNewtabPresentation(
          resolveInternalPageAlias(target),
          newtabPresentationSeed,
        )
        clearAutoLastTabReplacement('split-tab-created')
        // The native split-drop intent names the side the dragged/source tab should
        // occupy; it stays anchored here, so the blank partner takes the opposite half.
        const outcome = workspaceModel.splitWithNewTab(splitDropAnchorTabId, loadTarget, {
          direction,
          activeTab: 'created',
          cause: { source: 'radius', label: 'runtime.split-tab-with-tab.blank-partner' },
        })
        if (!outcome) return
        presentWorkspaceSplitSnapshot(outcome.snapshot)
        refreshTabPresentation({}, outcome.tabId)
        return
      }
      if (anchorTabId === null || anchorTabId === tabId) {
        const siblingAnchorTabId = anchorTabId === tabId
          ? resolveSiblingAnchorForSplitDrop(initialLayout, tabId, direction)
          : null
        if (siblingAnchorTabId !== null) {
          anchorTabId = siblingAnchorTabId
        } else {
          const target = resolveTargetUrl('', initialUrl)
          if (!target) return
          const loadTarget = withCurrentNewtabPresentation(
            resolveInternalPageAlias(target),
            newtabPresentationSeed,
          )
          clearAutoLastTabReplacement('split-tab-created')
          const outcome = workspaceModel.splitWithNewTab(tabId, loadTarget, {
            direction: oppositeSplitDirection(direction),
            activeTab: 'anchor',
            cause: { source: 'radius', label: 'runtime.split-tab-with-tab.blank-anchor' },
          })
          if (!outcome) return
          presentWorkspaceSplitSnapshot(outcome.snapshot)
          refreshTabPresentation({}, tabId)
          return
        }
      }
      const outcome = workspaceModel.splitTabs(anchorTabId, [tabId], {
        direction,
        activeTabId: tabId,
        cause: { source: 'radius', label: 'runtime.split-tab-with-tab' },
      })
      if (!outcome) return
      presentWorkspaceSplitSnapshot(outcome.snapshot)
      refreshTabPresentation({}, tabId)
    },
    [
      activeContentViewRegistry,
      clearAutoLastTabReplacement,
      initialUrl,
      manager,
      newtabPresentationSeed,
      presentWorkspaceSplitSnapshot,
      refreshTabPresentation,
      workspaceModel,
    ],
  )

  const splitTabWithNewTab = React.useCallback(
    async (direction: SplitDirection = 'right') => {
      const initialLayout = tabSlotsRef.current
      const anchorTabId = getFocusedLeaf(initialLayout)?.tabId ?? activeTabIdRef.current
      const target = resolveTargetUrl('', initialUrl)
      if (!target) {
        return null
      }
      clearAutoLastTabReplacement('split-tab-created')
      const anchor = anchorTabId === null
        ? null
        : manager.list().find((handle) => handle.id === anchorTabId) ?? null
      if (!anchor) {
        const createOutcome = await workspaceModel.createActiveTab(target, {
          cause: { source: 'radius', label: 'runtime.split-tab-with-new-tab.no-anchor' },
        })
        if (!createOutcome) return null
        const tabId = createOutcome.tabId
        presentWorkspaceSplitSnapshot(createOutcome.snapshot)
        refreshTabPresentation({}, tabId)
        return tabId
      }

      const outcome = workspaceModel.splitWithNewTab(anchor.id, target, {
        direction,
        activeTab: 'created',
        cause: { source: 'radius', label: 'runtime.split-tab-with-new-tab' },
      })
      if (!outcome) return null
      const tabId = outcome.tabId
      presentWorkspaceSplitSnapshot(outcome.snapshot)
      refreshTabPresentation({}, tabId)
      return tabId
    },
    [
      clearAutoLastTabReplacement,
      initialUrl,
      manager,
      presentWorkspaceSplitSnapshot,
      refreshTabPresentation,
      workspaceModel,
    ],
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
      const splitUrl = buildSplitTabUrl(rawValue)
      const anchor = anchorTabId === null
        ? null
        : manager.list().find((handle) => handle.id === anchorTabId) ?? null
      clearAutoLastTabReplacement('split-tab-created')
      const outcome = anchor
        ? workspaceModel.splitWithNewTab(anchor.id, splitUrl, {
            direction,
            activeTab: 'created',
            cause: { source: 'radius', label: 'runtime.split-tab-with-url' },
          })
        : await workspaceModel.createActiveTab(splitUrl, {
            cause: { source: 'radius', label: 'runtime.split-tab-with-url.no-anchor' },
          })
      if (!outcome) return null
      const tabId = outcome.tabId
      const wc = manager.list().find((handle) => handle.id === tabId) ?? null
      if (!wc) throw new Error('workspace split create did not attach its WebContents handle')
      const transferUrl = terminalTransferUrlWithOwner(splitUrl, tabId)
      if (transferUrl) {
        await Promise.resolve(wc.loadURL(resolveInternalPageAlias(transferUrl))).catch((error) => {
          console.error('[browser-shell] failed to apply terminal split owner url', error)
        })
      }
      presentWorkspaceSplitSnapshot(outcome.snapshot)
      refreshTabPresentation({}, tabId)
      return tabId
    },
    [
      clearAutoLastTabReplacement,
      manager,
      presentWorkspaceSplitSnapshot,
      refreshTabPresentation,
      workspaceModel,
    ],
  )
  openUrlInSplitRef.current = (url, options) => splitTabWithUrl(url, 'right', options)

  const separateTabFromSplit = React.useCallback(
    async (tabId: number) => {
      const targetHandle = manager.list().find((handle) => handle.id === tabId) ?? null
      if (!targetHandle) return

      const sourceSlot = findSlotContainingTab(tabSlotsRef.current, tabId)
      if (!sourceSlot || visibleTabIds(sourceSlot.root).length <= 1) return

      const outcome = workspaceModel.unsplitTab(tabId, {
        closeEmptyWindow: false,
        cause: { source: 'radius', label: 'runtime.separate-tab-from-split' },
      })
      if (!outcome) return
      presentWorkspaceSplitSnapshot(outcome.snapshot)
      refreshTabPresentation({}, tabId)
    },
    [manager, presentWorkspaceSplitSnapshot, refreshTabPresentation, workspaceModel],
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
      const beforeLayoutRevision = workspaceModel.getLatest().nativeLayoutRevision
      const outcome = workspaceModel.moveSplitTab(tabId, direction, {
        source: 'radius',
        label: 'runtime.move-split-tab',
      })
      if (!outcome || outcome.snapshot.nativeLayoutRevision === beforeLayoutRevision) return
      const nextLayout = outcome.snapshot.splits
      presentWorkspaceSplitSnapshot(outcome.snapshot)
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
      refreshTabPresentation({}, tabId)
    },
    [
      activeContentViewRegistry,
      manager,
      presentWorkspaceSplitSnapshot,
      refreshTabPresentation,
      workspaceModel,
    ],
  )

  const focusSplitCell = React.useCallback(
    async (cellId: string, options: SplitCellFocusOptions = {}) => {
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
      const targetTabId = currentTargetLeaf?.tabId ?? null
      if (targetTabId === null) {
        recordBenchmarkDuration('focusSplitCell.missingTargetTab', focusStartedAtMs, {
          cellId,
          tabCount: handles.length,
        })
        return
      }
      const targetHandle = handles.find((handle) => handle.id === targetTabId) as BrowserWebContentsHandle | undefined
      const alreadyFocused =
        currentLayout.focusedCellId === cellId &&
        activeTabIdRef.current === targetTabId
      if (alreadyFocused) {
        recordBenchmarkDuration('focusSplitCell.alreadyFocused', focusStartedAtMs, {
          activeTabId: activeTabIdRef.current,
          cellId,
          focusOrigin: options.origin ?? 'host-intent',
          tabCount: handles.length,
        })
        return
      }

      const shouldFocusGuest = options.origin !== 'native-guest-focus'
      const focusedContentView = activeContentViewRegistry.getCell(cellId)
      // Host pointer/focus intent must transfer native input ownership before
      // React/native tab-state churn so the initiating event reaches the guest.
      // A native guest-focus notification is already proof of that ownership;
      // calling focusGuest() in response would create a feedback loop.
      const focusedGuest = shouldFocusGuest && (
        focusTerminalContentView(
          asTerminalFocusTarget(focusedContentView ?? targetHandle),
          targetHandle?.url ?? null,
          { expectedWebContentsId: targetTabId },
        ) || focusContentViewGuest(focusedContentView)
      )
      const focusMode = resolveActiveGuestFocusMode(undefined, targetHandle?.url)
      let postedComposerFocus = false
      if (
        shouldFocusGuest &&
        focusMode === 'chat-composer' &&
        targetHandle &&
        !targetHandle.isDestroyed
      ) {
        publishBrowserFocusIntent(targetHandle, requestBrowserFocus(targetTabId, 'chat-composer'))
        postedComposerFocus = true
      }
      recordBenchmarkEvent('focusSplitCell.focusGuest', {
        cellId,
        focusMode,
        focusedGuest,
        focusOrigin: options.origin ?? 'host-intent',
        hasContentView: Boolean(focusedContentView),
        postedComposerFocus,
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
      if (workspaceModel.getLatest().splits !== currentLayout) {
        workspaceModel.foldWorkspaceChange({ splits: currentLayout })
      }
      const activationStartedAtMs = window.performance.now()
      const activationOutcome = workspaceModel.activateTab(targetTabId, {
        focusedCellId: cellId,
        cause: { source: 'radius', label: 'runtime.focus-split-cell' },
      })
      const activation = activationOutcome?.nativeResult
      recordBenchmarkDuration('focusSplitCell.nativeActivation', activationStartedAtMs, {
        activeTabId: activation?.activeTabId ?? null,
        acceptedRevision: activation?.acceptedRevision ?? null,
        cellId,
        success: activation?.success === true,
        tabId: targetTabId,
      })
      if (!activation?.success || activation.activeTabId !== targetTabId || !activationOutcome) {
        recordBenchmarkDuration('focusSplitCell.nativeActivationRejected', focusStartedAtMs, {
          acknowledgedTabId: activation?.activeTabId ?? null,
          cellId,
          success: activation?.success === true,
          tabId: targetTabId,
        })
        return
      }
      acceptedNativeTabRevisionRef.current = Math.max(
        acceptedNativeTabRevisionRef.current,
        activation.acceptedRevision,
      )
      acceptedNativeLayoutRevisionRef.current = Math.max(
        acceptedNativeLayoutRevisionRef.current,
        activation.acceptedLayoutRevision,
      )
      const committedLayout = activationOutcome.snapshot.splits
      tabSlotsRef.current = committedLayout
      activeTabIdRef.current = targetTabId
      const projectedActiveTab = tabFromWebContents(
        targetHandle,
        targetTabId,
        manager.observedState(targetHandle),
        isLatestWorkspaceTabPinned(targetTabId),
        tabDisplayMetadataRef.current[targetTabId],
      )
      const projectedBrowserState = browserStateWithProjectedActiveTab(
        browserDebugRef.current,
        projectedActiveTab,
      )
      browserDebugRef.current = projectedBrowserState
      unstable_batchedUpdates(() => {
        activeContentViewRegistry.setActiveCellId(committedLayout.focusedCellId, {
          deferNotificationUntilBound: true,
        })
        foldWorkspaceSplits(committedLayout)
        benchmarkTime('focusSplitCell.stageActiveTabCursor', () => {
          stageActiveTabCursor(targetTabId)
        }, {
          cellId,
          tabCount: handles.length,
          tabId: targetTabId,
        })
        setBrowser(projectedBrowserState)
      })
      recordBenchmarkDuration('focusSplitCell.total', focusStartedAtMs, {
        cellId,
        tabCount: handles.length,
        tabId: targetTabId,
      })
    },
    [manager, activeContentViewRegistry, workspaceModel, isLatestWorkspaceTabPinned, foldWorkspaceSplits, stageActiveTabCursor],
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
      source: 'radius',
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

  workspaceModel.bindNativeCapabilities({
    applyTransaction: applyNativeTabTransactionAndSync,
    applyTransactionAsync: applyNativeTabTransactionAsync,
    readNativeSnapshot: () => getWebContentsNamespace().getCurrentWindowSnapshot(),
    resolveLiveNativeGroupId: resolveLiveNativeTabGroupId,
    deleteNativeGroup: deleteNativeGroupById,
    closeActiveTab: async ({
      activeTabId,
      nextActiveTabId,
      cause,
      beforeClose,
      expectedRevision,
    }) => {
      const result = await manager.requestCloseActiveTab({
        activeTabId,
        nextActiveTabId,
        cause,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
        ...(beforeClose
          ? {
              beforeClose: (wc, context) => beforeClose(wc.id, context),
            }
          : {}),
      })
      return result.closeResult
    },
    closeTabs: async ({ tabIds, nextActiveTabId, cause, expectedRevision }) => {
      const nativeSnapshot = getWebContentsNamespace().getCurrentWindowSnapshot()
      const observedStatesById = new Map<number, WebContentsObservedState>(
        nativeSnapshot.states.map((state) => [state.id, state as WebContentsObservedState]),
      )
      const handles = getCurrentWindowWebContentsHandlesById(
        tabIds,
        manager.list(),
        observedStatesById,
      )
      if (!handles || handles.length !== tabIds.length) {
        throw new Error('workspace close could not resolve every native tab handle')
      }
      return manager.requestCloseTabs(handles, {
        nextActiveTab: nextActiveTabId ?? undefined,
        cause,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      })
    },
    createActiveTab: async (url, options) => {
      const result = await manager.requestCreateActiveTab(url, options)
      return {
        tabId: result.tab.id,
        groupId: result.groupId,
        activeTabId: result.activeTabId,
        acceptedRevision: result.acceptedRevision,
        acceptedLayoutRevision: result.acceptedLayoutRevision,
        snapshot: result.snapshot,
        snapshotDeferred: result.snapshotDeferred,
        ids: result.ids,
        index: result.index,
        state: manager.observedState(result.tab),
        timing: result.timing,
      }
    },
    createGroupedTab: (options) => {
      const result = getWebContentsNamespace().createGroupedTab(options)
      if (!manager.has(result.tab)) {
        manager.adopt(result.tab, {
          active: result.activeTabId === result.tab.id,
          index: result.index,
          initialObservedState: result.state,
          seedFromNative: false,
        })
      }
      return {
        tabId: result.tab.id,
        groupId: result.groupId,
        activeTabId: result.activeTabId,
        acceptedRevision: result.acceptedRevision,
        acceptedLayoutRevision: result.acceptedLayoutRevision,
        snapshotDeferred: result.snapshotDeferred,
        index: result.index,
        state: result.state ?? manager.observedState(result.tab),
        timing: result.timing,
      }
    },
    promoteActiveTab: (tabId, options) => {
      const handle = getWebContentsNamespace().fromId(tabId)
      if (!handle || handle.isDestroyed) {
        throw new Error('workspace warm promotion could not resolve its WebContents handle')
      }
      const result = manager.adoptWarmNewtabSurface(handle, {
        cause: options.cause,
        placement: options.placement,
      })
      return {
        tabId,
        acceptedRevision: result.acceptedRevision,
        acceptedLayoutRevision: result.acceptedLayoutRevision,
        ids: result.ids,
        index: result.index,
        state: manager.observedState(handle),
      }
    },
    activateTab: (tabId, cause, expectedRevision) => {
      const handle = getWebContentsNamespace().fromId(tabId)
        ?? manager.list().find((candidate) => candidate.id === tabId)
        ?? null
      if (!handle || handle.isDestroyed) {
        return {
          success: false,
          error: 'workspace activation could not resolve its WebContents handle',
          handle: null,
          activeTabId: null,
          acceptedRevision: workspaceModel.getLatest().nativeRevision,
          acceptedLayoutRevision: workspaceModel.getLatest().nativeLayoutRevision,
        }
      }
      return getWebContentsNamespace().activateTab(handle, {
        cause,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      })
    },
    activateAdjacentTabSlot: (direction) =>
      getWebContentsNamespace().activateAdjacentTabSlot(direction),
    activateTabSlot: (target) =>
      getWebContentsNamespace().activateTabSlot(target),
    splitWithNewTab: (anchorTabId, url, options) => {
      const anchor = manager.list().find((handle) => handle.id === anchorTabId) ?? null
      if (!anchor || anchor.isDestroyed) {
        throw new Error('workspace split create could not resolve its anchor tab')
      }
      const result = manager.splitWithNewTab(anchor, url, {
        direction: options.direction,
        activeTab: options.activeTab,
        ...(options.expectedRevision !== undefined
          ? { expectedRevision: options.expectedRevision }
          : {}),
        ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
        ...(options.size !== undefined ? { size: options.size } : {}),
      })
      return {
        tabId: result.tab.id,
        acceptedRevision: result.snapshot.revision,
        acceptedLayoutRevision: result.snapshot.layoutRevision,
        snapshot: result.snapshot,
      }
    },
  })

  const openAutomationProjectChat = React.useCallback(async (
    request: AutomationProjectChatOpenRequest,
  ): Promise<number | null> => {
    if (!onAutomationProjectChatCreated) {
      throw automationFailure('CAPABILITY_UNAVAILABLE', 'Project-aware chat opening is unavailable')
    }

    const workspace = await resolveAutomationWorkspaceDescriptor(request.projectPath)
    const projectId = projectIdForRootPath(workspace.rootPath)
    const currentGroups = workspaceModel.getLatest().groups
    const matchingProjectGroup = currentGroups.find((group) =>
      isProjectFolderTabGroup(group) && group.projectId === projectId
    ) ?? null
    const requestedGroup = request.requestedGroupId
      ? currentGroups.find((group) => group.id === request.requestedGroupId) ?? null
      : null

    if (request.requestedGroupId && !requestedGroup) {
      throw automationFailure('GROUP_NOT_FOUND', `Group ${request.requestedGroupId} was not found`)
    }
    if (
      requestedGroup &&
      (!isProjectFolderTabGroup(requestedGroup) || requestedGroup.projectId !== projectId)
    ) {
      throw automationFailure(
        'INVALID_REQUEST',
        'A project-aware chat can only be opened in the matching project group.',
      )
    }

    const targetGroup: TabGroup = requestedGroup ?? matchingProjectGroup ?? {
      id: projectChatGroupId(projectId),
      name: workspaceLabelForTabDescriptor(workspace),
      tabIds: [],
      collapsed: false,
      createdAt: Date.now(),
      pinned: true,
      kind: 'project-chat',
      managed: false,
      projectId,
      workspaceKind: workspace.kind,
    }
    const tabExtras = workspaceTabExtras(workspace)
    const url = buildAttachedWorkspaceNewtabUrl(workspace)
    const attachProject = (tabId: number) => {
      onAutomationProjectChatCreated(tabId, workspace)
    }

    if (request.anchorTabId !== undefined) {
      const anchorTabId = request.anchorTabId
      const anchorGroup = currentGroups.find((group) => group.tabIds.includes(anchorTabId)) ?? null
      if (
        !anchorGroup ||
        !isProjectFolderTabGroup(anchorGroup) ||
        anchorGroup.projectId !== projectId ||
        (requestedGroup && requestedGroup.id !== anchorGroup.id)
      ) {
        throw automationFailure(
          'INVALID_SPLIT',
          'A project-aware chat split requires an anchor in the matching project group.',
        )
      }
      const metadata = browserShellMetadataWithTabExtras(
        undefined,
        tabExtras,
        false,
        anchorGroup.id,
      )
      const createdActive = request.active && !request.keepAnchorActive
      const outcome = workspaceModel.splitWithNewTab(anchorTabId, url, {
        activeTab: createdActive ? 'created' : 'anchor',
        direction: request.direction,
        expectedRevision: request.expectedRevision,
        metadata,
        ...(request.size !== undefined ? { size: request.size } : {}),
        cause: { source: 'radius', label: 'automation.tab.open-project-chat-split' },
      })
      if (!outcome) return null
      unstable_batchedUpdates(() => attachProject(outcome.tabId))
      if (createdActive) {
        scheduleActiveContentViewFocus({
          focusMode: 'chat-composer',
          reason: 'active-tab-create',
          targetTabId: outcome.tabId,
          targetUrl: url,
        })
      }
      return outcome.tabId
    }

    const destination = workspaceModel.resolveNewTabGroupDestination(targetGroup)
    if (!destination) return null
    if (request.active) {
      return await createActiveTab(url, {
        expectedRevision: request.expectedRevision,
        focus: 'chat-composer',
        group: destination.group,
        onTabCreated: attachProject,
        tabExtras,
        workspaceGroup: destination.workspaceGroup,
        workspaceGroupId: destination.workspaceGroupId,
      })
    }
    return await createTab(url, false, {
      expectedRevision: request.expectedRevision,
      group: destination.group,
      onTabCreated: attachProject,
      tabExtras,
      workspaceGroupId: destination.workspaceGroupId,
    })
  }, [
    createActiveTab,
    createTab,
    onAutomationProjectChatCreated,
    scheduleActiveContentViewFocus,
    workspaceModel,
  ])

  React.useEffect(() => {
    const automation = window.browserShell?.automation
    if (!automation) return
    const adapter = new TabAutomationAdapter({
      manager,
      workspaceModel,
      openTab: async (url, options) => createTab(url, options.active, {
        ...(options.group !== undefined ? { group: options.group } : {}),
        ...(options.expectedRevision !== undefined ? { expectedRevision: options.expectedRevision } : {}),
      }),
      navigate: async (tab, url) => {
        openUrlInActiveTab(tab, url)
      },
      openProjectChat: openAutomationProjectChat,
    })
    let commandQueue = Promise.resolve()
    const unsubscribeRequests = automation.onRequest((request) => {
      commandQueue = commandQueue.then(async () => {
        try {
          const value = await adapter.execute(request.command)
          automation.respond({ requestId: request.requestId, value })
        } catch (error) {
          const candidate = error as {
            code?: import('@sandbox-technologies/radius-cli/protocol').RadiusAutomationErrorCode
            details?: Record<string, unknown>
            message?: string
          }
          automation.respond({
            requestId: request.requestId,
            error: {
              code: candidate.code ?? 'COMMAND_CONFLICT',
              message: candidate.message ?? String(error),
              ...(candidate.details ? { details: candidate.details } : {}),
            },
          })
        }
      })
    })
    const publishSnapshot = (snapshot: WorkspaceSnapshot) => {
      automation.publish({
        event: 'workspace.changed',
        payload: adapter.serializePublishedSnapshot(snapshot),
        timestamp: new Date().toISOString(),
      })
    }
    const unsubscribeWorkspace = workspaceModel.subscribe(publishSnapshot)
    automation.publish({
      event: 'window.ready',
      payload: adapter.serializePublishedSnapshot(workspaceModel.getSnapshot()),
      timestamp: new Date().toISOString(),
    })
    return () => {
      unsubscribeRequests()
      unsubscribeWorkspace()
    }
  }, [createTab, manager, openAutomationProjectChat, openUrlInActiveTab, workspaceModel])

  const setSplitSizes = React.useCallback(
    (splitId: string, sizes: readonly number[]) => {
      const focusedLeaf = getFocusedLeaf(tabSlotsRef.current)
      const outcome = workspaceModel.setSplitSizes(splitId, sizes, focusedLeaf?.tabId)
      if (!outcome) return
      tabSlotsRef.current = outcome.snapshot.splits
      foldWorkspaceSplits(outcome.snapshot.splits)
    },
    [foldWorkspaceSplits, workspaceModel],
  )

  React.useEffect(() => {
    const ensureSavedTabGroup = window.browserShell?.ensureSavedTabGroup
    if (typeof ensureSavedTabGroup !== 'function') return

    const projectGroups = tabGroups.filter(isProjectFolderTabGroup)
    const liveNativeGroupIds = new Set(
      getNativeTabGroups().map((nativeGroup) => Number(nativeGroup.groupId ?? nativeGroup.id)),
    )
    const liveProjectIds = new Set(projectGroups.map((group) => group.projectId))
    for (const projectId of savedProjectGroupSyncSignaturesRef.current.keys()) {
      if (!liveProjectIds.has(projectId)) {
        savedProjectGroupSyncSignaturesRef.current.delete(projectId)
      }
    }

    const pinnedProjectGroups = projectGroups.filter((group) => group.pinned === true)
    projectGroups.forEach((group) => {
      const projectId = group.projectId
      if (!projectId) return
      const position = pinnedProjectGroups.findIndex((candidate) => candidate.projectId === projectId)
      const nativeGroupId = typeof group.nativeGroupId === 'number' && liveNativeGroupIds.has(group.nativeGroupId)
        ? group.nativeGroupId
        : null
      const localGroupId = nativeGroupId !== null
        ? nativeGroupId
        : typeof group.nativeGroupId === 'number' || group.tabIds.length === 0
          ? null
          : undefined
      const request = {
        ...(group.savedGroupId ? { id: group.savedGroupId } : {}),
        projectId,
        title: group.name,
        ...(group.color ? { color: group.color } : {}),
        pinned: group.pinned === true,
        ...(position >= 0 ? { position } : {}),
        ...(localGroupId !== undefined ? { localGroupId } : {}),
      }
      const signature = JSON.stringify(request)
      if (savedProjectGroupSyncSignaturesRef.current.get(projectId) === signature) {
        return
      }
      savedProjectGroupSyncSignaturesRef.current.set(projectId, signature)

      void ensureSavedTabGroup(request).then((savedGroup) => {
        if (savedProjectGroupSyncSignaturesRef.current.get(projectId) !== signature) return
        if (!savedGroup) {
          if (savedProjectGroupSyncSignaturesRef.current.get(projectId) === signature) {
            savedProjectGroupSyncSignaturesRef.current.delete(projectId)
          }
          return
        }

        const groupsWithSavedIdentity = tabGroupsRef.current.map((candidate) => {
          if (!isProjectFolderTabGroup(candidate) || candidate.projectId !== projectId) {
            return candidate
          }
          return candidate.savedGroupId === savedGroup.id
            ? candidate
            : { ...candidate, savedGroupId: savedGroup.id }
        })
        foldWorkspaceGroups(groupsWithSavedIdentity as TabGroup[])

        // This resolves after an async IPC round trip, so the closure's
        // record and native id can be stale by several native commits.
        // Writing identity-bearing metadata from the stale closure stamped
        // one group's radius.group identity onto another group's live native
        // group (the cross-group membership corruption): re-resolve the
        // record by project at write time and bail unless it still owns the
        // same live native group.
        const freshGroup = groupsWithSavedIdentity.find((candidate) =>
          isProjectFolderTabGroup(candidate) && candidate.projectId === projectId)
        if (
          freshGroup &&
          nativeGroupId !== null &&
          freshGroup.nativeGroupId === nativeGroupId &&
          resolveLiveNativeTabGroupId(freshGroup) === nativeGroupId &&
          group.savedGroupId !== savedGroup.id
        ) {
          try {
            const anchorTabId = freshGroup.tabIds[0]
            const anchor = typeof anchorTabId === 'number'
              ? manager.list().find((candidate) => candidate.id === anchorTabId)
                ?? getWebContentsNamespace().fromId(anchorTabId)
              : null
            if (!anchor || anchor.isDestroyed || anchor.groupId !== nativeGroupId) return
            const linkedGroup = { ...freshGroup, savedGroupId: savedGroup.id, nativeGroupId }
            const cause = {
              source: 'radius' as const,
              label: 'runtime.link-project-saved-tab-group',
            }
            const result = getWebContentsNamespace().updateTabGroupMetadata(
              nativeGroupId,
              nativeTabGroupTitleProperties(linkedGroup, groupsWithSavedIdentity).metadata,
              {
                anchor,
                cause,
              },
            )
            acceptedNativeTabRevisionRef.current = Math.max(
              acceptedNativeTabRevisionRef.current,
              result.acceptedRevision,
            )
            acceptedNativeLayoutRevisionRef.current = Math.max(
              acceptedNativeLayoutRevisionRef.current,
              result.acceptedLayoutRevision,
            )
            const latest = workspaceModel.getLatest()
            workspaceModel.foldNativeCommit({
              revision: result.acceptedRevision,
              layoutRevision: result.acceptedLayoutRevision,
              ids: latest.orderedTabIds,
              statesById: latest.statesById,
              activeTabId: latest.activeTabId,
              cause,
            }, {
              groups: groupsWithSavedIdentity as TabGroup[],
            })
          } catch (error) {
            console.warn('[browser-shell] failed to link native project group to saved group', error)
          }
        }
      }).catch((error) => {
        if (savedProjectGroupSyncSignaturesRef.current.get(projectId) === signature) {
          savedProjectGroupSyncSignaturesRef.current.delete(projectId)
        }
        console.warn('[browser-shell] failed to sync project saved tab group', error)
      })
    })
  }, [foldWorkspaceGroups, manager, tabGroups, workspaceModel])

  // Stage-B write-through (spec §10): the workspace model owns group
  // creation; the command cursor adopts the returned generation.
  const createGroupWithTab = React.useCallback((tabId: number, options?: {
    name?: string
    kind?: TabGroup['kind']
    managed?: boolean
    collapsed?: boolean
    pinned?: boolean
    pinnedGroupIndex?: number
    projectId?: string
    workspaceKind?: TabGroup['workspaceKind']
    operationId?: string
  }) => {
    const model = workspaceModelRef.current
    if (!model) return null
    logProjectGroupOrderDebug(options?.operationId, 'runtime-command', 'create-group:start', {
      groupsBefore: summarizeProjectGroupOrder(
        tabGroupsRef.current,
        browserDebugRef.current.tabs.map((tab) => tab.tabId),
      ),
      pinned: options?.pinned === true,
      pinnedGroupIndex: options?.pinnedGroupIndex ?? null,
      tabId,
    })
    const committed = model.createGroup(tabId, options)
    if (!committed) return null
    tabGroupsRef.current = committed.groups as TabGroup[]
    foldWorkspaceGroups(committed.groups as TabGroup[])
    refreshTabPresentation()
    logProjectGroupOrderDebug(options?.operationId, 'runtime-command', 'create-group:committed', {
      groupId: committed.groupId,
      groupsAfter: summarizeProjectGroupOrder(
        committed.groups,
        browserDebugRef.current.tabs.map((tab) => tab.tabId),
      ),
      tabId,
    })
    return committed.groupId
  }, [foldWorkspaceGroups, refreshTabPresentation])

  // Stage-B write-through (spec §10): the workspace model owns the rename and
  // the command cursor adopts the exact generation it computed.
  const renameTabGroup = React.useCallback((
    groupId: string,
    name: string,
    project?: Pick<TabGroup, 'projectId' | 'workspaceKind'>,
  ) => {
    const model = workspaceModelRef.current
    if (!model) return
    const nextGroups = model.renameGroup(groupId, name, { project }) as TabGroup[] | null
    if (!nextGroups) return
    tabGroupsRef.current = nextGroups
    foldWorkspaceGroups(nextGroups)
  }, [foldWorkspaceGroups])

  // Stage-B write-through (spec §10): the workspace model owns membership —
  // split-slot expansion, lazy native-group materialization, and the
  // groupTabs+metadata transaction. The split-layout reorder tail and the
  // editing-state UI tail remain presentation concerns in this delegate.
  const addTabToGroup = React.useCallback((
    tabId: number,
    groupId: string,
    tabIndex?: number,
    options: { pinned?: boolean } = {},
  ) => {
    const model = workspaceModelRef.current
    if (!model) return false
    logSidebarDragDebug('runtime:add-tab-to-group:start', {
      groupId,
      modelGroupsBefore: summarizeRuntimeTabGroupsDetailed(tabGroupsRef.current),
      tabId,
      tabIndex: tabIndex ?? null,
    })
    const previousGroups = tabGroupsRef.current
    const committed = model.addTabToGroup(tabId, groupId, tabIndex, options)
    if (committed === false) return false
    const nextSlotsState = orderTabSlotsByTabIds(
      tabSlotsRef.current,
      [...committed.committedOrderedTabIds],
    )
    tabSlotsRef.current = nextSlotsState
    foldWorkspaceSplits(nextSlotsState)
    tabGroupsRef.current = committed.groups as TabGroup[]
    foldWorkspaceGroups(committed.groups as TabGroup[])
    const emptiedSourceGroup = previousGroups.find((group) =>
      group.id !== groupId &&
      group.tabIds.length > 0 &&
      group.tabIds.every((candidate) => committed.groupTabIds.includes(candidate)))
    if (emptiedSourceGroup) {
      setEditingTabGroupId((current) => (current === emptiedSourceGroup.id ? null : current))
    }
    refreshTabPresentation(
      {},
      undefined,
      committed.committedSnapshot ? { nativeSnapshot: committed.committedSnapshot } : {},
    )
    return true
  }, [foldWorkspaceGroups, foldWorkspaceSplits, refreshTabPresentation])

  const addTabToGroupRight = React.useCallback(async (
    groupId: string,
    rawValue?: string,
    options: {
      onTabCreated?: (tabId: number) => void
      tabExtras?: BrowserShellTabExtras
    } = {},
  ): Promise<number | null> => {
    const currentTabGroups = tabGroupsRef.current
    const group = currentTabGroups.find((candidate) => candidate.id === groupId)
    if (!group) return null

    const groupHandles = new Map(manager.list().map((handle) => [handle.id, handle]))
    const lastGroupHandle = [...group.tabIds]
      .reverse()
      .map((tabId) => groupHandles.get(tabId))
      .find((handle): handle is BrowserWebContentsHandle => Boolean(handle))
    const emptyPinnedProjectGroupPlacement = !lastGroupHandle && group.pinned && isProjectFolderTabGroup(group)
      ? (() => {
          const pinnedGroups = currentTabGroups.filter((candidate) => candidate.pinned)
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
            currentTabGroups,
            groupId,
            latestPinnedTabIds(),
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
      modelGroupsBeforeCreate: summarizeRuntimeTabGroupsDetailed(currentTabGroups),
      nativeGroupsBeforeCreate: summarizeNativeTabGroupsForDebug(),
      placement: summarizeTabPlacementForGroupDebug(placement),
    })

    const destination = workspaceModel.resolveNewTabGroupDestination(groupId, placement)
    if (!destination) return null

    // Grouping rewrites the workspace split/cell identity after native tab
    // creation. Do not bind a focus request to the temporary pre-group cell:
    // suppress all creation-time focus and issue one request below, after the
    // authoritative group/layout mutation has committed.
    // Grouped creation, including Command+N and pinned project groups, follows
    // the production cold-create architecture. Do not consume the experimental
    // warm-newtab keeper here: create the final native group membership and
    // project metadata atomically, then focus from the bound-ready signal.
    const focusIntent = requestBrowserFocus(null, (rawValue?.trim() ?? '') === '' ? 'chat-composer' : 'page')
    const tabId = await createActiveTab(rawValue, {
      focus: 'preserve',
      initialComposerFocus: (rawValue?.trim() ?? '') === '',
      group: destination.group,
      placement,
      tabExtras: options.tabExtras,
      workspaceGroupId: destination.workspaceGroupId,
    })
    if (tabId === null) {
      logSidebarDragDebug('runtime:add-tab-to-group-right:create-null', {
        groupId,
        placement: summarizeTabPlacementForGroupDebug(placement),
      })
      return null
    }
    options.onTabCreated?.(tabId)
    logSidebarDragDebug('runtime:add-tab-to-group-right:created', {
      groupId,
      handlesAfterCreate: summarizeTabHandlesForGroupDebug(manager, [...group.tabIds, tabId]),
      nativeGroupsAfterCreate: summarizeNativeTabGroupsForDebug(),
      placement: summarizeTabPlacementForGroupDebug(placement),
      tabId,
    })
    logSidebarDragDebug('runtime:add-tab-to-group-right:group-committed', {
      groupId,
      handlesAfterCommit: summarizeTabHandlesForGroupDebug(manager, [...group.tabIds, tabId]),
      nativeGroupsAfterCommit: summarizeNativeTabGroupsForDebug(),
      tabId,
    })
    activeTabIdRef.current = tabId
    stageActiveTabCursor(tabId)
    const nextLayout = setActiveTabSlot(tabSlotsFromTabIds(
      manager.list().map((handle) => handle.id),
      tabId,
      tabSlotsRef.current,
    ), tabId)
    tabSlotsRef.current = nextLayout
    activeContentViewRegistry.setActiveCellId(nextLayout.focusedCellId, {
      deferNotificationUntilBound: true,
    })
    foldWorkspaceSplits(nextLayout)
    refreshTabPresentation({}, tabId)
    const targetHandle = manager.list().find((handle) => handle.id === tabId) ?? null
    scheduleGroupedTabFocus({
      intent: focusIntent,
      focusMode: (rawValue?.trim() ?? '') === '' ? 'chat-composer' : undefined,
      targetTabId: tabId,
      targetUrl: targetHandle?.url ?? rawValue ?? null,
    })
    return tabId
  }, [activeContentViewRegistry, createActiveTab, foldWorkspaceSplits, latestPinnedTabIds, manager, refreshTabPresentation, scheduleGroupedTabFocus, stageActiveTabCursor, workspaceModel])

  const addTab = React.useCallback(async (rawValue?: string): Promise<number | null> => {
    const result = await createOrAdoptActiveTab(rawValue, { source: 'runtime.add-tab' })
    return result.tabId
  }, [createOrAdoptActiveTab])

  const toggleTabGroupCollapsed = React.useCallback((groupId: string) => {
    const currentTabGroups = tabGroupsRef.current
    const group = currentTabGroups.find((candidate) => candidate.id === groupId)
    const orderedTabIds = manager.list().map((handle) => handle.id)
    const expandedGroupTabIds = group
      ? expandTabIdsToContainingSplitSlots(tabSlots, group.tabIds, orderedTabIds)
      : []
    const missingSplitTabIds = group
      ? expandedGroupTabIds.filter((tabId) => !group.tabIds.includes(tabId))
      : []
    const effectiveTabGroups = missingSplitTabIds.length > 0
      ? currentTabGroups.map((candidate) =>
          candidate.id === groupId
            ? { ...candidate, tabIds: expandedGroupTabIds }
            : candidate
        )
      : currentTabGroups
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
      const targetActiveTabId = targetActiveTabIdForNativeLayout
      const prunedLayout = collapsingTabIds.length === 0
        ? tabSlots
        : detachTabsPreservingSplitSlots(tabSlots, collapsingTabIds, orderedTabIds, targetActiveTabId)
      const nextLayout = targetActiveTabId !== null
        ? setActiveTabSlot(prunedLayout, targetActiveTabId)
        : prunedLayout
      unstable_batchedUpdates(() => {
        stageActiveTabCursor(targetActiveTabId)
        foldWorkspaceSplits(nextLayout)
      })
      layoutToCommitAfterNativeGroupUpdate = nextLayout
      targetActiveTabIdAfterNativeGroupUpdate = targetActiveTabId
    }
    let nativeGroupId = resolveLiveNativeTabGroupId(group ?? groupId)
    if (group && (nativeGroupId === null || nativeGroupId <= 0)) {
      nativeGroupId = createNativeTabGroupForExistingGroup({
        ...group,
        tabIds: expandedGroupTabIds.length > 0 ? expandedGroupTabIds : group.tabIds,
      })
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
          foldWorkspaceSplits(cloneTabSlotsState(result.snapshot.layout as TabSlotsState))
        }
      } catch (error) {
        console.warn('[browser-shell] failed to toggle native tab group', error)
      }
    }
    if (layoutToCommitAfterNativeGroupUpdate !== null) {
      refreshTabPresentation({}, targetActiveTabIdAfterNativeGroupUpdate, {
        reason: 'collapse-tab-group-layout-prune',
        syncNativeHighlight: true,
      })
    }
    const previousGroups = tabGroupsRef.current
    const normalized = missingSplitTabIds.length > 0
        ? previousGroups.map((candidate) =>
            candidate.id === groupId
              ? {
                  ...candidate,
                  tabIds: expandedGroupTabIds,
                  ...(nativeGroupId !== null ? { nativeGroupId } : {}),
                }
              : candidate
          )
        : previousGroups
    const nextGroups = toggleTabGroupCollapsedModel(normalized, groupId)
    tabGroupsRef.current = nextGroups
    foldWorkspaceGroups(nextGroups)
  }, [manager, tabSlots, activeTabId, foldWorkspaceGroups, stageActiveTabCursor, foldWorkspaceSplits, applyNativeTabTransactionAndSync, refreshTabPresentation])

  // Stage-B write-through (spec §10): the workspace model owns the pin — it
  // issues the canonical metadata/placement transaction and re-projects the
  // committed snapshot; the command cursor adopts the returned reference. The
  // per-tab pinned-state policy tail stays here: it is tab state, and its op
  // class has not moved yet.
  const setTabGroupPinned = React.useCallback((groupId: string, pinned: boolean) => {
    const model = workspaceModelRef.current
    if (!model) return
    const committed = model.setGroupPinned(groupId, pinned)
    if (!committed) return
    tabGroupsRef.current = committed.groups as TabGroup[]
    foldWorkspaceGroups(committed.groups as TabGroup[])
    refreshTabPresentation()
  }, [foldWorkspaceGroups, refreshTabPresentation])

  // Stage-B write-through (spec §10): the workspace model owns the ungroup;
  // the command cursor adopts the returned reference and keeps only the
  // editing-state UI tail.
  const ungroupTab = React.useCallback((tabId: number) => {
    const model = workspaceModelRef.current
    if (!model) return
    const sourceGroup = tabGroupsRef.current.find((group) => group.tabIds.includes(tabId))
    logSidebarDragDebug('runtime:ungroup-tab', {
      sourceGroupId: sourceGroup?.id ?? null,
      sourceGroupManaged: sourceGroup?.managed ?? false,
      sourceGroupPinned: sourceGroup?.pinned ?? false,
      sourceGroupTabIds: sourceGroup?.tabIds ?? null,
      tabId,
    })
    const committed = model.ungroupTab(tabId)
    if (!committed) return
    tabGroupsRef.current = committed.groups as TabGroup[]
    foldWorkspaceGroups(committed.groups as TabGroup[])
    if (committed.clearedEditingGroupId !== null) {
      setEditingTabGroupId((current) =>
        current === committed.clearedEditingGroupId ? null : current)
    }
  }, [foldWorkspaceGroups])

  // Stage-B write-through (spec §10): the workspace model owns the dissolve;
  // the command cursor adopts the returned reference and keeps the editing tail.
  const ungroupTabGroup = React.useCallback((groupId: string) => {
    const model = workspaceModelRef.current
    if (!model) return
    const committed = model.dissolveGroup(groupId)
    if (!committed) return
    tabGroupsRef.current = committed.groups as TabGroup[]
    foldWorkspaceGroups(committed.groups as TabGroup[])
    setEditingTabGroupId((current) => (current === groupId ? null : current))
  }, [foldWorkspaceGroups])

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
      const sourceSlot = findSlotContainingTab(tabSlotsRef.current, tabId)
      const targetTabIds = sourceSlot ? visibleTabIds(sourceSlot.root) : [tabId]
      const targetTabIdSet = new Set(targetTabIds)
      const targetHandles = handles.filter((candidate) => targetTabIdSet.has(candidate.id))
      if (targetHandles.length !== targetTabIdSet.size) return

      const currentPinnedTabIds = latestPinnedTabIdSet()
      const isPinned = targetTabIds.every((candidate) => currentPinnedTabIds.has(candidate))
      const shouldReorderPinned =
        isPinned &&
        pinned &&
        (
          (options.index !== null && options.index !== undefined) ||
          options.order !== undefined
        )
      const remainingPinnedTabIds = handles
        .map((handle) => handle.id)
        .filter((candidate) => !targetTabIdSet.has(candidate) && currentPinnedTabIds.has(candidate))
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
        !targetTabIdSet.has(handle.id) &&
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
            ...targetTabIds,
            ...remainingPinnedTabIds.slice(targetPinnedIndex),
          ]
        }

        const liveHandleIds = new Set(handles.map((handle) => handle.id))
        const finalPinnedTabIds = new Set([...remainingPinnedTabIds, ...targetTabIds])
        const nextIds: number[] = []
        const seen = new Set<number>()
        for (const orderedTabId of options.order) {
          const orderedSlot = findSlotContainingTab(tabSlotsRef.current, orderedTabId)
          const orderedSlotTabIds = orderedSlot ? visibleTabIds(orderedSlot.root) : [orderedTabId]
          for (const orderedSlotTabId of orderedSlotTabIds) {
            if (seen.has(orderedSlotTabId)) continue
            if (!liveHandleIds.has(orderedSlotTabId)) continue
            if (!finalPinnedTabIds.has(orderedSlotTabId)) continue
            nextIds.push(orderedSlotTabId)
            seen.add(orderedSlotTabId)
          }
        }
        if (targetTabIds.some((targetTabId) => !seen.has(targetTabId))) {
          const fallbackIndex = Math.max(0, Math.min(nextIds.length, targetPinnedIndex))
          const missingTargetTabIds = targetTabIds.filter((targetTabId) => !seen.has(targetTabId))
          nextIds.splice(fallbackIndex, 0, ...missingTargetTabIds)
          for (const targetTabId of missingTargetTabIds) seen.add(targetTabId)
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
          targetTabIds,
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
        targetTabIds,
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
            tabs: targetHandles,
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
      const tracePinnedCommit = isSidebarDragDebugAlwaysEnabled()
      if (tracePinnedCommit) {
        logSidebarDragDebugAlways('runtime:set-tab-pinned:native-committed', {
          acceptedLayoutRevision: result.acceptedLayoutRevision,
          acceptedRevision: result.acceptedRevision,
          activeTabId: result.snapshot.activeTabId,
          nativeOrder: result.snapshot.ids,
          nativePinnedOrder: result.snapshot.states
            .filter((state) => state.pinned)
            .map((state) => state.id),
          pinned,
          requestedPinnedTabIds,
          snapshotLayoutRevision: result.snapshot.layoutRevision,
          snapshotRevision: result.snapshot.revision,
          tabId,
          targetTabIds,
        })
      }
      if (pinned) {
        foldWorkspaceGroups((prev) => targetTabIds.reduce(
          (next, targetTabId) => ungroupTabModel(next, targetTabId),
          prev,
        ))
      }
      for (const targetHandle of targetHandles) {
        manager.updateObservedState(targetHandle, { pinned })
      }
      const nextHandleOrder = manager.list().map((handle) => handle.id)
      foldWorkspaceSplits((prev) => {
        return orderTabSlotsByTabIds(prev, nextHandleOrder)
      })
      refreshTabPresentation({}, undefined, { nativeSnapshot: result.snapshot })
      if (tracePinnedCommit) {
        logSidebarDragDebugAlways('runtime:set-tab-pinned:renderer-projection-enqueued', {
          managerOrder: nextHandleOrder,
          pinned,
          requestedPinnedTabIds,
          snapshotPinnedOrder: result.snapshot.states
            .filter((state) => state.pinned)
            .map((state) => state.id),
          tabId,
          targetTabIds,
        })
      }
    },
    [manager, tabGroups, latestPinnedTabIdSet, foldWorkspaceSplits, refreshTabPresentation, applyNativeTabTransactionAndSync, foldWorkspaceGroups],
  )

  const setTabMuted = React.useCallback((tabId: number, muted: boolean) => {
    const wc = manager.list().find((candidate) => candidate.id === tabId)
    if (!wc || wc.isDestroyed) return false
    const typed = wc as BrowserWebContentsHandle
    if (typeof typed.setAudioMuted !== 'function') return false
    try {
      typed.setAudioMuted(muted)
      manager.updateObservedState(wc, { muted })
      refreshTabPresentation()
      return true
    } catch (error) {
      console.warn('[browser-shell] failed to update muted tab state', error)
      return false
    }
  }, [manager, refreshTabPresentation])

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
    stageActiveTabCursor(duplicatedTabId)
    if (sourceGroup && sourceGroupTabIndex >= 0) {
      foldWorkspaceGroups((prev) => addTabToGroupModel(
        prev,
        duplicatedTabId,
        sourceGroup.id,
        sourceGroupTabIndex + 1,
      ))
    }
    const observed = manager.observedState(source)
    if ((source as BrowserWebContentsHandle).muted === true || observed?.muted === true) {
      manager.updateObservedState(duplicated, { muted: true })
    }
    const nextLayout = setActiveTabSlot(tabSlotsFromTabIds(
      manager.list().map((handle) => handle.id),
      duplicatedTabId,
      tabSlotsRef.current,
    ), duplicatedTabId)
    tabSlotsRef.current = nextLayout
    foldWorkspaceSplits(nextLayout)
    refreshTabPresentation({}, duplicatedTabId)
    return duplicatedTabId
  }, [manager, clearAutoLastTabReplacement, tabGroups, stageActiveTabCursor, foldWorkspaceSplits, refreshTabPresentation, foldWorkspaceGroups])

  const addTabToRight = React.useCallback(async (tabId: number): Promise<number | null> => {
    const source = manager.list().find((candidate) => candidate.id === tabId)
    if (!source) return null
    const createdTabId = await createActiveTab(undefined, {
      placement: { after: source },
    })
    if (createdTabId === null) return createdTabId
    return createdTabId
  }, [createActiveTab, manager])

  React.useEffect(() => {
    if (!enabled || !webContentsReady) return
    return window.browserShell.worktrees.onCloseTabs(async (request) => {
      await closeWorktreeTabs(request, {
        snapshot: () => {
          const namespace = getWebContentsNamespace()
          const snapshot = namespace.getCurrentWindowSnapshot()
          if (!snapshot.membershipComplete || !snapshot.validation.valid) {
            throw new Error('Native workspace snapshot is incomplete or invalid.')
          }
          let changed = false
          if (snapshot.ids.length > 0) {
            for (const group of snapshot.groups) {
              if (!worktreeOwnsGroupMetadata(request, group.metadata) ||
                snapshot.states.some((state) => state.groupId === group.id)) continue
              namespace.deleteTabGroup(group.id)
              changed = true
            }
          }
          return changed ? namespace.getCurrentWindowSnapshot() : snapshot
        },
        close: async (tabIds) => {
          const handles = getWebContentsNamespace().fromIds(tabIds, { adopt: true })
          for (const tabId of tabIds) closingTabIdsRef.current.add(tabId)
          try {
            return await manager.requestCloseTabs(handles, {
              waitForBeforeUnload: false,
              chromePhase: 'fast-if-no-beforeunload',
              cause: { source: 'radius', label: 'worktree.close-tabs', operationId: request.operationId },
            })
          } finally {
            for (const tabId of tabIds) closingTabIdsRef.current.delete(tabId)
          }
        },
        commit: (snapshot, closedTabIds) => {
          const liveIds = new Set(snapshot.ids)
          const groups = mergeNativeAndProductTabGroups(
            tabGroupsRef.current,
            buildTabGroupsFromNativeSnapshots(
              snapshot.states.map((state) => ({ tabId: state.id, groupId: state.groupId ?? -1 })),
              snapshot.groups,
              tabGroupsRef.current,
            ),
            snapshot.ids,
          ).filter((group) => !worktreeOwnsProject(request, group.projectId) ||
            group.tabIds.some((tabId) => liveIds.has(tabId)))
          const splits = projectNativeLayoutWithStableSingleTabIdentity(
            snapshot.layout as TabSlotsState,
            snapshot.ids,
            snapshot.activeTabId,
            tabSlotsRef.current,
          )
          if (!workspaceModel.foldNativeCommit({
            revision: snapshot.revision,
            layoutRevision: snapshot.layoutRevision,
            ids: snapshot.ids,
            statesById: new Map(snapshot.states.map((state) => [state.id, state])),
            activeTabId: snapshot.activeTabId,
          }, { groups, splits })) return
          tabGroupsRef.current = groups
          adoptNativeCloseSnapshot({
            snapshot,
            acceptedRevision: snapshot.revision,
            acceptedLayoutRevision: snapshot.layoutRevision,
            closedTabIds,
            blockedTabIds: [],
            results: {},
          }, { workspaceSnapshot: workspaceModel.getLatest(), reason: 'worktree-close-tabs' })
          manager.foldNativeSnapshotOrder(snapshot.ids, snapshot.handles)
          manager.foldNativeSnapshotStates(snapshot.states)
          agentTabsOwnershipStore.prune(liveIds)
          setEditingTabGroupId((current) => groups.some((group) => group.id === current) ? current : null)
        },
      })
    })
  }, [adoptNativeCloseSnapshot, enabled, manager, webContentsReady, workspaceModel])

  const deleteTabGroup = React.useCallback(async (
    groupId: string,
    options: {
      deferredSnapshotDelayMs?: number
      recordRecentlyClosed?: boolean
      snapshotMode?: 'full' | 'deferred'
      waitForBeforeUnload?: boolean
    } = {},
  ) => {
    const group = tabGroupsRef.current.find((candidate) => candidate.id === groupId)
    if (!group) {
      foldWorkspaceGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    const closingTabIds = new Set(group.tabIds)
    const allHandles = manager.list()
    const handlesToClose = allHandles.filter((handle) => closingTabIds.has(handle.id))
    if (handlesToClose.length === 0) {
      deleteNativeTabGroupForGroup(group)
      foldWorkspaceGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    const nextActiveTabId = tabToActivateAfterClosingTabGroup(
      allHandles.map((handle) => handle.id),
      activeTabIdRef.current,
      closingTabIds,
    )

    const recentlyClosedGroupRequest: BrowserShellRecentlyClosedTabGroupRecordRequest | null =
      offTheRecord || options.recordRecentlyClosed === false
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
      if (recentlyClosedGroupRequest) {
        stashRecentlyClosedTabForRestore(handle, recentlyClosedGroupRequest.tabs[handleIndex])
      }
      closingTabIdsRef.current.add(handle.id)
    }
    let closeResult: BrowserShellElectronWebContentsCloseTabsResult
    try {
      closeResult = await manager.requestCloseTabs(handlesToClose, {
        nextActiveTab: nextActiveTabId ?? undefined,
        ...(options.waitForBeforeUnload !== undefined
          ? { waitForBeforeUnload: options.waitForBeforeUnload }
          : {}),
        ...(options.snapshotMode !== undefined
          ? { snapshotMode: options.snapshotMode }
          : {}),
        ...(options.deferredSnapshotDelayMs !== undefined
          ? { deferredSnapshotDelayMs: options.deferredSnapshotDelayMs }
          : {}),
        cause: { source: 'radius', label: 'runtime.delete-tab-group.close-tabs' },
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
      adoptNativeCloseSnapshot(closeResult, { reason: 'delete-tab-group-partial-close' })
      const previousGroups = tabGroupsRef.current
      const nextGroups = projectTabGroupsAfterClose(
        allHandles.map((handle) => handle.id),
        closedTabIds,
      )
      presentAcceptedClose(previousGroups, nextGroups, closedTabIds)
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
    const previousGroups = tabGroupsRef.current
    const nextGroups = deleteTabGroupModel(tabGroupsRef.current, groupId)
    tabGroupsRef.current = nextGroups
    foldWorkspaceGroups(nextGroups)
    presentAcceptedClose(previousGroups, nextGroups, closedTabIds)
    setEditingTabGroupId((current) => (current === groupId ? null : current))
  }, [manager, offTheRecord, adoptNativeCloseSnapshot, foldWorkspaceGroups, presentAcceptedClose, recentlyClosedTabRequestForHandle, stashRecentlyClosedTabForRestore, recordRecentlyClosedTabRequest, projectTabGroupsAfterClose])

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
      foldWorkspaceSplits(nextSlots)
      foldWorkspaceGroups((prev) => pruneTabGroups(prev, remainingTabIds))
      stageActiveTabCursor(nextActiveTabId)
      refreshTabPresentation({}, nextActiveTabId)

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
        foldWorkspaceGroups(originalTabGroups)
        foldWorkspaceSplits(originalTabSlots)
        stageActiveTabCursor(originalActiveTabId)
        refreshTabPresentation({}, originalActiveTabId)
        throw error
      }
    },
    [manager, tabSlots, activeTabId, tabGroups, scheduleTearOutInFlightClear, foldWorkspaceSplits, foldWorkspaceGroups, stageActiveTabCursor, refreshTabPresentation, buildTearOutTabSnapshot],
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
      foldWorkspaceGroups((prev) => pruneTabGroups(
        prev.filter((candidate) => candidate.id !== group.id),
        remainingIds,
      ))
      foldWorkspaceSplits((prev) => {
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
        stageActiveTabCursor(nextActiveId)
        refreshTabPresentation({}, nextActiveId)
      } else {
        refreshTabPresentation({}, null)
      }
    },
    [manager, scheduleTearOutInFlightClear, foldWorkspaceGroups, foldWorkspaceSplits, stageActiveTabCursor, refreshTabPresentation],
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
      return value !== 'block'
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

  // TabWorkspaceModel is the renderer's structural authority from the
  // first render onward. An empty revision-zero snapshot is a valid empty
  // workspace, not a signal to infer structure from command cursors.
  const renderedActiveTabId = workspaceSnapshot.activeTabId
  const renderedTabGroups = workspaceSnapshot.groups as TabGroup[]
  const renderedTabGroupSections = workspaceSnapshot.sections as TabGroup[]
  const renderedTabSlotsState = workspaceSnapshot.splits
  const renderedBrowser = React.useMemo(() => {
    // Display metadata lives in a ref; its version is the explicit render
    // invalidation token for tabs materialized from model ids.
    void tabDisplayMetadataVersion
    const existingById = new Map(browser.tabs.map((tab) => [tab.tabId, tab]))
    const handlesById = new Map(managerSnapshot.tabs.map((handle) => [handle.id, handle]))
    const projectedTabs = workspaceSnapshot.displayTabIds.flatMap((tabId) => {
      const state = workspaceSnapshot.statesById.get(tabId) as WebContentsObservedState | undefined
      const existing = existingById.get(tabId)
      const base = existing ?? (() => {
        const handle = handlesById.get(tabId)
        if (!handle) return null
        return tabFromWebContents(
          handle,
          tabId,
          state ?? manager.observedState(handle),
          state?.pinned === true,
          tabDisplayMetadataRef.current[tabId],
          { allowNativeFallback: false },
        )
      })()
      if (!base) return []
      return [{
        ...base,
        active: tabId === renderedActiveTabId,
        highlighted: state?.highlighted === true || tabId === renderedActiveTabId,
        pinned: state?.pinned ?? base.pinned,
      }]
    })
    return browserStateWithProjectedTabs(browser, projectedTabs, renderedActiveTabId)
  }, [
    browser,
    manager,
    managerSnapshot.tabs,
    renderedActiveTabId,
    tabDisplayMetadataVersion,
    workspaceSnapshot,
  ])
  const activeWebContents = renderedActiveTabId === null
    ? null
    : manager.list().find((handle) => handle.id === renderedActiveTabId) ?? null
  const activeBrowserTab = (() => {
    if (renderedActiveTabId === null) return null
    const existing = renderedBrowser.tabs.find((tab) => tab.tabId === renderedActiveTabId) ?? null
    if (existing) return existing
    if (!activeWebContents || activeWebContents.id !== renderedActiveTabId) return null
    return tabFromWebContents(
      activeWebContents,
      renderedActiveTabId,
      manager.observedState(activeWebContents),
      pinnedTabIdSet.has(renderedActiveTabId),
      tabDisplayMetadataRef.current[renderedActiveTabId],
      { allowNativeFallback: false },
    )
  })()
  const exposedActiveWebContents = activeWebContents ?? null
  const tabSlotViewList = React.useMemo(
    () => tabSlotViews(renderedTabSlotsState),
    [renderedTabSlotsState],
  )

  return React.useMemo(() => ({
    activeTabId: renderedActiveTabId,
    browser: renderedBrowser,
    activeBrowserTab,
    workspaceModel,
    tabGroups: renderedTabGroups,
    tabGroupSections: renderedTabGroupSections,
    editingTabGroupId,
    activeWebContents: exposedActiveWebContents,
    activeCellId: renderedTabSlotsState.focusedCellId,
    splitLayout: renderedTabSlotsState,
    tabSlots: tabSlotViewList,
    getActiveTabId,
    getWebContentsById,
    materializeTab,
    isTabClosing,
    bindContentView,
    getContentViewElement,
    subscribeContentViewChange,
    updateWebContentsObservedState,
    setTabDisplayMetadata,
    setTabAutoDiscardable,
    setTabTitleOverride,
    loadAddress,
    replaceAddressInPlace,
    reload,
    goBack,
    goForward,
    addTab,
    createActiveTab,
    createTab,
    addTabToRight,
    duplicateTab,
    switchTab,
    switchToAdjacentTabSlot,
    switchToTabSlot,
    focusActiveTabSurface,
    closeTab,
    closeActiveTab,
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
    createTabInNewGroup,
    createTabInExistingGroup,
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
    setDefaultChatEffort,
    setDefaultChatPermissions,
  }), [
    renderedActiveTabId,
    activeBrowserTab,
    exposedActiveWebContents,
    workspaceModel,
    addTab,
    addTabToGroup,
    addTabToGroupRight,
    addTabToRight,
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    bindContentView,
    renderedBrowser,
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
    createTabInExistingGroup,
    createTabInNewGroup,
    createActiveTab,
    createTab,
    deleteTabGroup,
    discardTabTearOutPrime,
    duplicateTab,
    editingTabGroupId,
    focusActiveTabSurface,
    focusSplitCell,
    getActiveTabId,
    getAdsBlocked,
    getAutoPipEnabled,
    getContentViewElement,
    getRecentlyClosedEntryType,
    getWebContentsById,
    materializeTab,
    isTabClosing,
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
    setDefaultChatEffort,
    setDefaultChatPermissions,
    setAdsBlocked,
    setAutoPipEnabled,
    setSplitSizes,
    setTabDisplayMetadata,
    setTabAutoDiscardable,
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
    switchToAdjacentTabSlot,
    switchToTabSlot,
    renderedTabGroups,
    renderedTabGroupSections,
    tabSlotViewList,
    renderedTabSlotsState,
    toggleDevTools,
    toggleTabGroupCollapsed,
    ungroupTab,
    ungroupTabGroup,
    updateTabTearOutPreview,
    updateWebContentsObservedState,
  ])
}

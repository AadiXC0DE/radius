import * as React from 'react'
import { unstable_batchedUpdates } from 'react-dom'
import { agentTabsOwnershipStore } from '@renderer/features/tabs/agent-tabs/agent-tabs-ownership-store'
import {
  closeDevToolsForWebContents,
  openDevToolsForPreference,
} from '@renderer/features/contentview/lib/devtools-mode'
import { isValidAddressBarUrl, normalizeAddressBarInput } from '@renderer/features/navigation/lib/url'
import {
  isDownloadsUrl,
  isPrintPreviewUrl,
  resolveInternalPageAlias,
  toUserFacingInternalPageUrl,
} from '@shared/internal-pages/urls'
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
  focusedLeaf as getFocusedLeaf,
  findSlotContainingTab,
  moveSlotContainingTab,
  removeTabFromSlots,
  setActiveCell,
  setActiveTab as setActiveTabSlot,
  setSplitSizes as setSplitSizesInState,
  splitFocusedCellWithTab,
  tabSlotViews,
  tabSlotsFromTabIds,
  tabToActivateAfterClosingTabSlot,
  visibleTabIds,
  type SplitDirection,
  type TabSlotsState,
} from '@renderer/features/tabs/lib/tab-slots'
import {
  addTabToGroup as addTabToGroupModel,
  buildTabGroupsFromNativeSnapshots,
  createGroupWithTab as createGroupWithTabModel,
  createTabGroupId,
  defaultTabGroupName,
  deleteTabGroup as deleteTabGroupModel,
  mergeNativeAndProductTabGroups,
  nativeIdFromTabGroupId,
  parseTabGroupsSnapshot,
  pruneTabGroups,
  reconcileProjectChatTabGroups,
  renameTabGroup as renameTabGroupModel,
  restorePinnedTabIdsFromSnapshot,
  restoreTabGroupsFromSnapshot,
  serializeTabGroupsSnapshot,
  setTabGroupPinned as setTabGroupPinnedModel,
  TAB_GROUPS_STORAGE_KEY,
  type PersistedTabChatRestoreMetadata,
  type PersistedTabEntry,
  type PersistedTabGroupsSnapshot,
  tabToActivateAfterClosingTabGroup,
  tabToActivateAfterSingleTabGroupCollapse,
  tabGroupIdFromNativeId,
  toggleTabGroupCollapsed as toggleTabGroupCollapsedModel,
  ungroupTab as ungroupTabModel,
  moveTabGroupMembership,
  moveTabGroupMembershipBlock,
  orderTabIdsForGroupTabIndex,
  orderTabIdsWithPinnedGroups,
  type TabGroupMembershipTarget,
  type TabGroup,
} from '@renderer/features/tabs/groups/tab-groups'
import type { ProjectChatTabGroupInput } from '@renderer/features/chat/lib/chat-project-domain'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  getBrowserTabFaviconsForUrl,
} from '@renderer/features/tabs/lib/chat-page-favicon'
import { registerFaviconSourceForWebContents } from '@renderer/shared/lib/favicon-cache'
import {
  benchmarkTime,
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'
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
import type {
  BrowserShellRecentlyClosedTabGroupRecordRequest,
  BrowserShellRecentlyClosedTabRecordRequest,
} from '@shared/tabs/recently-closed'
import {
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import {
  findBrowserShellRecentlyClosedEntry,
  newestBrowserShellRecentlyClosedEntry,
  tabSessionSnapshotForRecentlyClosedTab,
  tabSessionSnapshotForRecentlyClosedTabGroup,
} from '@shared/tabs/recently-closed'
import type { BrowserShellPersistedNavigationHistory } from '@shared/tabs/tab-session'

const PRINT_PREVIEW_SURFACE_WAIT_MS = 2500
const PRINT_PREVIEW_SURFACE_POLL_MS = 50
const PRINT_PREVIEW_NATIVE_SURFACE_POLL_MS = 250
const TAB_PREVIEW_WARM_START_DELAY_MS = 600
const TAB_PREVIEW_WARM_BETWEEN_TABS_MS = 80
const TAB_PREVIEW_WARM_MAX_TABS = 16
const BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS = 250
const ACTIVE_SWITCH_SYNC_QUIET_MS = 500
const ACTIVE_SWITCH_NATIVE_HIGHLIGHT_QUIET_MS = 1500

type InternalPageMessagePayload = Record<string, unknown>

function toInternalPageMessagePayload(payload: unknown): InternalPageMessagePayload {
  return payload !== null && typeof payload === 'object' ? payload as InternalPageMessagePayload : {}
}

function areTabGroupsEqual(left: readonly TabGroup[], right: readonly TabGroup[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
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
    id: group.id,
    index,
    kind: group.kind ?? null,
    managed: group.managed ?? false,
    nativeGroupId: group.nativeGroupId ?? null,
    pinned: group.pinned ?? false,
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
  if (typeof window === 'undefined' || typeof window.webContents?.getTabGroups !== 'function') {
    return []
  }
  try {
    return window.webContents.getTabGroups(anchor ?? undefined)
  } catch (error) {
    console.warn('[browser-shell] failed to read native tab groups', error)
    return []
  }
}

function getCurrentWindowWebContentsHandles(
  knownHandles: readonly WebContentsHandle[] = [],
): WebContentsHandle[] | null {
  if (typeof window === 'undefined' || typeof window.webContents?.getAll !== 'function') {
    return null
  }
  try {
    const handles = window.webContents.getAll({ adopt: true })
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
  if (typeof window === 'undefined' || typeof window.webContents?.fromId !== 'function') {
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
    const adopted = window.webContents.fromId(id, { adopt: true })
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

function restoreNativeTabGroupModels(restoredGroups: readonly TabGroup[]): TabGroup[] {
  if (typeof window === 'undefined' || typeof window.webContents?.groupTabs !== 'function') {
    return [...restoredGroups]
  }

  return restoredGroups.map((group) => {
    if (group.managed || group.kind === 'project-chat') {
      return group
    }
    try {
      const restoredNativeGroupId =
        group.nativeGroupId ?? nativeIdFromTabGroupId(group.id) ?? undefined
      const nativeGroupId = window.webContents?.groupTabs?.(
        group.tabIds,
        restoredNativeGroupId ? { groupId: restoredNativeGroupId } : undefined,
      ) ?? -1
      if (nativeGroupId <= 0) return group

      window.webContents?.updateTabGroup?.(nativeGroupId, {
        collapsed: group.collapsed,
        title: group.name,
        ...(nativeTabGroupColorFor(group) ? { color: nativeTabGroupColorFor(group) } : {}),
      })
      return {
        ...group,
        id: tabGroupIdFromNativeId(nativeGroupId),
        nativeGroupId,
      }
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
  setPinned?: (pinned: boolean) => boolean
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
  tabId?: number | null
  navigationMode?: BrowserTabNavigationMode
}

const SITE_DETAILS_SETTINGS_URL = 'sol://settings/content/siteDetails?site='
const LOG_NEWTAB_COMMANDS = import.meta.env.DEV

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
    groupId: -1,
    frozen: tab.frozen === true,
    discarded: tab.discarded === true,
    needsAttention: false,
    autoDiscardable: tab.autoDiscardable !== false,
    audible: false,
    muted: tab.muted === true,
    mediaCapture: EMPTY_BROWSER_TAB_MEDIA_CAPTURE_STATE,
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

async function resolveTargetUrl(
  rawValue: string,
  fallbackUrl: string,
): Promise<string | null> {
  const query = rawValue.trim()
  if (!query) return fallbackUrl

  return normalizeAddressBarInput(query, isValidAddressBarUrl)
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
    const tabChanged = url !== tab.url || navigationHistory !== tab.navigationHistory
    if (!tabChanged) return tab
    changed = true
    return {
      ...tab,
      url,
      ...(navigationHistory ? { navigationHistory } : {}),
    }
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

async function loadPersistedTabGroupsSnapshot(
  explicitRestoreSnapshot: PersistedTabGroupsSnapshot | null,
): Promise<LoadedPersistedSnapshot> {
  if (typeof window === 'undefined') {
    return { snapshot: null, consumedExplicitRestoreSnapshot: false }
  }

  if (typeof window.browserShell?.consumeInitialTabSession === 'function') {
    const snapshot = parsePersistedSnapshotValue(window.browserShell.consumeInitialTabSession())
    if (snapshot?.tabs.length) {
      return { snapshot, consumedExplicitRestoreSnapshot: false }
    }
  }

  const explicitSnapshot = parsePersistedSnapshotValue(explicitRestoreSnapshot)
  if (explicitSnapshot?.tabs.length) {
    return { snapshot: explicitSnapshot, consumedExplicitRestoreSnapshot: true }
  }

  if (typeof window.browserShell?.loadTabSession === 'function') {
    try {
      const snapshot = parsePersistedSnapshotValue(await window.browserShell.loadTabSession())
      if (snapshot?.tabs.length) {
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
  if (snapshot?.tabs.length && typeof window.browserShell?.saveTabSession === 'function') {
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
      return await window.browserShell.saveTabSession(snapshot)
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
  const displayTitle = displayMetadata?.displayTitle?.trim() || null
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
          displayTitleSource: displayMetadata?.displayTitleSource ?? null,
        }
      : {}),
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
  }
}

function hasWebContentsNamespace(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.webContents?.create === 'function'
  )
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
    if (typeof typed.setPinned === 'function' && typed.pinned !== pinned) {
      try {
        typed.setPinned(pinned)
      } catch {
        // The renderer-side pinned list remains the source of truth on older
        // Electron builds without direct contentview pinning.
      }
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

function postToInternalPage(
  webContents: WebContentsHandle,
  channel: string,
  payload: unknown,
): void {
  const typed = webContents as BrowserWebContentsHandle
  const postMessage = typed.internalPages?.postMessage ?? typed.internalPages?.send
  if (postMessage) {
    postMessage.call(typed.internalPages, channel, payload)
    return
  }
  typed.sendToInternalPage?.(channel, payload)
}

function isDownloadsInternalPageInfo(info: unknown): boolean {
  const page = info as { path?: unknown; pattern?: unknown; url?: unknown } | null
  return page?.path === '/downloads' ||
    page?.pattern === '/downloads' ||
    (typeof page?.url === 'string' && isDownloadsUrl(page.url))
}

function isLegacyDownloadsFallbackPage(webContents: WebContentsHandle): boolean {
  const typed = webContents as BrowserWebContentsHandle
  if (isDownloadsInternalPageInfo(typed.internalPages?.getInfo?.())) return true
  return isDownloadsUrl(webContents.url || '')
}

function postDownloadsListToInternalPage(webContents: WebContentsHandle): void {
  const requestId = `host-refresh-${Date.now()}-${Math.random().toString(36).slice(2)}`
  void window.browserShell.downloads.list().then((downloads) => {
    postToInternalPage(webContents, 'downloads:list-response', { requestId, downloads })
  })
}

function installDownloadsActionFallback(webContents: WebContentsHandle): () => void {
  const typed = webContents as BrowserWebContentsHandle
  if (typeof typed.executeJavaScript !== 'function') return () => {}
  const executeJavaScript = typed.executeJavaScript.bind(typed)

  void executeJavaScript(`
    (() => {
      if (window.__browserShellDownloadsActionFallbackInstalled) return true;
      window.__browserShellDownloadsActionFallbackInstalled = true;
      window.__browserShellDownloadsActionQueue = [];
      document.addEventListener('click', (event) => {
        const target = event.target && event.target.closest
          ? event.target.closest('[data-download-action]')
          : null;
        if (!target) return;
        const action = target.getAttribute('data-download-action');
        if (!action) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        window.__browserShellDownloadsActionQueue.push({
          action,
          id: target.getAttribute('data-download-id') || '',
        });
      }, true);
      return true;
    })()
  `).catch(() => {})

  const drain = () => {
    void executeJavaScript<Array<{ action: string; id: string }>>(`
      (() => {
        const queue = Array.isArray(window.__browserShellDownloadsActionQueue)
          ? window.__browserShellDownloadsActionQueue
          : [];
        window.__browserShellDownloadsActionQueue = [];
        return queue;
      })()
    `).then((actions) => {
      for (const entry of actions ?? []) {
        const id = String(entry?.id ?? '')
        switch (entry?.action) {
          case 'clear':
            void window.browserShell.downloads.clear().then(() => {
              postToInternalPage(webContents, 'downloads:cleared', {})
            })
            break
          case 'remove':
            void window.browserShell.downloads.remove(id).then(({ success }) => {
              postToInternalPage(webContents, 'downloads:removed', { id, success })
            })
            break
          case 'open':
            void window.browserShell.downloads.open(id)
            break
          case 'show-in-folder':
            void window.browserShell.downloads.showInFolder(id)
            break
        }
      }
    }).catch(() => {})
  }

  const intervalId = window.setInterval(drain, 100)
  return () => {
    window.clearInterval(intervalId)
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
  })
  const didAttemptRestoreRef = React.useRef(false)
  const restoreInFlightRef = React.useRef(false)
  const hostedPrintPreviewIdsRef = React.useRef<Set<number>>(new Set())
  const [managerVersion] = React.useState(0)
  const [activeTabId, setActiveTabId] = React.useState<number | null>(null)
  const activeTabIdRef = React.useRef<number | null>(null)
  activeTabIdRef.current = activeTabId
  const [tabSlots, setTabSlots] = React.useState<TabSlotsState>(EMPTY_TAB_SLOTS)
  const [tabGroups, setTabGroups] = React.useState<TabGroup[]>([])
  const [pinnedTabIds, setPinnedTabIds] = React.useState<number[]>([])
  const pinnedTabIdSetRef = React.useRef<ReadonlySet<number>>(new Set())
  const [editingTabGroupId, setEditingTabGroupId] = React.useState<string | null>(null)
  const [webContentsReady, setWebContentsReady] = React.useState(hasWebContentsNamespace)
  const [browser, setBrowser] = React.useState<BrowserState>(() => createInitialBrowserState(initialUrl))
  const tabDisplayMetadataRef = React.useRef<Record<number, BrowserTabDisplayMetadata>>({})
  const [tabDisplayMetadataVersion, setTabDisplayMetadataVersion] = React.useState(0)
  const previousManagerSnapshotRef = React.useRef<TabManagerSnapshot | null>(null)
  const backgroundManagerSnapshotSyncTimerRef = React.useRef<ReturnType<typeof window.setTimeout> | null>(null)
  const nativeHighlightSyncTimerRef = React.useRef<ReturnType<typeof window.setTimeout> | null>(null)
  const activeSwitchSyncQuietUntilMsRef = React.useRef(0)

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
  const managerSnapshot = useTabManagerSnapshot(manager)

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
      const currentActiveId =
        requestedActiveId !== null && handles.some((wc) => wc.id === requestedActiveId)
          ? requestedActiveId
          : handles[0]?.id ?? null
      if (currentActiveId !== previousActiveTabId) {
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
      setTabSlots((prev) =>
        benchmarkTime(
          'syncTabs.setTabSlots.reducer',
          () => tabSlotsFromTabIds(
            orderedTabs.map((tab) => tab.tabId),
            currentActiveId,
            prev,
          ),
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
    [manager, runNativeHighlightSync, schedulePostInteractionNativeHighlightSync],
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
    [manager, syncTabs],
  )

  const setTabDisplayMetadata = React.useCallback((
    tabId: number,
    metadata: BrowserTabDisplayMetadata | null,
  ) => {
    const normalizedTitle = metadata?.displayTitle?.trim() || null
    const faviconOverride = metadata?.faviconOverride?.trim() || null
    const faviconStatus = metadata?.faviconStatus ?? null
    const faviconBadgeColor = metadata?.faviconBadgeColor?.trim() || null
    const next = normalizedTitle || faviconStatus || faviconOverride
      ? {
          ...(normalizedTitle ? { displayTitle: normalizedTitle } : {}),
          displayTitleSource: metadata?.displayTitleSource ?? null,
          faviconOverride,
          faviconStatus,
          faviconBadgeColor,
        }
      : null
    const current = tabDisplayMetadataRef.current[tabId] ?? null

    if (
      (current?.displayTitle ?? null) === (next?.displayTitle ?? null) &&
      (current?.displayTitleSource ?? null) === (next?.displayTitleSource ?? null) &&
      (current?.faviconOverride ?? null) === (next?.faviconOverride ?? null) &&
      (current?.faviconStatus ?? null) === (next?.faviconStatus ?? null) &&
      (current?.faviconBadgeColor ?? null) === (next?.faviconBadgeColor ?? null)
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
    [manager, reorderManagerToTabIds, syncTabs, tabSlots],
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
    [manager, reorderManagerToTabIds, syncTabs],
  )

  const reorderTabGroup = React.useCallback(
    (groupId: string, newIndex: number) => {
      const group = tabGroups.find((candidate) => candidate.id === groupId)
      if (!group) return
      const liveTabIds = manager.list().map((handle) => handle.id)
      const groupTabIds = liveTabIds.filter((tabId) => group.tabIds.includes(tabId))
      if (groupTabIds.length === 0) return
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
      if (nativeGroupId !== null) {
        try {
          window.webContents?.moveTabGroup?.(nativeGroupId, newIndex)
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
      setTabSlots((prev) => orderTabSlotsByTabIds(prev, nextOrder))
      setTabGroups((prev) => pruneTabGroups(prev, nextOrder))
      syncTabs()
    },
    [manager, reorderManagerToTabIds, syncTabs, tabGroups],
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
          window.webContents?.groupTabs?.(uniqueTabIds, { groupId: nativeGroupId })
        } else if (!targetGroup) {
          window.webContents?.ungroupTabs?.(uniqueTabIds)
        }
      } catch (error) {
        console.warn('[browser-shell] failed to sync native sidebar tab grouping', error)
      }

      setTabSlots((prev) => orderTabSlotsByTabIds(prev, nextOrder))
      setTabGroups((prev) => {
        const next = pruneTabGroups(
          moveTabGroupMembershipBlock(prev, uniqueTabIds, targetGroup),
          nextOrder,
        )
        return next
      })
      syncTabs()
    },
    [manager, reorderManagerToTabIds, syncTabs, tabGroups],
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

    if (!syncImmediately || insideActiveSwitchQuietWindow) {
      const delayMs = insideActiveSwitchQuietWindow
        ? Math.max(BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS, activeSwitchSyncQuietUntilMsRef.current - nowMs)
        : BACKGROUND_MANAGER_SNAPSHOT_SYNC_MS
      scheduleDeferredSyncTabs(delayMs, {
        reason: insideActiveSwitchQuietWindow ? 'active-switch-quiet-window' : 'background-manager-snapshot',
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
  }, [activeTabId, managerSnapshot, scheduleDeferredSyncTabs])

  React.useEffect(() => {
    return () => {
      if (backgroundManagerSnapshotSyncTimerRef.current !== null) {
        window.clearTimeout(backgroundManagerSnapshotSyncTimerRef.current)
        backgroundManagerSnapshotSyncTimerRef.current = null
      }
      if (nativeHighlightSyncTimerRef.current !== null) {
        window.clearTimeout(nativeHighlightSyncTimerRef.current)
        nativeHighlightSyncTimerRef.current = null
      }
    }
  }, [])

  React.useEffect(() => {
    manager.setPopupOpenHandler(({ source, webContents, disposition }) => {
      const activate = disposition !== 'background-tab'
      const activeId = activate ? webContents.id : activeTabId
      if (activate) {
        setActiveTabId(webContents.id)
      }
      setTabSlots((prev) => {
        const next = tabSlotsFromTabIds(
          manager.list().map((handle) => handle.id),
          activeId,
          prev,
        )
        return activate ? setActiveTabSlot(next, webContents.id) : next
      })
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
  }, [activeTabId, manager, syncTabs])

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
      const explicitSnapshot = parsePersistedSnapshotValue(restoreSnapshot)
      const explicitActiveIndex = explicitSnapshot?.activeTabIndex ?? 0
      logSidebarDragDebug('restore:adopt-native-handles:start', {
        explicitActiveIndex,
        explicitGroupCount: explicitSnapshot?.groups.length ?? 0,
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
          manager.adopt(handle, {
            initialObservedState: tab
              ? restoredObservedStateForTab(tab, handle.id, index === explicitActiveIndex)
              : undefined,
            seedFromNative: !tab,
          })
        }
        manager.reorderLocal(nativeWindowHandles)
      })
      const restoredIds = nativeWindowHandles.map((handle) => handle.id)
      if (explicitSnapshot?.tabs.length) {
        onRestoredTabSnapshotEntries?.(restoredIds.map((tabId, index) => {
          const chat = explicitSnapshot.tabs[index]?.chat
          return chat ? { tabId, chat } : { tabId }
        }))
      }
      const nativeHighlightedActiveId =
        nativeWindowHandles.find((handle) => (handle as BrowserWebContentsHandle).highlighted)?.id ??
        nativeWindowHandles[0].id
      const restoredActiveId = explicitSnapshot?.tabs.length
        ? restoredIds[explicitSnapshot.activeTabIndex ?? 0] ?? restoredIds[0]
        : nativeHighlightedActiveId
      setActiveTabId(restoredActiveId)
      setTabSlots((prev) =>
        tabSlotsFromTabIds(
          restoredIds,
          restoredActiveId,
          prev,
        ),
      )
      const restoredPinnedTabIds = explicitSnapshot?.tabs.length
        ? restorePinnedTabIdsFromSnapshot(explicitSnapshot, restoredIds)
        : []
      syncRestoredPinnedStateToHandles(nativeWindowHandles, restoredPinnedTabIds, manager)
      pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
      setPinnedTabIds(restoredPinnedTabIds)
      if (explicitSnapshot?.tabs.length && explicitSnapshot.groups.length > 0) {
        const restoredGroups = restoreNativeTabGroupModels(restoreTabGroupsFromSnapshot(explicitSnapshot, restoredIds))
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
          const nativeGroups = getNativeTabGroups(nativeWindowHandles[0])
          const nativeSnapshots = nativeWindowHandles.map((handle) => ({
            tabId: handle.id,
            groupId: manager.observedState(handle)?.groupId ?? (handle as BrowserWebContentsHandle).groupId ?? -1,
          }))
          const nativeNext = nativeGroups.length > 0
            ? buildTabGroupsFromNativeSnapshots(nativeSnapshots, nativeGroups, prev)
            : pruneTabGroups(prev, restoredIds)
          logSidebarDragDebug('restore:adopt-native-handles:native-groups', {
            nativeGroupCount: nativeGroups.length,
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
          const wc = manager.open(initialUrl)
          setActiveTabId(wc.id)
          syncTabs({}, wc.id)
          return
        }
        const activeIndex = snapshot.activeTabIndex ?? 0
        if (typeof window.webContents?.restoreWindowSession === 'function') {
          try {
            const restored = window.webContents.restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot), {
              partition: manager.partition,
              allowPopups: true,
              allowChromeHistory,
              allowChromeSettings,
              allowChromeWebUI,
              browserName: manager.browserName,
              browserLogo: manager.browserLogo,
              maxTabs: snapshot.tabs.length,
            })
            if (restored.handles.length > 0) {
              manager.batch(() => {
                for (const [index, handle] of restored.handles.entries()) {
                  const tab = snapshot.tabs[index]
                  manager.adopt(handle, {
                    initialObservedState: tab
                      ? restoredObservedStateForTab(
                          tab,
                          handle.id,
                          index === (restored.activeIndex ?? activeIndex),
                        )
                      : undefined,
                    seedFromNative: false,
                  })
                }
                manager.reorderLocal(restored.handles)
              })
              if (restored.errors.length > 0) {
                console.warn('[browser-shell] native window session restore completed with warnings', restored.errors)
              }
              const restoredIds = restored.handles.map((handle) => handle.id)
              onRestoredTabSnapshotEntries?.(restoredIds.map((tabId, index) => {
                const chat = snapshot.tabs[index]?.chat
                return chat ? { tabId, chat } : { tabId }
              }))
              const restoredActiveId =
                restored.active?.id ??
                restoredIds[restored.activeIndex] ??
                restoredIds[activeIndex] ??
                restoredIds[0] ??
                null
              if (restoredActiveId !== null) {
                setActiveTabId(restoredActiveId)
              }
              const restoredPinnedTabIds = restorePinnedTabIdsFromSnapshot(snapshot, restoredIds)
              syncRestoredPinnedStateToHandles(restored.handles, restoredPinnedTabIds, manager)
              pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
              setPinnedTabIds(restoredPinnedTabIds)
              const restoredGroups = restoreTabGroupsFromSnapshot(snapshot, restoredIds)
              setTabGroups(restoredGroups.map((group) => {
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
              }))
              setTabSlots((prev) =>
                tabSlotsFromTabIds(restoredIds, restoredActiveId, prev),
              )
              if (result.consumedExplicitRestoreSnapshot) {
                onRestoreSnapshotConsumed?.()
              }
              syncTabs({}, restoredActiveId)
              return
            }
          } catch (error) {
            console.warn('[browser-shell] failed to restore native window session', error)
          }
        }

        const restoredIds: number[] = []
        manager.batch(() => {
          for (const [index, tab] of snapshot.tabs.entries()) {
            const active = index === activeIndex
            const wc = manager.open(resolveInternalPageAlias(tab.url), {
              initialObservedState: restoredObservedStateForTab(tab, -1, active),
              seedFromNative: false,
            })
            manager.updateObservedState(wc, restoredObservedStateForTab(tab, wc.id, active))
            restoredIds.push(wc.id)
            if (tab.pinned) {
              const typed = wc as BrowserWebContentsHandle
              if (typeof typed.setPinned === 'function') {
                try {
                  typed.setPinned(true)
                  manager.updateObservedState(wc, { pinned: true })
                } catch {
                  // The renderer-side pinned list below remains the source of truth
                  // on older Electron builds without direct contentview pinning.
                }
              }
            }
          }
        })
        onRestoredTabSnapshotEntries?.(restoredIds.map((tabId, index) => {
          const chat = snapshot.tabs[index]?.chat
          return chat ? { tabId, chat } : { tabId }
        }))
        const restoredActiveId = restoredIds[activeIndex] ?? restoredIds[0] ?? null
        if (restoredActiveId !== null) {
          setActiveTabId(restoredActiveId)
        }
        const restoredPinnedTabIds = restorePinnedTabIdsFromSnapshot(snapshot, restoredIds)
        pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
        setPinnedTabIds(restoredPinnedTabIds)
        setTabGroups(restoreNativeTabGroupModels(restoreTabGroupsFromSnapshot(snapshot, restoredIds)))
        if (result.consumedExplicitRestoreSnapshot) {
          onRestoreSnapshotConsumed?.()
        }
        syncTabs({}, restoredActiveId)
      }).catch((error) => {
        console.warn('[browser-shell] failed to restore tab session snapshot', error)
        restoreInFlightRef.current = false
        if (cancelled || manager.size() > 0) return
        const wc = manager.open(initialUrl)
        setActiveTabId(wc.id)
        syncTabs({}, wc.id)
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
  }, [allowChromeHistory, allowChromeSettings, allowChromeWebUI, enabled, initialUrl, manager, offTheRecord, onRestoreSnapshotConsumed, onRestoredTabSnapshotEntries, restoreSnapshot, syncTabs, webContentsReady])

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
        onOpenUrl: (url) => activeWebContents.loadURL(resolveInternalPageAlias(url)),
        onStartChat: dispatchNewtabStartChat,
        onAttachFiles: dispatchNewtabAttachFiles,
        onAttachProject: dispatchNewtabAttachProject,
        onRemoveProject: dispatchNewtabRemoveProject,
        onSelectRecentProject: dispatchNewtabSelectRecentProject,
        onDefaultBrowserStatusRequest: () => window.browserShell.getDefaultBrowserStatus(),
        onSetDefaultBrowser: () => window.browserShell.setDefaultBrowser(),
        onReady: dispatchNewtabReady,
      }),
    [],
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
    const activeWebContents = getActiveWebContents()
    if (!activeWebContents) return
    let disposed = false
    let unsubscribeNewtabCommands = () => {}
    const newtabCommands = buildNewtabCommands(activeWebContents)

    void newtabCommands.subscribe().then((unsubscribe) => {
      if (disposed) return
      unsubscribeNewtabCommands = unsubscribe
    })

    return () => {
      disposed = true
      unsubscribeNewtabCommands()
    }
  }, [activeTabId, buildNewtabCommands, getActiveWebContents])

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
      try {
        if (typeof nativeGroupId === 'number' && nativeGroupId > 0) {
          nextGroupId = tabGroupIdFromNativeId(nativeGroupId)
          window.webContents?.groupTabs?.(adoptedTabIds, { groupId: nativeGroupId })
          window.webContents?.updateTabGroup?.(nativeGroupId, {
            collapsed: pendingGroup.collapsed,
            ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
            title: pendingGroup.name,
          })
        } else if (adoptedTabIds.length > 0) {
          const createdNativeGroupId = window.webContents?.groupTabs?.(adoptedTabIds) ?? -1
          if (createdNativeGroupId > 0) {
            nativeGroupId = createdNativeGroupId
            nextGroupId = tabGroupIdFromNativeId(createdNativeGroupId)
            window.webContents?.updateTabGroup?.(createdNativeGroupId, {
              collapsed: pendingGroup.collapsed,
              ...(pendingGroup.color ? { color: pendingGroup.color } : {}),
              title: pendingGroup.name,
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
            createdAt: Date.now(),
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
      lookupWebContentsById: (webContentsId) => window.webContents?.fromId?.(webContentsId) ?? null,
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
  }, [activeTabId, initialUrl, manager, syncTabs, tabGroups, webContentsReady])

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

  const reconcileNativeWindowHandles = React.useCallback((webContentsIds?: readonly number[]) => {
    if (!enabled || !webContentsReady) return
    const beforeHandles = [...manager.list()]
    const nativeHandles = webContentsIds
      ? getCurrentWindowWebContentsHandlesById(webContentsIds, beforeHandles) ?? getCurrentWindowWebContentsHandles(beforeHandles)
      : getCurrentWindowWebContentsHandles(beforeHandles)
    if (!nativeHandles) return
    if (nativeHandles.length === 0 && manager.size() === 0) return

    const nativeIds = new Set(nativeHandles.map((handle) => handle.id))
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

    if (!changed) return

    const reconciledHandles = manager.list()
    const reconciledIds = reconciledHandles.map((handle) => handle.id)
    if (reconciledIds.length === 0 && beforeHandles.length > 0) {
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
    let nextActiveId = reconciledIds[0] ?? null
    if (activeTabId !== null && nativeIds.has(activeTabId)) {
      nextActiveId = activeTabId
    }
    if (highlightedId !== null && nativeIds.has(highlightedId)) {
      nextActiveId = highlightedId
    }

    if (nextActiveId !== activeTabId) {
      setActiveTabId(nextActiveId)
    }
    setTabSlots((prev) => tabSlotsFromTabIds(reconciledIds, nextActiveId, prev))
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
      return areTabGroupsEqual(prev, next) ? prev : next
    })
    syncTabs({}, nextActiveId)
  }, [activeTabId, enabled, initialUrl, manager, syncTabs, webContentsReady])

  React.useEffect(() => {
    if (
      !enabled ||
      !webContentsReady ||
      typeof window === 'undefined' ||
      typeof window.webContents?.getAll !== 'function'
    ) {
      return
    }

    let frameId: number | null = null
    let pendingWebContentsIds: readonly number[] | null = null
    const reconcile = (webContentsIds?: readonly number[] | Event) => {
      pendingWebContentsIds = Array.isArray(webContentsIds) ? webContentsIds : null
      if (frameId !== null) return
      frameId = window.requestAnimationFrame(() => {
        frameId = null
        const ids = pendingWebContentsIds
        pendingWebContentsIds = null
        reconcileNativeWindowHandles(ids ?? undefined)
      })
    }
    const idleTimer = window.setTimeout(reconcile, 0)
    if (typeof window.webContents?.onCurrentWindowChanged === 'function') {
      const unsubscribe = window.webContents.onCurrentWindowChanged(reconcile)
      return () => {
        window.clearTimeout(idleTimer)
        if (frameId !== null) window.cancelAnimationFrame(frameId)
        unsubscribe()
      }
    }

    const timer = window.setInterval(reconcile, 1000)
    window.addEventListener('focus', reconcile)
    document.addEventListener('visibilitychange', reconcile)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(idleTimer)
      if (frameId !== null) window.cancelAnimationFrame(frameId)
      window.removeEventListener('focus', reconcile)
      document.removeEventListener('visibilitychange', reconcile)
    }
  }, [enabled, reconcileNativeWindowHandles, webContentsReady])

  React.useEffect(() => {
    const orderedTabIds = browser.tabs.map((tab) => tab.tabId)
    setTabGroups((prev) => {
      const nativeGroups = getNativeTabGroups(getActiveWebContents())
      const nativeNext = nativeGroups.length > 0
        ? buildTabGroupsFromNativeSnapshots(browser.tabs, nativeGroups, prev)
        : pruneTabGroups(prev, orderedTabIds)
      const next = mergeNativeAndProductTabGroups(prev, nativeNext, orderedTabIds)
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
    return savePersistedTabGroupsSnapshot(serializeTabGroupsSnapshot(
      browser.tabs.map((tab) => ({
        ...tab,
        chat: getTabChatRestoreMetadata?.(tab) ?? undefined,
      })),
      tabGroups,
      activeTabId,
      // Agent-owned pages belong to their conversation, not the window:
      // they never enter the restored session.
      { excludeTabIds: agentTabsOwnershipStore.ownedTabIds() },
    ))
  }, [activeTabId, browser.ready, browser.tabs, getTabChatRestoreMetadata, offTheRecord, tabGroups])

  React.useEffect(() => {
    void saveCurrentTabSessionSnapshot()
  }, [agentTabOwnershipVersion, pinnedTabIds, saveCurrentTabSessionSnapshot])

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
    const typed = activeWebContents as BrowserWebContentsHandle
    const newtabCommands = buildNewtabCommands(activeWebContents)
    let downloadsActionFallbackCleanup: (() => void) | null = null
    let disposed = false
    const installDownloadsFallbackForCurrentPage = () => {
      if (!isLegacyDownloadsFallbackPage(activeWebContents)) return
      downloadsActionFallbackCleanup?.()
      downloadsActionFallbackCleanup = installDownloadsActionFallback(activeWebContents)
    }

    const unsubscribeState = activeWebContents.observeState((state) => {
      const currentActiveTabId = activeWebContents.id
      const observedUrl = state.url || ''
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
      if (loadFinished && isLegacyDownloadsFallbackPage(activeWebContents)) {
        installDownloadsFallbackForCurrentPage()
      }
    })

    const internalPageUnsubscribers: Array<() => void> = []
    const installInternalPageHandlers = () => {
      if (disposed) return
      const onInternalPageMessage = typed.internalPages?.onMessage
      if (!onInternalPageMessage) return
      internalPageUnsubscribers.push(
        onInternalPageMessage('newtab:open-url', (rawPayload: unknown) => {
          const payload = toInternalPageMessagePayload(rawPayload)
          const url = String(payload?.url || '')
          if (url) activeWebContents.loadURL(resolveInternalPageAlias(url))
        }),
        onInternalPageMessage('downloads:list-request', (rawPayload: unknown) => {
          const payload = toInternalPageMessagePayload(rawPayload)
          const requestId = String(payload?.requestId ?? '')
          void window.browserShell.downloads.list().then((downloads) => {
            postToInternalPage(activeWebContents, 'downloads:list-response', { requestId, downloads })
          })
        }),
        onInternalPageMessage('downloads:clear', () => {
          void window.browserShell.downloads.clear().then(() => {
            postToInternalPage(activeWebContents, 'downloads:cleared', {})
          })
        }),
        onInternalPageMessage('downloads:remove', (rawPayload: unknown) => {
          const payload = toInternalPageMessagePayload(rawPayload)
          const id = String(payload?.id ?? '')
          void window.browserShell.downloads.remove(id).then(({ success }) => {
            postToInternalPage(activeWebContents, 'downloads:removed', { id, success })
          })
        }),
        onInternalPageMessage('downloads:open', (rawPayload: unknown) => {
          const payload = toInternalPageMessagePayload(rawPayload)
          const id = String(payload?.id ?? '')
          void window.browserShell.downloads.open(id)
        }),
        onInternalPageMessage('downloads:show-in-folder', (rawPayload: unknown) => {
          const payload = toInternalPageMessagePayload(rawPayload)
          const id = String(payload?.id ?? '')
          void window.browserShell.downloads.showInFolder(id)
        }),
      )
    }
    const prepareInternalPageHandlers = async () => {
      try {
        await typed.internalPages?.refreshInfo?.()
      } catch {
        // Non-internal pages do not need bridge handlers.
      }
      try {
        await typed.internalPages?.whenReady?.()
      } catch {
        // Fall through and attempt to install handlers for older builds.
      }
      installInternalPageHandlers()
      if (isLegacyDownloadsFallbackPage(activeWebContents)) {
        installDownloadsFallbackForCurrentPage()
        postDownloadsListToInternalPage(activeWebContents)
        window.setTimeout(() => {
          if (!disposed) postDownloadsListToInternalPage(activeWebContents)
        }, 250)
      }
    }
    void prepareInternalPageHandlers()

    return () => {
      disposed = true
      downloadsActionFallbackCleanup?.()
      unsubscribeState()
      for (const unsubscribe of internalPageUnsubscribers) {
        unsubscribe()
      }
    }
  }, [activeContentViewRegistry, activeTabId, buildNewtabCommands, getActiveWebContents, syncTabs])

  const loadAddress = React.useCallback(
    async (rawValue: string, options?: BrowserTabActionOptions) => {
      const wc = getTargetWebContents(options)
      if (!wc || wc.isDestroyed) return null

      const target = await resolveTargetUrl(rawValue, initialUrl)
      if (!target) return null
      const loadTarget = resolveInternalPageAlias(target)
      const displayTarget = toUserFacingInternalPageUrl(loadTarget)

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
      return displayTarget
    },
    [activeTabId, getTargetWebContents, initialUrl],
  )

  const replaceAddressInPlace = React.useCallback(
    async (rawValue: string, options?: BrowserTabActionOptions & { chatId?: string | null }) => {
      const wc = getTargetWebContents(options)
      if (!wc || wc.isDestroyed) return null

      const target = await resolveTargetUrl(rawValue, initialUrl)
      if (!target) return null
      const loadTarget = resolveInternalPageAlias(target)
      const displayTarget = toUserFacingInternalPageUrl(loadTarget)
      const typed = wc as BrowserWebContentsHandle
      if (typeof typed.executeJavaScript !== 'function') {
        return loadAddress(rawValue, { ...options, navigationMode: 'replace' })
      }

      try {
        await typed.executeJavaScript(
          `(() => {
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
        setBrowser((prev) => ({ ...prev, currentUrl: displayTarget, loading: false }))
      }
      syncTabs({ loading: false }, wc.id)
      return displayTarget
    },
    [activeTabId, getTargetWebContents, initialUrl, loadAddress, syncTabs],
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
    async (rawValue?: string, activate = true) => {
      if (!webContentsReady) return null
      const target = await resolveTargetUrl(rawValue?.trim() || '', initialUrl)
      if (!target) return null
      const loadTarget = resolveInternalPageAlias(target)

      const wc = manager.open(loadTarget)
      if (activate) {
        setActiveTabId(wc.id)
        setTabSlots((prev) => setActiveTabSlot(tabSlotsFromTabIds(
          manager.list().map((handle) => handle.id),
          wc.id,
          prev,
        ), wc.id))
      }
      syncTabs({}, activate ? wc.id : undefined)
      if (activate && !rawValue?.trim()) {
        window.setTimeout(() => {
          window.dispatchEvent(new CustomEvent('browser-shell:focus-active-address-bar'))
        }, 0)
      }
      return wc.id
    },
    [initialUrl, manager, syncTabs, webContentsReady],
  )

  const switchTab = React.useCallback(
    async (tabId: number) => {
      const switchStartedAtMs = window.performance.now()
      const handles = manager.list()
      recordBenchmarkEvent('switchTab.start', { tabId, tabCount: handles.length })
      if (!handles.some((wc) => wc.id === tabId)) {
        recordBenchmarkDuration('switchTab.missing', switchStartedAtMs, { tabId, tabCount: handles.length })
        return
      }
      if (activeTabIdRef.current === tabId) {
        recordBenchmarkDuration('switchTab.noopActive', switchStartedAtMs, {
          tabId,
          tabCount: handles.length,
        })
        return
      }
      activeSwitchSyncQuietUntilMsRef.current = Math.max(
        activeSwitchSyncQuietUntilMsRef.current,
        switchStartedAtMs + ACTIVE_SWITCH_SYNC_QUIET_MS,
      )
      unstable_batchedUpdates(() => {
        benchmarkTime('switchTab.setActiveTabId', () => {
          setActiveTabId(tabId)
        }, { tabId, tabCount: handles.length })
        setTabSlots((prev) =>
          benchmarkTime('switchTab.setTabSlots.reducer', () => setActiveTabSlot(prev, tabId), {
            tabId,
            tabCount: handles.length,
          }),
        )
      })
      scheduleDeferredSyncTabs(ACTIVE_SWITCH_SYNC_QUIET_MS, {
        reason: 'switch-tab-quiet-window',
        syncNativeHighlight: false,
      })
      schedulePostInteractionNativeHighlightSync('switch-tab-native-highlight-idle')
      recordBenchmarkDuration('switchTab.total', switchStartedAtMs, { tabId, tabCount: handles.length })
    },
    [manager, scheduleDeferredSyncTabs, schedulePostInteractionNativeHighlightSync],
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

  const recordRecentlyClosedTab = React.useCallback(
    async (wc: WebContentsHandle, tabIndex: number) => {
      if (offTheRecord) return
      const request = recentlyClosedTabRequestForHandle(wc, tabIndex)
      try {
        await window.browserShell.recordRecentlyClosedTab(request)
      } catch (error) {
        console.warn('[browser-shell] failed to record recently closed tab', error)
      }
    },
    [offTheRecord, recentlyClosedTabRequestForHandle],
  )

  const recordRecentlyClosedTabGroup = React.useCallback(
    async (
      group: TabGroup,
      handlesToClose: readonly WebContentsHandle[],
      allHandles: readonly WebContentsHandle[],
    ) => {
      if (offTheRecord) return
      const request: BrowserShellRecentlyClosedTabGroupRecordRequest = {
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
      try {
        await window.browserShell.recordRecentlyClosedTabGroup(request)
      } catch (error) {
        console.warn('[browser-shell] failed to record recently closed tab group', error)
      }
    },
    [offTheRecord, recentlyClosedTabRequestForHandle],
  )

  const restoreTabSessionSnapshot = React.useCallback(
    async (snapshot: PersistedTabGroupsSnapshot): Promise<number[]> => {
      if (snapshot.tabs.length === 0) return []

      const activeIndex = snapshot.activeTabIndex ?? 0
      if (typeof window.webContents?.restoreWindowSession === 'function') {
        try {
          const restored = window.webContents.restoreWindowSession(resolvePersistedSnapshotLoadUrls(snapshot), {
            partition: manager.partition,
            allowPopups: true,
            allowChromeHistory,
            allowChromeSettings,
            allowChromeWebUI,
            browserName: manager.browserName,
            browserLogo: manager.browserLogo,
            maxTabs: snapshot.tabs.length,
          })
          if (restored.handles.length > 0) {
            manager.batch(() => {
              for (const handle of restored.handles) {
                manager.adopt(handle)
              }
            })
            const restoredIds = restored.handles.map((handle) => handle.id)
            const restoredActiveId =
              restored.active?.id ??
              restoredIds[restored.activeIndex] ??
              restoredIds[activeIndex] ??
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
            const restoredGroups = restoreTabGroupsFromSnapshot(snapshot, restoredIds)
            setTabGroups((prev) => {
              const nextGroups = restoredGroups.map((group) => {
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
              return pruneTabGroups([...prev, ...nextGroups], manager.list().map((handle) => handle.id))
            })
            setTabSlots((prev) =>
              tabSlotsFromTabIds(
                manager.list().map((handle) => handle.id),
                restoredActiveId,
                prev,
              ),
            )
            syncTabs({}, restoredActiveId)
            return restoredIds
          }
        } catch (error) {
          console.warn('[browser-shell] failed to restore native tab session snapshot', error)
        }
      }

      const restoredIds: number[] = []
      const restoredHandles: WebContentsHandle[] = []
      manager.batch(() => {
        for (const [index, tab] of snapshot.tabs.entries()) {
          const active = index === activeIndex
          const wc = manager.open(resolveInternalPageAlias(tab.url), {
            initialObservedState: restoredObservedStateForTab(tab, -1, active),
            seedFromNative: false,
          })
          manager.updateObservedState(wc, restoredObservedStateForTab(tab, wc.id, active))
          restoredHandles.push(wc)
          restoredIds.push(wc.id)

          const typed = wc as BrowserWebContentsHandle
          if (tab.pinned && typeof typed.setPinned === 'function') {
            try {
              typed.setPinned(true)
              manager.updateObservedState(wc, { pinned: true })
            } catch (error) {
              console.warn('[browser-shell] failed to restore pinned tab state', error)
            }
          }
          if ((tab as { muted?: boolean }).muted && typeof typed.setAudioMuted === 'function') {
            try {
              typed.setAudioMuted(true)
            } catch (error) {
              console.warn('[browser-shell] failed to restore muted tab state', error)
            }
          }
          if (
            (tab as { autoDiscardable?: boolean }).autoDiscardable === false &&
            typeof typed.setAutoDiscardable === 'function'
          ) {
            try {
              typed.setAutoDiscardable(false)
            } catch (error) {
              console.warn('[browser-shell] failed to restore tab auto-discard state', error)
            }
          }
          if ((tab as { frozen?: boolean }).frozen && index !== activeIndex && typeof typed.setFrozen === 'function') {
            try {
              typed.setFrozen(true)
            } catch (error) {
              console.warn('[browser-shell] failed to restore frozen tab state', error)
            }
          }
          if ((tab as { discarded?: boolean }).discarded && index !== activeIndex && typeof typed.discard === 'function') {
            try {
              typed.discard()
            } catch (error) {
              console.warn('[browser-shell] failed to restore discarded tab state', error)
            }
          }
        }
      })

      for (const [index, tab] of snapshot.tabs.entries()) {
        const openerTabIndex = (tab as { openerTabIndex?: number }).openerTabIndex
        if (
          typeof openerTabIndex !== 'number' ||
          openerTabIndex === index ||
          openerTabIndex < 0 ||
          openerTabIndex >= restoredIds.length
        ) {
          continue
        }
        const wc = restoredHandles[index]
        const openerId = restoredIds[openerTabIndex]
        const typed = wc as BrowserWebContentsHandle | null
        if (typed && typeof openerId === 'number' && typeof typed.setOpener === 'function') {
          try {
            typed.setOpener(openerId)
          } catch (error) {
            console.warn('[browser-shell] failed to restore tab opener state', error)
          }
        }
      }

      const restoredActiveId = restoredIds[activeIndex] ?? restoredIds[0] ?? null
      if (restoredActiveId !== null) {
        setActiveTabId(restoredActiveId)
      }
      const restoredPinnedTabIds = restorePinnedTabIdsFromSnapshot(snapshot, restoredIds)
      pinnedTabIdSetRef.current = new Set(restoredPinnedTabIds)
      setPinnedTabIds(restoredPinnedTabIds)
      setTabGroups((prev) => {
        const restoredGroups = restoreNativeTabGroupModels(restoreTabGroupsFromSnapshot(snapshot, restoredIds))
        if (restoredGroups.length === 0) return prev
        const restoredGroupIds = new Set(restoredGroups.map((group) => group.id))
        return pruneTabGroups([
          ...prev.filter((group) => !restoredGroupIds.has(group.id)),
          ...restoredGroups,
        ], manager.list().map((handle) => handle.id))
      })
      setTabSlots((prev) =>
        tabSlotsFromTabIds(
          manager.list().map((handle) => handle.id),
          restoredActiveId,
          prev,
        ),
      )
      syncTabs({}, restoredActiveId)
      return restoredIds
    },
    [allowChromeHistory, allowChromeSettings, allowChromeWebUI, manager, syncTabs],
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
    async (tabId: number) => {
      const allTabs = manager.list()
      if (allTabs.length <= 1) {
        const onlyTab = allTabs.find((wc) => wc.id === tabId)
        if (!onlyTab) return
        await recordRecentlyClosedTab(onlyTab, 0)
        const replacementTabId = await createTab(undefined, true)
        if (replacementTabId === null) return
        manager.close(onlyTab)
        setTabSlots((prev) => removeTabFromSlots(prev, tabId).state)
        setEditingTabGroupId((current) => {
          const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
          return current === sourceGroup?.id ? null : current
        })
        syncTabs({}, replacementTabId)
        return
      }

      const index = allTabs.findIndex((wc) => wc.id === tabId)
      const wc = allTabs[index]
      if (!wc) return
      const openerTabId = typeof wc.openerTabId === 'number' ? wc.openerTabId : null
      const openerStillOpen = openerTabId !== null &&
        openerTabId !== tabId &&
        allTabs.some((candidate) => candidate.id === openerTabId)
      const nextActiveTabId = activeTabId === tabId
        ? openerStillOpen
          ? openerTabId
          : tabToActivateAfterClosingTabSlot(
              tabSlots,
              tabId,
              allTabs.map((tab) => tab.id),
            )
        : activeTabId
      const slotsResult = removeTabFromSlots(tabSlots, tabId)
      const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
      if (!isPrintPreviewUrl(wc.url)) {
        await recordRecentlyClosedTab(wc, index)
      }
      manager.close(wc)
      if (sourceGroup?.tabIds.length === 1) {
        setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
      }
      if (activeTabId === tabId && nextActiveTabId !== null) setActiveTabId(nextActiveTabId)
      setTabSlots(slotsResult.state)
      syncTabs({}, nextActiveTabId)
    },
    [activeTabId, createTab, manager, recordRecentlyClosedTab, syncTabs, tabGroups, tabSlots],
  )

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
  }, [closeTab, managerSnapshot.tabs])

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
        await closeTab(id)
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
        await closeTab(id)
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
        await closeTab(id)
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
        await closeTab(id)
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
    async (tabId: number, direction: SplitDirection = 'right') => {
      const hasTab = manager.list().some((wc) => wc.id === tabId)
      const focusedBefore = getFocusedLeaf(tabSlots)
      if (!hasTab) return
      let anchorTabId: number | null = null
      if (focusedBefore?.tabId === tabId) {
        anchorTabId = await createTab(undefined, false)
      }
      setTabSlots((prev) => {
        const base = anchorTabId !== null ? setActiveTabSlot(prev, anchorTabId) : prev
        return splitFocusedCellWithTab(base, tabId, direction)
      })
      setActiveTabId(tabId)
      syncTabs({}, tabId)
    },
    [createTab, manager, syncTabs, tabSlots],
  )

  const splitTabWithNewTab = React.useCallback(
    async (direction: SplitDirection = 'right') => {
      const tabId = await createTab(undefined, false)
      if (tabId === null) return null
      setTabSlots((prev) => splitFocusedCellWithTab(prev, tabId, direction))
      setActiveTabId(tabId)
      syncTabs({}, tabId)
      return tabId
    },
    [createTab, syncTabs],
  )

  const focusSplitCell = React.useCallback(
    async (cellId: string) => {
      const focusStartedAtMs = window.performance.now()
      const handles = manager.list()
      let targetTabId: number | null = null
      activeSwitchSyncQuietUntilMsRef.current = Math.max(
        activeSwitchSyncQuietUntilMsRef.current,
        focusStartedAtMs + ACTIVE_SWITCH_SYNC_QUIET_MS,
      )
      unstable_batchedUpdates(() => {
        setTabSlots((prev) =>
          benchmarkTime('focusSplitCell.setTabSlots.reducer', () => {
            const next = setActiveCell(prev, cellId)
            targetTabId = getFocusedLeaf(next)?.tabId ?? null
            return next
          }, {
            cellId,
            tabCount: handles.length,
          }),
        )
        if (targetTabId !== null && activeTabIdRef.current !== targetTabId) {
          benchmarkTime('focusSplitCell.setActiveTabId', () => {
            setActiveTabId(targetTabId)
          }, {
            cellId,
            tabCount: handles.length,
            tabId: targetTabId,
          })
        }
      })
      if (targetTabId !== null) {
        scheduleDeferredSyncTabs(ACTIVE_SWITCH_SYNC_QUIET_MS, {
          reason: 'focus-split-cell-quiet-window',
          syncNativeHighlight: false,
        })
        schedulePostInteractionNativeHighlightSync('focus-split-cell-native-highlight-idle')
      }
      recordBenchmarkDuration('focusSplitCell.total', focusStartedAtMs, {
        cellId,
        tabCount: handles.length,
        tabId: targetTabId,
      })
    },
    [manager, scheduleDeferredSyncTabs, schedulePostInteractionNativeHighlightSync],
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
      setTabSlots((prev) => setSplitSizesInState(prev, splitId, sizes))
    },
    [],
  )

  const createGroupWithTab = React.useCallback((tabId: number, options?: {
    name?: string
    kind?: TabGroup['kind']
    managed?: boolean
    collapsed?: boolean
    pinned?: boolean
  }) => {
    let createdGroupId = createTabGroupId()
    let nativeGroupId: number | undefined
    const groupName = options?.name ?? defaultTabGroupName(tabGroups)
    try {
      const createdNativeGroupId = window.webContents?.groupTabs?.([tabId]) ?? -1
      if (createdNativeGroupId > 0) {
        nativeGroupId = createdNativeGroupId
        createdGroupId = tabGroupIdFromNativeId(createdNativeGroupId)
        window.webContents?.updateTabGroup?.(createdNativeGroupId, {
          title: groupName,
        })
      }
    } catch (error) {
      console.warn('[browser-shell] failed to create native tab group', error)
    }
    setTabGroups((prev) => {
      const next = createGroupWithTabModel(prev, tabId, groupName, createdGroupId, {
        kind: options?.kind,
        managed: options?.managed,
        collapsed: options?.collapsed,
        pinned: options?.pinned,
      })
      return nativeGroupId
        ? next.map((group) => group.id === createdGroupId
          ? { ...group, nativeGroupId }
          : group)
        : next
    })
    return createdGroupId
  }, [tabGroups])

  const renameTabGroup = React.useCallback((groupId: string, name: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    const nativeGroupId = resolveNativeTabGroupId(group ?? groupId)
    if (nativeGroupId !== null) {
      try {
        window.webContents?.updateTabGroup?.(nativeGroupId, { title: name })
      } catch (error) {
        console.warn('[browser-shell] failed to rename native tab group', error)
      }
    }
    setTabGroups((prev) => renameTabGroupModel(prev, groupId, name))
  }, [tabGroups])

  const addTabToGroup = React.useCallback((tabId: number, groupId: string, tabIndex?: number) => {
    const sourceGroup = tabGroups.find((group) =>
      group.id !== groupId && group.tabIds.includes(tabId))
    const existing = tabGroups.find((candidate) => candidate.id === groupId)
    if (existing) {
      const liveTabIds = manager.list().map((handle) => handle.id)
      const nextOrder = orderTabIdsForGroupTabIndex(
        liveTabIds,
        [tabId],
        existing.tabIds,
        tabIndex,
      )
      reorderManagerToTabIds(nextOrder)
      setTabSlots((prev) => orderTabSlotsByTabIds(prev, nextOrder))
    }
    const nativeGroupId = resolveNativeTabGroupId(existing ?? groupId)
    if (nativeGroupId !== null) {
      try {
        window.webContents?.groupTabs?.([tabId], { groupId: nativeGroupId })
      } catch (error) {
        console.warn('[browser-shell] failed to add tab to native group', error)
      }
    }
    setTabGroups((prev) => addTabToGroupModel(prev, tabId, groupId, tabIndex))
    if (sourceGroup?.tabIds.length === 1) {
      setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
    }
    syncTabs()
  }, [manager, reorderManagerToTabIds, syncTabs, tabGroups])

  const addTabToGroupRight = React.useCallback(async (groupId: string): Promise<number | null> => {
    const tabId = await createTab(undefined, false)
    if (tabId === null) return null
    addTabToGroup(tabId, groupId)
    return tabId
  }, [addTabToGroup, createTab])

  const addTab = React.useCallback(async (rawValue?: string): Promise<number | null> => {
    return createTab(rawValue, true)
  }, [createTab])

  const reconcileManagedProjectTabGroups = React.useCallback((projectGroups: readonly ProjectChatTabGroupInput[]) => {
    const orderedTabIds = manager.list().map((handle) => handle.id)
    setTabGroups((prev) => reconcileProjectChatTabGroups(prev, orderedTabIds, projectGroups))
  }, [manager])

  const toggleTabGroupCollapsed = React.useCallback((groupId: string) => {
    const nextActiveTabId = tabToActivateAfterSingleTabGroupCollapse(
      tabGroups,
      manager.list().map((handle) => handle.id),
      activeTabId,
      groupId,
    )
    if (nextActiveTabId !== null) {
      setActiveTabId(nextActiveTabId)
      setTabSlots((prev) => setActiveTabSlot(prev, nextActiveTabId))
      syncTabs({}, nextActiveTabId)
    }
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    const nativeGroupId = resolveNativeTabGroupId(group ?? groupId)
    if (nativeGroupId !== null) {
      try {
        window.webContents?.updateTabGroup?.(nativeGroupId, {
          collapsed: !(group?.collapsed ?? false),
        })
      } catch (error) {
        console.warn('[browser-shell] failed to toggle native tab group', error)
      }
    }
    setTabGroups((prev) => toggleTabGroupCollapsedModel(prev, groupId))
  }, [activeTabId, manager, syncTabs, tabGroups])

  const setTabGroupPinned = React.useCallback((groupId: string, pinned: boolean) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) {
      setTabGroups((prev) => setTabGroupPinnedModel(prev, groupId, pinned))
      return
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
    logSidebarDragDebug('runtime:ungroup-tab', {
      sourceGroupId: sourceGroup?.id ?? null,
      sourceGroupManaged: sourceGroup?.managed ?? false,
      sourceGroupPinned: sourceGroup?.pinned ?? false,
      sourceGroupTabIds: sourceGroup?.tabIds ?? null,
      tabId,
    })
    try {
      window.webContents?.ungroupTabs?.([tabId])
    } catch (error) {
      console.warn('[browser-shell] failed to ungroup native tab', error)
    }
    setTabGroups((prev) => ungroupTabModel(prev, tabId))
    if (sourceGroup?.tabIds.length === 1) {
      setEditingTabGroupId((current) => (current === sourceGroup.id ? null : current))
    }
  }, [tabGroups])

  const ungroupTabGroup = React.useCallback((groupId: string) => {
    const group = tabGroups.find((candidate) => candidate.id === groupId)
    if (!group) {
      setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    try {
      window.webContents?.ungroupTabs?.(group.tabIds)
    } catch (error) {
      console.warn('[browser-shell] failed to ungroup native tab group', error)
    }
    setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
    setEditingTabGroupId((current) => (current === groupId ? null : current))
  }, [tabGroups])

  const restoreTabGroupMembership = React.useCallback((tabId: number, target: TabGroupMembershipTarget) => {
    // The renderer model alone is not enough: the claim moved the tab in the
    // NATIVE strip too (addTabToGroup → groupTabs), and native membership
    // wins reconciliation — without the mirror call here the tab visibly
    // stays in the Agent Tabs group after release.
    const targetGroup = target ? tabGroups.find((group) => group.id === target.groupId) ?? null : null
    const nativeGroupId = resolveNativeTabGroupId(targetGroup ?? target?.groupId ?? null)
    try {
      if (nativeGroupId !== null) {
        window.webContents?.groupTabs?.([tabId], { groupId: nativeGroupId })
      } else {
        window.webContents?.ungroupTabs?.([tabId])
      }
    } catch (error) {
      console.warn('[browser-shell] failed to restore native tab group membership', error)
    }
    setTabGroups((prev) => moveTabGroupMembership(prev, tabId, target))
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

      const typed = wc as BrowserWebContentsHandle
      if (pinned) {
        setTabGroups((prev) => ungroupTabModel(prev, tabId))
        try {
          window.webContents?.ungroupTabs?.([tabId])
        } catch {
          // Pinning already removes the tab from native groups on supported builds.
        }
      }
      if (typeof typed.setPinned === 'function') {
        try {
          typed.setPinned(pinned)
          manager.updateObservedState(wc, { pinned })
        } catch (error) {
          console.warn('[browser-shell] failed to update native pinned tab state', error)
        }
      }

      if (options.order && pinned) {
        const handleById = new Map(handles.map((handle) => [handle.id, handle]))
        nextPinnedTabIds.forEach((pinnedTabId, index) => {
          const handle = handleById.get(pinnedTabId)
          if (handle) manager.move(handle, index)
        })
      } else if (!options.preserveOrder) {
        const currentIndex = handles.indexOf(wc)
        if (pinned || currentIndex < remainingPinnedTabIds.length) {
          manager.move(wc, pinned ? targetPinnedIndex : remainingPinnedTabIds.length)
        }
      }
      const nextHandleOrder = manager.list().map((handle) => handle.id)
      setTabSlots((prev) => {
        return orderTabSlotsByTabIds(prev, nextHandleOrder)
      })
      syncTabs()
    },
    [manager, syncTabs],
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
    const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
    const sourceGroupTabIndex = sourceGroup?.tabIds.indexOf(tabId) ?? -1
    const sourceIndex = manager.list().findIndex((candidate) => candidate.id === tabId)
    const sourceUrl = toUserFacingInternalPageUrl(source.url || '') || source.url || initialUrl
    const duplicatedTabId = await createTab(sourceUrl, true)
    if (duplicatedTabId === null) return null
    const duplicated = manager.list().find((candidate) => candidate.id === duplicatedTabId)
    if (duplicated && sourceIndex >= 0) {
      manager.move(duplicated, sourceIndex + 1)
    }
    if (sourceGroup && sourceGroupTabIndex >= 0) {
      const nativeGroupId = resolveNativeTabGroupId(sourceGroup)
      if (nativeGroupId !== null) {
        try {
          window.webContents?.groupTabs?.([duplicatedTabId], { groupId: nativeGroupId })
        } catch (error) {
          console.warn('[browser-shell] failed to add duplicated tab to native group', error)
        }
      }
      setTabGroups((prev) => addTabToGroupModel(
        prev,
        duplicatedTabId,
        sourceGroup.id,
        sourceGroupTabIndex + 1,
      ))
    }
    const observed = manager.observedState(source)
    if ((source as BrowserWebContentsHandle).pinned === true || observed?.pinned === true) {
      setTabPinned(duplicatedTabId, true)
    }
    if ((source as BrowserWebContentsHandle).muted === true || observed?.muted === true) {
      setTabMuted(duplicatedTabId, true)
    }
    syncTabs({}, duplicatedTabId)
    return duplicatedTabId
  }, [createTab, initialUrl, manager, setTabMuted, setTabPinned, syncTabs, tabGroups])

  const addTabToRight = React.useCallback(async (tabId: number): Promise<number | null> => {
    const sourceGroup = tabGroups.find((group) => group.tabIds.includes(tabId))
    const sourceGroupTabIndex = sourceGroup?.tabIds.indexOf(tabId) ?? -1
    const sourceIndex = manager.list().findIndex((candidate) => candidate.id === tabId)
    const createdTabId = await createTab(undefined, true)
    if (createdTabId === null || sourceIndex < 0) return createdTabId
    const created = manager.list().find((candidate) => candidate.id === createdTabId)
    if (created) {
      manager.move(created, sourceIndex + 1)
    }
    if (sourceGroup && sourceGroupTabIndex >= 0) {
      const nativeGroupId = resolveNativeTabGroupId(sourceGroup)
      if (nativeGroupId !== null) {
        try {
          window.webContents?.groupTabs?.([createdTabId], { groupId: nativeGroupId })
        } catch (error) {
          console.warn('[browser-shell] failed to add new tab to native group', error)
        }
      }
      setTabGroups((prev) => addTabToGroupModel(
        prev,
        createdTabId,
        sourceGroup.id,
        sourceGroupTabIndex + 1,
      ))
    }
    syncTabs({}, createdTabId)
    return createdTabId
  }, [createTab, manager, syncTabs, tabGroups])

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
      setTabGroups((prev) => deleteTabGroupModel(prev, groupId))
      setEditingTabGroupId((current) => (current === groupId ? null : current))
      return
    }

    const nextActiveTabId = tabToActivateAfterClosingTabGroup(
      allHandles.map((handle) => handle.id),
      activeTabId,
      closingTabIds,
    )

    if (nextActiveTabId === null) {
      window.close()
      return
    }

    await recordRecentlyClosedTabGroup(group, handlesToClose, allHandles)
    for (const handle of handlesToClose) {
      manager.close(handle)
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
  }, [activeTabId, manager, pinnedTabIds, recordRecentlyClosedTabGroup, syncTabs, tabGroups])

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
      if (typeof window.webContents?.fromId !== 'function') {
        throw new Error('[browser-shell] webContents.fromId is required for tab tear-out handoff')
      }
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
    [activeTabId, buildTearOutTabSnapshot, manager, pinnedTabIds, syncTabs, tabGroups, tabSlots],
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
    focusSplitCell,
    closeSplitCell,
    setSplitSizes,
    createGroupWithTab,
    addTabToGroup,
    addTabToGroupRight,
    restoreTabGroupMembership,
    reconcileManagedProjectTabGroups,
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
    openAdvancedSettings,
    openPrintPreview,
    primeTabTearOutPreview,
    reconcileManagedProjectTabGroups,
    reload,
    renameTabGroup,
    reorderTab,
    reorderTabBlock,
    reorderTabGroup,
    restoreTabGroupMembership,
    restoreLastRecentlyClosedEntry,
    restoreRecentlyClosedEntry,
    returnTabTearOutToDockedReplica,
    setAdsBlocked,
    setAutoPipEnabled,
    setSplitSizes,
    setTabDisplayMetadata,
    setTabGroupPinned,
    setTabMuted,
    setTabPinned,
    splitTabWithNewTab,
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

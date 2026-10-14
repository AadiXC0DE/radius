import { isChatPageUrl } from '@shared/chat/chat-url'
import {
  metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl,
  resolveInternalPageAlias,
} from '@shared/internal-pages/urls'
import {
  withNewtabPresentationSeed,
  type NewtabPresentationSeed,
} from '@shared/internal-pages/newtab-presentation-seed'
import type { BrowserShellPersistedNavigationHistory } from '@shared/tabs/tab-session'
import {
  buildTabGroupsFromNativeSnapshots,
  type NativeTabGroupSnapshot,
  type PersistedTabEntry,
  type PersistedTabGroupsSnapshot,
  type TabGroup,
} from '../groups/tab-groups'
import type { BrowserTabMediaCaptureState } from './browser-tab-model'
import type {
  WebContentsHandle,
  WebContentsObservedState,
} from './tab-manager'
import {
  cloneTabSlotsState,
  flattenLeaves,
  setActiveTab,
  tabSlotsFromTabIds,
  type TabSlotsState,
} from '../lib/tab-slots'
import {
  ensureFaviconDataUri,
  ensureSavedPageFaviconDataUri,
  getPreferredFaviconPixelSize,
  registerFaviconSourceForWebContents,
} from '@renderer/shared/lib/favicon-cache'

const EMPTY_BROWSER_TAB_MEDIA_CAPTURE_STATE: BrowserTabMediaCaptureState = {
  capturingAudio: false,
  capturingVideo: false,
  capturingTab: false,
  capturingWindow: false,
  capturingDisplay: false,
  beingMirrored: false,
  beingCaptured: false,
}

type RestoredBrowserWebContentsHandle = WebContentsHandle & {
  readonly groupId?: number
}

export function nativeGroupIdForHandle(
  handle: WebContentsHandle | null | undefined,
): number {
  if (!handle) return -1
  try {
    const groupId = (handle as RestoredBrowserWebContentsHandle).groupId
    return typeof groupId === 'number' && Number.isFinite(groupId) ? groupId : -1
  } catch {
    return -1
  }
}

export function restoredNativeTabGroupsFromSession(
  handles: readonly WebContentsHandle[],
  nativeGroups: readonly NativeTabGroupSnapshot[],
  previousGroups: readonly TabGroup[] = [],
  observedStates: readonly { id: number; groupId?: number }[] = [],
): TabGroup[] {
  if (nativeGroups.length === 0) return []
  const groupIdByTabId = new Map(
    observedStates.map((state) => [state.id, state.groupId ?? -1]),
  )
  return buildTabGroupsFromNativeSnapshots(
    handles.map((handle) => ({
      tabId: handle.id,
      groupId: groupIdByTabId.get(handle.id) ?? nativeGroupIdForHandle(handle),
    })),
    nativeGroups,
    previousGroups,
    { includePreservedEmptyProjectGroups: true },
  )
}

export function restoredObservedStateForTab(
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

export function faviconTabsFromNativeSnapshot(
  handles: readonly WebContentsHandle[],
  states: readonly { id: number; url?: string; favicons?: readonly unknown[] }[],
): PersistedTabEntry[] {
  const stateById = new Map(states.map((state) => [state.id, state]))
  return handles.map((handle) => {
    const state = stateById.get(handle.id)
    return {
      id: String(handle.id),
      url: state?.url ?? handle.url ?? '',
      favicons: (state?.favicons ?? handle.favicons ?? []).filter(
        (icon): icon is string => typeof icon === 'string' && icon.length > 0,
      ),
    }
  })
}

export function warmRestoredTabFavicons(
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

export function runtimeTabIdForPersistedActiveTab(
  snapshot: PersistedTabGroupsSnapshot | null | undefined,
  runtimeTabIds: readonly number[],
): number | null {
  if (!snapshot?.tabs.length) return null
  const activeIndex = snapshot.tabs.findIndex((tab) => tab.id === snapshot.activeTabId)
  return runtimeTabIds[activeIndex >= 0 ? activeIndex : 0] ?? runtimeTabIds[0] ?? null
}

export function tabSlotsForRestoredNativeOrder(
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
      : setActiveTab(clonedLayout, activeTabId)
  }

  return tabSlotsFromTabIds(
    orderedTabIds,
    activeTabId,
    clonedLayout.slots.length > 0 ? clonedLayout : previousLayout,
  )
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

export function resolvePersistedSnapshotLoadUrls(
  snapshot: PersistedTabGroupsSnapshot,
  presentationSeed?: NewtabPresentationSeed | null,
): PersistedTabGroupsSnapshot {
  let changed = false
  const tabs = snapshot.tabs.map((tab) => {
    const resolvedUrl = resolveInternalPageAlias(tab.url)
    const url = isChatPageUrl(resolvedUrl)
      ? withNewtabPresentationSeed(resolvedUrl, presentationSeed)
      : resolvedUrl
    const navigationHistory = resolveNavigationHistoryLoadUrls(
      tab.navigationHistory,
      presentationSeed,
    )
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

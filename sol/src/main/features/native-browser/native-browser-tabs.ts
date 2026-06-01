import {
  app,
  BrowserWindow,
  ipcMain,
  session,
  type BrowserTab,
  type BrowserTabGroup,
  type BrowserTabSessionWindow,
  type IpcMainInvokeEvent,
  type Session,
} from 'electron'

import {
  NATIVE_BROWSER_RECENTLY_CLOSED_GET_CHANNEL,
  NATIVE_BROWSER_SAVED_GROUPS_GET_CHANNEL,
  NATIVE_BROWSER_SAVED_GROUPS_OPEN_CHANNEL,
  NATIVE_BROWSER_SAVED_GROUPS_REMOVE_CHANNEL,
  NATIVE_BROWSER_SAVED_GROUPS_SAVE_CHANNEL,
  NATIVE_BROWSER_SESSION_GET_CHANNEL,
  NATIVE_BROWSER_SESSION_GET_WINDOW_CHANNEL,
  NATIVE_BROWSER_SESSION_GET_WINDOWS_CHANNEL,
  NATIVE_BROWSER_SESSION_SET_WINDOW_CHANNEL,
  NATIVE_BROWSER_TABS_CHANGED_EVENT,
  NATIVE_BROWSER_TABS_CLOSE_CHANNEL,
  NATIVE_BROWSER_TABS_DUPLICATE_CHANNEL,
  NATIVE_BROWSER_TABS_GET_SNAPSHOT_CHANNEL,
  NATIVE_BROWSER_TABS_GO_BACK_CHANNEL,
  NATIVE_BROWSER_TABS_GO_FORWARD_CHANNEL,
  NATIVE_BROWSER_TABS_GROUP_CHANNEL,
  NATIVE_BROWSER_TABS_MOVE_CHANNEL,
  NATIVE_BROWSER_TABS_MOVE_GROUP_CHANNEL,
  NATIVE_BROWSER_TABS_NAVIGATE_CHANNEL,
  NATIVE_BROWSER_TABS_RELOAD_CHANNEL,
  NATIVE_BROWSER_TABS_SET_ACTIVE_CHANNEL,
  NATIVE_BROWSER_TABS_SET_AUTO_DISCARDABLE_CHANNEL,
  NATIVE_BROWSER_TABS_SET_FROZEN_CHANNEL,
  NATIVE_BROWSER_TABS_SET_HIGHLIGHTED_CHANNEL,
  NATIVE_BROWSER_TABS_SET_MUTED_CHANNEL,
  NATIVE_BROWSER_TABS_SET_PINNED_CHANNEL,
  NATIVE_BROWSER_TABS_STOP_CHANNEL,
  NATIVE_BROWSER_TABS_UNGROUP_CHANNEL,
  NATIVE_BROWSER_TABS_UPDATE_GROUP_CHANNEL,
  type NativeBrowserGroupTabsRequest,
  type NativeBrowserMoveGroupRequest,
  type NativeBrowserOpenSavedGroupRequest,
  type NativeBrowserSavedGroupRequest,
  type NativeBrowserSessionWindowRequest,
  type NativeBrowserSetSessionWindowRequest,
  type NativeBrowserTabBooleanMutation,
  type NativeBrowserTabGroupSnapshot,
  type NativeBrowserTabMoveRequest,
  type NativeBrowserTabMutation,
  type NativeBrowserTabNavigateRequest,
  type NativeBrowserTabReloadRequest,
  type NativeBrowserTabsSnapshot,
  type NativeBrowserTabSnapshot,
  type NativeBrowserUngroupTabsRequest,
  type NativeBrowserUpdateGroupRequest,
} from '@shared/native-browser/contracts'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'

type NativeBrowserWindow = BrowserWindow & {
  closeBrowserTab?: (tabId: number) => void
  duplicateBrowserTab?: (tabId: number, options?: Record<string, unknown>) => BrowserTab | null
  getBrowserSurfaceTabs?: () => BrowserTab[]
  getBrowserTab?: (tabId: number) => BrowserTab | null
  getBrowserTabGroups?: () => BrowserTabGroup[]
  getBrowserTabs?: () => BrowserTab[]
  goBackBrowserTab?: (tabId: number) => BrowserTab | null
  goForwardBrowserTab?: (tabId: number) => BrowserTab | null
  groupBrowserTabs?: (tabIds: number[], options?: { groupId?: number }) => BrowserTabGroup | null
  moveBrowserTab?: (tabId: number, index: number) => BrowserTab | null
  moveBrowserTabGroup?: (groupId: number, index: number) => BrowserTabGroup | null
  navigateBrowserTab?: (tabId: number, url: string) => BrowserTab | null
  reloadBrowserTab?: (tabId: number, options?: Record<string, unknown>) => BrowserTab | null
  setBrowserTabAutoDiscardable?: (tabId: number, value: boolean) => BrowserTab | null
  setBrowserTabFrozen?: (tabId: number, value: boolean) => BrowserTab | null
  setBrowserTabHighlighted?: (tabId: number, value: boolean) => BrowserTab | null
  setBrowserTabMuted?: (tabId: number, value: boolean) => BrowserTab | null
  setBrowserTabPinned?: (tabId: number, value: boolean) => BrowserTab | null
  stopBrowserTab?: (tabId: number) => BrowserTab | null
  ungroupBrowserTabs?: (tabIds: number[]) => void
  updateBrowserTabGroup?: (
    groupId: number,
    options: { title?: string; collapsed?: boolean; color?: string },
  ) => BrowserTabGroup | null
}

const windowGroupKeyMap = new Map<number, Map<string, number>>()
const registeredWindows = new WeakSet<BrowserWindow>()

function getWindow(event: IpcMainInvokeEvent): NativeBrowserWindow {
  const window = BrowserWindow.fromWebContents(event.sender) as NativeBrowserWindow | null
  if (!window || window.isDestroyed()) {
    throw new Error('No browser window is available for this request.')
  }
  return window
}

function serializeTab(tab: BrowserTab): NativeBrowserTabSnapshot {
  return {
    active: Boolean(tab.active),
    audible: Boolean(tab.audible),
    autoDiscardable: Boolean(tab.autoDiscardable),
    browserSurfaceHosted: Boolean(tab.browserSurfaceHosted),
    crashed: Boolean(tab.crashed),
    discarded: Boolean(tab.discarded),
    focused: Boolean(tab.focused),
    frozen: Boolean(tab.frozen),
    groupId: Number(tab.groupId ?? -1),
    highlighted: Boolean(tab.highlighted),
    id: Number(tab.id),
    index: Number(tab.index ?? -1),
    loading: Boolean(tab.loading),
    muted: Boolean(tab.muted),
    needsAttention: Boolean(tab.needsAttention),
    openerTabId: Number(tab.openerTabId ?? -1),
    pinned: Boolean(tab.pinned),
    selected: Boolean(tab.selected),
    title: String(tab.title ?? ''),
    url: String(tab.url ?? ''),
    webContentsId: tab.webContents?.id ?? null,
    windowId: Number(tab.windowId ?? -1),
  }
}

function serializeGroup(group: BrowserTabGroup): NativeBrowserTabGroupSnapshot {
  return {
    collapsed: Boolean(group.collapsed),
    color: String(group.color ?? ''),
    id: Number(group.id),
    shared: Boolean(group.shared),
    tabIds: Array.isArray(group.tabIds) ? group.tabIds.map(Number) : [],
    title: String(group.title ?? ''),
    windowId: Number(group.windowId ?? -1),
  }
}

function getSnapshot(window: NativeBrowserWindow): NativeBrowserTabsSnapshot {
  return {
    groups: window.getBrowserTabGroups?.().map(serializeGroup) ?? [],
    surfaceTabs: window.getBrowserSurfaceTabs?.().map(serializeTab) ?? [],
    tabs: window.getBrowserTabs?.().map(serializeTab) ?? [],
    windowId: window.id,
  }
}

function getProfileSessionForWindow(window: BrowserWindow): Session {
  const profileId = getProfileWindowManager().getWindowProfileId(window.id)
  const profile = profileId ? getProfileRegistry().getProfile(profileId) : null
  return profile?.partition ? session.fromPartition(profile.partition) : window.webContents.session
}

function getNativeGroupId(window: NativeBrowserWindow, groupKey?: string): number | undefined {
  if (!groupKey) return undefined
  return windowGroupKeyMap.get(window.id)?.get(groupKey)
}

function rememberNativeGroupId(window: NativeBrowserWindow, groupKey: string | undefined, groupId: number): void {
  if (!groupKey || !Number.isFinite(groupId)) return
  let map = windowGroupKeyMap.get(window.id)
  if (!map) {
    map = new Map()
    windowGroupKeyMap.set(window.id, map)
  }
  map.set(groupKey, groupId)
}

function emitSnapshot(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  window.webContents.send(NATIVE_BROWSER_TABS_CHANGED_EVENT, getSnapshot(window as NativeBrowserWindow))
}

function registerWindowListeners(window: BrowserWindow): void {
  if (registeredWindows.has(window)) return
  registeredWindows.add(window)
  const eventNames = [
    'browser-tab-activated',
    'browser-tab-attention-changed',
    'browser-tab-audible-changed',
    'browser-tab-closed',
    'browser-tab-crashed',
    'browser-tab-created',
    'browser-tab-discarded-changed',
    'browser-tab-frozen-changed',
    'browser-tab-group-changed',
    'browser-tab-loading-changed',
    'browser-tab-moved',
    'browser-tab-muted-changed',
    'browser-tab-navigated',
    'browser-tab-updated',
    'browser-tabs-changed',
  ] as const
  type NativeBrowserTabEventName = (typeof eventNames)[number]
  type NativeBrowserWindowEventSource = BrowserWindow & {
    on: (eventName: NativeBrowserTabEventName, listener: () => void) => BrowserWindow
  }
  const eventSource: NativeBrowserWindowEventSource = window
  for (const eventName of eventNames) {
    eventSource.on(eventName, () => emitSnapshot(window))
  }
  window.once('closed', () => {
    windowGroupKeyMap.delete(window.id)
  })
}

function setActiveTab(window: NativeBrowserWindow, request: NativeBrowserTabMutation): BrowserTab | null {
  return window.setBrowserTabHighlighted?.(Number(request.tabId), true) ?? null
}

function updateGroup(window: NativeBrowserWindow, request: NativeBrowserUpdateGroupRequest): NativeBrowserTabGroupSnapshot | null {
  const nativeGroupId = request.groupId ?? getNativeGroupId(window, request.groupKey)
  if (!Number.isFinite(nativeGroupId)) return null
  const group = window.updateBrowserTabGroup?.(Number(nativeGroupId), {
    collapsed: request.collapsed,
    color: request.color,
    title: request.title,
  })
  return group ? serializeGroup(group) : null
}

export function registerNativeBrowserTabsHandlers(): void {
  for (const window of BrowserWindow.getAllWindows()) {
    registerWindowListeners(window)
  }
  app.on('browser-window-created', (_event, window) => registerWindowListeners(window))

  ipcMain.handle(NATIVE_BROWSER_TABS_GET_SNAPSHOT_CHANNEL, (event) => getSnapshot(getWindow(event)))
  ipcMain.handle(NATIVE_BROWSER_TABS_SET_ACTIVE_CHANNEL, (event, request: NativeBrowserTabMutation) => {
    const tab = setActiveTab(getWindow(event), request)
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_SET_PINNED_CHANNEL, (event, request: NativeBrowserTabBooleanMutation) => {
    const tab = getWindow(event).setBrowserTabPinned?.(Number(request.tabId), Boolean(request.value))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_SET_MUTED_CHANNEL, (event, request: NativeBrowserTabBooleanMutation) => {
    const tab = getWindow(event).setBrowserTabMuted?.(Number(request.tabId), Boolean(request.value))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_SET_HIGHLIGHTED_CHANNEL, (event, request: NativeBrowserTabBooleanMutation) => {
    const tab = getWindow(event).setBrowserTabHighlighted?.(Number(request.tabId), Boolean(request.value))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_SET_FROZEN_CHANNEL, (event, request: NativeBrowserTabBooleanMutation) => {
    const tab = getWindow(event).setBrowserTabFrozen?.(Number(request.tabId), Boolean(request.value))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_SET_AUTO_DISCARDABLE_CHANNEL, (event, request: NativeBrowserTabBooleanMutation) => {
    const tab = getWindow(event).setBrowserTabAutoDiscardable?.(Number(request.tabId), Boolean(request.value))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_MOVE_CHANNEL, (event, request: NativeBrowserTabMoveRequest) => {
    const tab = getWindow(event).moveBrowserTab?.(Number(request.tabId), Number(request.index))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_CLOSE_CHANNEL, (event, request: NativeBrowserTabMutation) => {
    getWindow(event).closeBrowserTab?.(Number(request.tabId))
    return true
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_DUPLICATE_CHANNEL, (event, request: NativeBrowserTabMutation) => {
    const tab = getWindow(event).duplicateBrowserTab?.(Number(request.tabId))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_NAVIGATE_CHANNEL, (event, request: NativeBrowserTabNavigateRequest) => {
    const tab = getWindow(event).navigateBrowserTab?.(Number(request.tabId), String(request.url))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_RELOAD_CHANNEL, (event, request: NativeBrowserTabReloadRequest) => {
    const tab = getWindow(event).reloadBrowserTab?.(Number(request.tabId), { ignoreCache: Boolean(request.bypassCache) })
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_GO_BACK_CHANNEL, (event, request: NativeBrowserTabMutation) => {
    const tab = getWindow(event).goBackBrowserTab?.(Number(request.tabId))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_GO_FORWARD_CHANNEL, (event, request: NativeBrowserTabMutation) => {
    const tab = getWindow(event).goForwardBrowserTab?.(Number(request.tabId))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_STOP_CHANNEL, (event, request: NativeBrowserTabMutation) => {
    const tab = getWindow(event).stopBrowserTab?.(Number(request.tabId))
    return tab ? serializeTab(tab) : null
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_GROUP_CHANNEL, (event, request: NativeBrowserGroupTabsRequest) => {
    const window = getWindow(event)
    const nativeGroupId = getNativeGroupId(window, request.groupKey)
    const group = window.groupBrowserTabs?.(
      (request.tabIds ?? []).map(Number),
      nativeGroupId !== undefined ? { groupId: nativeGroupId } : undefined,
    )
    if (!group) return null
    rememberNativeGroupId(window, request.groupKey, group.id)
    if (request.title || request.collapsed !== undefined || request.color) {
      return updateGroup(window, {
        groupId: group.id,
        collapsed: request.collapsed,
        color: request.color,
        title: request.title,
      })
    }
    return serializeGroup(group)
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_UNGROUP_CHANNEL, (event, request: NativeBrowserUngroupTabsRequest) => {
    const window = getWindow(event)
    const tabIds = request.tabIds?.length
      ? request.tabIds.map(Number)
      : (
          window.getBrowserTabGroups?.()
            .find((group) => group.id === getNativeGroupId(window, request.groupKey))
            ?.tabIds ?? []
        )
    window.ungroupBrowserTabs?.(tabIds)
    return true
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_UPDATE_GROUP_CHANNEL, (event, request: NativeBrowserUpdateGroupRequest) => {
    return updateGroup(getWindow(event), request)
  })
  ipcMain.handle(NATIVE_BROWSER_TABS_MOVE_GROUP_CHANNEL, (event, request: NativeBrowserMoveGroupRequest) => {
    const window = getWindow(event)
    const nativeGroupId = request.groupId ?? getNativeGroupId(window, request.groupKey)
    if (!Number.isFinite(nativeGroupId)) return null
    const group = window.moveBrowserTabGroup?.(Number(nativeGroupId), Number(request.index))
    return group ? serializeGroup(group) : null
  })
  ipcMain.handle(NATIVE_BROWSER_SESSION_GET_CHANNEL, (event) => getProfileSessionForWindow(getWindow(event)).getBrowserTabSession?.() ?? null)
  ipcMain.handle(NATIVE_BROWSER_SESSION_GET_WINDOW_CHANNEL, (event, request: NativeBrowserSessionWindowRequest = {}) => {
    return getProfileSessionForWindow(getWindow(event)).getBrowserTabSessionWindow?.(request.windowId) ?? null
  })
  ipcMain.handle(NATIVE_BROWSER_SESSION_GET_WINDOWS_CHANNEL, (event) => {
    return getProfileSessionForWindow(getWindow(event)).getBrowserTabSessionWindows?.() ?? null
  })
  ipcMain.handle(NATIVE_BROWSER_SESSION_SET_WINDOW_CHANNEL, (event, request: NativeBrowserSetSessionWindowRequest) => {
    return getProfileSessionForWindow(getWindow(event)).setBrowserTabSessionWindow?.(request.window as BrowserTabSessionWindow) ?? null
  })
  ipcMain.handle(NATIVE_BROWSER_RECENTLY_CLOSED_GET_CHANNEL, (event) => {
    return getProfileSessionForWindow(getWindow(event)).getBrowserRecentlyClosedEntries?.() ?? null
  })
  ipcMain.handle(NATIVE_BROWSER_SAVED_GROUPS_GET_CHANNEL, (event) => {
    return getProfileSessionForWindow(getWindow(event)).getBrowserSavedTabGroups?.() ?? []
  })
  ipcMain.handle(NATIVE_BROWSER_SAVED_GROUPS_SAVE_CHANNEL, (event, request: { groupId: number }) => {
    return getProfileSessionForWindow(getWindow(event)).saveBrowserTabGroup?.(Number(request.groupId)) ?? null
  })
  ipcMain.handle(NATIVE_BROWSER_SAVED_GROUPS_OPEN_CHANNEL, (event, request: NativeBrowserOpenSavedGroupRequest) => {
    return getProfileSessionForWindow(getWindow(event)).openBrowserSavedTabGroup?.(request.id, { windowId: request.windowId }) ?? null
  })
  ipcMain.handle(NATIVE_BROWSER_SAVED_GROUPS_REMOVE_CHANNEL, (event, request: NativeBrowserSavedGroupRequest) => {
    return getProfileSessionForWindow(getWindow(event)).removeBrowserSavedTabGroup?.(request.id) ?? false
  })
}

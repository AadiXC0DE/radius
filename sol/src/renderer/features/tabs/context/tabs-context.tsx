import React, { createContext, useContext, useMemo, useState } from 'react'
import {
  type BrowserState,
  type BrowserTab,
  useContentViewRuntime,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import type {
  TabGroup,
  TabGroupMembershipTarget,
} from '@renderer/features/tabs/groups/tab-groups'
import type {
  SplitDirection,
  TabSlotsState,
  TabSlotView,
} from '@renderer/features/tabs/lib/tab-slots'
import { useTabSwitcher } from '@renderer/features/tabs/hooks/use-tab-switcher'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { useActiveTabHostSync } from '@renderer/features/tabs/hooks/use-active-tab-host-sync'
import { useChatTabDisplayMetadata } from '@renderer/features/tabs/hooks/use-chat-tab-display-metadata'
import { useChatInternalPageBridge } from '@renderer/features/tabs/hooks/use-chat-internal-page-bridge'
import {
  useChatTabRouting,
  type OpenChatPanelForActiveTabOptions,
  type OpenChatInCurrentTabOptions,
  type OpenChatInNewTabOptions,
  type OpenChatSplitOptions,
} from '@renderer/features/tabs/hooks/use-chat-tab-routing'
import {
  useBrowserShellChatHost,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { useNewtabAttachProjectSubscription } from '@renderer/features/tabs/hooks/use-newtab-attach-project-subscription'
import { useNewtabProjectGitBridge } from '@renderer/features/tabs/hooks/use-newtab-project-git-bridge'
import { useNewtabSnapshotBridge } from '@renderer/features/tabs/hooks/use-newtab-snapshot-bridge'
import { useNewtabStartChatSubscription } from '@renderer/features/tabs/hooks/use-newtab-start-chat-subscription'
import { usePendingOpenUrlQueue } from '@renderer/features/tabs/hooks/use-pending-open-url-queue'
import { useProfileColorBridge } from '@renderer/features/tabs/hooks/use-profile-color-bridge'
import { useAgentTabsBridge } from '@renderer/features/tabs/agent-tabs/use-agent-tabs-bridge'
import { consumePendingImportedTabs } from '@renderer/features/profiles/lib/profile-window-actions'
import {
  useContentFetchWiring,
  type ContentFetchWebContentsLike,
} from '@renderer/features/content-fetch/use-content-fetch-wiring'
import {
  type UseBookmarkStateResult,
  useBookmarkState,
} from '@renderer/features/bookmarks/hooks/use-bookmark-state'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import type {
  BeginTearOutPreviewResponse,
  ScreenPoint,
  ScreenRect,
  TabsOrientation,
} from '@shared/tabs/tab-tearout'
import type { BrowserShellRecentlyClosedEntryType } from '@shared/tabs/recently-closed'
import { NEWTAB_URL } from '@shared/internal-pages/urls'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  deriveProjectChatTabGroupInputs,
  type ProjectChatTabGroupInput,
} from '@renderer/features/chat/lib/chat-project-domain'
import { useChatTabRestore } from '@renderer/features/chat/tab-restore/use-chat-tab-restore'

export const DEFAULT_TAB_URL = NEWTAB_URL
const OPEN_ACTIVE_SPLIT_MENU_EVENT = 'browser-shell:open-active-split-menu'

interface TabsContextProps {
  browser: BrowserState
  tabs: BrowserTab[]
  tabGroups: TabGroup[]
  editingTabGroupId: string | null
  tabSlots: TabSlotView[]
  splitLayout: TabSlotsState
  activeTabId: number | null
  activeCellId: string | null
  activeTab: BrowserTab | null
  activeWebContents: WebContentsHandle | null
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
  /** Resolve the currently active cell's bound `<contentview>` element.
   *  Backed by the active-contentview registry; returns null when no
   *  cell is bound. Pull-style replacement for the previous push setter. */
  getContentViewElement: () => ContentViewElement | null
  /** Bind / unbind a cell's `<contentview>` element with the active
   *  registry. Cells call this from their `<ContentViewport onBound>`
   *  callback. Pass `null` to detach. */
  bindContentView: (cellId: string, element: ContentViewElement | null) => void
  /** Subscribe to active-contentview transitions; pairs with
   *  `getContentViewElement` for `useSyncExternalStore`. */
  subscribeContentViewChange: (
    listener: (element: ContentViewElement | null) => void,
  ) => () => void
  updateWebContentsObservedState: (tabId: number, state: { favicons?: readonly unknown[]; favicon?: unknown }) => void
  addTab: (url?: string) => Promise<number | null>
  addTabToRight: (tabId: number) => Promise<number | null>
  duplicateTab: (tabId: number) => Promise<number | null>
  removeTab: (tabId: number) => Promise<void>
  closeOtherTabs: (tabId: number) => Promise<void>
  closeTabsToRight: (tabId: number) => Promise<void>
  closeTabsOutsideGroup: (groupTabIds: readonly number[]) => Promise<void>
  closeTabsToRightOfGroup: (groupTabIds: readonly number[]) => Promise<void>
  restoreRecentlyClosedEntry: (target?: { id: string; type?: 'tab' | 'tabGroup' | 'window' }) => Promise<boolean>
  restoreLastRecentlyClosedEntry: () => Promise<boolean>
  hasRecentlyClosedEntry: () => Promise<boolean>
  getRecentlyClosedEntryType: () => Promise<BrowserShellRecentlyClosedEntryType | null>
  /** Reorder a tab to a new index in the renderer-side tab strip. Pure
   *  renderer state until contentview gains a native `moveTab`; switches and
   *  closes still address tabs by `tabId`, which is order-independent. */
  reorderTab: (tabId: number, newIndex: number) => void
  reorderTabBlock: (tabIds: readonly number[], newIndex: number) => void
  reorderTabGroup: (groupId: string, newIndex: number) => void
  moveTabToSidebarSlot: (
    tabIds: readonly number[],
    newIndex: number,
    targetGroup: TabGroupMembershipTarget,
  ) => void
  setActiveTab: (tabId: number) => Promise<void>
  splitTabWithTab: (tabId: number, direction?: SplitDirection) => Promise<void>
  splitTabWithNewTab: (direction?: SplitDirection) => Promise<number | null>
  openChatSplit: (options?: OpenChatSplitOptions) => Promise<number | null>
  openChatInCurrentTab: (options?: OpenChatInCurrentTabOptions) => Promise<number | null>
  openChatInNewTab: (options?: OpenChatInNewTabOptions) => Promise<number | null>
  openOrFocusChatTab: (options: { chatId: string; browserTabId?: number; seedPrompt?: string }) => Promise<number | null>
  openChatPanelForActiveTab: (options?: OpenChatPanelForActiveTabOptions) => Promise<number | null>
  focusSplitCell: (cellId: string) => Promise<void>
  closeSplitCell: (cellId: string) => Promise<void>
  /** Persist drag-resize results onto the matching `TabSlotSplit.sizes`
   *  so they survive re-renders, HMR, and tear-out/recombine. */
  setSplitSizes: (splitId: string, sizes: readonly number[]) => void
  createGroupWithTab: (tabId: number, options?: {
    name?: string
    kind?: TabGroup['kind']
    managed?: boolean
    collapsed?: boolean
    pinned?: boolean
  }) => string | null
  addTabToGroup: (tabId: number, groupId: string, tabIndex?: number) => void
  addTabToGroupRight: (groupId: string) => Promise<number | null>
  reconcileManagedProjectTabGroups: (projectGroups: readonly ProjectChatTabGroupInput[]) => void
  renameTabGroup: (groupId: string, name: string) => void
  toggleTabGroupCollapsed: (groupId: string) => void
  setTabGroupPinned: (groupId: string, pinned: boolean) => void
  ungroupTab: (tabId: number) => void
  ungroupTabGroup: (groupId: string) => void
  setTabPinned: (
    tabId: number,
    pinned: boolean,
    options?: { index?: number | null; order?: readonly number[] },
  ) => void
  setTabMuted: (tabId: number, muted: boolean) => boolean
  deleteTabGroup: (groupId: string) => void
  setEditingTabGroupId: (groupId: string | null) => void
  beginTabTearOutPreview: (
    tabId: number,
    pointer: ScreenPoint,
    tabRect: ScreenRect,
    options?: {
      alphaOverride?: number
      debugRunId?: string
      initialPhase?: 'reordering' | 'lifting'
      tabSnapshotDataUrl?: string
      orientation?: TabsOrientation
    },
  ) => Promise<BeginTearOutPreviewResponse | null>
  beginTabGroupTearOutPreview: (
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
  ) => Promise<BeginTearOutPreviewResponse | null>
  /** Trigger the docked-replica → lifted-preview transition for an active
   *  preview session. Idempotent and safe to call before the native panel's
   *  first stable layout. */
  beginTabTearOutLift: (previewSessionId: string) => Promise<void>
  /** Reverse of `beginTabTearOutLift`: snap the lifted preview back into the
   *  docked replica state at `pointer`. Used when the user drags the lifted
   *  panel back into the source tab strip. Subsequent `beginTabTearOutLift`
   *  calls re-lift the same session. */
  returnTabTearOutToDockedReplica: (
    previewSessionId: string,
    pointer: ScreenPoint,
    options?: { alphaOverride?: number },
  ) => Promise<void>
  cancelTabTearOutPreview: (
    previewSessionId: string,
    options?: { mode?: 'cancel' | 'discard' },
  ) => Promise<void>
  commitTabTearOut: (previewSessionId: string, tabId: number) => Promise<void>
  commitTabGroupTearOut: (previewSessionId: string, groupId: string) => Promise<void>
  primeTabTearOutPreview: (options?: { debugRunId?: string }) => Promise<void>
  discardTabTearOutPrime: () => Promise<void>
  loadAddress: (value: string, options?: { tabId?: number | null }) => Promise<string | null>
  reload: (options?: { bypassCache?: boolean; tabId?: number | null }) => void
  goBack: (options?: { tabId?: number | null }) => void
  goForward: (options?: { tabId?: number | null }) => void
  toggleDevTools: (options?: { tabId?: number | null }) => void
  openPrintPreview: (options?: { tabId?: number | null }) => Promise<boolean>
  stopTabMediaCapture: (options?: { tabId?: number | null }) => boolean
  updateTabTearOutPreview: (
    previewSessionId: string,
    pointer: ScreenPoint,
    options?: { alphaOverride?: number; phase?: 'reordering' | 'lifting'; tabRect?: ScreenRect; tabSnapshotDataUrl?: string },
  ) => Promise<void>
  copyCurrentUrl: () => Promise<void>
  clearSiteCookies: (options?: { tabId?: number | null }) => Promise<void>
  clearSiteCache: (options?: { tabId?: number | null }) => Promise<void>
  getAdsBlocked: (options?: { tabId?: number | null }) => Promise<boolean>
  setAdsBlocked: (blocked: boolean, options?: { tabId?: number | null }) => Promise<void>
  getAutoPipEnabled: (options?: { tabId?: number | null }) => Promise<boolean>
  setAutoPipEnabled: (enabled: boolean, options?: { tabId?: number | null }) => Promise<void>
  openAdvancedSettings: (options?: { tabId?: number | null }) => void
  /** Bookmark icon state + open-popover handler for the address-bar icon cluster. */
  bookmark: UseBookmarkStateResult
  popoverPreviewTabId: number | null
  setPopoverPreviewTabId: (tabId: number | null) => void
}

const TabsContext = createContext<TabsContextProps | undefined>(undefined)

export function TabsContextProvider({
  children,
  initialUrl = DEFAULT_TAB_URL,
}: {
  children: React.ReactNode
  initialUrl?: string
}) {
  const currentProfile = useCurrentProfile()
  const chatHost = useBrowserShellChatHost()
  const {
    attachProjectToBrowserTab,
    conversationsByScopeId,
    conversationHistoryByScopeId,
    detachProjectFromBrowserTab,
    projectsById,
    tabExtrasById,
  } = chatHost
  const handleImportedTabsConsumed = React.useCallback(() => {
    if (!currentProfile?.id) return
    void consumePendingImportedTabs(currentProfile.id)
  }, [currentProfile?.id])
  const {
    getTabChatRestoreMetadata,
    handleRestoredTabSnapshotEntries,
  } = useChatTabRestore({
    chatHost,
    currentProfileId: currentProfile?.id,
  })
  const runtime = useContentViewRuntime({
    initialUrl: window.browserShell.hasPendingTabTearOut()
      ? 'about:blank'
      : currentProfile?.newtabOverride?.url ?? initialUrl,
    partition: currentProfile?.partition,
    profileId: currentProfile?.id,
    enabled: Boolean(currentProfile),
    offTheRecord: currentProfile?.offTheRecord === true,
    allowChromeHistory: currentProfile?.allowChromeHistory !== false,
    allowChromeSettings: currentProfile?.allowChromeSettings !== false,
    allowChromeWebUI: currentProfile?.allowChromeWebUI !== false,
    restoreSnapshot: currentProfile?.pendingImportedTabsSnapshot ?? null,
    onRestoreSnapshotConsumed: handleImportedTabsConsumed,
    getTabChatRestoreMetadata,
    onRestoredTabSnapshotEntries: handleRestoredTabSnapshotEntries,
  })
  const [popoverPreviewTabId, setPopoverPreviewTabId] = useState<number | null>(null)


  const bookmark = useBookmarkState(
    runtime.activeWebContents as Parameters<typeof useBookmarkState>[0],
    runtime.browser.currentUrl,
    runtime.browser.title,
  )

  const activeTab = useMemo(
    () => runtime.browser.tabs.find((tab) => tab.active) ?? null,
    [runtime.browser.tabs],
  )
  const activeTabId = activeTab?.tabId ?? null
  const activeTabUrl = activeTab?.url ?? null
  const reconcileManagedProjectTabGroups = runtime.reconcileManagedProjectTabGroups
  const runtimeGetWebContentsById = runtime.getWebContentsById
  useChatTabDisplayMetadata(runtime)

  const {
    openChatSplit,
    openChatInCurrentTab,
    openChatInNewTab,
    openOrFocusChatTab,
    openChatPanelForActiveTab,
  } = useChatTabRouting(runtime, activeTab)
  const activeTabExtras = activeTab ? tabExtrasById[activeTab.tabId] : null
  const projectChatTabGroups = useMemo(
    () =>
      deriveProjectChatTabGroupInputs(runtime.browser.tabs, {
        conversationsByScopeId,
        conversationHistoryByScopeId,
        projectsById,
      }),
    [conversationHistoryByScopeId, conversationsByScopeId, projectsById, runtime.browser.tabs],
  )

  React.useEffect(() => {
    reconcileManagedProjectTabGroups(projectChatTabGroups)
  }, [projectChatTabGroups, reconcileManagedProjectTabGroups])

  useActiveTabHostSync(runtime.browser.tabs, activeTab)
  useChatInternalPageBridge({
    activeTab,
    activeWebContents: runtime.activeWebContents,
    openChatSplit,
    openChatInCurrentTab,
  })
  useNewtabStartChatSubscription(openChatInCurrentTab)
  useNewtabAttachProjectSubscription(
    attachProjectToBrowserTab,
    detachProjectFromBrowserTab,
    runtimeGetWebContentsById,
  )
  // Project-git keeps its own bidirectional bridge because the branch
  // checkout / commit-checkout flow round-trips a `requestId` that the
  // single-shot snapshot model can't preserve.
  useNewtabProjectGitBridge(
    runtime.activeWebContents,
    activeTabExtras?.projectPath,
  )
  useNewtabSnapshotBridge(runtime.activeWebContents, activeTabExtras)

  useTabSwitcher({
    tabs: runtime.browser.tabs,
    tabSlots: runtime.tabSlots,
    activeTabId: activeTab?.tabId ?? null,
    setActiveTab: runtime.switchTab,
    getContentViewElement: runtime.getContentViewElement,
    getWebContentsById: runtimeGetWebContentsById,
  })

  useProfileColorBridge(runtime.activeWebContents)

  const getContentFetchWebContentsById = React.useCallback(
    // The runtime handle structurally satisfies
    // `ContentFetchWebContentsLike` once the Electron fork's full
    // `contentview-element.d.ts` is loaded; the cast bridges that gap
    // for environments that only see the in-tree ambient declaration.
    (tabId: number) =>
      (runtimeGetWebContentsById(tabId) as ContentFetchWebContentsLike | null) ?? null,
    [runtimeGetWebContentsById],
  )
  const getContentFetchCurrentState = React.useCallback(
    (tabId: number) => {
      const tab = runtime.browser.tabs.find((t) => t.tabId === tabId)
      if (!tab) return null
      return { url: tab.url ?? '', title: getBrowserTabChromeTitle(tab, '') }
    },
    [runtime.browser.tabs],
  )
  const contentFetchActiveTab = React.useMemo(
    () => activeTabId === null ? null : { tabId: activeTabId, url: activeTabUrl },
    [activeTabId, activeTabUrl],
  )

  useContentFetchWiring({
    getWebContentsById: getContentFetchWebContentsById,
    getCurrentState: getContentFetchCurrentState,
    activeTab: contentFetchActiveTab,
  })

  usePendingOpenUrlQueue({
    ready: runtime.browser.ready,
    createTab: runtime.createTab,
  })

  useAgentTabsBridge(runtime)

  // Browser-action shortcuts are dispatched from the main process via
  // `globalShortcut` (see `main/lib/browser-shortcuts.ts`) rather than a
  // renderer keydown listener. The renderer listener was silently broken
  // whenever an embedded <contentview> tab had focus, because compositor-
  // native tabs don't surface keys to the host renderer.
  useBrowserShortcut('tabs.new', () => {
    void runtime.createTab()
  })
  useBrowserShortcut('tabs.close', () => {
    if (!activeTab) return
    void runtime.closeTab(activeTab.tabId)
  })
  useBrowserShortcut('tabs.reopen-closed', () => {
    void runtime.restoreLastRecentlyClosedEntry()
  })
  useBrowserShortcut('tabs.reload', () => {
    runtime.reload()
  })
  useBrowserShortcut('tabs.reload-bypass-cache', () => {
    runtime.reload({ bypassCache: true })
  })
  useBrowserShortcut('tabs.split', () => {
    window.dispatchEvent(new CustomEvent(OPEN_ACTIVE_SPLIT_MENU_EVENT))
  })
  // Temporary verification bindings for the renderer-side reorder primitive.
  // Drag-based reorder will replace these once the in-strip stage lands.
  useBrowserShortcut('tabs.move-left', () => {
    if (!activeTab) return
    const currentIndex = runtime.browser.tabs.findIndex(
      (tab) => tab.tabId === activeTab.tabId,
    )
    if (currentIndex <= 0) return
    runtime.reorderTab(activeTab.tabId, currentIndex - 1)
  })
  useBrowserShortcut('tabs.move-right', () => {
    if (!activeTab) return
    const currentIndex = runtime.browser.tabs.findIndex(
      (tab) => tab.tabId === activeTab.tabId,
    )
    if (currentIndex < 0 || currentIndex >= runtime.browser.tabs.length - 1) return
    runtime.reorderTab(activeTab.tabId, currentIndex + 1)
  })
  // Navigation shortcuts. `nav.stop` is intentionally NOT wired
  // through the registry — see `register: 'never-global'` in
  // contracts.ts. Chromium handles Esc-stops-loading inside the
  // focused contentview natively; the registry entry exists purely so
  // the menu and the Stop button's tooltip can show the accelerator
  // label.
  useBrowserShortcut('nav.back', () => {
    runtime.goBack()
  })
  useBrowserShortcut('nav.forward', () => {
    runtime.goForward()
  })

  const tabsContextValue = useMemo<TabsContextProps>(() => ({
    browser: runtime.browser,
    tabs: runtime.browser.tabs,
    tabGroups: runtime.tabGroups,
    editingTabGroupId: runtime.editingTabGroupId,
    tabSlots: runtime.tabSlots,
    splitLayout: runtime.splitLayout,
    activeTabId: activeTab?.tabId ?? null,
    activeCellId: runtime.activeCellId,
    activeTab,
    activeWebContents: runtime.activeWebContents,
    getWebContentsById: runtime.getWebContentsById,
    getContentViewElement: runtime.getContentViewElement,
    bindContentView: runtime.bindContentView,
    subscribeContentViewChange: runtime.subscribeContentViewChange,
    updateWebContentsObservedState: runtime.updateWebContentsObservedState,
    addTab: runtime.createTab,
    addTabToRight: runtime.addTabToRight,
    duplicateTab: runtime.duplicateTab,
    removeTab: runtime.closeTab,
    closeOtherTabs: runtime.closeOtherTabs,
    closeTabsToRight: runtime.closeTabsToRight,
    closeTabsOutsideGroup: runtime.closeTabsOutsideGroup,
    closeTabsToRightOfGroup: runtime.closeTabsToRightOfGroup,
    restoreRecentlyClosedEntry: runtime.restoreRecentlyClosedEntry,
    restoreLastRecentlyClosedEntry: runtime.restoreLastRecentlyClosedEntry,
    hasRecentlyClosedEntry: runtime.hasRecentlyClosedEntry,
    getRecentlyClosedEntryType: runtime.getRecentlyClosedEntryType,
    reorderTab: runtime.reorderTab,
    reorderTabBlock: runtime.reorderTabBlock,
    reorderTabGroup: runtime.reorderTabGroup,
    moveTabToSidebarSlot: runtime.moveTabToSidebarSlot,
    setActiveTab: runtime.switchTab,
    splitTabWithTab: runtime.splitTabWithTab,
    splitTabWithNewTab: runtime.splitTabWithNewTab,
    openChatSplit,
    openChatInCurrentTab,
    openChatInNewTab,
    openOrFocusChatTab,
    openChatPanelForActiveTab,
    focusSplitCell: runtime.focusSplitCell,
    closeSplitCell: runtime.closeSplitCell,
    setSplitSizes: runtime.setSplitSizes,
    createGroupWithTab: runtime.createGroupWithTab,
    addTabToGroup: runtime.addTabToGroup,
    addTabToGroupRight: runtime.addTabToGroupRight,
    reconcileManagedProjectTabGroups: runtime.reconcileManagedProjectTabGroups,
    renameTabGroup: runtime.renameTabGroup,
    toggleTabGroupCollapsed: runtime.toggleTabGroupCollapsed,
    setTabGroupPinned: runtime.setTabGroupPinned,
    ungroupTab: runtime.ungroupTab,
    ungroupTabGroup: runtime.ungroupTabGroup,
    setTabPinned: runtime.setTabPinned,
    setTabMuted: runtime.setTabMuted,
    deleteTabGroup: runtime.deleteTabGroup,
    setEditingTabGroupId: runtime.setEditingTabGroupId,
    beginTabTearOutPreview: runtime.beginTabTearOutPreview,
    beginTabGroupTearOutPreview: runtime.beginTabGroupTearOutPreview,
    beginTabTearOutLift: runtime.beginTabTearOutLift,
    returnTabTearOutToDockedReplica: runtime.returnTabTearOutToDockedReplica,
    cancelTabTearOutPreview: runtime.cancelTabTearOutPreview,
    commitTabTearOut: runtime.commitTabTearOut,
    commitTabGroupTearOut: runtime.commitTabGroupTearOut,
    primeTabTearOutPreview: runtime.primeTabTearOutPreview,
    discardTabTearOutPrime: runtime.discardTabTearOutPrime,
    loadAddress: runtime.loadAddress,
    reload: runtime.reload,
    goBack: runtime.goBack,
    goForward: runtime.goForward,
    toggleDevTools: runtime.toggleDevTools,
    openPrintPreview: runtime.openPrintPreview,
    stopTabMediaCapture: runtime.stopTabMediaCapture,
    updateTabTearOutPreview: runtime.updateTabTearOutPreview,
    copyCurrentUrl: runtime.copyCurrentUrl,
    clearSiteCookies: runtime.clearSiteCookies,
    clearSiteCache: runtime.clearSiteCache,
    getAdsBlocked: runtime.getAdsBlocked,
    setAdsBlocked: runtime.setAdsBlocked,
    getAutoPipEnabled: runtime.getAutoPipEnabled,
    setAutoPipEnabled: runtime.setAutoPipEnabled,
    openAdvancedSettings: runtime.openAdvancedSettings,
    bookmark,
    popoverPreviewTabId,
    setPopoverPreviewTabId,
  }), [
    activeTab,
    bookmark,
    openChatInCurrentTab,
    openChatInNewTab,
    openChatPanelForActiveTab,
    openChatSplit,
    openOrFocusChatTab,
    popoverPreviewTabId,
    runtime,
  ])

  return (
    <TabsContext.Provider value={tabsContextValue}>
      {children}
    </TabsContext.Provider>
  )
}

export function useTabs() {
  const ctx = useContext(TabsContext)
  if (!ctx) throw new Error('useTabs must be used within TabsContextProvider')
  return ctx
}

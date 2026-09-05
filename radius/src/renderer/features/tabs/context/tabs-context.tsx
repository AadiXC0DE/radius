import React, { createContext, useContext, useMemo, useState } from 'react'
import {
  type BrowserState,
  type BrowserTab,
  type BrowserTabSelectionOptions,
  type MoveTabToSidebarSlotOptions,
  type MoveTabToSidebarSlotResult,
  type SplitCellFocusOptions,
  useContentViewRuntime,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import {
  isProjectFolderTabGroup,
  type ReorderTabGroupOptions,
  type TabGroup,
  type TabGroupMembershipTarget,
} from '@renderer/features/tabs/groups/tab-groups'
import { workspaceModelParityMismatches } from '@renderer/features/tabs/workspace/workspace-model-parity'
import type {
  SplitDirection,
  TabSlotNode,
  TabSlotsState,
  TabSlotView,
} from '@renderer/features/tabs/lib/tab-slots'
import { flattenLeaves } from '@renderer/features/tabs/lib/tab-slots'
import { buildSidebarGroupSectionMap } from '@renderer/features/tabs/lib/sidebar-sections'
import { applyBenchmarkPermissionPolicy } from '@renderer/features/tabs/lib/benchmark-permission-policy'
import { useTabSwitcher } from '@renderer/features/tabs/hooks/use-tab-switcher'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { useSettingsPreferencesSnapshot } from '@renderer/features/settings/state/settings-preferences-store'
import { buildNewtabPresentationSeed } from '@renderer/features/tabs/runtime/newtab-presentation-seed'
import { useAgentAuthStatuses } from '@renderer/features/chat/host/hooks/use-agent-auth-statuses'
import { useActiveTabHostSync } from '@renderer/features/tabs/hooks/use-active-tab-host-sync'
import { useChatTabDisplayMetadata } from '@renderer/features/tabs/hooks/use-chat-tab-display-metadata'
import { useChatInternalPageBridge } from '@renderer/features/tabs/hooks/use-chat-internal-page-bridge'
import { useProjectGitDiffTabStatsBridge } from '@renderer/features/tabs/hooks/use-project-git-diff-tab-stats-bridge'
import { useChatPageVisibilityStateBridge } from '@renderer/features/tabs/hooks/use-chat-page-visibility-state-bridge'
import {
  useChatTabRouting,
  type OpenChatPanelForActiveTabOptions,
  type OpenChatInCurrentTabOptions,
  type OpenChatInNewTabOptions,
  type OpenOrFocusChatTabOptions,
  type OpenChatSplitOptions,
} from '@renderer/features/tabs/hooks/use-chat-tab-routing'
import {
  useBrowserShellChatHost,
} from '@renderer/features/chat/host/browser-shell-chat-host'
import { useNewtabAttachProjectSubscription } from '@renderer/features/tabs/hooks/use-newtab-attach-project-subscription'
import { useNewtabProjectGitBridge } from '@renderer/features/tabs/hooks/use-newtab-project-git-bridge'
import { useNewtabSnapshotBridge } from '@renderer/features/tabs/hooks/use-newtab-snapshot-bridge'
import { dispatchWorktreeFailureAction, subscribeToWorktreeFailureAction } from '@renderer/features/tabs/internal-pages/newtab-events'
import { useNewtabStartChatSubscription } from '@renderer/features/tabs/hooks/use-newtab-start-chat-subscription'
import { usePendingOpenUrlQueue } from '@renderer/features/tabs/hooks/use-pending-open-url-queue'
import { useProjectGitDiffLiveTurnPublisher } from '@renderer/features/tabs/hooks/use-project-git-diff-live-turn-publisher'
import { useProfileColorBridge } from '@renderer/features/tabs/hooks/use-profile-color-bridge'
import { useAgentTabsBridge } from '@renderer/features/tabs/agent-tabs/use-agent-tabs-bridge'
import {
  useWorktreeDialogs,
  type OpenedWorktreeWorkspaceTab,
  type WorktreeWorkspaceOpenOptions,
} from '@renderer/features/tabs/hooks/use-worktree-dialogs'
import { isChatPageUrl, parseChatPageUrl } from '@shared/chat/chat-url'
import type { BrowserShellBrowserViewContext } from '@shared/chat/contracts'
import type { ChatLinkNavigationTarget } from '@shared/chat/link-navigation'
import {
  createChatLinkNavigationState,
  openChatLinkInTabs,
} from '@renderer/features/tabs/lib/chat-link-navigation'
import { consumePendingImportedTabs } from '@renderer/features/profiles/lib/profile-window-actions'
import { recentProjectsStore } from '@renderer/features/tabs/state/recent-projects-store'
import {
  browserShellMetadataHasPersistentTabIdentity,
  browserShellMetadataWithTabExtras,
  browserShellTabExtrasFromMetadata,
  browserShellTabExtrasStore,
  resolveBrowserShellTabExtrasSync,
  type BrowserShellTabExtrasSyncSnapshot,
} from '@renderer/features/tabs/state/tab-extras-store'
import {
  useContentFetchWiring,
  type ContentFetchWebContentsLike,
} from '@renderer/features/content-fetch/use-content-fetch-wiring'
import {
  type UseBookmarkStateResult,
  useBookmarkState,
} from '@renderer/features/bookmarks/hooks/use-bookmark-state'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import {
  BROWSER_SHORTCUT_UNHANDLED_EVENT,
  type BrowserShortcutUnhandledEventDetail,
} from '@renderer/lib/shortcuts/browser-shortcuts-provider'
import { runFocusedTerminalShortcut as runFocusedLocalTerminalShortcut } from '@renderer/features/terminal/terminal-shortcut-scope'
import { dispatchNewtabAttachProject } from '@renderer/features/tabs/internal-pages/newtab-events'
import {
  fanOutInternalPageMessage,
  type NewtabHostWebContents,
} from '@renderer/features/tabs/internal-pages/newtab-host-bridge-helpers'
import type {
  BeginTearOutPreviewResponse,
  ScreenPoint,
  ScreenRect,
  TabsOrientation,
} from '@shared/tabs/tab-tearout'
import type { BrowserShellRecentlyClosedEntryType } from '@shared/tabs/recently-closed'
import {
  CHROME_HISTORY_URL,
  isNewtabUrl,
  NEWTAB_URL,
  RADIUS_URL_PREFIX,
} from '@shared/internal-pages/urls'
import { importedTabsSnapshotToTabSessionSnapshot } from '@shared/profiles/imported-tabs-session'
import { isRadiusCoreSurfaceUrl } from '@shared/radius-core-surfaces'
import { BROWSER_SHORTCUT_TRIGGER_CHANNEL } from '@shared/shortcuts/contracts'
import type { BrowserShellWorkspaceKind } from '@shared/worktrees/contracts'
import {
  focusContentViewGuestForTab as focusBoundContentViewGuestForTab,
} from '@renderer/features/tabs/lib/active-guest-focus'
import {
  DEFAULT_CHAT_CHROME_TITLE,
  getBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import { resolvePinnedTabCloseShortcutTarget } from '@renderer/features/tabs/lib/pinned-tab-close-shortcut'
import type {
  BrowserTabDisplayMetadata,
  BrowserTabFaviconStatus,
} from '@renderer/features/tabs/lib/browser-tab-display-metadata'
import { setTerminalTabCommandRunning } from '@renderer/features/terminal/terminal-tab-command-store'
import { normalizeTabTitleOverride } from '@renderer/features/tabs/lib/tab-title-override-metadata'
import {
  createProjectRecord,
  projectIdForRootPath,
} from '@renderer/features/chat/lib/chat-project-domain'
import type { ProjectRecord } from '@renderer/features/chat/context/chat-conversations-state'
import { useChatTabRestore } from '@renderer/features/chat/tab-restore/use-chat-tab-restore'
import {
  beginBenchmarkInteractionTrace,
  clearBenchmarkDiagnostics,
  endBenchmarkInteractionTrace,
  getBenchmarkDiagnostics,
  recordBenchmarkDuration,
  recordBenchmarkEvent,
} from '@renderer/features/tabs/lib/benchmark-diagnostics'
import {
  applyPageZoom,
  PAGE_ZOOM_INDICATOR_EVENT,
  type PageZoomCommand,
  type PageZoomTarget,
  zoomFactorToPercent,
  zoomLevelToFactor,
} from '@renderer/features/tabs/lib/page-zoom'
import {
  buildAttachedWorkspaceNewtabUrl,
  projectToWorkspaceTabDescriptor,
  type WorkspaceTabDescriptor,
  workspaceIdForTabDescriptor,
  workspaceGroupLabelForStatus,
  workspaceLabelForTabDescriptor,
  worktreeStatusForTabDescriptor,
} from '@renderer/features/tabs/lib/workspace-tab-descriptor'
import { logShortcutDebug } from '@renderer/lib/shortcuts/shortcut-debug'
import {
  createProjectGroupOrderTraceId,
  logProjectGroupOrderDebug,
  summarizeProjectGroupOrder,
  summarizeProjectGroupPlacement,
} from '@renderer/features/tabs/lib/project-group-order-debug-log'

export const DEFAULT_TAB_URL = NEWTAB_URL
const OPEN_ACTIVE_SPLIT_MENU_EVENT = 'browser-shell:open-active-split-menu'
const BENCHMARK_TAB_LOAD_POLL_MS = 250
const BENCHMARK_DEFAULT_TAB_LOAD_TIMEOUT_MS = 45_000

type ProjectGroupPlacementResolution = {
  createTabPlacement?: BrowserShellElectronWebContentsPlacement
  pinned: boolean
  pinnedGroupIndex?: number
}

type OpenWorkspaceTabResult = {
  groupId: string | null
  project: ProjectRecord
  tabId: number
}

type OpenWorkspaceTabOptions = {
  activate?: boolean
} & WorktreeWorkspaceOpenOptions

function shouldForwardShortcutToWebContents(
  webContents: WebContentsHandle | null | undefined,
): boolean {
  const rawUrl = (webContents as { url?: unknown } | null | undefined)?.url
  if (typeof rawUrl !== 'string') return false
  return rawUrl.startsWith(RADIUS_URL_PREFIX) ||
    isRadiusCoreSurfaceUrl(rawUrl)
}

function forwardUnhandledShortcutToInternalPage(
  webContents: WebContentsHandle | null | undefined,
  event: BrowserShortcutUnhandledEventDetail,
): void {
  if (!shouldForwardShortcutToWebContents(webContents)) return
  fanOutInternalPageMessage(
    webContents as NewtabHostWebContents,
    BROWSER_SHORTCUT_TRIGGER_CHANNEL,
    event,
  )
}

type ContentViewRuntime = ReturnType<typeof useContentViewRuntime>

function benchmarkSleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

function benchmarkRuntimeTabs(runtime: ContentViewRuntime): BrowserTab[] {
  const activeBrowserTab = runtime.activeBrowserTab
  if (
    !activeBrowserTab ||
    runtime.browser.tabs.some((tab) => tab.tabId === activeBrowserTab.tabId)
  ) {
    return runtime.browser.tabs
  }
  return [...runtime.browser.tabs, activeBrowserTab]
}

function benchmarkTabSnapshots(runtime: ContentViewRuntime): BrowserShellBenchmarkTabSnapshot[] {
  const activeTabId = runtime.activeTabId
  return benchmarkRuntimeTabs(runtime).map((tab) => ({
    tabId: tab.tabId,
    url: tab.url,
    title: tab.title,
    active: tab.tabId === activeTabId,
    loading: tab.loading,
  }))
}

function benchmarkSurfaceDiagnostics(
  wc: ReturnType<ContentViewRuntime['getWebContentsById']>,
): BrowserShellBenchmarkSurfaceDiagnostics | null {
  const diagnosticsGetter = (
    wc as
      | { getBrowserSurfaceDiagnostics?: () => BrowserShellBenchmarkSurfaceDiagnostics | null }
      | null
      | undefined
  )?.getBrowserSurfaceDiagnostics
  if (typeof diagnosticsGetter !== 'function') return null
  try {
    return diagnosticsGetter.call(wc) ?? null
  } catch {
    return null
  }
}

function benchmarkLifecycleSnapshots(runtime: ContentViewRuntime): BrowserShellBenchmarkLifecycleSnapshot[] {
  const activeTabId = runtime.activeTabId
  return benchmarkRuntimeTabs(runtime).map((tab) => {
    const wc = runtime.getWebContentsById(tab.tabId)
    const surfaceDiagnostics = benchmarkSurfaceDiagnostics(wc)
    return {
      tabId: tab.tabId,
      url: wc?.url || tab.url,
      title: wc?.title || tab.title,
      active: tab.tabId === activeTabId,
      loading: Boolean(wc?.loading ?? tab.loading),
      frozen: Boolean(wc?.frozen),
      discarded: Boolean(wc?.discarded),
      autoDiscardable: wc?.autoDiscardable !== false,
      boundToViewport: Boolean(wc?.boundToViewport),
      viewportVisible: Boolean(wc?.viewportVisible),
      pageVisible: Boolean(wc?.pageVisible),
      guestFocused: Boolean(surfaceDiagnostics?.guestFocused),
      lifecycleVisibility: String(wc?.lifecycleVisibility ?? 'hidden'),
      audible: Boolean(wc?.audible),
      muted: Boolean(wc?.muted),
      surfaceDiagnostics,
    }
  })
}

function benchmarkSplitLayout(runtime: ContentViewRuntime): TabSlotsState {
  try {
    const nativeLayout = window.webContents?.getCurrentWindowSnapshot?.().layout
    if (nativeLayout && Array.isArray(nativeLayout.slots)) {
      return nativeLayout as TabSlotsState
    }
  } catch {
    // Fall back to the renderer projection when the native snapshot is unavailable.
  }
  return runtime.splitLayout
}

function benchmarkActiveSplitLeaves(
  runtime: ContentViewRuntime,
  preferredTabIds: readonly number[] = [],
): BrowserShellBenchmarkSplitLeafSnapshot[] {
  const splitLayout = benchmarkSplitLayout(runtime)
  const preferredIds = preferredTabIds
    .map((tabId) => Number(tabId))
    .filter((tabId) => Number.isFinite(tabId) && tabId > 0)
  const preferredSlot = preferredIds.length > 0
    ? splitLayout.slots.find((slot) => {
        const leafIds = new Set(flattenLeaves(slot.root).map((leaf) => leaf.tabId))
        return preferredIds.every((tabId) => leafIds.has(tabId))
      }) ?? null
    : null
  const activeTabSlot = runtime.activeTabId !== null
    ? splitLayout.slots.find((slot) => flattenLeaves(slot.root).some((leaf) => leaf.tabId === runtime.activeTabId)) ?? null
    : null
  const activeSlot =
    preferredSlot ??
    splitLayout.slots.find((slot) => slot.id === splitLayout.activeSlotId) ??
    activeTabSlot ??
    splitLayout.slots[0] ??
    null
  return activeSlot
    ? flattenLeaves(activeSlot.root).map((leaf) => ({
        cellId: leaf.id,
        tabId: leaf.tabId,
      }))
    : []
}

async function benchmarkCollectPageDiagnostics(
  runtime: ContentViewRuntime,
  request: BrowserShellBenchmarkPageDiagnosticsRequest,
): Promise<BrowserShellBenchmarkPageDiagnosticsResult[]> {
  const script = typeof request.script === 'string' ? request.script : ''
  if (!script.trim()) return []

  const limit = Number.isFinite(request.limit)
    ? Math.max(1, Math.min(20, Number(request.limit)))
    : 8
  const pageTimeoutMs = Number.isFinite(request.pageTimeoutMs)
    ? Math.max(250, Math.min(5000, Number(request.pageTimeoutMs)))
    : 1500
  const pageVisibleOnly = request.pageVisibleOnly !== false
  const snapshots = benchmarkLifecycleSnapshots(runtime)
  const results: BrowserShellBenchmarkPageDiagnosticsResult[] = []

  for (const snapshot of snapshots) {
    if (results.length >= limit) break
    if (pageVisibleOnly && !snapshot.pageVisible) continue
    const wc = runtime.getWebContentsById(snapshot.tabId) as
      | (ReturnType<ContentViewRuntime['getWebContentsById']> & {
          executeJavaScript?: (code: string) => Promise<unknown>
        })
      | null
      | undefined
    const result: BrowserShellBenchmarkPageDiagnosticsResult = {
      tabId: snapshot.tabId,
      url: snapshot.url,
      title: snapshot.title,
      active: snapshot.active,
      pageVisible: snapshot.pageVisible,
      guestFocused: snapshot.guestFocused,
      lifecycleVisibility: snapshot.lifecycleVisibility,
      diagnostics: null,
    }

    if (!wc || typeof wc.executeJavaScript !== 'function') {
      result.error = 'executeJavaScript unavailable'
      results.push(result)
      continue
    }

    try {
      result.diagnostics = await Promise.race([
        wc.executeJavaScript(script),
        new Promise<never>((_, reject) => {
          window.setTimeout(() => {
            reject(new Error(`page diagnostics timed out after ${pageTimeoutMs}ms`))
          }, pageTimeoutMs)
        }),
      ])
    } catch (error) {
      result.error = error instanceof Error ? error.message : String(error)
    }
    results.push(result)
  }

  return results
}

async function waitForBenchmarkTabLoad(
  runtime: ContentViewRuntime,
  tabId: number,
  timeoutMs: number,
  expectedUrl?: string,
): Promise<BrowserShellBenchmarkTabLoadResult> {
  const startedAt = window.performance.now()
  while (window.performance.now() - startedAt < timeoutMs) {
    const wc = runtime.getWebContentsById(tabId)
    if (!wc) {
      return {
        tabId,
        status: 'missing',
        url: '',
        title: '',
        loading: false,
        elapsedMs: Math.round(window.performance.now() - startedAt),
      }
    }
    const reachedExpectedUrl = !expectedUrl || wc.url === expectedUrl
    if (reachedExpectedUrl && !wc.loading) {
      return {
        tabId,
        status: 'settled',
        url: wc.url || '',
        title: wc.title || '',
        loading: false,
        elapsedMs: Math.round(window.performance.now() - startedAt),
      }
    }
    await benchmarkSleep(BENCHMARK_TAB_LOAD_POLL_MS)
  }

  const wc = runtime.getWebContentsById(tabId)
  return {
    tabId,
    status: 'timeout',
    url: wc?.url || '',
    title: wc?.title || '',
    loading: Boolean(wc?.loading),
    elapsedMs: Math.round(window.performance.now() - startedAt),
  }
}

function useBrowserShellBenchmarkBridge(
  runtime: ContentViewRuntime,
  openWorkspaceTab: (
    workspace: WorkspaceTabDescriptor,
    options?: OpenWorkspaceTabOptions,
  ) => Promise<OpenWorkspaceTabResult | null>,
  attachProjectToBrowserTabAndGroup: (
    browserTabId: number,
    projectPath: string,
    projectLabel?: string,
    options?: {
      workspaceKind?: BrowserShellWorkspaceKind
      workspaceId?: string
      sourceProjectPath?: string
    },
  ) => void,
  detachProjectFromBrowserTabAndGroup: (browserTabId: number) => void,
  addTabToGroupRightFromUi: (groupId: string) => Promise<number | null>,
  seedChatConversation: (request: {
    browserTabId: number
    conversationId: string
    label?: string
  }) => boolean,
  setConversationFaviconStatus: (
    conversationId: string,
    status: BrowserTabFaviconStatus | null | undefined,
  ) => void,
): void {
  const runtimeRef = React.useRef(runtime)
  const openWorkspaceTabRef = React.useRef(openWorkspaceTab)
  const attachProjectToBrowserTabAndGroupRef = React.useRef(attachProjectToBrowserTabAndGroup)
  const detachProjectFromBrowserTabAndGroupRef = React.useRef(detachProjectFromBrowserTabAndGroup)
  const addTabToGroupRightFromUiRef = React.useRef(addTabToGroupRightFromUi)
  const seedChatConversationRef = React.useRef(seedChatConversation)
  const setConversationFaviconStatusRef = React.useRef(setConversationFaviconStatus)
  runtimeRef.current = runtime
  openWorkspaceTabRef.current = openWorkspaceTab
  attachProjectToBrowserTabAndGroupRef.current = attachProjectToBrowserTabAndGroup
  detachProjectFromBrowserTabAndGroupRef.current = detachProjectFromBrowserTabAndGroup
  addTabToGroupRightFromUiRef.current = addTabToGroupRightFromUi
  seedChatConversationRef.current = seedChatConversation
  setConversationFaviconStatusRef.current = setConversationFaviconStatus

  React.useEffect(() => {
    if (!window.browserShell.isTestBridgeEnabled) return undefined

    const bridge: BrowserShellBenchmarkBridge = {
      snapshot: () => benchmarkTabSnapshots(runtimeRef.current),

      seedChatConversation: (request) => seedChatConversationRef.current(request),

      setChatFaviconStatus: (conversationId, status) => {
        setConversationFaviconStatusRef.current(conversationId, status)
      },

      setTerminalCommandRunning: (browserTabId, running) => {
        setTerminalTabCommandRunning(browserTabId, running)
      },

      openTabSet: async (request) => {
        const runtime = runtimeRef.current
        const activeUrl = request.activeUrl?.trim()
        const timeoutMs = Number.isFinite(request.timeoutMs)
          ? Math.max(1, Number(request.timeoutMs))
          : BENCHMARK_DEFAULT_TAB_LOAD_TIMEOUT_MS
        const backgroundUrls = Array.isArray(request.backgroundUrls)
          ? request.backgroundUrls.map((url) => url.trim()).filter(Boolean)
          : []
        const forceNewActive = request.forceNewActive === true
        const permissionPolicy = request.permissionPolicy ?? 'default'

        const permissionAnchorTab = runtime.browser.tabs.find((tab) => tab.active)
          ?? runtime.browser.tabs[0]
        const permissionAnchorWebContents = permissionAnchorTab
          ? runtime.getWebContentsById(permissionAnchorTab.tabId)
          : null
        const permissionPolicyResult = await applyBenchmarkPermissionPolicy(
          permissionAnchorWebContents,
          permissionPolicy,
        )

        let activeTabId = runtime.browser.tabs.find((tab) => tab.active)?.tabId ?? null
        if (activeUrl) {
          if (forceNewActive || activeTabId === null) {
            activeTabId = await runtime.createTab(activeUrl, true)
          } else {
            await runtime.loadAddress(activeUrl, { tabId: activeTabId })
          }
        }

        const backgroundTabIds: number[] = []
        for (const url of backgroundUrls) {
          const tabId = await runtime.createTab(url, false)
          if (tabId !== null) backgroundTabIds.push(tabId)
          await benchmarkSleep(50)
        }

        const loadTargets = [
          ...(activeTabId === null ? [] : [{ tabId: activeTabId, expectedUrl: activeUrl }]),
          ...backgroundTabIds.map((tabId, index) => ({
            tabId,
            expectedUrl: backgroundUrls[index],
          })),
        ]
        const loadResults = await Promise.all(
          loadTargets.map(({ tabId, expectedUrl }) => (
            waitForBenchmarkTabLoad(runtime, tabId, timeoutMs, expectedUrl)
          )),
        )
        if (activeTabId !== null) {
          await runtime.switchTab(activeTabId)
        }

        return {
          activeTabId,
          backgroundTabIds,
          loadResults,
          permissionPolicy: permissionPolicyResult,
          snapshot: benchmarkTabSnapshots(runtime),
        }
      },

      openBlankTabs: async (count) => {
        const requestedCount = Math.max(0, Math.floor(Number(count) || 0))
        const initialTabCount = benchmarkTabSnapshots(runtimeRef.current).length
        await Promise.all(Array.from({ length: requestedCount }, () => (
          window.browserShell.runBrowserShortcut('tabs.new', { source: 'keyboard' })
        )))
        const expectedTabCount = initialTabCount + requestedCount
        const cardinalityDeadlineMs = window.performance.now() + 15_000
        while (
          benchmarkTabSnapshots(runtimeRef.current).length < expectedTabCount &&
          window.performance.now() < cardinalityDeadlineMs
        ) {
          await benchmarkSleep(16)
        }
        return benchmarkTabSnapshots(runtimeRef.current)
      },

      runShortcut: async (id, count = 1) => {
        const requestedCount = Math.max(0, Math.floor(Number(count) || 0))
        const initialTabCount = benchmarkTabSnapshots(runtimeRef.current).length
        const startedAtMs = window.performance.now()
        recordBenchmarkEvent('shortcut.batch.begin', {
          count: requestedCount,
          id,
        })
        const pending: Array<Promise<boolean>> = []
        for (let index = 0; index < requestedCount; index += 1) {
          pending.push(window.browserShell.runBrowserShortcut(id, { source: 'keyboard' }))
        }
        await Promise.all(pending)
        recordBenchmarkDuration('shortcut.batch.ipcResolved', startedAtMs, {
          count: requestedCount,
          id,
        })
        if (id === 'tabs.new' && requestedCount > 0) {
          const expectedTabCount = initialTabCount + requestedCount
          const cardinalityDeadlineMs = window.performance.now() + 15_000
          while (
            benchmarkTabSnapshots(runtimeRef.current).length < expectedTabCount &&
            window.performance.now() < cardinalityDeadlineMs
          ) {
            await benchmarkSleep(16)
          }
          recordBenchmarkDuration('shortcut.batch.cardinalitySettled', startedAtMs, {
            actualTabCount: benchmarkTabSnapshots(runtimeRef.current).length,
            expectedTabCount,
            id,
          })
        }
        await benchmarkSleep(40)
        recordBenchmarkDuration('shortcut.batch.afterSettle', startedAtMs, {
          count: requestedCount,
          id,
        })
        return benchmarkTabSnapshots(runtimeRef.current)
      },

      focusTab: async (tabId, options) => {
        await runtimeRef.current.switchTab(tabId, {
          forceFocus: options?.forceFocus,
          focusedCellId: options?.focusedCellId,
        })
        await benchmarkSleep(Math.max(0, Number(options?.settleMs ?? 40)))
        return benchmarkTabSnapshots(runtimeRef.current)
      },

      tabGroups: () => runtimeRef.current.tabGroups.map((group) => ({
        ...group,
        tabIds: [...group.tabIds],
      })),

      workspaceModelParity: () => {
        const runtime = runtimeRef.current
        const snapshot = runtime.workspaceModel.getSnapshot()
        const latest = runtime.workspaceModel.getLatest()
        const renderedIds = runtime.browser.tabs.map((tab) => tab.tabId)
        const mismatches = workspaceModelParityMismatches(snapshot, {
          orderedTabIds: renderedIds,
          activeTabId: runtime.activeTabId,
          groups: runtime.tabGroups,
          splits: runtime.splitLayout,
        })
        return {
          mismatches,
          workspaceRevision: snapshot.workspaceRevision,
          pendingWorkspaceRevision: latest.workspaceRevision,
          nativeRevision: snapshot.nativeRevision,
          nativeLayoutRevision: snapshot.nativeLayoutRevision,
          modelIds: [...snapshot.orderedTabIds],
          modelDisplayIds: [...snapshot.displayTabIds],
          renderedIds,
          modelActive: snapshot.activeTabId,
          renderedActive: runtime.activeTabId,
          modelGroupCount: snapshot.groups.length,
          renderedGroupCount: runtime.tabGroups.length,
          modelGroups: snapshot.groups.map((group) => ({
            id: group.id,
            pinned: group.pinned === true,
            tabIds: [...group.tabIds],
          })),
          pendingGroups: latest.groups.map((group) => ({
            id: group.id,
            pinned: group.pinned === true,
            tabIds: [...group.tabIds],
          })),
          renderedGroups: runtime.tabGroups.map((group) => ({
            id: group.id,
            pinned: group.pinned === true,
            tabIds: [...group.tabIds],
          })),
          modelSplitTabIds: snapshot.splits.slots.flatMap((slot) => flattenLeaves(slot.root).map((leaf) => leaf.tabId)),
          pendingSplitTabIds: latest.splits.slots.flatMap((slot) => flattenLeaves(slot.root).map((leaf) => leaf.tabId)),
          renderedSplitTabIds: runtime.splitLayout.slots.flatMap((slot) => flattenLeaves(slot.root).map((leaf) => leaf.tabId)),
        }
      },

      createGroupWithTab: (tabId, options) => (
        runtimeRef.current.createGroupWithTab(tabId, options)
      ),

      addTabToGroup: async (tabId, groupId, tabIndex) => {
        const added = runtimeRef.current.addTabToGroup(tabId, groupId, tabIndex)
        await benchmarkSleep(80)
        return added
      },

      addTabToGroupRight: async (groupId) => {
        const tabId = await runtimeRef.current.addTabToGroupRight(groupId)
        await benchmarkSleep(80)
        return tabId
      },

      addTabToGroupRightFromUi: async (groupId) => {
        const tabId = await addTabToGroupRightFromUiRef.current(groupId)
        await benchmarkSleep(80)
        return tabId
      },

      moveTabToSidebarSlot: async (tabIds, targetOrderIndex, targetGroup) => {
        const result = await runtimeRef.current.moveTabToSidebarSlot(
          tabIds,
          targetOrderIndex,
          targetGroup,
        )
        await benchmarkSleep(80)
        return result
      },

      ungroupTab: async (tabId) => {
        runtimeRef.current.ungroupTab(tabId)
        await benchmarkSleep(80)
      },

      reorderTabGroup: async (groupId, newIndex) => {
        runtimeRef.current.reorderTabGroup(groupId, newIndex)
        await benchmarkSleep(80)
      },

      attachProjectToNewtab: async (request) => {
        await runtimeRef.current.switchTab(request.browserTabId)
        attachProjectToBrowserTabAndGroupRef.current(
          request.browserTabId,
          request.projectPath,
          request.projectLabel,
          {
            workspaceKind: request.workspaceKind,
            workspaceId: request.workspaceId,
            sourceProjectPath: request.sourceProjectPath,
          },
        )
        await benchmarkSleep(40)
        return benchmarkTabSnapshots(runtimeRef.current)
      },

      openWorkspaceTab: async (request) => {
        const result = await openWorkspaceTabRef.current({
          rootPath: request.projectPath,
          label: request.projectLabel,
          ...(request.workspaceKind ? { kind: request.workspaceKind } : {}),
          ...(request.workspaceId ? { workspaceId: request.workspaceId } : {}),
          ...(request.sourceProjectPath ? { sourceProjectPath: request.sourceProjectPath } : {}),
        }, {
          activate: request.activate,
          projectGroupPlacement: { groupIds: request.groupIds ?? [] },
        })
        await benchmarkSleep(80)
        return result
          ? {
              groupId: result.groupId,
              tabId: result.tabId,
              snapshot: benchmarkTabSnapshots(runtimeRef.current),
            }
          : null
      },

      detachProjectFromNewtab: async (browserTabId) => {
        detachProjectFromBrowserTabAndGroupRef.current(browserTabId)
        await benchmarkSleep(40)
        return benchmarkTabSnapshots(runtimeRef.current)
      },

      splitActiveWithTabs: async (tabIds) => {
        const anchorTabId = runtimeRef.current.activeTabId
        for (const tabId of tabIds) {
          await runtimeRef.current.splitTabWithTab(tabId, 'right')
          await benchmarkSleep(80)
        }
        return {
          leaves: benchmarkActiveSplitLeaves(
            runtimeRef.current,
            [
              ...(anchorTabId === null ? [] : [anchorTabId]),
              ...tabIds,
            ],
          ),
          snapshot: benchmarkTabSnapshots(runtimeRef.current),
        }
      },

      splitActiveWithNewTabs: async (count) => {
        const anchorTabId = runtimeRef.current.activeTabId
        const createdTabIds: number[] = []
        const requestedCount = Math.max(0, Math.floor(Number(count) || 0))
        for (let index = 0; index < requestedCount; index += 1) {
          const tabId = await runtimeRef.current.splitTabWithNewTab('right')
          if (tabId !== null) createdTabIds.push(tabId)
          await benchmarkSleep(80)
        }
        return {
          leaves: benchmarkActiveSplitLeaves(
            runtimeRef.current,
            [
              ...(anchorTabId === null ? [] : [anchorTabId]),
              ...createdTabIds,
            ],
          ),
          snapshot: benchmarkTabSnapshots(runtimeRef.current),
        }
      },

      focusSplitCell: async (cellId) => {
        await runtimeRef.current.focusSplitCell(cellId)
        await benchmarkSleep(40)
        return {
          leaves: benchmarkActiveSplitLeaves(runtimeRef.current),
          snapshot: benchmarkTabSnapshots(runtimeRef.current),
        }
      },

      closeTabs: async (tabIds) => {
        for (const tabId of tabIds) {
          await runtimeRef.current.closeTab(tabId)
        }
        return benchmarkTabSnapshots(runtimeRef.current)
      },

      closeActiveTabs: async (count) => {
        const requestedCount = Math.max(0, Math.floor(Number(count) || 0))
        for (let index = 0; index < requestedCount; index += 1) {
          await runtimeRef.current.closeActiveTab()
        }
        return benchmarkTabSnapshots(runtimeRef.current)
      },

      probeNewTabFocus: async (typingText = 'radius-focus-probe') => {
        const beforeTabCount = benchmarkTabSnapshots(runtimeRef.current).length
        const startedAtMs = window.performance.now()
        const shortcut = window.browserShell.runBrowserShortcut('tabs.new', { source: 'keyboard' })
        const immediateTyping = new Promise<{ attempted: boolean; value: string }>((resolve) => {
          window.requestAnimationFrame(() => {
            const input = document.querySelector<HTMLInputElement>('input[aria-label="Address bar"]')
            if (!input || document.activeElement !== input) {
              resolve({ attempted: false, value: input?.value ?? '' })
              return
            }
            const nextValue = `${input.value}${typingText}`
            const valueSetter = Object.getOwnPropertyDescriptor(
              HTMLInputElement.prototype,
              'value',
            )?.set
            valueSetter?.call(input, nextValue)
            input.dispatchEvent(new InputEvent('input', {
              bubbles: true,
              data: typingText,
              inputType: 'insertText',
            }))
            resolve({ attempted: true, value: nextValue })
          })
        })
        const [, immediate] = await Promise.all([shortcut, immediateTyping])
        const focusDeadlineMs = window.performance.now() + 2_000
        let input = document.querySelector<HTMLInputElement>('input[aria-label="Address bar"]')
        while (
          (!input || document.activeElement !== input) &&
          window.performance.now() < focusDeadlineMs
        ) {
          await benchmarkSleep(16)
          input = document.querySelector<HTMLInputElement>('input[aria-label="Address bar"]')
        }
        const snapshot = benchmarkTabSnapshots(runtimeRef.current)
        const typedValue = input?.value ?? immediate.value
        return {
          beforeTabCount,
          afterTabCount: snapshot.length,
          activeTabId: snapshot.find((tab) => tab.active)?.tabId ?? null,
          focusedAddressBar: Boolean(input && document.activeElement === input),
          immediateTypingAttempted: immediate.attempted,
          immediateTypingPreserved: immediate.attempted && typedValue.includes(typingText),
          typedValue,
          elapsedMs: window.performance.now() - startedAtMs,
        }
      },

      stressCloseActiveTabs: async (count) => {
        const requestedCount = Math.max(0, Math.floor(Number(count) || 0))
        const steps: BrowserShellBenchmarkCloseStressStep[] = []
        for (let index = 0; index < requestedCount; index += 1) {
          const before = benchmarkTabSnapshots(runtimeRef.current)
          const closedTabId = before.find((tab) => tab.active)?.tabId ?? null
          const expectedTabCount = before.length <= 1 ? 1 : before.length - 1
          const startedAtMs = window.performance.now()
          await window.browserShell.runBrowserShortcut('tabs.close', { source: 'keyboard' })
          const settleDeadlineMs = window.performance.now() + 5_000
          let after = benchmarkTabSnapshots(runtimeRef.current)
          let acknowledgedSuccessorTabId: number | null = null
          while (window.performance.now() < settleDeadlineMs) {
            const events = getBenchmarkDiagnostics().events.filter(
              (event) => event.atMs >= startedAtMs,
            )
            const successorEvent = [...events].reverse().find(
              (event) => event.name === 'closeActiveTab.nativeSuccessor',
            )
            const acknowledgedSuccessor = Number(successorEvent?.detail?.acknowledgedSuccessorTabId)
            acknowledgedSuccessorTabId = Number.isInteger(acknowledgedSuccessor) && acknowledgedSuccessor > 0
              ? acknowledgedSuccessor
              : null
            const activeTabId = after.find((tab) => tab.active)?.tabId ?? null
            const cardinalitySettled = after.length === expectedTabCount
            const closedTabSettled = closedTabId === null || !after.some((tab) => tab.tabId === closedTabId)
            const successorSettled = before.length <= 1
              ? activeTabId !== null && activeTabId !== closedTabId
              : acknowledgedSuccessorTabId !== null && activeTabId === acknowledgedSuccessorTabId
            if (cardinalitySettled && closedTabSettled && successorSettled) break
            await benchmarkSleep(16)
            after = benchmarkTabSnapshots(runtimeRef.current)
          }
          const events = getBenchmarkDiagnostics().events.filter(
            (event) => event.atMs >= startedAtMs,
          )
          if (acknowledgedSuccessorTabId === null) {
            const successorEvent = [...events].reverse().find(
              (event) => event.name === 'closeActiveTab.nativeSuccessor',
            )
            const acknowledgedSuccessor = Number(successorEvent?.detail?.acknowledgedSuccessorTabId)
            acknowledgedSuccessorTabId = Number.isInteger(acknowledgedSuccessor) && acknowledgedSuccessor > 0
              ? acknowledgedSuccessor
              : null
          }
          const activeTabId = after.find((tab) => tab.active)?.tabId ?? null
          const exactCardinality = after.length === expectedTabCount
          const closedTabAbsent = closedTabId === null || !after.some((tab) => tab.tabId === closedTabId)
          const successorMatches = before.length <= 1
            ? activeTabId !== null && activeTabId !== closedTabId
            : acknowledgedSuccessorTabId !== null && activeTabId === acknowledgedSuccessorTabId
          steps.push({
            index,
            elapsedMs: window.performance.now() - startedAtMs,
            beforeTabCount: before.length,
            afterTabCount: after.length,
            closedTabId,
            activeTabId,
            acknowledgedSuccessorTabId,
            exactCardinality,
            closedTabAbsent,
            successorMatches,
          })
        }
        return {
          requestedCount,
          completedCount: steps.length,
          correctnessFailures: steps.filter((step) => (
            !step.exactCardinality || !step.closedTabAbsent || !step.successorMatches
          )).length,
          steps,
          snapshot: benchmarkTabSnapshots(runtimeRef.current),
        }
      },

      lifecycleSnapshot: () => benchmarkLifecycleSnapshots(runtimeRef.current),

      collectPageDiagnostics: async (request) =>
        benchmarkCollectPageDiagnostics(runtimeRef.current, request),

      setBackgroundTabsFrozen: async (frozen) => {
        const runtime = runtimeRef.current
        const activeTabId = runtime.activeTabId
        let total = 0
        let changed = 0
        let succeeded = 0
        let failed = 0
        for (const tab of runtime.browser.tabs) {
          if (tab.tabId === activeTabId) continue
          const wc = runtime.getWebContentsById(tab.tabId)
          if (!wc || typeof wc.setFrozen !== 'function') continue
          total += 1
          if (wc.frozen === frozen) {
            succeeded += 1
            continue
          }
          try {
            if (wc.setFrozen(frozen)) {
              changed += 1
              succeeded += 1
            } else {
              failed += 1
            }
          } catch {
            failed += 1
          }
        }
        await benchmarkSleep(80)
        return {
          requestedFrozen: Boolean(frozen),
          activeTabId,
          total,
          changed,
          succeeded,
          failed,
          snapshot: benchmarkLifecycleSnapshots(runtimeRef.current),
        }
      },

      beginInteractionTrace: (label = 'manual', detail) =>
        beginBenchmarkInteractionTrace(label, detail),

      endInteractionTrace: (traceId, detail) => {
        endBenchmarkInteractionTrace(traceId, detail)
        return getBenchmarkDiagnostics()
      },

      setProfilerEnabled: (enabled) => {
        window.__browserShellBenchmarkProfilerEnabled = Boolean(enabled)
        recordBenchmarkEvent('benchmark.profiler.setEnabled', {
          enabled: Boolean(enabled),
        })
        return window.__browserShellBenchmarkProfilerEnabled === true
      },

      clearDiagnostics: () => {
        clearBenchmarkDiagnostics()
      },

      diagnostics: () => getBenchmarkDiagnostics(),
    }

    window.__browserShellBenchmark = bridge
    return () => {
      if (window.__browserShellBenchmark === bridge) {
        delete window.__browserShellBenchmark
      }
    }
  }, [runtime])
}

interface TabsContextProps {
  browser: BrowserState
  tabs: BrowserTab[]
  tabGroups: TabGroup[]
  tabGroupSections: TabGroup[]
  projectsById: Record<string, ProjectRecord>
  editingTabGroupId: string | null
  tabSlots: TabSlotView[]
  splitLayout: TabSlotsState
  activeTabId: number | null
  activeCellId: string | null
  activeTab: BrowserTab | null
  activeBrowserViewContext: BrowserShellBrowserViewContext | null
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
  setTabDisplayMetadata: (tabId: number, metadata: BrowserTabDisplayMetadata | null) => void
  addTab: (url?: string) => Promise<number | null>
  addTabToRight: (tabId: number) => Promise<number | null>
  duplicateTab: (tabId: number) => Promise<number | null>
  removeTab: (tabId: number) => Promise<boolean>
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
  /** Reorder the whole entry (split-slot block) containing `tabId` to an
   *  entry-aligned index (remove-then-insert basis). */
  reorderTabEntryBlock: (tabId: number, targetEntryIndex: number) => void
  reorderTabGroup: (groupId: string, newIndex: number, options?: ReorderTabGroupOptions) => void
  moveTabToSidebarSlot: (
    tabIds: readonly number[],
    newIndex: number,
    targetGroup: TabGroupMembershipTarget,
    options?: MoveTabToSidebarSlotOptions,
  ) => Promise<MoveTabToSidebarSlotResult | null>
  setActiveTab: (tabId: number, options?: BrowserTabSelectionOptions) => Promise<void>
  splitTabWithTab: (
    tabId: number,
    direction?: SplitDirection,
    options?: {
      createNewTabForSameSplitDrop?: boolean
      createNewTabOnSelfDrop?: boolean
      targetClientPoint?: { x: number; y: number } | null
    },
  ) => Promise<void>
  splitTabWithNewTab: (direction?: SplitDirection) => Promise<number | null>
  splitTabWithUrl: (url: string, direction?: SplitDirection) => Promise<number | null>
  separateTabFromSplit: (tabId: number) => Promise<void>
  moveSplitTab: (tabId: number, direction: 'left' | 'right') => Promise<void>
  openChatSplit: (options?: OpenChatSplitOptions) => Promise<number | null>
  openChatInCurrentTab: (options?: OpenChatInCurrentTabOptions) => Promise<number | null>
  openChatInNewTab: (options?: OpenChatInNewTabOptions) => Promise<number | null>
  openOrFocusChatTab: (options: OpenOrFocusChatTabOptions) => Promise<number | null>
  openChatPanelForActiveTab: (options?: OpenChatPanelForActiveTabOptions) => Promise<number | null>
  focusSplitCell: (cellId: string, options?: SplitCellFocusOptions) => Promise<void>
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
    pinnedGroupIndex?: number
    projectId?: string
    workspaceKind?: TabGroup['workspaceKind']
  }) => string | null
  addTabToGroup: (
    tabId: number,
    groupId: string,
    tabIndex?: number,
    options?: { pinned?: boolean },
  ) => void
  addTabToGroupRight: (groupId: string, url?: string) => Promise<number | null>
  openChatLink: (request: {
    sourceTabId: number
    target: ChatLinkNavigationTarget
  }) => Promise<number | null>
  attachProjectToBrowserTabAndGroup: (
    browserTabId: number,
    projectPath: string,
    projectLabel?: string,
    options?: {
      workspaceKind?: TabGroup['workspaceKind']
      workspaceId?: string
      sourceProjectPath?: string
    },
  ) => void
  detachProjectFromBrowserTabAndGroup: (browserTabId: number) => void
  createWorktreeFromProjectGroup: (group: TabGroup) => void
  createWorktreeFromProjectSection: (section: {
    groupIds: readonly string[]
    rootPath: string
    title?: string | null
  }) => void
  deleteWorktreeFromProjectGroup: (group: TabGroup) => void
  setTabTitleOverride: (tabId: number, title: string | null | undefined) => boolean
  renameTabGroup: (groupId: string, name: string) => void
  toggleTabGroupCollapsed: (groupId: string) => void
  setTabGroupPinned: (groupId: string, pinned: boolean) => void
  ungroupTab: (tabId: number) => void
  ungroupTabGroup: (groupId: string) => void
  setTabPinned: (
    tabId: number,
    pinned: boolean,
    options?: { index?: number | null; order?: readonly number[]; preserveOrder?: boolean },
  ) => void
  setTabMuted: (tabId: number, muted: boolean) => boolean
  deleteTabGroup: (
    groupId: string,
    options?: {
      deferredSnapshotDelayMs?: number
      presentImmediately?: boolean
      recordRecentlyClosed?: boolean
      snapshotMode?: 'full' | 'deferred'
      waitForBeforeUnload?: boolean
    },
  ) => void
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
  runFocusedTerminalShortcut: (action: 'new-tab' | 'close-tab') => boolean
  /** Bookmark icon state + open-popover handler for the address-bar icon cluster. */
  bookmark: UseBookmarkStateResult
  popoverPreviewTabId: number | null
  setPopoverPreviewTabId: (tabId: number | null) => void
  tabSwitcherHighlightedTabId: number | null
}

// This mixed provider/hook module invalidates its importer graph during Vite
// updates. The root error boundary retries after the update completes so a
// transient old-provider/new-consumer pairing cannot strand the dev preview.
const TabsContext = createContext<TabsContextProps | undefined>(undefined)

type TabsBarContextProps = Pick<
  TabsContextProps,
  | 'tabs'
  | 'tabGroups'
  | 'tabGroupSections'
  | 'projectsById'
  | 'editingTabGroupId'
  | 'tabSlots'
  | 'activeTabId'
  | 'activeCellId'
  | 'getWebContentsById'
  | 'addTab'
  | 'addTabToRight'
  | 'addTabToGroupRight'
  | 'attachProjectToBrowserTabAndGroup'
  | 'beginTabGroupTearOutPreview'
  | 'beginTabTearOutLift'
  | 'beginTabTearOutPreview'
  | 'cancelTabTearOutPreview'
  | 'commitTabTearOut'
  | 'discardTabTearOutPrime'
  | 'reorderTab'
  | 'reorderTabBlock'
  | 'reorderTabEntryBlock'
  | 'reorderTabGroup'
  | 'moveTabToSidebarSlot'
  | 'returnTabTearOutToDockedReplica'
  | 'setActiveTab'
  | 'setTabPinned'
  | 'splitTabWithTab'
  | 'splitTabWithNewTab'
  | 'moveSplitTab'
  | 'separateTabFromSplit'
  | 'focusSplitCell'
  | 'removeTab'
  | 'commitTabGroupTearOut'
  | 'closeOtherTabs'
  | 'closeTabsOutsideGroup'
  | 'closeTabsToRight'
  | 'closeTabsToRightOfGroup'
  | 'createGroupWithTab'
  | 'addTabToGroup'
  | 'duplicateTab'
  | 'createWorktreeFromProjectGroup'
  | 'createWorktreeFromProjectSection'
  | 'deleteWorktreeFromProjectGroup'
  | 'setTabTitleOverride'
  | 'renameTabGroup'
  | 'reload'
  | 'restoreLastRecentlyClosedEntry'
  | 'restoreRecentlyClosedEntry'
  | 'hasRecentlyClosedEntry'
  | 'toggleTabGroupCollapsed'
  | 'setTabGroupPinned'
  | 'setTabMuted'
  | 'ungroupTab'
  | 'ungroupTabGroup'
  | 'stopTabMediaCapture'
  | 'deleteTabGroup'
  | 'setEditingTabGroupId'
  | 'updateTabTearOutPreview'
  | 'primeTabTearOutPreview'
  | 'popoverPreviewTabId'
  | 'setPopoverPreviewTabId'
  | 'tabSwitcherHighlightedTabId'
>

const TabsBarContext = createContext<TabsBarContextProps | undefined>(undefined)
type TabsBarContextStateProps = Pick<
  TabsBarContextProps,
  | 'tabs'
  | 'tabGroups'
  | 'tabGroupSections'
  | 'projectsById'
  | 'editingTabGroupId'
  | 'tabSlots'
  | 'activeTabId'
  | 'activeCellId'
  | 'popoverPreviewTabId'
  | 'tabSwitcherHighlightedTabId'
>
type TabsBarContextActionProps = Omit<TabsBarContextProps, keyof TabsBarContextStateProps>

type TabsFrameActionContextProps = Pick<
  TabsContextProps,
  | 'getWebContentsById'
  | 'getContentViewElement'
  | 'subscribeContentViewChange'
  | 'bindContentView'
  | 'setActiveTab'
  | 'setPopoverPreviewTabId'
  | 'focusSplitCell'
  | 'closeSplitCell'
  | 'splitTabWithTab'
  | 'splitTabWithNewTab'
  | 'splitTabWithUrl'
  | 'moveSplitTab'
  | 'separateTabFromSplit'
  | 'setSplitSizes'
  | 'openChatPanelForActiveTab'
  | 'openChatSplit'
  | 'openChatLink'
  | 'loadAddress'
  | 'reload'
  | 'goBack'
  | 'goForward'
  | 'toggleDevTools'
  | 'copyCurrentUrl'
  | 'clearSiteCookies'
  | 'clearSiteCache'
  | 'getAdsBlocked'
  | 'setAdsBlocked'
  | 'getAutoPipEnabled'
  | 'setAutoPipEnabled'
  | 'openAdvancedSettings'
>

type TabsFrameContextProps = Pick<
  TabsContextProps,
  | 'browser'
  | 'tabs'
  | 'activeTabId'
  | 'activeCellId'
  | 'tabSlots'
> & Pick<
  TabsFrameActionContextProps,
  | 'getWebContentsById'
  | 'getContentViewElement'
  | 'subscribeContentViewChange'
  | 'bindContentView'
  | 'setActiveTab'
  | 'setPopoverPreviewTabId'
  | 'focusSplitCell'
  | 'closeSplitCell'
  | 'splitTabWithTab'
  | 'splitTabWithNewTab'
  | 'splitTabWithUrl'
  | 'moveSplitTab'
  | 'separateTabFromSplit'
  | 'setSplitSizes'
  | 'openChatPanelForActiveTab'
  | 'openChatSplit'
>

const TabsFrameActionContext = createContext<TabsFrameActionContextProps | undefined>(undefined)
const TabsFrameContext = createContext<TabsFrameContextProps | undefined>(undefined)
const ActiveBrowserViewContext = createContext<BrowserShellBrowserViewContext | null | undefined>(undefined)

function tabSlotNodesHaveSameTabsBarStructure(
  left: TabSlotNode,
  right: TabSlotNode,
): boolean {
  if (left.kind !== right.kind || left.id !== right.id) return false
  if (left.kind === 'leaf' || right.kind === 'leaf') {
    return left.kind === 'leaf' && right.kind === 'leaf' && left.tabId === right.tabId
  }
  return left.axis === right.axis &&
    left.children.length === right.children.length &&
    left.children.every((child, index) =>
      tabSlotNodesHaveSameTabsBarStructure(child, right.children[index])) &&
    (left.sizes?.length ?? 0) === (right.sizes?.length ?? 0) &&
    (left.sizes ?? []).every((size, index) => size === right.sizes?.[index])
}

function tabSlotViewsHaveSameTabsBarStructure(
  left: readonly TabSlotView[],
  right: readonly TabSlotView[],
): boolean {
  return left.length === right.length &&
    left.every((slot, index) => {
      const other = right[index]
      return slot.slotId === other.slotId &&
        tabSlotNodesHaveSameTabsBarStructure(slot.root, other.root) &&
        slot.split === other.split &&
        slot.leaves.length === other.leaves.length &&
        slot.leaves.every((leaf, leafIndex) => {
          const otherLeaf = other.leaves[leafIndex]
          return leaf.id === otherLeaf.id && leaf.tabId === otherLeaf.tabId
        })
    })
}

function useStableTabsBarTabSlots(tabSlots: TabSlotView[]): TabSlotView[] {
  const stableTabSlotsRef = React.useRef<TabSlotView[]>(tabSlots)
  if (!tabSlotViewsHaveSameTabsBarStructure(stableTabSlotsRef.current, tabSlots)) {
    stableTabSlotsRef.current = tabSlots
  }
  return stableTabSlotsRef.current
}

function tabsHaveSameTabsBarPresentation(
  left: readonly BrowserTab[],
  right: readonly BrowserTab[],
): boolean {
  return left.length === right.length && left.every((tab, index) => {
    const other = right[index]
    return tab.tabId === other.tabId &&
      tab.url === other.url &&
      tab.title === other.title &&
      tab.displayTitle === other.displayTitle &&
      tab.displayTitleSource === other.displayTitleSource &&
      tab.faviconStatus === other.faviconStatus &&
      tab.hoverPreviewText === other.hoverPreviewText &&
      tab.diffStats?.additions === other.diffStats?.additions &&
      tab.diffStats?.deletions === other.diffStats?.deletions &&
      tab.pinned === other.pinned &&
      tab.groupId === other.groupId &&
      tab.needsAttention === other.needsAttention &&
      tab.audible === other.audible &&
      tab.muted === other.muted &&
      tab.materialized === other.materialized &&
      tab.loading === other.loading &&
      tab.loadProgress === other.loadProgress &&
      tab.mediaCapture.capturingAudio === other.mediaCapture.capturingAudio &&
      tab.mediaCapture.capturingVideo === other.mediaCapture.capturingVideo &&
      tab.mediaCapture.capturingTab === other.mediaCapture.capturingTab &&
      tab.mediaCapture.capturingWindow === other.mediaCapture.capturingWindow &&
      tab.mediaCapture.capturingDisplay === other.mediaCapture.capturingDisplay &&
      tab.mediaCapture.beingMirrored === other.mediaCapture.beingMirrored &&
      tab.mediaCapture.beingCaptured === other.mediaCapture.beingCaptured &&
      tab.favicons.length === other.favicons.length &&
      tab.favicons.every((favicon, faviconIndex) => favicon === other.favicons[faviconIndex])
  })
}

function useStableTabsBarTabs(tabs: BrowserTab[]): BrowserTab[] {
  const stableTabsRef = React.useRef<BrowserTab[]>(tabs)
  if (!tabsHaveSameTabsBarPresentation(stableTabsRef.current, tabs)) {
    stableTabsRef.current = tabs
  }
  return stableTabsRef.current
}

function createBrowserViewContext(
  tabSlots: readonly TabSlotView[],
  activeTabId: number | null,
  focusedCellId: string | null,
): BrowserShellBrowserViewContext | null {
  const focusedSlot = focusedCellId
    ? tabSlots.find((slot) => slot.leaves.some((leaf) => leaf.id === focusedCellId))
    : null
  const activeSlot = focusedSlot ??
    tabSlots.find((slot) => slot.active) ??
    (activeTabId === null
      ? null
      : tabSlots.find((slot) => slot.leaves.some((leaf) => leaf.tabId === activeTabId))) ??
    null
  if (!activeSlot) return null
  const visibleBrowserTabIds: number[] = []
  for (const leaf of activeSlot.leaves) {
    if (!visibleBrowserTabIds.includes(leaf.tabId)) visibleBrowserTabIds.push(leaf.tabId)
  }
  if (visibleBrowserTabIds.length === 0) return null
  const activeTabIsVisible = activeTabId !== null && visibleBrowserTabIds.includes(activeTabId)
  const focusedLeaf = focusedCellId
    ? activeSlot.leaves.find((leaf) => leaf.id === focusedCellId)
    : undefined
  const focusedBrowserTabId = focusedLeaf?.tabId ?? (
    activeTabIsVisible ? activeTabId : visibleBrowserTabIds[0] ?? null
  )
  return {
    id: `tab-slot:${activeSlot.slotId}`,
    slotId: activeSlot.slotId,
    focusedBrowserTabId,
    visibleBrowserTabIds,
  }
}

function readPageZoomValue(
  target: PageZoomTarget | null,
  method: 'getZoomFactor' | 'getZoomLevel',
): number | string | null {
  const read = target?.[method]
  if (typeof read !== 'function') return null
  try {
    return read.call(target)
  } catch (error) {
    return `<threw: ${error instanceof Error ? error.message : String(error)}>`
  }
}

export function TabsContextProvider({
  children,
  closeWindowOnLastTab = false,
  initialUrl = DEFAULT_TAB_URL,
}: {
  children: React.ReactNode
  closeWindowOnLastTab?: boolean
  initialUrl?: string
}) {
  const currentProfile = useCurrentProfile()
  const settingsPreferences = useSettingsPreferencesSnapshot()
  const { statuses: agentAuthStatuses } = useAgentAuthStatuses()
  const newtabPresentationSeed = React.useMemo(
    () => currentProfile
      ? buildNewtabPresentationSeed(currentProfile, settingsPreferences, agentAuthStatuses)
      : null,
    [agentAuthStatuses, currentProfile, settingsPreferences],
  )
  const importedRestoreSnapshot = React.useMemo(
    () => importedTabsSnapshotToTabSessionSnapshot(currentProfile?.pendingImportedTabsSnapshot),
    [currentProfile?.pendingImportedTabsSnapshot],
  )
  const chatHost = useBrowserShellChatHost()
  const {
    attachProjectToBrowserTab,
    createConversationWithId,
    detachProjectFromBrowserTab,
    findConversationForTab,
    getSelectedConversationForTab,
    projectsById,
    removeBrowserTab,
    setConversationFaviconStatus,
    tabExtrasById,
    updateConversationLabel,
    updateBrowserTabExtras,
  } = chatHost
  const attachWorkspaceStateToBrowserTab = React.useCallback((
    browserTabId: number,
    workspace: WorkspaceTabDescriptor,
  ) => {
    const label = workspaceLabelForTabDescriptor(workspace)
    const workspaceId = workspaceIdForTabDescriptor(workspace)
    attachProjectToBrowserTab(browserTabId, workspace.rootPath, label, {
      workspaceKind: workspace.kind,
      workspaceId,
      sourceProjectPath: workspace.sourceProjectPath,
    })
    const worktreeStatus = worktreeStatusForTabDescriptor(workspace)
    updateBrowserTabExtras(browserTabId, { worktreeStatus })
    // Creating worktrees are already exposed by the durable worktree metadata.
    // Do not persist an explicit recent entry until creation succeeds, or a
    // cancelled/failed optimistic tab could survive as a ghost recent project.
    if (worktreeStatus !== 'creating') {
      recentProjectsStore.recordProjectOpen(workspace.rootPath, label, {
        kind: workspace.kind,
        workspaceId,
        sourceProjectPath: workspace.sourceProjectPath,
        ...(worktreeStatus ? { worktreeStatus } : {}),
      })
    }
  }, [attachProjectToBrowserTab, updateBrowserTabExtras])
  const handleAutomationProjectChatCreated = React.useCallback((
    browserTabId: number,
    workspace: WorkspaceTabDescriptor,
  ) => {
    removeBrowserTab(browserTabId)
    attachWorkspaceStateToBrowserTab(browserTabId, workspace)
  }, [attachWorkspaceStateToBrowserTab, removeBrowserTab])
  const handleImportedTabsConsumed = React.useCallback(() => {
    if (!currentProfile?.id) return
    void consumePendingImportedTabs(currentProfile.id)
  }, [currentProfile?.id])
  const seedChatConversation = React.useCallback((request: {
    browserTabId: number
    conversationId: string
    label?: string
  }) => {
    createConversationWithId({
      browserTabId: request.browserTabId,
      conversationId: request.conversationId,
      label: request.label,
      profileId: currentProfile?.id,
    })
    return true
  }, [createConversationWithId, currentProfile?.id])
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
    closeWindowOnLastTab,
    restoreSnapshot: importedRestoreSnapshot,
    onRestoreSnapshotConsumed: handleImportedTabsConsumed,
    getTabChatRestoreMetadata,
    onRestoredTabSnapshotEntries: handleRestoredTabSnapshotEntries,
    onAutomationProjectChatCreated: handleAutomationProjectChatCreated,
    newtabPresentationSeed,
  })
  const runtimeTabs = runtime.browser.tabs
  const switchRuntimeTab = runtime.switchTab
  React.useEffect(() => {
    return window.browserShell.onPagePopupCompleted((event) => {
      const sourceTabId = typeof event.sourceTabId === 'number' ? event.sourceTabId : null
      if (sourceTabId === null) return
      if (!runtimeTabs.some((tab) => tab.tabId === sourceTabId)) return
      void switchRuntimeTab(sourceTabId).catch((error) => {
        console.warn('[browser-shell] failed to focus completed page popup source tab', error)
      })
    })
  }, [runtimeTabs, switchRuntimeTab])
  React.useEffect(() => {
    return window.browserShell.onJavaScriptDialogFocusOwner((request) => {
      const ownerTabId = request.ownerTabId
      if (!runtimeTabs.some((tab) => tab.tabId === ownerTabId)) return
      const ownerLeaf = runtime.tabSlots
        .flatMap((slot) => slot.leaves)
        .find((leaf) => leaf.tabId === ownerTabId)
      if (!ownerLeaf) return
      void switchRuntimeTab(ownerTabId, {
        focusedCellId: ownerLeaf.id,
        focus: 'preserve',
      }).catch((error) => {
        console.warn('[browser-shell] failed to focus JavaScript dialog owner tab', error)
      })
    })
  }, [runtime.tabSlots, runtimeTabs, switchRuntimeTab])
  const [popoverPreviewTabId, setPopoverPreviewTabId] = useState<number | null>(null)
  const [tabSwitcherHighlightedTabId, setTabSwitcherHighlightedTabId] = useState<number | null>(null)


  const activeTab = useMemo(
    () =>
      runtime.activeBrowserTab ??
      runtime.browser.tabs.find((tab) => tab.tabId === runtime.activeTabId) ??
      runtime.browser.tabs.find((tab) => tab.active) ??
      null,
    [runtime.activeBrowserTab, runtime.activeTabId, runtime.browser.tabs],
  )
  const activeTabId = runtime.activeTabId ?? activeTab?.tabId ?? null
  const activeBrowserViewContext = useMemo(
    () => createBrowserViewContext(
      runtime.tabSlots,
      activeTabId,
      runtime.splitLayout.focusedCellId,
    ),
    [activeTabId, runtime.splitLayout.focusedCellId, runtime.tabSlots],
  )
  const activeTabUrl = activeTab?.url ?? null
  const activeTabGroup = useMemo(
    () =>
      activeTabId === null
        ? null
        : runtime.tabGroups.find((group) => group.tabIds.includes(activeTabId)) ?? null,
    [activeTabId, runtime.tabGroups],
  )
  const activeWebContentsRef = React.useRef<WebContentsHandle | null>(runtime.activeWebContents)
  activeWebContentsRef.current = runtime.activeWebContents
  React.useEffect(() => {
    const handleUnhandledShortcut = (event: Event) => {
      const detail = (event as CustomEvent<BrowserShortcutUnhandledEventDetail>).detail
      if (!detail?.id) return
      forwardUnhandledShortcutToInternalPage(activeWebContentsRef.current, detail)
    }

    window.addEventListener(BROWSER_SHORTCUT_UNHANDLED_EVENT, handleUnhandledShortcut)
    return () => {
      window.removeEventListener(BROWSER_SHORTCUT_UNHANDLED_EVENT, handleUnhandledShortcut)
    }
  }, [])
  const bookmark = useBookmarkState(
    runtime.activeWebContents as Parameters<typeof useBookmarkState>[0],
    activeTab?.url ?? runtime.browser.currentUrl,
    activeTab?.title ?? runtime.browser.title,
  )
  const runtimeGetWebContentsById = runtime.getWebContentsById
  useProjectGitDiffTabStatsBridge(runtime)
  useChatTabDisplayMetadata(runtime)

  const {
    openChatSplit,
    openChatInCurrentTab,
    startChatInCurrentTab,
    openChatInNewTab,
    openOrFocusChatTab,
    openChatPanelForActiveTab,
  } = useChatTabRouting(runtime, activeTab, activeBrowserViewContext)
  React.useEffect(() => {
    return window.browserShell.onOpenChatFromHistory((historyItem) => {
      void openOrFocusChatTab({
        chatId: historyItem.conversationId,
        historyItem,
      })
    })
  }, [openOrFocusChatTab])
  const activeTabExtras = activeTab ? tabExtrasById[activeTab.tabId] : null
  const runtimeUpdateWebContentsObservedState = runtime.updateWebContentsObservedState
  const runtimeIsTabClosing = runtime.isTabClosing
  const tabExtrasSyncSnapshotsRef = React.useRef(
    new Map<number, BrowserShellTabExtrasSyncSnapshot>(),
  )
  const tabMetadataResyncTimersRef = React.useRef(new Map<number, number>())

  React.useEffect(() => () => {
    for (const timerId of tabMetadataResyncTimersRef.current.values()) {
      window.clearTimeout(timerId)
    }
    tabMetadataResyncTimersRef.current.clear()
  }, [])

  React.useEffect(() => {
    const liveTabIds = new Set<number>()
    const persistentGroupIdByTabId = new Map<number, string>()
    for (const group of runtime.tabGroups) {
      if (group.pinned !== true) continue
      for (const tabId of group.tabIds) {
        persistentGroupIdByTabId.set(tabId, group.id)
      }
    }
    for (const tab of runtime.browser.tabs) {
      // Electron clears the persistent marker as soon as a close is accepted
      // so its profile service cannot recreate the parked recently-closed
      // holder. Do not derive a fresh project/group marker from Radius extras
      // while that close is pending.
      if (runtimeIsTabClosing(tab.tabId)) continue
      liveTabIds.add(tab.tabId)
      const handle = runtimeGetWebContentsById(tab.tabId) as (WebContentsHandle & {
        readonly metadata?: unknown
        setMetadata?: (metadata: unknown) => boolean
        setMetadataAsync?: (metadata: unknown) => Promise<boolean>
      }) | null
      if (!handle || handle.isDestroyed || typeof handle.setMetadata !== 'function') continue

      let currentMetadata = tab.metadata
      try {
        if (handle.metadata !== undefined) currentMetadata = handle.metadata
      } catch {
        // Keep the renderer projection as a fallback for a destroyed/racing handle.
      }
      const metadataExtras = browserShellTabExtrasFromMetadata(currentMetadata)
      const storedExtras = tabExtrasById[tab.tabId]
      const currentSnapshot = { metadataExtras, storedExtras }
      const resolution = resolveBrowserShellTabExtrasSync(
        tabExtrasSyncSnapshotsRef.current.get(tab.tabId),
        currentSnapshot,
        browserShellMetadataHasPersistentTabIdentity(currentMetadata),
      )
      tabExtrasSyncSnapshotsRef.current.set(tab.tabId, currentSnapshot)
      if (resolution.replaceStoredExtras) {
        browserShellTabExtrasStore.replacePersistedExtras(tab.tabId, metadataExtras ?? {})
      }

      const nextMetadata = browserShellMetadataWithTabExtras(
        currentMetadata,
        resolution.effectiveExtras,
        tab.pinned,
        persistentGroupIdByTabId.get(tab.tabId),
      )
      if (JSON.stringify(nextMetadata) !== JSON.stringify(currentMetadata ?? {})) {
        const metadataCommit = typeof handle.setMetadataAsync === 'function'
          ? handle.setMetadataAsync(nextMetadata)
          : Promise.resolve(handle.setMetadata(nextMetadata) !== false)
        void metadataCommit
          .then((metadataWasSet) => {
            if (!metadataWasSet) return
            const existingTimer = tabMetadataResyncTimersRef.current.get(tab.tabId)
            if (existingTimer !== undefined) window.clearTimeout(existingTimer)
            const timerId = window.setTimeout(() => {
              tabMetadataResyncTimersRef.current.delete(tab.tabId)
              const liveHandle = runtimeGetWebContentsById(tab.tabId) as (WebContentsHandle & {
                readonly metadata?: unknown
              }) | null
              if (!liveHandle || liveHandle.isDestroyed) return
              try {
                if (liveHandle.metadata !== undefined) {
                  runtimeUpdateWebContentsObservedState(tab.tabId, { metadata: liveHandle.metadata })
                }
              } catch {
                // The tab may have closed between the lookup and the native read.
              }
            }, 50)
            tabMetadataResyncTimersRef.current.set(tab.tabId, timerId)
          })
          .catch((error: unknown) => {
            console.warn('[browser-shell] failed to synchronize persistent tab metadata', error)
          })
      }
      if (JSON.stringify(nextMetadata) !== JSON.stringify(tab.metadata ?? {})) {
        runtimeUpdateWebContentsObservedState(tab.tabId, { metadata: nextMetadata })
      }
    }
    for (const tabId of tabExtrasSyncSnapshotsRef.current.keys()) {
      if (liveTabIds.has(tabId)) continue
      tabExtrasSyncSnapshotsRef.current.delete(tabId)
      const timerId = tabMetadataResyncTimersRef.current.get(tabId)
      if (timerId !== undefined) window.clearTimeout(timerId)
      tabMetadataResyncTimersRef.current.delete(tabId)
    }
  }, [
    runtime.browser.tabs,
    runtime.tabGroups,
    runtimeGetWebContentsById,
    runtimeIsTabClosing,
    runtimeUpdateWebContentsObservedState,
    tabExtrasById,
  ])

  const resolveChatTabTitleTarget = React.useCallback((tab: BrowserTab) => {
    if (!isChatPageUrl(tab.url)) return null
    const request = {
      browserTabId: tab.tabId,
      profileId: currentProfile?.id ?? null,
      label: getBrowserTabChromeTitle(tab, DEFAULT_CHAT_CHROME_TITLE),
    }
    const conversationId = parseChatPageUrl(tab.url)
    if (conversationId) {
      const found = findConversationForTab({
        ...request,
        conversationId,
      })
      if (found) return found
    }
    return getSelectedConversationForTab(request)
  }, [currentProfile?.id, findConversationForTab, getSelectedConversationForTab])
  const setTabTitleOverride = React.useCallback((tabId: number, title: string | null | undefined): boolean => {
    const tab = runtime.browser.tabs.find((candidate) => candidate.tabId === tabId)
    const normalizedTitle = normalizeTabTitleOverride(title)
    const chatTarget = tab ? resolveChatTabTitleTarget(tab) : null

    if (chatTarget) {
      if (normalizedTitle) {
        updateConversationLabel(chatTarget.scopeId, chatTarget.conversation.id, normalizedTitle)
      }
      return runtime.setTabTitleOverride(tabId, null)
    }

    return runtime.setTabTitleOverride(tabId, normalizedTitle)
  }, [
    resolveChatTabTitleTarget,
    runtime,
    updateConversationLabel,
  ])

  const resolveProjectGroupPlacement = React.useCallback((
    placement?: WorktreeWorkspaceOpenOptions['projectGroupPlacement'],
  ): ProjectGroupPlacementResolution => {
    const groupIds = placement?.groupIds ?? []
    if (groupIds.length === 0) {
      return {
        pinned: true,
        pinnedGroupIndex: runtime.tabGroups.filter((group) =>
          group.pinned === true && group.kind === 'project-chat'
        ).length,
      }
    }

    const groupIdSet = new Set(groupIds)
    const groupsById = new Map(runtime.tabGroups.map((group) => [group.id, group]))
    const orderedTargetGroups = groupIds
      .map((groupId) => groupsById.get(groupId))
      .filter((group): group is TabGroup => Boolean(group))
    const pinned = orderedTargetGroups.length === 0
      ? true
      : orderedTargetGroups[0]?.pinned === true
    const scopedGroups = runtime.tabGroups.filter((group) => (group.pinned === true) === pinned)
    let lastPeerIndex = -1
    for (let index = 0; index < scopedGroups.length; index += 1) {
      if (groupIdSet.has(scopedGroups[index]?.id ?? '')) {
        lastPeerIndex = index
      }
    }
    const targetGroupIndex = lastPeerIndex >= 0 ? lastPeerIndex + 1 : scopedGroups.length

    const readLastGroupHandle = (group: TabGroup): WebContentsHandle | null => {
      for (let index = group.tabIds.length - 1; index >= 0; index -= 1) {
        const handle = runtime.getWebContentsById(group.tabIds[index])
        if (handle) return handle
      }
      return null
    }
    const readFirstGroupHandle = (group: TabGroup): WebContentsHandle | null => {
      for (const tabId of group.tabIds) {
        const handle = runtime.getWebContentsById(tabId)
        if (handle) return handle
      }
      return null
    }

    for (let index = groupIds.length - 1; index >= 0; index -= 1) {
      const group = groupsById.get(groupIds[index])
      if (!group) continue
      const handle = readLastGroupHandle(group)
      if (handle) {
        return {
          createTabPlacement: { after: handle },
          pinned,
          ...(pinned ? { pinnedGroupIndex: targetGroupIndex } : {}),
        }
      }
    }

    for (const group of scopedGroups.slice(targetGroupIndex)) {
      const handle = readFirstGroupHandle(group)
      if (handle) {
        return {
          createTabPlacement: { before: handle },
          pinned,
          ...(pinned ? { pinnedGroupIndex: targetGroupIndex } : {}),
        }
      }
    }

    return {
      pinned,
      ...(pinned ? { pinnedGroupIndex: targetGroupIndex } : {}),
    }
  }, [runtime])

  const organizeTabIntoProjectGroup = React.useCallback((
    tabId: number,
    project: ProjectRecord,
    options: Pick<ProjectGroupPlacementResolution, 'pinned' | 'pinnedGroupIndex'> & {
      operationId?: string
    } = { pinned: true },
  ): string | null => {
    const existingGroup = runtime.tabGroups.find((group) =>
      group.kind === 'project-chat' &&
      group.projectId === project.id
    )
    if (existingGroup) {
      if (existingGroup.tabIds.includes(tabId)) {
        if (existingGroup.pinned !== options.pinned) {
          runtime.setTabGroupPinned(existingGroup.id, options.pinned)
        }
        return existingGroup.id
      }
      // Pinning is part of the native membership mutation so the metadata
      // written after groupTabs cannot restore a stale unpinned snapshot.
      runtime.addTabToGroup(
        tabId,
        existingGroup.id,
        existingGroup.tabIds.length,
        { pinned: options.pinned },
      )
      return existingGroup.id
    }
    const pinned = options.pinned
    return runtime.createGroupWithTab(tabId, {
      name: project.label,
      kind: 'project-chat',
      managed: false,
      pinned,
      ...(pinned && typeof options.pinnedGroupIndex === 'number'
        ? { pinnedGroupIndex: options.pinnedGroupIndex }
        : {}),
      projectId: project.id,
      workspaceKind: project.kind,
      ...(options.operationId ? { operationId: options.operationId } : {}),
    })
  }, [runtime])

  const attachWorkspaceToBrowserTab = React.useCallback((
    browserTabId: number,
    workspace: WorkspaceTabDescriptor,
  ): ProjectRecord => {
    const label = workspaceLabelForTabDescriptor(workspace)
    const workspaceId = workspaceIdForTabDescriptor(workspace)
    attachWorkspaceStateToBrowserTab(browserTabId, workspace)
    return createProjectRecord(
      workspace.rootPath,
      label,
      Date.now(),
      projectsById[projectIdForRootPath(workspace.rootPath)],
      {
        kind: workspace.kind,
        workspaceId,
        sourceProjectPath: workspace.sourceProjectPath,
      },
    )
  }, [attachWorkspaceStateToBrowserTab, projectsById])

  const attachWorkspaceToBrowserTabAndGroup = React.useCallback((
    browserTabId: number,
    workspace: WorkspaceTabDescriptor,
    options?: Pick<ProjectGroupPlacementResolution, 'pinned' | 'pinnedGroupIndex'> & {
      operationId?: string
    },
  ): Pick<OpenWorkspaceTabResult, 'groupId' | 'project'> => {
    const project = attachWorkspaceToBrowserTab(browserTabId, workspace)
    const groupId = organizeTabIntoProjectGroup(browserTabId, project, options)
    return { groupId, project }
  }, [attachWorkspaceToBrowserTab, organizeTabIntoProjectGroup])

  const attachProjectToBrowserTabAndGroup = React.useCallback((
    browserTabId: number,
    projectPath: string,
    projectLabel?: string,
    options?: Parameters<typeof attachProjectToBrowserTab>[3],
  ) => {
    attachWorkspaceToBrowserTabAndGroup(browserTabId, {
      rootPath: projectPath,
      label: projectLabel ?? '',
      kind: options?.workspaceKind,
      workspaceId: options?.workspaceId,
      sourceProjectPath: options?.sourceProjectPath,
    })
  }, [attachWorkspaceToBrowserTabAndGroup])

  const openWorkspaceTabWithProjectGroup = React.useCallback(async (
    workspace: WorkspaceTabDescriptor,
    options: OpenWorkspaceTabOptions = {},
  ): Promise<OpenWorkspaceTabResult | null> => {
    const traceId = createProjectGroupOrderTraceId(`open-${workspace.kind ?? 'project'}`)
    logProjectGroupOrderDebug(traceId, 'product-flow', 'open-workspace:start', {
      requestedPeerGroupIds: options.projectGroupPlacement?.groupIds ?? [],
      runtimeGroups: summarizeProjectGroupOrder(
        runtime.tabGroups,
        runtime.browser.tabs.map((tab) => tab.tabId),
      ),
      runtimeTabIds: runtime.browser.tabs.map((tab) => tab.tabId),
      workspaceKind: workspace.kind ?? null,
    })
    const placement = resolveProjectGroupPlacement(options.projectGroupPlacement)
    logProjectGroupOrderDebug(traceId, 'product-flow', 'open-workspace:placement-resolved', {
      createTabPlacement: summarizeProjectGroupPlacement(placement.createTabPlacement),
      pinned: placement.pinned,
      pinnedGroupIndex: placement.pinnedGroupIndex ?? null,
    })
    const workspaceProjectId = projectIdForRootPath(workspace.rootPath)
    const worktreeStatus = worktreeStatusForTabDescriptor(workspace)
    const existingGroup = runtime.tabGroups.find((group) =>
      group.kind === 'project-chat' && group.projectId === workspaceProjectId
    )
    if (!existingGroup) {
      const project = createProjectRecord(
        workspace.rootPath,
        workspaceLabelForTabDescriptor(workspace),
        Date.now(),
        projectsById[workspaceProjectId],
        {
          kind: workspace.kind,
          workspaceId: workspaceIdForTabDescriptor(workspace),
          sourceProjectPath: workspace.sourceProjectPath,
        },
      )
      const created = await runtime.createTabInNewGroup(
        buildAttachedWorkspaceNewtabUrl(workspace),
        options.activate !== false,
        {
          name: workspaceGroupLabelForStatus(project.label, worktreeStatus),
          kind: 'project-chat',
          managed: false,
          pinned: placement.pinned,
          pinnedGroupIndex: placement.pinnedGroupIndex,
          projectId: project.id,
          workspaceKind: project.kind,
          ...(traceId ? { operationId: traceId } : {}),
          tabExtras: {
            ...(currentProfile?.id ? { profileId: currentProfile.id } : {}),
            projectPath: project.rootPath,
            projectLabel: project.label,
            persistenceRootPath: project.rootPath,
            ...(project.kind ? { workspaceKind: project.kind } : {}),
            ...(project.workspaceId ? { workspaceId: project.workspaceId } : {}),
            ...(project.sourceProjectPath
              ? { sourceProjectPath: project.sourceProjectPath }
              : {}),
            ...(worktreeStatus ? { worktreeStatus } : {}),
          },
        },
      )
      if (!created) return null
      // Cleanup clears tab extras, so it must precede the final workspace attachment.
      removeBrowserTab(created.tabId)
      attachWorkspaceToBrowserTab(created.tabId, workspace)
      logProjectGroupOrderDebug(traceId, 'product-flow', 'open-workspace:complete', {
        activated: options.activate !== false,
        groupId: created.groupId,
        tabId: created.tabId,
      })
      return { groupId: created.groupId, project, tabId: created.tabId }
    }
    const existingProject = createProjectRecord(
      workspace.rootPath,
      workspaceLabelForTabDescriptor(workspace),
      Date.now(),
      projectsById[workspaceProjectId],
      {
        kind: workspace.kind,
        workspaceId: workspaceIdForTabDescriptor(workspace),
        sourceProjectPath: workspace.sourceProjectPath,
      },
    )
    const created = await runtime.createTabInExistingGroup(
      buildAttachedWorkspaceNewtabUrl(workspace),
      options.activate !== false,
      existingGroup.id,
      traceId ?? undefined,
      {
        ...(currentProfile?.id ? { profileId: currentProfile.id } : {}),
        projectPath: existingProject.rootPath,
        projectLabel: existingProject.label,
        persistenceRootPath: existingProject.rootPath,
        ...(existingProject.kind ? { workspaceKind: existingProject.kind } : {}),
        ...(existingProject.workspaceId ? { workspaceId: existingProject.workspaceId } : {}),
        ...(existingProject.sourceProjectPath
          ? { sourceProjectPath: existingProject.sourceProjectPath }
          : {}),
        ...(worktreeStatus ? { worktreeStatus } : {}),
      },
    )
    if (!created) return null
    const tabId = created.tabId
    logProjectGroupOrderDebug(traceId, 'product-flow', 'open-workspace:tab-created', {
      tabId,
    })
    // Cleanup clears tab extras, so it must precede the final workspace attachment.
    removeBrowserTab(tabId)
    const project = attachWorkspaceToBrowserTab(tabId, workspace)
    logProjectGroupOrderDebug(traceId, 'product-flow', 'open-workspace:group-attached', {
      groupId: created.groupId,
      tabId,
    })
    logProjectGroupOrderDebug(traceId, 'product-flow', 'open-workspace:complete', {
      activated: options.activate !== false,
      groupId: created.groupId,
      tabId,
    })
    return { groupId: created.groupId, project, tabId }
  }, [
    attachWorkspaceToBrowserTab,
    currentProfile?.id,
    projectsById,
    removeBrowserTab,
    resolveProjectGroupPlacement,
    runtime,
  ])

  const openCreatedWorktreeTab = React.useCallback(
    (workspace: WorkspaceTabDescriptor, options?: WorktreeWorkspaceOpenOptions) =>
      openWorkspaceTabWithProjectGroup(workspace, {
        ...options,
        activate: true,
      }),
    [openWorkspaceTabWithProjectGroup],
  )

  const closingWorktreeGroupIdsRef = React.useRef(new Set<string>())
  const closeAcceptedWorktreeGroup = React.useCallback((groupId: string) => {
    if (closingWorktreeGroupIdsRef.current.has(groupId)) return
    closingWorktreeGroupIdsRef.current.add(groupId)
    void runtime.deleteTabGroup(groupId, {
      deferredSnapshotDelayMs: 80,
      presentImmediately: true,
      recordRecentlyClosed: false,
      snapshotMode: 'deferred',
      waitForBeforeUnload: false,
    }).finally(() => {
      closingWorktreeGroupIdsRef.current.delete(groupId)
    })
  }, [runtime])

  const handleWorktreeDeleted = React.useCallback((groupId: string, _rootPath: string) => {
    // Main has accepted deletion and blocked new workspace activity. Close the
    // projection immediately while quiescence, hooks, and Git continue. The
    // main-process broadcast can arrive before the invoke response, so dedupe
    // both paths through the same in-flight group close.
    closeAcceptedWorktreeGroup(groupId)
  }, [closeAcceptedWorktreeGroup])

  React.useEffect(() => window.browserShell.worktrees.onDeletionAccepted((payload) => {
    const matchingGroupIds = runtime.tabGroups.flatMap((group) => {
      const project = group.projectId ? projectsById[group.projectId] : null
      return project && (
        project.workspaceId === payload.workspaceId ||
        project.rootPath === payload.rootPath
      ) ? [group.id] : []
    })
    for (const groupId of matchingGroupIds) {
      closeAcceptedWorktreeGroup(groupId)
    }
  }), [closeAcceptedWorktreeGroup, projectsById, runtime.tabGroups])

  const renameTabGroup = React.useCallback((groupId: string, name: string) => {
    const group = runtime.tabGroups.find((candidate) => candidate.id === groupId)
    const project = group?.projectId ? projectsById[group.projectId] : null
    const trimmedName = name.trim()

    runtime.renameTabGroup(groupId, name)
    if (!group || group.workspaceKind !== 'worktree' || project?.kind !== 'worktree') return
    if (!project.rootPath || !trimmedName) return

    void window.browserShell.worktrees.rename({
      workspaceId: project.workspaceId,
      rootPath: project.rootPath,
      label: trimmedName,
    }).then((response) => {
      if (!response.success) {
        console.warn('[worktrees] failed to rename worktree:', response.error)
        runtime.renameTabGroup(groupId, project.label || group.name)
        return
      }

      const workspace = response.workspace
      runtime.renameTabGroup(groupId, workspace.label)
      const tabIdsToUpdate = new Set(group.tabIds)
      for (const [tabIdText, extras] of Object.entries(tabExtrasById)) {
        if (extras.workspaceId === workspace.id || extras.projectPath === workspace.rootPath) {
          const tabId = Number(tabIdText)
          if (Number.isFinite(tabId)) tabIdsToUpdate.add(tabId)
        }
      }
      for (const tabId of tabIdsToUpdate) {
        updateBrowserTabExtras(tabId, {
          projectPath: workspace.rootPath,
          projectLabel: workspace.label,
          persistenceRootPath: workspace.rootPath,
          workspaceKind: workspace.kind,
          workspaceId: workspace.id,
          sourceProjectPath: workspace.sourceProjectPath,
        })
      }
    }).catch((error: unknown) => {
      console.warn('[worktrees] failed to rename worktree:', error)
      runtime.renameTabGroup(groupId, project.label || group.name)
    })
  }, [projectsById, runtime, tabExtrasById, updateBrowserTabExtras])

  const worktreeResultTabs = (result: OpenedWorktreeWorkspaceTab) => {
    const extras = browserShellTabExtrasStore.getSnapshot()
    const group = runtime.workspaceModel.getLatest().groups.find((candidate) =>
      candidate.id === result.groupId && candidate.tabIds.includes(result.tabId),
    )
    return {
      group,
      tabIds: (group?.tabIds ?? [result.tabId]).filter((tabId) =>
        tabId === result.tabId || extras[tabId]?.workspaceId === extras[result.tabId]?.workspaceId,
      ),
    }
  }

  const {
    createWorktreeFromProjectGroup,
    createWorktreeFromProjectSource,
    deleteWorktreeFromProjectGroup,
    worktreeDialogs,
  } = useWorktreeDialogs({
    openWorkspaceTab: openCreatedWorktreeTab,
    onWorktreePreparing: (result, workspace) => {
      if (!runtime.getWebContentsById(result.tabId)) return
      const { group, tabIds } = worktreeResultTabs(result)
      for (const tabId of tabIds) {
        updateBrowserTabExtras(tabId, {
          worktreeStatus: 'creating',
          worktreeError: undefined,
          worktreeRetrying: !workspace,
        })
        if (workspace) attachWorkspaceToBrowserTab(tabId, workspace)
      }
      if (!workspace) return
      if (group) {
        runtime.renameTabGroup(group.id, workspace.label, {
          projectId: projectIdForRootPath(workspace.rootPath),
          workspaceKind: workspace.kind,
        })
      }
    },
    onWorktreeCreationFailed: (result, workspace, failure) => {
      if (failure.errorType === 'cancelled') {
        if (result.groupId) closeAcceptedWorktreeGroup(result.groupId)
        else void runtime.closeTab(result.tabId)
        return
      }
      // Creation starts before the optimistic tab exists, so this callback can
      // retain a render whose `runtime.browser.tabs` snapshot predates that tab.
      // Query the manager-backed lookup instead or successful/failed settlement
      // can return early and leave the page stuck in `creating` forever.
      if (!runtime.getWebContentsById(result.tabId)) return
      const { group, tabIds } = worktreeResultTabs(result)
      for (const tabId of tabIds) {
        updateBrowserTabExtras(tabId, {
          worktreeStatus: 'failed',
          worktreeError: failure.error,
          worktreeRetrying: undefined,
        })
      }
      if (group) {
        runtime.renameTabGroup(
          group.id,
          workspaceGroupLabelForStatus(workspace.label, 'failed'),
        )
      }
    },
    onWorktreeReady: (result, workspace) => {
      if (!runtime.getWebContentsById(result.tabId)) return
      const { group, tabIds } = worktreeResultTabs(result)
      for (const tabId of tabIds) {
        attachWorkspaceStateToBrowserTab(tabId, workspace)
        updateBrowserTabExtras(tabId, { worktreeError: undefined, worktreeRetrying: undefined })
      }
      if (group) {
        runtime.renameTabGroup(group.id, workspaceLabelForTabDescriptor(workspace))
      }
    },
    onWorktreeDeleted: handleWorktreeDeleted,
    projectsById,
    tabExtrasById,
  })

  const pendingWorktreeFailureDialogs = React.useRef(new Set<number>())
  React.useEffect(() => subscribeToWorktreeFailureAction(({ browserTabId, workspaceId, action }) => {
    const extras = browserShellTabExtrasStore.getSnapshot()[browserTabId]
    if (!runtime.getWebContentsById(browserTabId) || extras?.workspaceId !== workspaceId) return
    if (extras.workspaceKind !== 'worktree' || extras.worktreeStatus !== 'failed') return
    if (extras.worktreeRetrying) return
    const group = runtime.workspaceModel.getLatest().groups.find((candidate) => candidate.tabIds.includes(browserTabId))
    if (group && (group.kind !== 'project-chat' || group.projectId !== projectIdForRootPath(extras.projectPath ?? ''))) return
    if (action === 'show-error') {
      if (pendingWorktreeFailureDialogs.current.has(browserTabId)) return
      pendingWorktreeFailureDialogs.current.add(browserTabId)
      void window.browserShell.worktrees.showFailureDialog({
        label: extras.projectLabel ?? 'Worktree',
        error: extras.worktreeError ?? 'Worktree creation failed without additional details.',
      }).finally(() => pendingWorktreeFailureDialogs.current.delete(browserTabId)).then((decision) => {
        if (decision === 'dismiss') return
        // Re-enter the current handler: the tab/workspace may have changed
        // while the native dialog was open. Never act on the captured group.
        dispatchWorktreeFailureAction({ browserTabId, workspaceId, action: decision })
      }).catch((error: unknown) => {
        console.warn('[worktrees] failed to show native failure dialog:', error)
      })
      return
    }
    if (action === 'close-group') {
      if (group) void runtime.deleteTabGroup(group.id)
      else void runtime.closeTab(browserTabId)
      return
    }
    if (!extras.sourceProjectPath || !extras.projectPath) return
    const sourceProject = projectsById[projectIdForRootPath(extras.sourceProjectPath)]
    createWorktreeFromProjectSource({
      rootPath: extras.sourceProjectPath,
      label: sourceProject?.label,
    }, {
      promptForName: false,
      retryWorkspace: {
        result: { tabId: browserTabId, groupId: group?.id ?? null },
        workspace: {
          id: workspaceId,
          kind: 'worktree',
          rootPath: extras.projectPath,
          label: extras.projectLabel ?? 'Worktree',
          sourceProjectPath: extras.sourceProjectPath,
          createdAt: 0,
          updatedAt: 0,
          lastUsedAt: 0,
        },
      },
    })
  }), [createWorktreeFromProjectSource, projectsById, runtime])

  const createWorktreeFromProjectSection = React.useCallback((section: {
    groupIds: readonly string[]
    rootPath: string
    title?: string | null
  }) => {
    const rootProject = projectsById[projectIdForRootPath(section.rootPath)]
    createWorktreeFromProjectSource({
      rootPath: section.rootPath,
      label: rootProject?.label ?? section.title,
    }, {
      promptForName: false,
      projectGroupPlacement: {
        groupIds: section.groupIds,
      },
    })
  }, [createWorktreeFromProjectSource, projectsById])

  const detachProjectFromBrowserTabAndGroup = React.useCallback((browserTabId: number) => {
    // Native/project group membership is already authoritative for this tab.
    // Do not gate ungrouping on the renderer extras projection: that cache can
    // lag the attachment store during rapid attach/add/remove sequences,
    // leaving a detached chat inside the native project group.
    const projectGroup = runtime.tabGroups.find((group) =>
      isProjectFolderTabGroup(group) && group.tabIds.includes(browserTabId)
    ) ?? null
    detachProjectFromBrowserTab(browserTabId)
    if (projectGroup) runtime.ungroupTab(browserTabId)
  }, [detachProjectFromBrowserTab, runtime])

  const addTab = React.useCallback(async (url?: string) => {
    return runtime.addTab(url)
  }, [runtime])

  const addTabToRight = React.useCallback(async (tabId: number) => {
    return runtime.addTabToRight(tabId)
  }, [runtime])

  const addTabToGroupRight = React.useCallback(async (groupId: string, url?: string) => {
    if (url) {
      const tabId = await runtime.addTabToGroupRight(groupId, url)
      if (tabId !== null) removeBrowserTab(tabId)
      return tabId
    }
    const group = runtime.tabGroups.find((candidate) => candidate.id === groupId)
    if (group?.projectId) {
      const project = projectsById[group.projectId]
      if (project) {
        const workspace = projectToWorkspaceTabDescriptor(project)
        // Grouped chat creation intentionally uses the production cold-create
        // path. Final project metadata is part of native creation, and this
        // callback attaches the matching Radius project record afterward.
        return runtime.addTabToGroupRight(groupId, undefined, {
          tabExtras: {
            projectPath: workspace.rootPath,
            projectLabel: workspace.label,
            persistenceRootPath: workspace.rootPath,
            workspaceKind: workspace.kind,
            workspaceId: workspace.workspaceId,
            sourceProjectPath: workspace.sourceProjectPath,
          },
          onTabCreated: (tabId) => {
            attachWorkspaceToBrowserTab(tabId, workspace)
          },
        })
      }
    }
    const tabId = await runtime.addTabToGroupRight(groupId)
    return tabId
  }, [attachWorkspaceToBrowserTab, projectsById, removeBrowserTab, runtime])

  const addTabInActiveGroup = React.useCallback(async () => {
    if (activeTabGroup) {
      return addTabToGroupRight(activeTabGroup.id)
    }
    return addTab()
  }, [activeTabGroup, addTab, addTabToGroupRight])

  // Ownership and per-source serialization are session-local because native
  // tab ids are not stable restoration identities.
  const chatLinkNavigationStateRef = React.useRef<ReturnType<typeof createChatLinkNavigationState> | null>(null)
  if (chatLinkNavigationStateRef.current === null) {
    chatLinkNavigationStateRef.current = createChatLinkNavigationState()
  }
  const openChatLink = React.useCallback(async ({
    sourceTabId,
    target,
  }: {
    sourceTabId: number
    target: ChatLinkNavigationTarget
  }): Promise<number | null> => {
    return openChatLinkInTabs({ sourceTabId, target }, {
      tabs: runtime.browser.tabs,
      tabGroups: runtime.tabGroups,
      splitSlots: runtime.splitLayout.slots,
      getWebContentsById: runtime.getWebContentsById,
      addTabToGroupRight,
      createTabAfter: (url, sourceHandle) => runtime.createTab(url, true, {
        placement: { after: sourceHandle },
      }),
      switchTab: (tabId, options) => runtime.switchTab(tabId, options),
      splitTabWithUrl: (url, direction, options) => runtime.splitTabWithUrl(url, direction, options),
      onCompanionNavigationError: (error) => {
        console.error('[browser-shell] failed to navigate chat companion tab', error)
      },
    }, chatLinkNavigationStateRef.current)
  }, [addTabToGroupRight, runtime])

  const hostBrowserTabs = useActiveTabHostSync(
    runtime.browser.tabs,
    activeTab,
    activeBrowserViewContext,
  )
  useChatInternalPageBridge({
    activeTab,
    activeWebContents: runtime.activeWebContents,
    tabs: runtime.browser.tabs,
    browserTabs: hostBrowserTabs,
    openChatSplit,
    openChatInCurrentTab,
    openChatLink,
    getWebContentsById: runtimeGetWebContentsById,
    focusContentViewGuestForTab: (tabId) => focusBoundContentViewGuestForTab(
      runtime.getContentViewElement(),
      activeTabId,
      tabId,
    ),
    setPopoverPreviewTabId,
    setDefaultChatEffort: runtime.setDefaultChatEffort,
    setDefaultChatPermissions: runtime.setDefaultChatPermissions,
  })
  useChatPageVisibilityStateBridge({
    tabs: runtime.browser.tabs,
    activeTabId,
    getWebContentsById: runtimeGetWebContentsById,
  })
  useNewtabStartChatSubscription(startChatInCurrentTab)
  useNewtabAttachProjectSubscription(
    attachProjectToBrowserTabAndGroup,
    detachProjectFromBrowserTabAndGroup,
    runtimeGetWebContentsById,
  )
  // Project-git keeps its own bidirectional bridge because the branch
  // checkout / commit-checkout flow round-trips a `requestId` that the
  // single-shot snapshot model can't preserve.
  useNewtabProjectGitBridge(
    runtime.activeWebContents,
    activeTabExtras?.projectPath,
  )
  useNewtabSnapshotBridge(
    runtime.activeWebContents,
    activeTabExtras,
    activeTabGroup?.id ?? null,
    agentAuthStatuses,
  )

  useTabSwitcher({
    tabs: runtime.browser.tabs,
    tabGroups: runtime.tabGroups,
    tabGroupSections: runtime.tabGroupSections,
    tabSlots: runtime.tabSlots,
    activeTabId,
    setActiveTab: runtime.switchTab,
    setHighlightedTabId: setTabSwitcherHighlightedTabId,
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
  useProjectGitDiffLiveTurnPublisher({
    tabs: runtime.browser.tabs,
    getWebContentsById: runtimeGetWebContentsById,
  })

  useAgentTabsBridge(runtime)
  useBrowserShellBenchmarkBridge(
    runtime,
    openWorkspaceTabWithProjectGroup,
    attachProjectToBrowserTabAndGroup,
    detachProjectFromBrowserTabAndGroup,
    addTabToGroupRight,
    seedChatConversation,
    setConversationFaviconStatus,
  )

  // Browser-action shortcuts are dispatched from the main process via
  // `globalShortcut` (see `main/lib/browser-shortcuts.ts`) rather than a
  // renderer keydown listener. The renderer listener was silently broken
  // whenever an embedded <contentview> tab had focus, because compositor-
  // native tabs don't surface keys to the host renderer.
  //
  const switchToAdjacentTab = React.useCallback((direction: -1 | 1) => {
    // The fork owns slot traversal and per-slot focus memory. Its synchronous
    // compact acknowledgement updates the committed active id before another
    // held-key event can arrive, so rapid Cmd+Shift+[/] bursts never wait for
    // React to render between steps.
    runtime.switchToAdjacentTabSlot(direction)
  }, [runtime])

  const switchToNumberedTab = React.useCallback((number: number) => {
    runtime.switchToTabSlot(number === 9 ? 'last' : number - 1)
  }, [runtime])

  useBrowserShortcut('tabs.new', () => {
    const startedAtMs = window.performance.now()
    recordBenchmarkEvent('shortcut.tabs.new.received', {
      activeTabId,
      tabCount: runtime.browser.tabs.length,
    })
    if (runFocusedLocalTerminalShortcut('new-tab')) {
      recordBenchmarkDuration('shortcut.tabs.new.total', startedAtMs, {
        handledBy: 'local-terminal',
      })
      return
    }
    if (runtime.runFocusedTerminalShortcut('new-tab')) {
      recordBenchmarkDuration('shortcut.tabs.new.total', startedAtMs, {
        handledBy: 'content-terminal',
      })
      return
    }
    recordBenchmarkEvent('shortcut.tabs.new.addTabDispatch', {
      activeTabId,
      tabCount: runtime.browser.tabs.length,
    })
    window.queueMicrotask(() => {
      recordBenchmarkDuration('shortcut.tabs.new.microtaskAfterDispatch', startedAtMs, {
        activeTabId,
        tabCount: runtime.browser.tabs.length,
      })
    })
    window.requestAnimationFrame(() => {
      recordBenchmarkDuration('shortcut.tabs.new.nextAnimationFrameAfterDispatch', startedAtMs, {
        activeTabId,
        tabCount: runtime.browser.tabs.length,
      })
    })
    void addTab().then((tabId) => {
      recordBenchmarkDuration('shortcut.tabs.new.total', startedAtMs, {
        handledBy: 'tabs-runtime',
        tabCountAfter: runtime.browser.tabs.length,
        tabId,
      })
    }).catch((error) => {
      recordBenchmarkDuration('shortcut.tabs.new.failed', startedAtMs, {
        error: error instanceof Error ? error.message : String(error),
      })
    })
  })
  useBrowserShortcut('tabs.new-in-active-group', () => {
    if (!activeTabGroup) return
    void addTabInActiveGroup()
  })
  useBrowserShortcut('worktrees.new', () => {
    if (!activeTabGroup) return
    const projectSection = buildSidebarGroupSectionMap({
      groups: runtime.tabGroups,
      projectsById,
    }).get(activeTabGroup.id)
    if (!projectSection) return
    createWorktreeFromProjectSection(projectSection)
  })
  useBrowserShortcut('tabs.close', () => {
    const startedAtMs = window.performance.now()
    recordBenchmarkEvent('shortcut.tabs.close.received', {
      activeTabId,
      tabCount: runtime.browser.tabs.length,
    })
    if (runFocusedLocalTerminalShortcut('close-tab')) {
      recordBenchmarkDuration('shortcut.tabs.close.total', startedAtMs, {
        handledBy: 'local-terminal',
      })
      return
    }
    if (runtime.runFocusedTerminalShortcut('close-tab')) {
      recordBenchmarkDuration('shortcut.tabs.close.total', startedAtMs, {
        handledBy: 'content-terminal',
      })
      return
    }
    if (!activeTab) {
      // Transient quiet-window/restore/tearout states can project a null
      // active tab; closing then would let closeActiveTab's fallbacks pick
      // an arbitrary tab with the pinned guard skipped.
      recordBenchmarkDuration('shortcut.tabs.close.total', startedAtMs, {
        handledBy: 'no-active-tab',
      })
      return
    }
    const pinnedCloseShortcutTarget = resolvePinnedTabCloseShortcutTarget(
      activeTab,
      runtime.browser.tabs,
      runtime.splitLayout,
    )
    if (pinnedCloseShortcutTarget !== undefined) {
      if (pinnedCloseShortcutTarget !== null) {
        void runtime.switchTab(pinnedCloseShortcutTarget)
      }
      recordBenchmarkDuration('shortcut.tabs.close.total', startedAtMs, {
        handledBy: 'pinned-close-target',
        pinnedCloseShortcutTarget,
      })
      return
    }
    void runtime.closeActiveTab().then(() => {
      recordBenchmarkDuration('shortcut.tabs.close.total', startedAtMs, {
        handledBy: 'tabs-runtime',
        tabCountAfter: runtime.browser.tabs.length,
      })
    })
  })
  useBrowserShortcut('tabs.reopen-closed', () => {
    void runtime.restoreLastRecentlyClosedEntry()
  })
  useBrowserShortcut('chat.attach-project', () => {
    if (!activeTab || !isNewtabUrl(activeTab.url)) return
    dispatchNewtabAttachProject({ browserTabId: activeTab.tabId })
  })
  // Cmd+E lands here (globalShortcut) no matter which surface holds key
  // focus. Reuse the same native-guest + DOM-composer operation that tab
  // activation uses instead of maintaining a second shortcut-only path.
  useBrowserShortcut('chat.focus-composer', () => {
    const target = runtime.getWebContentsById(runtime.getActiveTabId())
    if (!target) return
    if (!isNewtabUrl(target.url) && parseChatPageUrl(target.url) === null) return
    runtime.focusActiveTabSurface('chat-composer')
  })
  useBrowserShortcut('tabs.reload', () => {
    runtime.reload()
  })
  useBrowserShortcut('tabs.reload-bypass-cache', () => {
    runtime.reload({ bypassCache: true })
  })
  useBrowserShortcut('tabs.previous', () => {
    switchToAdjacentTab(-1)
  })
  useBrowserShortcut('tabs.next', () => {
    switchToAdjacentTab(1)
  })
  useBrowserShortcut('tabs.select-1', () => switchToNumberedTab(1))
  useBrowserShortcut('tabs.select-2', () => switchToNumberedTab(2))
  useBrowserShortcut('tabs.select-3', () => switchToNumberedTab(3))
  useBrowserShortcut('tabs.select-4', () => switchToNumberedTab(4))
  useBrowserShortcut('tabs.select-5', () => switchToNumberedTab(5))
  useBrowserShortcut('tabs.select-6', () => switchToNumberedTab(6))
  useBrowserShortcut('tabs.select-7', () => switchToNumberedTab(7))
  useBrowserShortcut('tabs.select-8', () => switchToNumberedTab(8))
  useBrowserShortcut('tabs.select-9', () => switchToNumberedTab(9))

  const pageZoomIndicatorSequenceRef = React.useRef(0)
  const runPageZoom = React.useCallback((command: PageZoomCommand) => {
    const activeWebContents = runtime.activeWebContents
    if (!activeWebContents) {
      logShortcutDebug('tabs.pageZoom', {
        command,
        targetKind: 'none',
        activeWebContentsId: null,
        url: null,
        applied: false,
        error: 'missing-active-web-contents',
      })
      return
    }

    const target = activeWebContents as PageZoomTarget & {
      id?: number
      url?: string
    }
    const beforeFactor = readPageZoomValue(target, 'getZoomFactor')
    const beforeLevel = readPageZoomValue(target, 'getZoomLevel')
    const applied = applyPageZoom(target, command)
    const afterFactor = readPageZoomValue(target, 'getZoomFactor')
    const afterLevel = readPageZoomValue(target, 'getZoomLevel')
    const afterFactorNumber = typeof afterFactor === 'number' ? afterFactor : null
    const afterLevelNumber = typeof afterLevel === 'number' ? afterLevel : null
    const zoomPercent = afterFactorNumber !== null
      ? zoomFactorToPercent(afterFactorNumber)
      : afterLevelNumber !== null
        ? zoomFactorToPercent(zoomLevelToFactor(afterLevelNumber))
        : null
    logShortcutDebug('tabs.pageZoom', {
      command,
      targetKind: 'webContents-handle',
      activeWebContentsId: activeWebContents.id,
      url: activeWebContents.url ?? null,
      hasGetZoomFactor: typeof target?.getZoomFactor === 'function',
      hasSetZoomFactor: typeof target?.setZoomFactor === 'function',
      hasGetZoomLevel: typeof target?.getZoomLevel === 'function',
      hasSetZoomLevel: typeof target?.setZoomLevel === 'function',
      beforeFactor,
      afterFactor,
      beforeLevel,
      afterLevel,
      applied,
    })
    if (applied && zoomPercent !== null) {
      pageZoomIndicatorSequenceRef.current += 1
      window.dispatchEvent(new CustomEvent(PAGE_ZOOM_INDICATOR_EVENT, {
        detail: {
          sequence: pageZoomIndicatorSequenceRef.current,
          tabId: activeWebContents.id,
          command,
          zoomPercent,
        },
      }))
    }
  }, [runtime])

  useBrowserShortcut('page.zoom-reset', () => {
    runPageZoom('reset')
  })
  useBrowserShortcut('page.zoom-in', () => {
    runPageZoom('in')
  })
  useBrowserShortcut('page.zoom-out', () => {
    runPageZoom('out')
  })
  useBrowserShortcut('tabs.split', () => {
    window.dispatchEvent(new CustomEvent(OPEN_ACTIVE_SPLIT_MENU_EVENT))
  })
  useBrowserShortcut('address-bar.focus', () => {
    window.dispatchEvent(new CustomEvent('browser-shell:focus-active-address-bar'))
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
  useBrowserShortcut('history.open', () => {
    void addTab(CHROME_HISTORY_URL)
  })

  const tabsContextValue = useMemo<TabsContextProps>(() => ({
    browser: runtime.browser,
    tabs: runtime.browser.tabs,
    tabGroups: runtime.tabGroups,
    tabGroupSections: runtime.tabGroupSections,
    projectsById,
    editingTabGroupId: runtime.editingTabGroupId,
    tabSlots: runtime.tabSlots,
    splitLayout: runtime.splitLayout,
    activeTabId,
    activeCellId: runtime.activeCellId,
    activeTab,
    activeBrowserViewContext,
    activeWebContents: runtime.activeWebContents,
    getWebContentsById: runtime.getWebContentsById,
    getContentViewElement: runtime.getContentViewElement,
    bindContentView: runtime.bindContentView,
    subscribeContentViewChange: runtime.subscribeContentViewChange,
    updateWebContentsObservedState: runtime.updateWebContentsObservedState,
    setTabDisplayMetadata: runtime.setTabDisplayMetadata,
    addTab,
    addTabToRight,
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
    reorderTabEntryBlock: runtime.reorderTabEntryBlock,
    reorderTabGroup: runtime.reorderTabGroup,
    moveTabToSidebarSlot: runtime.moveTabToSidebarSlot,
    setActiveTab: runtime.switchTab,
    splitTabWithTab: runtime.splitTabWithTab,
    splitTabWithNewTab: runtime.splitTabWithNewTab,
    splitTabWithUrl: runtime.splitTabWithUrl,
    openChatLink,
    moveSplitTab: runtime.moveSplitTab,
    separateTabFromSplit: runtime.separateTabFromSplit,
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
    addTabToGroupRight,
    attachProjectToBrowserTabAndGroup,
    detachProjectFromBrowserTabAndGroup,
    createWorktreeFromProjectGroup,
    createWorktreeFromProjectSection,
    deleteWorktreeFromProjectGroup,
    setTabTitleOverride,
    renameTabGroup,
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
    runFocusedTerminalShortcut: runtime.runFocusedTerminalShortcut,
    bookmark,
    popoverPreviewTabId,
    setPopoverPreviewTabId,
    tabSwitcherHighlightedTabId,
  }), [
    activeBrowserViewContext,
    activeTab,
    activeTabId,
    addTab,
    addTabToRight,
    bookmark,
    openChatInCurrentTab,
    openChatInNewTab,
    openChatLink,
    openChatPanelForActiveTab,
    openChatSplit,
    openOrFocusChatTab,
    popoverPreviewTabId,
    projectsById,
    tabSwitcherHighlightedTabId,
    runtime.activeCellId,
    runtime.activeWebContents,
    addTabToGroupRight,
    attachProjectToBrowserTabAndGroup,
    createWorktreeFromProjectGroup,
    createWorktreeFromProjectSection,
    deleteWorktreeFromProjectGroup,
    detachProjectFromBrowserTabAndGroup,
    setTabTitleOverride,
    runtime.addTabToGroup,
    runtime.beginTabGroupTearOutPreview,
    runtime.beginTabTearOutLift,
    runtime.beginTabTearOutPreview,
    runtime.bindContentView,
    runtime.browser,
    runtime.cancelTabTearOutPreview,
    runtime.clearSiteCache,
    runtime.clearSiteCookies,
    runtime.closeOtherTabs,
    runtime.closeSplitCell,
    runtime.closeTab,
    runtime.closeTabsOutsideGroup,
    runtime.closeTabsToRight,
    runtime.closeTabsToRightOfGroup,
    runtime.commitTabGroupTearOut,
    runtime.commitTabTearOut,
    runtime.copyCurrentUrl,
    runtime.createGroupWithTab,
    runtime.deleteTabGroup,
    runtime.discardTabTearOutPrime,
    runtime.duplicateTab,
    runtime.editingTabGroupId,
    runtime.focusSplitCell,
    runtime.getAdsBlocked,
    runtime.getAutoPipEnabled,
    runtime.getContentViewElement,
    runtime.getRecentlyClosedEntryType,
    runtime.getWebContentsById,
    runtime.goBack,
    runtime.goForward,
    runtime.hasRecentlyClosedEntry,
    runtime.loadAddress,
    runtime.moveTabToSidebarSlot,
    runtime.moveSplitTab,
    runtime.openAdvancedSettings,
    runtime.openPrintPreview,
    runtime.primeTabTearOutPreview,
    runtime.reload,
    renameTabGroup,
    runtime.reorderTab,
    runtime.reorderTabBlock,
    runtime.reorderTabEntryBlock,
    runtime.reorderTabGroup,
    runtime.restoreLastRecentlyClosedEntry,
    runtime.restoreRecentlyClosedEntry,
    runtime.returnTabTearOutToDockedReplica,
    runtime.runFocusedTerminalShortcut,
    runtime.setAdsBlocked,
    runtime.setAutoPipEnabled,
    runtime.setEditingTabGroupId,
    runtime.setSplitSizes,
    runtime.setTabDisplayMetadata,
    runtime.setTabGroupPinned,
    runtime.setTabMuted,
    runtime.setTabPinned,
    runtime.splitLayout,
    runtime.separateTabFromSplit,
    runtime.splitTabWithNewTab,
    runtime.splitTabWithTab,
    runtime.splitTabWithUrl,
    runtime.stopTabMediaCapture,
    runtime.subscribeContentViewChange,
    runtime.switchTab,
    runtime.tabGroups,
    runtime.tabGroupSections,
    runtime.tabSlots,
    runtime.toggleDevTools,
    runtime.toggleTabGroupCollapsed,
    runtime.ungroupTab,
    runtime.ungroupTabGroup,
    runtime.updateTabTearOutPreview,
    runtime.updateWebContentsObservedState,
  ])
  const tabsFrameActionRef = React.useRef<TabsFrameActionContextProps | null>(null)
  tabsFrameActionRef.current = {
    getWebContentsById: runtime.getWebContentsById,
    getContentViewElement: runtime.getContentViewElement,
    subscribeContentViewChange: runtime.subscribeContentViewChange,
    bindContentView: runtime.bindContentView,
    setActiveTab: runtime.switchTab,
    setPopoverPreviewTabId,
    focusSplitCell: runtime.focusSplitCell,
    closeSplitCell: runtime.closeSplitCell,
    splitTabWithTab: runtime.splitTabWithTab,
    splitTabWithNewTab: runtime.splitTabWithNewTab,
    splitTabWithUrl: runtime.splitTabWithUrl,
    openChatLink,
    moveSplitTab: runtime.moveSplitTab,
    separateTabFromSplit: runtime.separateTabFromSplit,
    setSplitSizes: runtime.setSplitSizes,
    openChatPanelForActiveTab,
    openChatSplit,
    loadAddress: runtime.loadAddress,
    reload: runtime.reload,
    goBack: runtime.goBack,
    goForward: runtime.goForward,
    toggleDevTools: runtime.toggleDevTools,
    copyCurrentUrl: runtime.copyCurrentUrl,
    clearSiteCookies: runtime.clearSiteCookies,
    clearSiteCache: runtime.clearSiteCache,
    getAdsBlocked: runtime.getAdsBlocked,
    setAdsBlocked: runtime.setAdsBlocked,
    getAutoPipEnabled: runtime.getAutoPipEnabled,
    setAutoPipEnabled: runtime.setAutoPipEnabled,
    openAdvancedSettings: runtime.openAdvancedSettings,
  }
  const tabsFrameActions = useMemo<TabsFrameActionContextProps>(() => {
    const currentActions = () => {
      const actions = tabsFrameActionRef.current
      if (!actions) {
        throw new Error('Tabs frame actions are not initialized')
      }
      return actions
    }

    return {
      getWebContentsById: (...args) => currentActions().getWebContentsById(...args),
      getContentViewElement: (...args) => currentActions().getContentViewElement(...args),
      subscribeContentViewChange: (...args) => currentActions().subscribeContentViewChange(...args),
      bindContentView: (...args) => currentActions().bindContentView(...args),
      setActiveTab: (...args) => currentActions().setActiveTab(...args),
      setPopoverPreviewTabId: (...args) => currentActions().setPopoverPreviewTabId(...args),
      focusSplitCell: (...args) => currentActions().focusSplitCell(...args),
      closeSplitCell: (...args) => currentActions().closeSplitCell(...args),
      splitTabWithTab: (...args) => currentActions().splitTabWithTab(...args),
      splitTabWithNewTab: (...args) => currentActions().splitTabWithNewTab(...args),
      splitTabWithUrl: (...args) => currentActions().splitTabWithUrl(...args),
      openChatLink: (...args) => currentActions().openChatLink(...args),
      moveSplitTab: (...args) => currentActions().moveSplitTab(...args),
      separateTabFromSplit: (...args) => currentActions().separateTabFromSplit(...args),
      setSplitSizes: (...args) => currentActions().setSplitSizes(...args),
      openChatPanelForActiveTab: (...args) => currentActions().openChatPanelForActiveTab(...args),
      openChatSplit: (...args) => currentActions().openChatSplit(...args),
      loadAddress: (...args) => currentActions().loadAddress(...args),
      reload: (...args) => currentActions().reload(...args),
      goBack: (...args) => currentActions().goBack(...args),
      goForward: (...args) => currentActions().goForward(...args),
      toggleDevTools: (...args) => currentActions().toggleDevTools(...args),
      copyCurrentUrl: (...args) => currentActions().copyCurrentUrl(...args),
      clearSiteCookies: (...args) => currentActions().clearSiteCookies(...args),
      clearSiteCache: (...args) => currentActions().clearSiteCache(...args),
      getAdsBlocked: (...args) => currentActions().getAdsBlocked(...args),
      setAdsBlocked: (...args) => currentActions().setAdsBlocked(...args),
      getAutoPipEnabled: (...args) => currentActions().getAutoPipEnabled(...args),
      setAutoPipEnabled: (...args) => currentActions().setAutoPipEnabled(...args),
      openAdvancedSettings: (...args) => currentActions().openAdvancedSettings(...args),
    }
  }, [])
  const stableTabSlots = useStableTabsBarTabSlots(runtime.tabSlots)
  const tabsBarTabs = useStableTabsBarTabs(runtime.browser.tabs)

  // The browser frame renders only the active slot (including its visible
  // split leaves). Background tab membership belongs to sidebar/session
  // projections and must not invalidate the active content tree.
  const activeFrameSlot = (
    activeTabId === null
      ? null
      : runtime.tabSlots.find((slot) =>
          slot.leaves.some((leaf) => leaf.tabId === activeTabId),
        )
  ) ?? runtime.tabSlots.find((slot) => slot.active) ?? runtime.tabSlots[0] ?? null
  const tabsFrameTabSlots = useStableTabsBarTabSlots(
    activeFrameSlot ? [activeFrameSlot] : [],
  )
  const tabsFrameTabIds = useMemo(
    () => new Set(tabsFrameTabSlots.flatMap((slot) => slot.leaves.map((leaf) => leaf.tabId))),
    [tabsFrameTabSlots],
  )
  const tabsFrameTabs = useStableTabsBarTabs(
    runtime.browser.tabs.filter((tab) => tabsFrameTabIds.has(tab.tabId)),
  )
  const tabsFrameBrowser = useMemo<BrowserState>(() => ({
    ready: runtime.browser.ready,
    loading: runtime.browser.loading,
    loadProgress: runtime.browser.loadProgress,
    canGoBack: runtime.browser.canGoBack,
    canGoForward: runtime.browser.canGoForward,
    devToolsOpened: runtime.browser.devToolsOpened,
    currentUrl: runtime.browser.currentUrl,
    title: runtime.browser.title,
    tabs: tabsFrameTabs,
  }), [
    runtime.browser.canGoBack,
    runtime.browser.canGoForward,
    runtime.browser.currentUrl,
    runtime.browser.devToolsOpened,
    runtime.browser.loading,
    runtime.browser.loadProgress,
    runtime.browser.ready,
    runtime.browser.title,
    tabsFrameTabs,
  ])

  const tabsFrameContextValue = useMemo<TabsFrameContextProps>(() => ({
    browser: tabsFrameBrowser,
    tabs: tabsFrameTabs,
    activeTabId,
    activeCellId: runtime.activeCellId,
    tabSlots: tabsFrameTabSlots,
    getWebContentsById: tabsFrameActions.getWebContentsById,
    getContentViewElement: tabsFrameActions.getContentViewElement,
    subscribeContentViewChange: tabsFrameActions.subscribeContentViewChange,
    bindContentView: tabsFrameActions.bindContentView,
    setActiveTab: tabsFrameActions.setActiveTab,
    setPopoverPreviewTabId: tabsFrameActions.setPopoverPreviewTabId,
    focusSplitCell: tabsFrameActions.focusSplitCell,
    closeSplitCell: tabsFrameActions.closeSplitCell,
    splitTabWithTab: tabsFrameActions.splitTabWithTab,
    splitTabWithNewTab: tabsFrameActions.splitTabWithNewTab,
    splitTabWithUrl: tabsFrameActions.splitTabWithUrl,
    moveSplitTab: tabsFrameActions.moveSplitTab,
    separateTabFromSplit: tabsFrameActions.separateTabFromSplit,
    setSplitSizes: tabsFrameActions.setSplitSizes,
    openChatPanelForActiveTab: tabsFrameActions.openChatPanelForActiveTab,
    openChatSplit: tabsFrameActions.openChatSplit,
  }), [
    activeTabId,
    runtime.activeCellId,
    tabsFrameBrowser,
    tabsFrameTabs,
    tabsFrameTabSlots,
    tabsFrameActions,
  ])

  const tabsBarActionRef = React.useRef<TabsBarContextActionProps | null>(null)
  tabsBarActionRef.current = {
    getWebContentsById: runtime.getWebContentsById,
    addTab,
    addTabToRight,
    addTabToGroupRight,
    attachProjectToBrowserTabAndGroup,
    beginTabGroupTearOutPreview: runtime.beginTabGroupTearOutPreview,
    beginTabTearOutLift: runtime.beginTabTearOutLift,
    beginTabTearOutPreview: runtime.beginTabTearOutPreview,
    cancelTabTearOutPreview: runtime.cancelTabTearOutPreview,
    commitTabTearOut: runtime.commitTabTearOut,
    discardTabTearOutPrime: runtime.discardTabTearOutPrime,
    reorderTab: runtime.reorderTab,
    reorderTabBlock: runtime.reorderTabBlock,
    reorderTabEntryBlock: runtime.reorderTabEntryBlock,
    reorderTabGroup: runtime.reorderTabGroup,
    moveTabToSidebarSlot: runtime.moveTabToSidebarSlot,
    returnTabTearOutToDockedReplica: runtime.returnTabTearOutToDockedReplica,
    setActiveTab: runtime.switchTab,
    setTabPinned: runtime.setTabPinned,
    splitTabWithTab: runtime.splitTabWithTab,
    splitTabWithNewTab: runtime.splitTabWithNewTab,
    splitTabWithUrl: runtime.splitTabWithUrl,
    moveSplitTab: runtime.moveSplitTab,
    separateTabFromSplit: runtime.separateTabFromSplit,
    focusSplitCell: runtime.focusSplitCell,
    removeTab: runtime.closeTab,
    commitTabGroupTearOut: runtime.commitTabGroupTearOut,
    closeOtherTabs: runtime.closeOtherTabs,
    closeTabsOutsideGroup: runtime.closeTabsOutsideGroup,
    closeTabsToRight: runtime.closeTabsToRight,
    closeTabsToRightOfGroup: runtime.closeTabsToRightOfGroup,
    createGroupWithTab: runtime.createGroupWithTab,
    addTabToGroup: runtime.addTabToGroup,
    createWorktreeFromProjectGroup,
    createWorktreeFromProjectSection,
    deleteWorktreeFromProjectGroup,
    setTabTitleOverride,
    duplicateTab: runtime.duplicateTab,
    renameTabGroup,
    reload: runtime.reload,
    restoreLastRecentlyClosedEntry: runtime.restoreLastRecentlyClosedEntry,
    restoreRecentlyClosedEntry: runtime.restoreRecentlyClosedEntry,
    hasRecentlyClosedEntry: runtime.hasRecentlyClosedEntry,
    toggleTabGroupCollapsed: runtime.toggleTabGroupCollapsed,
    setTabGroupPinned: runtime.setTabGroupPinned,
    setTabMuted: runtime.setTabMuted,
    ungroupTab: runtime.ungroupTab,
    ungroupTabGroup: runtime.ungroupTabGroup,
    stopTabMediaCapture: runtime.stopTabMediaCapture,
    deleteTabGroup: runtime.deleteTabGroup,
    setEditingTabGroupId: runtime.setEditingTabGroupId,
    updateTabTearOutPreview: runtime.updateTabTearOutPreview,
    primeTabTearOutPreview: runtime.primeTabTearOutPreview,
    setPopoverPreviewTabId,
  }
  const tabsBarActions = useMemo<TabsBarContextActionProps>(() => {
    const currentActions = () => {
      const actions = tabsBarActionRef.current
      if (!actions) {
        throw new Error('TabsBar actions are not initialized')
      }
      return actions
    }

    return {
      getWebContentsById: (...args) => currentActions().getWebContentsById(...args),
      addTab: (...args) => currentActions().addTab(...args),
      addTabToRight: (...args) => currentActions().addTabToRight(...args),
      addTabToGroupRight: (...args) => currentActions().addTabToGroupRight(...args),
      attachProjectToBrowserTabAndGroup: (...args) =>
        currentActions().attachProjectToBrowserTabAndGroup(...args),
      beginTabGroupTearOutPreview: (...args) => currentActions().beginTabGroupTearOutPreview(...args),
      beginTabTearOutLift: (...args) => currentActions().beginTabTearOutLift(...args),
      beginTabTearOutPreview: (...args) => currentActions().beginTabTearOutPreview(...args),
      cancelTabTearOutPreview: (...args) => currentActions().cancelTabTearOutPreview(...args),
      commitTabTearOut: (...args) => currentActions().commitTabTearOut(...args),
      discardTabTearOutPrime: (...args) => currentActions().discardTabTearOutPrime(...args),
      reorderTab: (...args) => currentActions().reorderTab(...args),
      reorderTabBlock: (...args) => currentActions().reorderTabBlock(...args),
      reorderTabEntryBlock: (...args) => currentActions().reorderTabEntryBlock(...args),
      reorderTabGroup: (...args) => currentActions().reorderTabGroup(...args),
      moveTabToSidebarSlot: (...args) => currentActions().moveTabToSidebarSlot(...args),
      returnTabTearOutToDockedReplica: (...args) => currentActions().returnTabTearOutToDockedReplica(...args),
      setActiveTab: (...args) => currentActions().setActiveTab(...args),
      setTabPinned: (...args) => currentActions().setTabPinned(...args),
      splitTabWithTab: (...args) => currentActions().splitTabWithTab(...args),
      splitTabWithNewTab: (...args) => currentActions().splitTabWithNewTab(...args),
      moveSplitTab: (...args) => currentActions().moveSplitTab(...args),
      separateTabFromSplit: (...args) => currentActions().separateTabFromSplit(...args),
      focusSplitCell: (...args) => currentActions().focusSplitCell(...args),
      removeTab: (...args) => currentActions().removeTab(...args),
      commitTabGroupTearOut: (...args) => currentActions().commitTabGroupTearOut(...args),
      closeOtherTabs: (...args) => currentActions().closeOtherTabs(...args),
      closeTabsOutsideGroup: (...args) => currentActions().closeTabsOutsideGroup(...args),
      closeTabsToRight: (...args) => currentActions().closeTabsToRight(...args),
      closeTabsToRightOfGroup: (...args) => currentActions().closeTabsToRightOfGroup(...args),
      createGroupWithTab: (...args) => currentActions().createGroupWithTab(...args),
      addTabToGroup: (...args) => currentActions().addTabToGroup(...args),
      duplicateTab: (...args) => currentActions().duplicateTab(...args),
      createWorktreeFromProjectGroup: (...args) => currentActions().createWorktreeFromProjectGroup(...args),
      createWorktreeFromProjectSection: (...args) => currentActions().createWorktreeFromProjectSection(...args),
      deleteWorktreeFromProjectGroup: (...args) => currentActions().deleteWorktreeFromProjectGroup(...args),
      setTabTitleOverride: (...args) => currentActions().setTabTitleOverride(...args),
      renameTabGroup: (...args) => currentActions().renameTabGroup(...args),
      reload: (...args) => currentActions().reload(...args),
      restoreLastRecentlyClosedEntry: (...args) => currentActions().restoreLastRecentlyClosedEntry(...args),
      restoreRecentlyClosedEntry: (...args) => currentActions().restoreRecentlyClosedEntry(...args),
      hasRecentlyClosedEntry: (...args) => currentActions().hasRecentlyClosedEntry(...args),
      toggleTabGroupCollapsed: (...args) => currentActions().toggleTabGroupCollapsed(...args),
      setTabGroupPinned: (...args) => currentActions().setTabGroupPinned(...args),
      setTabMuted: (...args) => currentActions().setTabMuted(...args),
      ungroupTab: (...args) => currentActions().ungroupTab(...args),
      ungroupTabGroup: (...args) => currentActions().ungroupTabGroup(...args),
      stopTabMediaCapture: (...args) => currentActions().stopTabMediaCapture(...args),
      deleteTabGroup: (...args) => currentActions().deleteTabGroup(...args),
      setEditingTabGroupId: (...args) => currentActions().setEditingTabGroupId(...args),
      updateTabTearOutPreview: (...args) => currentActions().updateTabTearOutPreview(...args),
      primeTabTearOutPreview: (...args) => currentActions().primeTabTearOutPreview(...args),
      setPopoverPreviewTabId: (...args) => currentActions().setPopoverPreviewTabId(...args),
    }
  }, [])

  // The workspace model publishes one coherent generation. Sidebar chrome
  // consumes it directly; delaying structure or selection here would create a
  // second presentation authority and can strand rows behind a quiet window.
  const tabsBarState = useMemo<TabsBarContextStateProps>(() => ({
    tabs: tabsBarTabs,
    tabGroups: runtime.tabGroups,
    tabGroupSections: runtime.tabGroupSections,
    projectsById,
    editingTabGroupId: runtime.editingTabGroupId,
    tabSlots: stableTabSlots,
    activeTabId,
    activeCellId: runtime.activeCellId,
    popoverPreviewTabId,
    tabSwitcherHighlightedTabId,
  }), [
    activeTabId,
    popoverPreviewTabId,
    projectsById,
    runtime.activeCellId,
    runtime.editingTabGroupId,
    runtime.tabGroupSections,
    runtime.tabGroups,
    tabSwitcherHighlightedTabId,
    tabsBarTabs,
    stableTabSlots,
  ])
  const tabsBarContextValue = useMemo<TabsBarContextProps>(() => ({
    ...tabsBarState,
    ...tabsBarActions,
  }), [tabsBarActions, tabsBarState])

  return (
    <TabsContext.Provider value={tabsContextValue}>
      <TabsFrameActionContext.Provider value={tabsFrameActions}>
        <ActiveBrowserViewContext.Provider value={activeBrowserViewContext}>
          <TabsFrameContext.Provider value={tabsFrameContextValue}>
            <TabsBarContext.Provider value={tabsBarContextValue}>
              {children}
              {worktreeDialogs}
            </TabsBarContext.Provider>
          </TabsFrameContext.Provider>
        </ActiveBrowserViewContext.Provider>
      </TabsFrameActionContext.Provider>
    </TabsContext.Provider>
  )
}

export function useTabs() {
  const ctx = useContext(TabsContext)
  if (!ctx) throw new Error('useTabs must be used within TabsContextProvider')
  return ctx
}

export function useTabsBar() {
  const ctx = useContext(TabsBarContext)
  if (!ctx) throw new Error('useTabsBar must be used within TabsContextProvider')
  return ctx
}

export function useTabsFrame() {
  const ctx = useContext(TabsFrameContext)
  if (!ctx) throw new Error('useTabsFrame must be used within TabsContextProvider')
  return ctx
}

export function useTabsFrameActions() {
  const ctx = useContext(TabsFrameActionContext)
  if (!ctx) throw new Error('useTabsFrameActions must be used within TabsContextProvider')
  return ctx
}

export function useActiveBrowserViewContext() {
  const ctx = useContext(ActiveBrowserViewContext)
  if (ctx === undefined) {
    throw new Error('useActiveBrowserViewContext must be used within TabsContextProvider')
  }
  return ctx
}

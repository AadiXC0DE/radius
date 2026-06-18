import * as React from 'react'

import BrowserTopBar from '@renderer/features/shell/components/browser-top-bar'
import { useChatHostState } from '@renderer/features/chat/host/browser-shell-chat-host'
import { conversationHasMessageActivity } from '@renderer/features/chat/host/browser-shell-chat-host-selectors'
import { useBrowserCell } from '@renderer/features/shell/contexts/browser-cell-context'
import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  deriveChatAddressBarDisplayMetadata,
  type ChatAddressBarDisplayMetadata,
} from '@renderer/features/tabs/lib/chat-tab-display-title'
import { derivePageAddressBarDisplayMetadata } from '@renderer/features/tabs/lib/page-address-bar-display-title'
import { useBookmarksBarItems } from '@renderer/features/bookmarks/hooks/use-bookmarks-bar-items'
import { buildSolCoreProjectGitDiffPageUrl, isNewtabUrl } from '@shared/internal-pages/urls'
import { isChatPageUrl, parseChatPageUrl } from '@shared/chat/chat-url'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import { recordBenchmarkEvent } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import {
  getCachedPageTopBarTintColor,
  rememberPageTopBarTintColor,
} from '@renderer/features/shell/lib/page-topbar-tint-cache'
import { useOptionalProjectGitDiffDock } from '@renderer/features/project-git/diff/components/project-git-diff-dock'
import {
  PAGE_ZOOM_INDICATOR_EVENT,
  type PageZoomIndicatorEventDetail,
  type PageZoomIndicatorState,
} from '@shared/page-zoom'

const PROJECT_GIT_TRACE_ENABLED = import.meta.env.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1'
const MemoizedBrowserTopBar = React.memo(BrowserTopBar)

type InternalPageMessageWebContents = WebContentsHandle & {
  internalPages?: {
    postMessage?: (channel: string, payload?: unknown) => void
    send?: (channel: string, payload?: unknown) => void
  }
  sendToInternalPage?: (channel: string, payload?: unknown) => void
}

function traceProjectGit(event: string, details: Record<string, unknown> = {}) {
  if (!PROJECT_GIT_TRACE_ENABLED) return
  console.info('[project-git:top-bar]', event, details)
}

function tabChromeMenuSignature(tab: BrowserTab): string {
  return [
    tab.tabId,
    tab.browserTabId ?? '',
    tab.title ?? '',
    tab.url ?? '',
    tab.favicons[0] ?? '',
  ].join('\u0000')
}

function useStableTopBarTabs(tabs: BrowserTab[]): BrowserTab[] {
  const signature = React.useMemo(
    () => tabs.map(tabChromeMenuSignature).join('\u0001'),
    [tabs],
  )
  const stableRef = React.useRef<{
    signature: string
    tabs: BrowserTab[]
  }>({ signature, tabs })
  if (stableRef.current.signature !== signature) {
    stableRef.current = { signature, tabs }
  }
  return stableRef.current.tabs
}

function postTerminalToggleToWebContents(webContents: WebContentsHandle | null | undefined): boolean {
  const wc = webContents as InternalPageMessageWebContents | null | undefined
  const canSend =
    typeof wc?.sendToInternalPage === 'function' ||
    typeof wc?.internalPages?.postMessage === 'function' ||
    typeof wc?.internalPages?.send === 'function'
  if (!canSend) return false
  wc?.internalPages?.postMessage?.('newtab:toggle-terminal', {})
  wc?.internalPages?.send?.('newtab:toggle-terminal', {})
  wc?.sendToInternalPage?.('newtab:toggle-terminal', {})
  return true
}

function NewtabTerminalShortcut({
  onToggleTerminal,
}: {
  onToggleTerminal: () => void
}) {
  useBrowserShortcut('terminal.toggle', () => {
    onToggleTerminal()
  })
  return null
}

type BrowserCellTopBarRenderCauseInputs = Record<string, unknown>

function useBrowserCellTopBarRenderCauseDiagnostics(
  inputs: BrowserCellTopBarRenderCauseInputs,
): void {
  const previousInputsRef = React.useRef<BrowserCellTopBarRenderCauseInputs | null>(null)
  if (window.browserShell?.isTestBridgeEnabled !== true) {
    previousInputsRef.current = inputs
    return
  }
  const previousInputs = previousInputsRef.current

  if (previousInputs === null) {
    recordBenchmarkEvent('browserCellTopBar.render.cause.initial')
  } else {
    let changed = false
    for (const [key, value] of Object.entries(inputs)) {
      if (previousInputs[key] === value) continue
      changed = true
      recordBenchmarkEvent(`browserCellTopBar.render.cause.${key}`)
    }
    if (!changed) {
      recordBenchmarkEvent('browserCellTopBar.render.cause.noTrackedInput')
    }
  }

  previousInputsRef.current = inputs
}

/**
 * Adapter from `BrowserCellContext` + `BrowserShellFrameContext` to
 * the existing `BrowserTopBar` prop surface. Keeps the legacy top-bar
 * shape stable while the rest of the frame moves to context.
 */
export function BrowserCellTopBar() {
  const cell = useBrowserCell()
  return isChatPageUrl(cell.cellUrl)
    ? <BrowserCellTopBarWithChat />
    : <BrowserCellTopBarBody chatAddressBarDisplay={null} hasActiveChatMessages={false} />
}

function BrowserCellTopBarWithChat() {
  const cell = useBrowserCell()
  const chatHostState = useChatHostState()
  const { conversationsByScopeId, conversationHistoryByScopeId, projectsById, tabExtrasById } = chatHostState
  const chatAddressBarDisplay = React.useMemo(
    () =>
      deriveChatAddressBarDisplayMetadata(
        cell.cellUrl,
        {
          conversationsByScopeId,
          conversationHistoryByScopeId,
          projectsById,
          tabExtrasById,
        },
        cell.tab?.tabId ?? null,
      ),
    [
      cell.cellUrl,
      cell.tab?.tabId,
      conversationHistoryByScopeId,
      conversationsByScopeId,
      projectsById,
      tabExtrasById,
    ],
  )
  const routedChatId = React.useMemo(() => parseChatPageUrl(cell.cellUrl), [cell.cellUrl])
  const activeChatId = routedChatId ?? (
    cell.tab?.tabId !== undefined
      ? tabExtrasById[cell.tab.tabId]?.activeConversationId ?? null
      : null
  )
  const hasActiveChatMessages = conversationHasMessageActivity(chatHostState, activeChatId)

  return (
    <BrowserCellTopBarBody
      chatAddressBarDisplay={chatAddressBarDisplay}
      hasActiveChatMessages={hasActiveChatMessages}
    />
  )
}

function BrowserCellTopBarBody({
  chatAddressBarDisplay,
  hasActiveChatMessages,
}: {
  chatAddressBarDisplay: ChatAddressBarDisplayMetadata | null
  hasActiveChatMessages: boolean
}) {
  const cell = useBrowserCell()
  const frame = useBrowserShellFrame()

  const tab = cell.tab
  const fallback = frame.browserFallback
  const topBarTabs = useStableTopBarTabs(frame.tabs)
  const topBarTabsRef = React.useRef<readonly BrowserTab[]>(topBarTabs)
  topBarTabsRef.current = topBarTabs
  const getTopBarTabs = React.useCallback(() => topBarTabsRef.current, [])
  const newtab = isNewtabUrl(cell.cellUrl)
  const showNewtabBookmarks = newtab && !hasActiveChatMessages
  const newtabBookmarks = useBookmarksBarItems(showNewtabBookmarks ? cell.webContents : null)
  const newtabBookmarkItems = showNewtabBookmarks ? newtabBookmarks.items : undefined
  const webContentsTopEdgeColor =
    typeof cell.webContents?.topEdgeColor === 'string'
      ? cell.webContents.topEdgeColor
      : null
  const sampledPageThemeColor =
    typeof tab?.topEdgeColor === 'string' ? tab.topEdgeColor : webContentsTopEdgeColor
  const cachedPageThemeColor = React.useMemo(
    () => getCachedPageTopBarTintColor(cell.cellUrl),
    [cell.cellUrl],
  )
  React.useEffect(() => {
    rememberPageTopBarTintColor(cell.cellUrl, sampledPageThemeColor)
  }, [cell.cellUrl, sampledPageThemeColor])
  const pageThemeColor = sampledPageThemeColor ?? cachedPageThemeColor
  const pageAddressBarDisplay = React.useMemo(
    () => derivePageAddressBarDisplayMetadata(cell.cellUrl, tab?.title ?? null),
    [cell.cellUrl, tab?.title],
  )
  const diffDock = useOptionalProjectGitDiffDock()
  const diffProjectPath = diffDock?.projectPath ?? null
  const diffProjectLabel = diffDock?.projectLabel ?? null
  const terminalProjectPath = chatAddressBarDisplay?.projectPath ?? null
  const terminalProjectLabel = chatAddressBarDisplay?.displaySubtitle ?? null
  const canToggleTerminal = Boolean(tab && chatAddressBarDisplay)
  const showTerminalChromeButton = chatAddressBarDisplay !== null
  const pageZoomTargetId = cell.webContents?.id ?? tab?.tabId ?? null
  const [pageZoomIndicator, setPageZoomIndicator] = React.useState<PageZoomIndicatorState | null>(null)
  const handleToggleDiffPanel = React.useCallback(() => {
    if (tab?.tabId === undefined || !diffDock?.canOpen) return
    traceProjectGit('toggle-click', {
      browserTabId: tab.tabId,
      projectPath: diffProjectPath,
      projectLabel: diffProjectLabel,
      url: cell.cellUrl,
    })
    if (!diffProjectPath) return
    void frame.openUrlInSplit(buildSolCoreProjectGitDiffPageUrl({
      projectPath: diffProjectPath,
      projectLabel: diffProjectLabel,
    }))
  }, [cell.cellUrl, diffDock?.canOpen, diffProjectLabel, diffProjectPath, frame, tab?.tabId])
  const handleToggleTerminal = React.useCallback(() => {
    if (tab?.tabId === undefined) return
    const targetWebContents = cell.webContents ?? frame.getWebContentsById(tab.tabId)
    if (postTerminalToggleToWebContents(targetWebContents)) return
    if (newtab) {
      window.dispatchEvent(new CustomEvent('browser-shell:newtab-terminal-toggle', {
        detail: {
          browserTabId: tab.tabId,
        },
      }))
      return
    }
    window.dispatchEvent(new CustomEvent('browser-shell:project-terminal-toggle', {
      detail: {
        browserTabId: tab.tabId,
        projectPath: terminalProjectPath,
        projectLabel: terminalProjectLabel,
      },
    }))
  }, [cell.webContents, frame, newtab, tab?.tabId, terminalProjectLabel, terminalProjectPath])
  const handleToggleChatPanel = React.useCallback(() => {
    cell.chatButton.onToggle?.()
  }, [cell.chatButton])

  React.useEffect(() => {
    const handlePageZoomIndicator = (event: Event) => {
      const detail = (event as CustomEvent<PageZoomIndicatorEventDetail>).detail
      if (!detail || detail.tabId !== pageZoomTargetId) return
      setPageZoomIndicator({
        sequence: detail.sequence,
        command: detail.command,
        zoomPercent: detail.zoomPercent,
      })
    }
    window.addEventListener(PAGE_ZOOM_INDICATOR_EVENT, handlePageZoomIndicator)
    return () => {
      window.removeEventListener(PAGE_ZOOM_INDICATOR_EVENT, handlePageZoomIndicator)
    }
  }, [pageZoomTargetId])

  React.useEffect(() => {
    setPageZoomIndicator(null)
  }, [pageZoomTargetId])

  useBrowserCellTopBarRenderCauseDiagnostics({
    tab,
    webContents: cell.webContents,
    cellUrl: cell.cellUrl,
    pageAddressBarDisplay,
    webContentsTopEdgeColor,
    pendingPermission: cell.permissions.pending,
    bookmark: cell.bookmark,
    chatButtonEligible: cell.chatButton.eligible,
    chatButtonReserveSlot: cell.chatButton.reserveSlot,
    chatButtonToggle: cell.chatButton.onToggle,
    isFocused: cell.isFocused,
    isFirstVisible: cell.isFirstVisible,
    isSplit: cell.isSplit,
    activeTabId: frame.activeTabId,
    browserFallback: frame.browserFallback,
    sidebar: frame.sidebar,
    topBarTabs,
    chatAddressBarDisplay,
    newtabBookmarkItems,
    pageThemeColor,
    pageZoomTargetId,
    pageZoomIndicator,
  })

  return (
    <>
      <MemoizedBrowserTopBar
        displayTitle={chatAddressBarDisplay?.displayTitle ?? null}
        displaySubtitle={chatAddressBarDisplay?.displaySubtitle ?? null}
        displayPathLabel={
          chatAddressBarDisplay ? null : pageAddressBarDisplay?.displayPathLabel ?? null
        }
        displayPathLabelTrailingSlash={
          chatAddressBarDisplay ? false : pageAddressBarDisplay?.displayPathLabelTrailingSlash ?? false
        }
        url={cell.cellUrl}
        pageThemeColor={pageThemeColor}
        isLoading={tab?.loading ?? fallback.loading}
        loadProgress={tab?.loadProgress ?? fallback.loadProgress}
        pageZoomIndicator={pageZoomIndicator}
        canGoBack={tab?.canGoBack ?? fallback.canGoBack}
        canGoForward={tab?.canGoForward ?? fallback.canGoForward}
        onSubmit={cell.actions.submit}
        webContents={cell.webContents}
        onReload={cell.actions.reload}
        goBack={cell.actions.goBack}
        goForward={cell.actions.goForward}
        onToggleDevTools={cell.actions.toggleDevTools}
        pendingPermission={cell.permissions.pending}
        registerPermissionAnchor={cell.permissions.registerAnchor}
        onCopyLink={cell.actions.copyUrl}
        onShare={cell.actions.copyUrl}
        onClearCache={cell.actions.clearCache}
        onClearCookies={cell.actions.clearCookies}
        onOpenAdvancedSettings={cell.actions.openAdvancedSettings}
        getAdsBlocked={cell.actions.getAdsBlocked}
        setAdsBlocked={cell.actions.setAdsBlocked}
        getAutoPipEnabled={cell.actions.getAutoPipEnabled}
        setAutoPipEnabled={cell.actions.setAutoPipEnabled}
        bookmark={cell.bookmark}
        getTabs={getTopBarTabs}
        activeTabId={frame.activeTabId}
        splitMenuSourceTabId={cell.leaf.tabId}
        splitMenuExcludedTabIds={frame.visibleTabIds}
        extensionActionTab={tab}
        onPopoverPreviewTab={frame.onPopoverPreviewTab}
        onSwitchToTab={frame.switchToTab}
        onSplitWithTab={frame.splitWithTab}
        onSplitWithNewTab={frame.splitWithNewTab}
        onToggleChatPanel={cell.chatButton.onToggle ? handleToggleChatPanel : undefined}
        onToggleDiffPanel={diffDock?.canOpen && tab ? handleToggleDiffPanel : undefined}
        onToggleTerminal={canToggleTerminal ? handleToggleTerminal : undefined}
        reserveChatButtonSlot={cell.chatButton.reserveSlot}
        showTerminalToggleButton={showTerminalChromeButton}
        terminalToggleDisabled={!canToggleTerminal}
        showSidebarToggle={frame.sidebar.showToggle && cell.isFirstVisible}
        sidebarCollapsed={frame.sidebar.collapsed}
        onToggleSidebar={frame.sidebar.onToggle}
        showSplitClose={frame.isSplit}
        onCloseSplit={cell.closeSplit}
        shortcutsEnabled={cell.isFocused}
        newtabBookmarkItems={newtabBookmarkItems}
      />
      {newtab && cell.isFocused && canToggleTerminal ? (
        <NewtabTerminalShortcut onToggleTerminal={handleToggleTerminal} />
      ) : null}
    </>
  )
}

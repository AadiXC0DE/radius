import * as React from 'react'

import BrowserTopBar from '@renderer/features/shell/components/browser-top-bar'
import { useBrowserShellChatHost } from '@renderer/features/chat/host/browser-shell-chat-host'
import { useBrowserCell } from '@renderer/features/shell/contexts/browser-cell-context'
import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import { deriveChatAddressBarDisplayMetadata } from '@renderer/features/tabs/lib/chat-tab-display-title'
import { derivePageAddressBarDisplayMetadata } from '@renderer/features/tabs/lib/page-address-bar-display-title'
import { useBookmarksBarItems } from '@renderer/features/bookmarks/hooks/use-bookmarks-bar-items'
import { isNewtabUrl } from '@shared/internal-pages/urls'

const PROJECT_GIT_TRACE_ENABLED = import.meta.env.VITE_INSPECTOR_PROJECT_GIT_TRACE === '1'

function traceProjectGit(event: string, details: Record<string, unknown> = {}) {
  if (!PROJECT_GIT_TRACE_ENABLED) return
  console.info('[project-git:top-bar]', event, details)
}

/**
 * Adapter from `BrowserCellContext` + `BrowserShellFrameContext` to
 * the existing `BrowserTopBar` prop surface. Keeps the legacy top-bar
 * shape stable while the rest of the frame moves to context.
 */
export function BrowserCellTopBar() {
  const cell = useBrowserCell()
  const frame = useBrowserShellFrame()
  const {
    conversationsByScopeId,
    conversationHistoryByScopeId,
    projectsById,
    tabExtrasById,
  } = useBrowserShellChatHost()

  const tab = cell.tab
  const fallback = frame.browserFallback
  const newtabBookmarks = useBookmarksBarItems(cell.webContents)
  const newtabBookmarkItems = isNewtabUrl(cell.cellUrl) ? newtabBookmarks.items : undefined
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
        tab?.tabId ?? null,
      ),
    [
      cell.cellUrl,
      conversationHistoryByScopeId,
      conversationsByScopeId,
      projectsById,
      tab?.tabId,
      tabExtrasById,
    ],
  )
  const pageAddressBarDisplay = React.useMemo(
    () => derivePageAddressBarDisplayMetadata(cell.cellUrl, tab?.title ?? null),
    [cell.cellUrl, tab?.title],
  )
  const diffProjectPath = chatAddressBarDisplay?.projectPath ?? null
  const diffProjectLabel = chatAddressBarDisplay?.displaySubtitle ?? null
  const terminalProjectPath = chatAddressBarDisplay?.projectPath ?? null
  const terminalProjectLabel = chatAddressBarDisplay?.displaySubtitle ?? null
  const handleToggleDiffPanel = React.useCallback(() => {
    if (tab?.tabId === undefined) return
    traceProjectGit('toggle-click', {
      browserTabId: tab.tabId,
      projectPath: diffProjectPath,
      projectLabel: diffProjectLabel,
      url: cell.cellUrl,
    })
    window.dispatchEvent(new CustomEvent('browser-shell:project-git-diff-toggle', {
      detail: {
        browserTabId: tab.tabId,
        projectPath: diffProjectPath,
        projectLabel: diffProjectLabel,
      },
    }))
  }, [cell.cellUrl, diffProjectLabel, diffProjectPath, tab?.tabId])
  const handleToggleTerminal = React.useCallback(() => {
    if (tab?.tabId === undefined || !terminalProjectPath) return
    window.dispatchEvent(new CustomEvent('browser-shell:project-terminal-toggle', {
      detail: {
        browserTabId: tab.tabId,
        projectPath: terminalProjectPath,
        projectLabel: terminalProjectLabel,
      },
    }))
  }, [tab?.tabId, terminalProjectLabel, terminalProjectPath])
  const handleToggleChatPanel = React.useCallback(() => {
    cell.chatButton.onToggle?.()
  }, [cell.chatButton])

  return (
    <BrowserTopBar
      displayTitle={chatAddressBarDisplay?.displayTitle ?? null}
      displaySubtitle={chatAddressBarDisplay?.displaySubtitle ?? null}
      displayPathLabel={
        chatAddressBarDisplay ? null : pageAddressBarDisplay?.displayPathLabel ?? null
      }
      displayPathLabelTrailingSlash={
        chatAddressBarDisplay ? false : pageAddressBarDisplay?.displayPathLabelTrailingSlash ?? false
      }
      url={cell.cellUrl}
      isLoading={tab?.loading ?? fallback.loading}
      progress={tab?.loadProgress ?? fallback.loadProgress}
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
      tabs={frame.tabs}
      activeTabId={frame.activeTabId}
      extensionActionTab={tab}
      onPopoverPreviewTab={frame.onPopoverPreviewTab}
      onSwitchToTab={frame.switchToTab}
      onSplitWithTab={frame.splitWithTab}
      onSplitWithNewTab={frame.splitWithNewTab}
      onToggleChatPanel={cell.chatButton.onToggle ? handleToggleChatPanel : undefined}
      onToggleDiffPanel={diffProjectPath && tab ? handleToggleDiffPanel : undefined}
      onToggleTerminal={terminalProjectPath && tab ? handleToggleTerminal : undefined}
      reserveChatButtonSlot={cell.chatButton.reserveSlot}
      showTerminalToggleButton={chatAddressBarDisplay !== null}
      terminalToggleDisabled={!chatAddressBarDisplay?.projectPath}
      showSidebarToggle={frame.sidebar.showToggle && cell.isFirstVisible}
      sidebarCollapsed={frame.sidebar.collapsed}
      onToggleSidebar={frame.sidebar.onToggle}
      showSplitClose={frame.isSplit}
      onCloseSplit={cell.closeSplit}
      shortcutsEnabled={cell.isFocused}
      newtabBookmarkItems={newtabBookmarkItems}
    />
  )
}

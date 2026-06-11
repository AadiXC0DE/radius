import * as React from 'react'

import { useBookmarkState } from '@renderer/features/bookmarks/hooks/use-bookmark-state'
import { usePermissionPrompts } from '@renderer/features/permissions/use-permission-prompts'
import { type TabSlotLeaf } from '@renderer/features/tabs/lib/tab-slots'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { isNewtabUrl, NEWTAB_URL, parseTerminalPopoutPageUrl } from '@shared/internal-pages/urls'

import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import {
  BrowserCellProvider,
  type BrowserCellChatButton,
  type BrowserCellContextValue,
  type BrowserCellPermissions,
} from '@renderer/features/shell/contexts/browser-cell-context'
import { useChatConversations } from '@renderer/features/chat/context/chat-conversations-context'
import { useBrowserCellActions } from '@renderer/features/shell/hooks/use-browser-cell-actions'
import { BrowserCellTopBar } from '@renderer/features/shell/components/browser-cell-top-bar'
import { BrowserCellContent } from '@renderer/features/shell/components/browser-cell-content'
import { BrowserFrameBenchmarkProfiler } from '@renderer/features/shell/components/browser-frame-benchmark-profiler'
import { recordBenchmarkEvent } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import {
  ProjectGitDiffDockLayout,
  ProjectGitDiffDockProvider,
} from '@renderer/features/project-git/diff/components/project-git-diff-dock'

interface BrowserSplitCellProps {
  leaf: TabSlotLeaf
}

type BrowserSplitCellRenderCauseInputs = Record<string, unknown>

function useBrowserSplitCellRenderCauseDiagnostics(
  inputs: BrowserSplitCellRenderCauseInputs,
): void {
  const previousInputsRef = React.useRef<BrowserSplitCellRenderCauseInputs | null>(null)
  if (window.browserShell?.isTestBridgeEnabled !== true) {
    previousInputsRef.current = inputs
    return
  }
  const previousInputs = previousInputsRef.current

  if (previousInputs === null) {
    recordBenchmarkEvent('browserSplitCell.render.cause.initial')
  } else {
    let changed = false
    for (const [key, value] of Object.entries(inputs)) {
      if (previousInputs[key] === value) continue
      changed = true
      recordBenchmarkEvent(`browserSplitCell.render.cause.${key}`)
    }
    if (!changed) {
      recordBenchmarkEvent('browserSplitCell.render.cause.noTrackedInput')
    }
  }

  previousInputsRef.current = inputs
}

/**
 * Hosts a single split-tree leaf: builds the per-cell context value
 * and renders the top bar + content. The bound `<contentview>`
 * element is owned by `BrowserCellContent` and registered with the
 * active-contentview registry via `bindContentView`; the cell itself
 * holds no element state and no reconciliation effects.
 *
 * Find-in-page lives at the frame level
 * (`<FindInPageSessionController />`) since there's only one focused
 * cell at a time.
 */
export const BrowserSplitCell = React.memo(function BrowserSplitCell({
  leaf,
}: BrowserSplitCellProps) {
  const frame = useBrowserShellFrame()
  const {
    activeCellId,
    activeTabId,
    browserFallback,
    bindContentView: bindFrameContentView,
    chatButtonAvailable,
    closeCell,
    firstVisibleCellId,
    focusCell,
    getWebContentsById,
    isSplit,
    lastVisibleCellId,
    reserveChatButtonSlot,
    tabs,
    toggleChatPanel,
  } = frame
  const { tabExtrasById } = useChatConversations()
  const tab = tabs.find((candidate) => candidate.tabId === leaf.tabId) ?? null
  const tabExtras = tabExtrasById[leaf.tabId]
  const webContents = getWebContentsById(leaf.tabId)
  const isFocused =
    activeCellId === leaf.id ||
    (!activeCellId && activeTabId === leaf.tabId)
  const isFirstVisible = leaf.id === firstVisibleCellId
  const isLastVisible = leaf.id === lastVisibleCellId

  const contentContainerRef = React.useRef<HTMLDivElement | null>(null)

  const pendingPermissionState = usePermissionPrompts(
    webContents as Parameters<typeof usePermissionPrompts>[0],
  )
  const bookmark = useBookmarkState(
    webContents as Parameters<typeof useBookmarkState>[0],
    tab?.url ?? '',
    tab?.title ?? '',
  )

  const cellUrl = tab?.url?.trim() || (isFocused ? browserFallback.url : NEWTAB_URL)
  const chatId = parseChatPageUrl(cellUrl)
  const isNewtab = isNewtabUrl(cellUrl)
  const terminalPopout = parseTerminalPopoutPageUrl(cellUrl)
  const attachedProjectPath = tabExtras?.projectPath?.trim() || null
  const attachedProjectLabel = tabExtras?.projectLabel?.trim() || null
  const diffDockEnabled = Boolean((chatId !== null || isNewtab) && attachedProjectPath)

  const latestLeafIdRef = React.useRef(leaf.id)
  latestLeafIdRef.current = leaf.id
  const focusCellRef = React.useRef(focusCell)
  focusCellRef.current = focusCell
  const closeCellRef = React.useRef(closeCell)
  closeCellRef.current = closeCell

  const handleFocus = React.useCallback(() => {
    focusCellRef.current(latestLeafIdRef.current)
  }, [])

  const requestFocus = handleFocus

  const closeSplit = React.useCallback(() => {
    closeCellRef.current(latestLeafIdRef.current)
  }, [])

  const bindContentView = React.useCallback(
    (element: ContentViewElement | null) => {
      bindFrameContentView(leaf.id, element)
    },
    [bindFrameContentView, leaf.id],
  )

  const actions = useBrowserCellActions({
    tabId: leaf.tabId,
    tab,
    isActiveFocused: isFocused && leaf.tabId === activeTabId,
  })

  const chatButtonEligible =
    isLastVisible && chatButtonAvailable && !chatId && !isNewtab && !terminalPopout
  const chatButtonReserveSlot =
    isLastVisible && reserveChatButtonSlot && !chatId && !isNewtab && !terminalPopout

  const handleChatButtonToggle = React.useCallback(() => {
    toggleChatPanel()
  }, [toggleChatPanel])

  const chatButton = React.useMemo<BrowserCellChatButton>(
    () => ({
      eligible: chatButtonEligible,
      reserveSlot: chatButtonReserveSlot,
      onToggle: chatButtonEligible ? handleChatButtonToggle : undefined,
    }),
    [chatButtonEligible, chatButtonReserveSlot, handleChatButtonToggle],
  )

  const permissions = React.useMemo<BrowserCellPermissions>(
    () => ({
      pending: isFocused ? pendingPermissionState.pending : null,
      registerAnchor: isFocused ? pendingPermissionState.registerAnchor : undefined,
    }),
    [isFocused, pendingPermissionState.pending, pendingPermissionState.registerAnchor],
  )

  const cellValue = React.useMemo<BrowserCellContextValue>(
    () => ({
      leaf,
      tab,
      webContents,
      contentContainerRef,
      isFocused,
      isFirstVisible,
      isLastVisible,
      isSplit,
      cellUrl,
      chatId,
      actions,
      permissions,
      bookmark,
      chatButton,
      bindContentView,
      requestFocus,
      closeSplit,
    }),
    [
      actions,
      bindContentView,
      bookmark,
      cellUrl,
      chatButton,
      chatId,
      closeSplit,
      isFirstVisible,
      isFocused,
      isLastVisible,
      isSplit,
      leaf,
      permissions,
      requestFocus,
      tab,
      webContents,
    ],
  )

  useBrowserSplitCellRenderCauseDiagnostics({
    leaf,
    tab,
    webContents,
    isFocused,
    isFirstVisible,
    isLastVisible,
    frameIsSplit: isSplit,
    cellUrl,
    chatId,
    actions,
    permissions,
    bookmark,
    chatButton,
    bindContentView,
    requestFocus,
    closeSplit,
    cellValue,
  })

  return (
    <BrowserCellProvider value={cellValue}>
      <ProjectGitDiffDockProvider
        browserTabId={leaf.tabId}
        enabled={diffDockEnabled}
        projectPath={attachedProjectPath}
        projectLabel={attachedProjectLabel}
      >
        <BrowserFrameBenchmarkProfiler id="Cell">
          <div
            className="browser-split-cell"
            data-focused={isFocused ? 'true' : 'false'}
            data-last-visible={isLastVisible ? 'true' : 'false'}
            data-split={isSplit ? 'true' : 'false'}
            onPointerDownCapture={handleFocus}
            onFocusCapture={handleFocus}
          >
            <ProjectGitDiffDockLayout>
              <BrowserFrameBenchmarkProfiler id="CellTopBar">
                <BrowserCellTopBar />
              </BrowserFrameBenchmarkProfiler>
              <BrowserFrameBenchmarkProfiler id="CellContent">
                <BrowserCellContent />
              </BrowserFrameBenchmarkProfiler>
            </ProjectGitDiffDockLayout>
          </div>
        </BrowserFrameBenchmarkProfiler>
      </ProjectGitDiffDockProvider>
    </BrowserCellProvider>
  )
})

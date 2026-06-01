import * as React from 'react'

import { useBookmarkState } from '@renderer/features/bookmarks/hooks/use-bookmark-state'
import { usePermissionPrompts } from '@renderer/features/permissions/use-permission-prompts'
import { type TabSlotLeaf } from '@renderer/features/tabs/lib/tab-slots'
import { parseChatPageUrl } from '@shared/chat/chat-url'
import { isNewtabUrl, NEWTAB_URL } from '@shared/internal-pages/urls'

import { useBrowserShellFrame } from '@renderer/features/shell/contexts/browser-shell-frame-context'
import {
  BrowserCellProvider,
  type BrowserCellChatButton,
  type BrowserCellContextValue,
  type BrowserCellPermissions,
} from '@renderer/features/shell/contexts/browser-cell-context'
import { useBrowserCellActions } from '@renderer/features/shell/hooks/use-browser-cell-actions'
import { BrowserCellTopBar } from '@renderer/features/shell/components/browser-cell-top-bar'
import { BrowserCellContent } from '@renderer/features/shell/components/browser-cell-content'

interface BrowserSplitCellProps {
  leaf: TabSlotLeaf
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
export function BrowserSplitCell({ leaf }: BrowserSplitCellProps) {
  const frame = useBrowserShellFrame()
  const tab = frame.tabs.find((candidate) => candidate.tabId === leaf.tabId) ?? null
  const webContents = frame.getWebContentsById(leaf.tabId)
  const isFocused =
    frame.activeCellId === leaf.id ||
    (!frame.activeCellId && frame.activeTabId === leaf.tabId)
  const isFirstVisible = leaf.id === frame.firstVisibleCellId
  const isLastVisible = leaf.id === frame.lastVisibleCellId

  const contentContainerRef = React.useRef<HTMLDivElement | null>(null)

  const pendingPermissionState = usePermissionPrompts(
    webContents as Parameters<typeof usePermissionPrompts>[0],
  )
  const bookmark = useBookmarkState(
    webContents as Parameters<typeof useBookmarkState>[0],
    tab?.url ?? '',
    tab?.title ?? '',
  )

  const cellUrl = tab?.url?.trim() || (isFocused ? frame.browserFallback.url : NEWTAB_URL)
  const chatId = parseChatPageUrl(cellUrl)
  const isNewtab = isNewtabUrl(cellUrl)

  const focusCellRef = React.useRef(frame.focusCell)
  focusCellRef.current = frame.focusCell

  const handleFocus = React.useCallback(() => {
    focusCellRef.current(leaf.id)
  }, [leaf.id])

  const requestFocus = handleFocus

  const closeSplit = React.useCallback(() => {
    frame.closeCell(leaf.id)
  }, [frame, leaf.id])

  const bindContentView = React.useCallback(
    (element: ContentViewElement | null) => {
      frame.bindContentView(leaf.id, element)
    },
    [frame, leaf.id],
  )

  const actions = useBrowserCellActions({
    tabId: leaf.tabId,
    tab,
    isActiveFocused: isFocused && leaf.tabId === frame.activeTabId,
  })

  const chatButtonEligible =
    isLastVisible && frame.chatButtonAvailable && !chatId && !isNewtab
  const chatButtonReserveSlot =
    isLastVisible && frame.reserveChatButtonSlot && !chatId && !isNewtab

  const handleChatButtonToggle = React.useCallback(() => {
    frame.toggleChatPanel()
  }, [frame])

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
      isSplit: frame.isSplit,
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
      frame.isSplit,
      isFirstVisible,
      isFocused,
      isLastVisible,
      leaf,
      permissions,
      requestFocus,
      tab,
      webContents,
    ],
  )

  return (
    <BrowserCellProvider value={cellValue}>
      <div
        className="browser-split-cell"
        data-focused={isFocused ? 'true' : 'false'}
        data-last-visible={isLastVisible ? 'true' : 'false'}
        data-split={frame.isSplit ? 'true' : 'false'}
        onPointerDownCapture={handleFocus}
        onFocusCapture={handleFocus}
      >
        <BrowserCellTopBar />
        <BrowserCellContent />
      </div>
    </BrowserCellProvider>
  )
}

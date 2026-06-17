import * as React from 'react'

import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import { useChatPanelSurfaceState } from '@renderer/features/chat/context/chat-panel-context'
import { useTabsFrame } from '@renderer/features/tabs/context/tabs-context'
import { flattenLeaves, findLeaf, type TabSlotLeaf } from '@renderer/features/tabs/lib/tab-slots'
import { useTimedFlag } from '@renderer/shared/hooks/use-timed-flag'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import {
  FIND_COMMAND_EVENT,
  type FindCommand,
} from '@renderer/features/shell/lib/find-in-page-result'
import { recordBenchmarkEvent } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import type {
  BrowserShellFrameContextValue,
  BrowserShellFrameSidebar,
} from '@renderer/features/shell/contexts/browser-shell-frame-context'
import type { BrowserShellFrameSurface } from '@renderer/features/shell/lib/browser-shell-frame-surface'
import { NEWTAB_URL } from '@shared/internal-pages/urls'

const CHAT_BUTTON_OPENING_RESERVE_MS = 800
type BrowserFrameRenderCauseInputs = Record<string, unknown>

function useBrowserFrameRenderCauseDiagnostics(
  inputs: BrowserFrameRenderCauseInputs,
): void {
  const previousInputsRef = React.useRef<BrowserFrameRenderCauseInputs | null>(null)
  if (window.browserShell?.isTestBridgeEnabled !== true) {
    previousInputsRef.current = inputs
    return
  }
  const previousInputs = previousInputsRef.current

  if (previousInputs === null) {
    recordBenchmarkEvent('browserFrame.render.cause.initial')
  } else {
    let changed = false
    for (const [key, value] of Object.entries(inputs)) {
      if (previousInputs[key] === value) continue
      changed = true
      recordBenchmarkEvent(`browserFrame.render.cause.${key}`)
    }
    if (!changed) {
      recordBenchmarkEvent('browserFrame.render.cause.noTrackedInput')
    }
  }

  previousInputsRef.current = inputs
}

interface UseBrowserShellFrameSessionOptions {
  showSidebarToggle: boolean
  sidebarCollapsed: boolean
  onToggleSidebar?: () => void
}

export interface BrowserShellFrameSession {
  frameContext: BrowserShellFrameContextValue
  surface: BrowserShellFrameSurface
}

/**
 * Composes the browser-shell frame's runtime: tab routing, profile,
 * chat-panel, contentview registry, and global
 * find shortcuts. Hands back a `frameContext` for the split tree to
 * consume and a `surface` model for the visual shell to render.
 */
export function useBrowserShellFrameSession({
  showSidebarToggle,
  sidebarCollapsed,
  onToggleSidebar,
}: UseBrowserShellFrameSessionOptions): BrowserShellFrameSession {
  const {
    browser,
    tabs,
    activeTabId,
    activeCellId,
    tabSlots,
    getWebContentsById,
    setActiveTab,
    setPopoverPreviewTabId,
    focusSplitCell,
    closeSplitCell,
    splitTabWithTab,
    splitTabWithNewTab,
    splitTabWithUrl,
    setSplitSizes,
    bindContentView,
    openChatPanelForActiveTab,
  } = useTabsFrame()
  const currentProfile = useCurrentProfile()
  const { close: closeChatPanel, mode: chatPanelMode } = useChatPanelSurfaceState()
  const chatPanelOpen = chatPanelMode !== 'closed'

  const activeSlot = tabSlots.find((slot) => slot.active) ?? tabSlots[0] ?? null
  const visibleLeaves = React.useMemo<TabSlotLeaf[]>(
    () => (activeSlot ? flattenLeaves(activeSlot.root) : []),
    [activeSlot],
  )
  const visibleTabIds = React.useMemo(
    () => visibleLeaves.map((leaf) => leaf.tabId),
    [visibleLeaves],
  )
  const isSplit = visibleLeaves.length > 1
  const firstVisibleCellId = visibleLeaves[0]?.id ?? null
  const lastVisibleCellId = visibleLeaves[visibleLeaves.length - 1]?.id ?? null

  const {
    active: chatButtonOpening,
    start: startChatButtonOpening,
    clear: clearChatButtonOpening,
  } = useTimedFlag(CHAT_BUTTON_OPENING_RESERVE_MS)

  React.useEffect(() => {
    if (chatPanelOpen) clearChatButtonOpening()
  }, [chatPanelOpen, clearChatButtonOpening])

  const focusCell = React.useCallback(
    (cellId: string) => {
      void focusSplitCell(cellId)
    },
    [focusSplitCell],
  )
  const closeCell = React.useCallback(
    (cellId: string) => {
      void closeSplitCell(cellId)
    },
    [closeSplitCell],
  )
  const splitWithTab = React.useCallback(
    (tabId: number) => splitTabWithTab(tabId, 'right'),
    [splitTabWithTab],
  )
  const splitWithNewTab = React.useCallback(async () => {
    await splitTabWithNewTab('right')
  }, [splitTabWithNewTab])
  const openUrlInSplit = React.useCallback(
    (url: string) => splitTabWithUrl(url, 'right'),
    [splitTabWithUrl],
  )

  const toggleChatPanel = React.useCallback(
    () => {
      if (chatPanelOpen) {
        clearChatButtonOpening()
        closeChatPanel()
        return
      }
      startChatButtonOpening()
      void openChatPanelForActiveTab()
        .then((tabId) => {
          if (tabId === null) clearChatButtonOpening()
        })
        .catch(clearChatButtonOpening)
    },
    [
      chatPanelOpen,
      clearChatButtonOpening,
      closeChatPanel,
      openChatPanelForActiveTab,
      startChatButtonOpening,
    ],
  )

  const dispatchFindCommand = React.useCallback((command: FindCommand) => {
    window.dispatchEvent(
      new CustomEvent(FIND_COMMAND_EVENT, {
        detail: { command },
      }),
    )
  }, [])

  useBrowserShortcut('page.find', () => dispatchFindCommand('open'))
  useBrowserShortcut('page.find-next', () => dispatchFindCommand('next'))
  useBrowserShortcut('page.find-prev', () => dispatchFindCommand('previous'))
  useBrowserShortcut('chat.toggle-side-panel', toggleChatPanel)

  const findLeafInActiveSlot = React.useCallback(
    (cellId: string) => (activeSlot ? findLeaf(activeSlot.root, cellId) : null),
    [activeSlot],
  )

  const onToggleSidebarRef = React.useRef(onToggleSidebar)
  onToggleSidebarRef.current = onToggleSidebar
  const toggleSidebar = React.useCallback(() => {
    onToggleSidebarRef.current?.()
  }, [])
  const hasSidebarToggleHandler = typeof onToggleSidebar === 'function'
  const sidebar = React.useMemo<BrowserShellFrameSidebar>(
    () => ({
      showToggle: showSidebarToggle,
      collapsed: sidebarCollapsed,
      onToggle: hasSidebarToggleHandler ? toggleSidebar : undefined,
    }),
    [hasSidebarToggleHandler, showSidebarToggle, sidebarCollapsed, toggleSidebar],
  )

  const browserFallback = React.useMemo(
    () => ({
      url: browser.currentUrl?.trim() || NEWTAB_URL,
      loading: browser.loading,
      loadProgress: browser.loadProgress,
      canGoBack: browser.canGoBack,
      canGoForward: browser.canGoForward,
    }),
    [
      browser.canGoBack,
      browser.canGoForward,
      browser.currentUrl,
      browser.loadProgress,
      browser.loading,
    ],
  )

  useBrowserFrameRenderCauseDiagnostics({
    browser,
    tabs,
    activeTabId,
    activeCellId,
    tabSlots,
    activeSlot,
    visibleLeaves,
    visibleTabIds,
    isSplit,
    firstVisibleCellId,
    lastVisibleCellId,
    browserFallback,
    getWebContentsById,
    bindContentView,
    focusCell,
    closeCell,
    setPopoverPreviewTabId,
    setActiveTab,
    splitWithTab,
    splitWithNewTab,
    openUrlInSplit,
    setSplitSizes,
    sidebar,
    chatPanelOpen,
    chatButtonOpening,
    toggleChatPanel,
    findLeafInActiveSlot,
  })

  const frameContext = React.useMemo<BrowserShellFrameContextValue>(
    () => ({
      tabs,
      activeTabId,
      activeCellId,
      isSplit,
      visibleTabIds,
      firstVisibleCellId,
      lastVisibleCellId,
      browserFallback,
      getWebContentsById,
      bindContentView,
      focusCell,
      closeCell,
      onPopoverPreviewTab: setPopoverPreviewTabId,
      switchToTab: setActiveTab,
      splitWithTab,
      splitWithNewTab,
      openUrlInSplit,
      setSplitSizes,
      sidebar,
      chatButtonAvailable: !chatPanelOpen && !chatButtonOpening,
      reserveChatButtonSlot: !chatPanelOpen && chatButtonOpening,
      toggleChatPanel,
      findLeaf: findLeafInActiveSlot,
    }),
    [
      activeCellId,
      activeTabId,
      bindContentView,
      browserFallback,
      chatButtonOpening,
      chatPanelOpen,
      closeCell,
      findLeafInActiveSlot,
      firstVisibleCellId,
      focusCell,
      getWebContentsById,
      isSplit,
      lastVisibleCellId,
      visibleTabIds,
      setActiveTab,
      setPopoverPreviewTabId,
      setSplitSizes,
      openUrlInSplit,
      sidebar,
      splitWithNewTab,
      splitWithTab,
      tabs,
      toggleChatPanel,
    ],
  )

  const surface = React.useMemo<BrowserShellFrameSurface>(
    () => ({
      layout: {
        isSplit,
        profileReady: Boolean(currentProfile),
        hasActiveSlot: Boolean(activeSlot),
      },
      splitTree: {
        activeSlot,
      },
    }),
    [activeSlot, currentProfile, isSplit],
  )

  return { frameContext, surface }
}

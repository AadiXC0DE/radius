import * as React from 'react'
import { requestBrowserFocus } from '@renderer/features/navigation/lib/browser-focus-intent'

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
import {
  CONTENTVIEW_HTML_FULLSCREEN_CHANGE_EVENT,
  parseContentViewHtmlFullscreenChangeDetail,
} from '@renderer/features/contentview/lib/html-fullscreen-events'
import { permissionSiteTrace } from '@renderer/shared/permission-site-trace'
import type {
  BrowserShellChromeVariant,
  BrowserShellFrameContextValue,
  BrowserShellFrameSidebar,
} from '@renderer/features/shell/contexts/browser-shell-frame-context'
import type { BrowserShellFrameSurface } from '@renderer/features/shell/lib/browser-shell-frame-surface'
import { NEWTAB_URL } from '@shared/internal-pages/urls'

const CHAT_BUTTON_OPENING_RESERVE_MS = 800

function htmlFullscreenWindowMetricsForDebug(): Record<string, unknown> {
  const root = document.documentElement
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    outerWidth: window.outerWidth,
    outerHeight: window.outerHeight,
    devicePixelRatio: window.devicePixelRatio,
    screenWidth: window.screen.width,
    screenHeight: window.screen.height,
    screenAvailWidth: window.screen.availWidth,
    screenAvailHeight: window.screen.availHeight,
    rootClientWidth: root.clientWidth,
    rootClientHeight: root.clientHeight,
    rootDatasetFullscreen: root.dataset.contentviewHtmlFullscreen ?? null,
    rootDatasetFullscreenWebContentsId:
      root.dataset.contentviewHtmlFullscreenWebcontentsId ?? null,
  }
}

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
  chromeVisible?: boolean
  chromeVariant?: BrowserShellChromeVariant
  closeWindowOnLastTab?: boolean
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
  chromeVisible = true,
  chromeVariant = 'browser',
  closeWindowOnLastTab = false,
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
    getContentViewElement,
    setActiveTab,
    setPopoverPreviewTabId,
    focusSplitCell,
    closeSplitCell,
    splitTabWithTab,
    splitTabWithNewTab,
    splitTabWithUrl,
    moveSplitTab,
    separateTabFromSplit,
    setSplitSizes,
    bindContentView,
    openChatPanelForActiveTab,
  } = useTabsFrame()
  const currentProfile = useCurrentProfile()
  const { close: closeChatPanel, mode: chatPanelMode } = useChatPanelSurfaceState()
  const chatPanelOpen = chatPanelMode !== 'closed'
  const [htmlFullscreenWebContentsId, setHtmlFullscreenWebContentsId] = React.useState<number | null>(null)

  const activeSlot = (
    activeTabId === null
      ? null
      : tabSlots.find((slot) =>
          flattenLeaves(slot.root).some((leaf) => leaf.tabId === activeTabId),
        )
  ) ?? tabSlots.find((slot) => slot.active) ?? tabSlots[0] ?? null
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

  React.useEffect(() => {
    const handleHtmlFullscreenChange = (event: Event) => {
      const detail = parseContentViewHtmlFullscreenChangeDetail(
        event instanceof CustomEvent ? event.detail : null,
      )
      if (!detail) return
      setHtmlFullscreenWebContentsId((current) => {
        const next = detail.fullscreen
          ? detail.webContentsId
          : current === detail.webContentsId
            ? null
            : current
        permissionSiteTrace('radius.renderer.fullscreen', '[H18][H19] frame html fullscreen state observed', {
          ...detail,
          previousWebContentsId: current,
          nextWebContentsId: next,
          metrics: htmlFullscreenWindowMetricsForDebug(),
        })
        return next
      })
    }
    window.addEventListener(
      CONTENTVIEW_HTML_FULLSCREEN_CHANGE_EVENT,
      handleHtmlFullscreenChange,
    )
    return () => {
      window.removeEventListener(
        CONTENTVIEW_HTML_FULLSCREEN_CHANGE_EVENT,
        handleHtmlFullscreenChange,
      )
    }
  }, [])

  React.useEffect(() => {
    if (htmlFullscreenWebContentsId === null) return
    const fullscreenOwnerVisible = visibleTabIds.some((tabId) => {
      const webContents = getWebContentsById(tabId)
      return webContents?.id === htmlFullscreenWebContentsId
    })
    if (fullscreenOwnerVisible) return

    permissionSiteTrace('radius.renderer.fullscreen', '[H19] clear stale html fullscreen owner', {
      webContentsId: htmlFullscreenWebContentsId,
      visibleTabIds,
      metricsBefore: htmlFullscreenWindowMetricsForDebug(),
    })
    setHtmlFullscreenWebContentsId(null)
  }, [getWebContentsById, htmlFullscreenWebContentsId, visibleTabIds])

  React.useEffect(() => {
    const root = document.documentElement
    if (htmlFullscreenWebContentsId === null) {
      permissionSiteTrace('radius.renderer.fullscreen', '[H19] clear root html fullscreen dataset', {
        metricsBefore: htmlFullscreenWindowMetricsForDebug(),
      })
      delete root.dataset.contentviewHtmlFullscreen
      delete root.dataset.contentviewHtmlFullscreenWebcontentsId
      return undefined
    }
    const id = String(htmlFullscreenWebContentsId)
    permissionSiteTrace('radius.renderer.fullscreen', '[H19] set root html fullscreen dataset:start', {
      webContentsId: htmlFullscreenWebContentsId,
      metricsBefore: htmlFullscreenWindowMetricsForDebug(),
    })
    root.dataset.contentviewHtmlFullscreen = 'true'
    root.dataset.contentviewHtmlFullscreenWebcontentsId = id
    permissionSiteTrace('radius.renderer.fullscreen', '[H19] set root html fullscreen dataset:applied', {
      webContentsId: htmlFullscreenWebContentsId,
      metricsAfter: htmlFullscreenWindowMetricsForDebug(),
    })
    const raf = window.requestAnimationFrame(() => {
      permissionSiteTrace('radius.renderer.fullscreen', '[H19] set root html fullscreen dataset:after-raf', {
        webContentsId: htmlFullscreenWebContentsId,
        metricsAfterRaf: htmlFullscreenWindowMetricsForDebug(),
      })
    })
    return () => {
      window.cancelAnimationFrame(raf)
      if (root.dataset.contentviewHtmlFullscreenWebcontentsId !== id) return
      permissionSiteTrace('radius.renderer.fullscreen', '[H19] cleanup root html fullscreen dataset', {
        webContentsId: htmlFullscreenWebContentsId,
        metricsBefore: htmlFullscreenWindowMetricsForDebug(),
      })
      delete root.dataset.contentviewHtmlFullscreen
      delete root.dataset.contentviewHtmlFullscreenWebcontentsId
    }
  }, [htmlFullscreenWebContentsId])

  const focusCell = React.useCallback(
    (cellId: string, options?: Parameters<typeof focusSplitCell>[1]) => {
      void focusSplitCell(cellId, options)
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
  const resolveSplitCommandTabId = React.useCallback(
    (tabId?: number | null) => (typeof tabId === 'number' ? tabId : activeTabId),
    [activeTabId],
  )
  const focusSplitCommandTab = React.useCallback(
    async (tabId: number) => {
      const leaf = visibleLeaves.find((candidate) => candidate.tabId === tabId) ?? null
      await Promise.resolve(setActiveTab(tabId, leaf ? { focusedCellId: leaf.id } : undefined))
    },
    [setActiveTab, visibleLeaves],
  )
  const moveSplitLeft = React.useCallback(async (tabId?: number | null) => {
    const targetTabId = resolveSplitCommandTabId(tabId)
    if (targetTabId === null || !isSplit) return
    await focusSplitCommandTab(targetTabId)
    await moveSplitTab(targetTabId, 'left')
  }, [focusSplitCommandTab, isSplit, moveSplitTab, resolveSplitCommandTabId])
  const moveSplitRight = React.useCallback(async (tabId?: number | null) => {
    const targetTabId = resolveSplitCommandTabId(tabId)
    if (targetTabId === null || !isSplit) return
    await focusSplitCommandTab(targetTabId)
    await moveSplitTab(targetTabId, 'right')
  }, [focusSplitCommandTab, isSplit, moveSplitTab, resolveSplitCommandTabId])
  const addLeftSplit = React.useCallback(async (tabId?: number | null) => {
    const targetTabId = resolveSplitCommandTabId(tabId)
    if (targetTabId !== null) {
      await focusSplitCommandTab(targetTabId)
    }
    await splitTabWithNewTab('left')
  }, [focusSplitCommandTab, resolveSplitCommandTabId, splitTabWithNewTab])
  const addRightSplit = React.useCallback(async (tabId?: number | null) => {
    const targetTabId = resolveSplitCommandTabId(tabId)
    if (targetTabId !== null) {
      await focusSplitCommandTab(targetTabId)
    }
    await splitTabWithNewTab('right')
  }, [focusSplitCommandTab, resolveSplitCommandTabId, splitTabWithNewTab])
  const separateSplitTab = React.useCallback(async (tabId?: number | null) => {
    const targetTabId = resolveSplitCommandTabId(tabId)
    if (targetTabId === null || !isSplit) return
    await separateTabFromSplit(targetTabId)
  }, [isSplit, resolveSplitCommandTabId, separateTabFromSplit])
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
      requestBrowserFocus(null, 'sidechat')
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
    if (!chromeVisible) return
    window.dispatchEvent(
      new CustomEvent(FIND_COMMAND_EVENT, {
        detail: { command },
      }),
    )
  }, [chromeVisible])

  useBrowserShortcut('page.find', () => dispatchFindCommand('open'))
  useBrowserShortcut('page.find-next', () => dispatchFindCommand('next'))
  useBrowserShortcut('page.find-prev', () => dispatchFindCommand('previous'))
  useBrowserShortcut('chat.toggle-side-panel', () => {
    if (!chromeVisible || chromeVariant === 'page-popup') return
    toggleChatPanel()
  })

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
    htmlFullscreenWebContentsId,
    browserFallback,
    getWebContentsById,
    bindContentView,
    focusCell,
    closeCell,
    setPopoverPreviewTabId,
    setActiveTab,
    splitWithTab,
    splitWithNewTab,
    moveSplitLeft,
    moveSplitRight,
    addLeftSplit,
    addRightSplit,
    separateSplitTab,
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
      chromeVisible,
      chromeVariant,
      closeWindowOnLastTab,
      tabs,
      activeTabId,
      activeCellId,
      isSplit,
      visibleTabIds,
      firstVisibleCellId,
      lastVisibleCellId,
      htmlFullscreenWebContentsId,
      browserFallback,
      getWebContentsById,
      getContentViewElement,
      bindContentView,
      focusCell,
      closeCell,
      onPopoverPreviewTab: setPopoverPreviewTabId,
      switchToTab: setActiveTab,
      splitWithTab,
      splitWithNewTab,
      moveSplitLeft,
      moveSplitRight,
      addLeftSplit,
      addRightSplit,
      separateSplitTab,
      openUrlInSplit,
      setSplitSizes,
      sidebar,
      chatButtonAvailable: chromeVariant !== 'page-popup' && !chatPanelOpen && !chatButtonOpening,
      reserveChatButtonSlot: chromeVariant !== 'page-popup' && !chatPanelOpen && chatButtonOpening,
      toggleChatPanel,
      findLeaf: findLeafInActiveSlot,
    }),
    [
      activeCellId,
      activeTabId,
      bindContentView,
      browserFallback,
      chromeVariant,
      chromeVisible,
      closeWindowOnLastTab,
      chatButtonOpening,
      chatPanelOpen,
      closeCell,
      findLeafInActiveSlot,
      firstVisibleCellId,
      focusCell,
      getContentViewElement,
      getWebContentsById,
      htmlFullscreenWebContentsId,
      isSplit,
      lastVisibleCellId,
      visibleTabIds,
      setActiveTab,
      setPopoverPreviewTabId,
      setSplitSizes,
      addLeftSplit,
      addRightSplit,
      moveSplitLeft,
      moveSplitRight,
      openUrlInSplit,
      separateSplitTab,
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
        htmlFullscreenWebContentsId,
        profileReady: Boolean(currentProfile),
        hasActiveSlot: Boolean(activeSlot),
      },
      splitTree: {
        activeSlot,
      },
    }),
    [activeSlot, currentProfile, htmlFullscreenWebContentsId, isSplit],
  )

  return { frameContext, surface }
}

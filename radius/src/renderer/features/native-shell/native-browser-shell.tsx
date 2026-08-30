import * as React from 'react'

import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import {
  consumeAddressBarFocusIntent,
  peekAddressBarFocusIntent,
  subscribeAddressBarFocusIntent,
} from '@renderer/features/navigation/lib/address-bar-focus-intent'
import { useFindInPageSession } from '@renderer/features/shell/hooks/use-find-in-page-session'
import {
  FIND_COMMAND_EVENT,
  type FindCommand,
} from '@renderer/features/shell/lib/find-in-page-result'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  clampSidebarWidth,
  getMinimumSidebarWidth,
  MAX_SIDEBAR_WIDTH_PX,
  readPersistedSidebarWidth,
  writePersistedSidebarWidth,
} from '@renderer/features/tabs/lib/sidebar-width'
import type { TabSlotNode } from '@renderer/features/tabs/lib/tab-slots'
import { useAppearance } from '@renderer/shared/hooks/use-appearance'
import {
  getCachedFaviconDataUri,
  getFaviconCacheSnapshot,
  subscribeFaviconCache,
} from '@renderer/shared/lib/favicon-cache'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/browser-shortcuts-provider'
import {
  WEBSITE_KEYBINDING_EVENT,
  type WebsiteKeybindingEventDetail,
} from '@renderer/lib/shortcuts/keybindings-state'
import { resolveProfileColor } from '@shared/profiles/palette'
import {
  NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT,
  type NativeBrowserShellIntent,
  type NativeBrowserShellState,
  type NativeBrowserShellTabSlotNode,
} from '@shared/native-shell/contracts'

function createShellId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `native-browser-shell:${crypto.randomUUID()}`
  }
  return `native-browser-shell:${Date.now()}:${Math.random().toString(36).slice(2)}`
}

interface NativeBrowserShellProps {
  sidebarCollapsed: boolean
  onToggleSidebar: () => void
  onUnavailable: (reason: string) => void
}

function readCssPixels(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : fallback
}

function readCssDurationMilliseconds(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value)) return fallback
  return raw.endsWith('s') && !raw.endsWith('ms') ? value * 1_000 : value
}

function toNativeTabSlotNode(node: TabSlotNode): NativeBrowserShellTabSlotNode {
  if (node.kind === 'leaf') return { kind: 'leaf', id: node.id, tabId: node.tabId }
  return {
    kind: 'split',
    id: node.id,
    axis: node.axis,
    children: node.children.map(toNativeTabSlotNode),
    ...(node.sizes ? { sizes: [...node.sizes] } : {}),
  }
}

export function NativeBrowserShell({
  sidebarCollapsed,
  onToggleSidebar,
  onUnavailable,
}: NativeBrowserShellProps) {
  const {
    tabs,
    tabGroups,
    tabSlots,
    splitLayout,
    activeTabId,
    activeWebContents,
    addTab,
    addTabToRight,
    addTabToGroupRight,
    duplicateTab,
    removeTab,
    closeOtherTabs,
    closeTabsToRight,
    reorderTabEntryBlock,
    reorderTabGroup,
    moveTabToSidebarSlot,
    setActiveTab,
    splitTabWithNewTab,
    separateTabFromSplit,
    moveSplitTab,
    createGroupWithTab,
    renameTabGroup,
    toggleTabGroupCollapsed,
    setTabGroupPinned,
    ungroupTabGroup,
    setTabPinned,
    setTabMuted,
    deleteTabGroup,
    loadAddress,
    goBack,
    goForward,
    reload,
  } = useTabs()
  const currentProfile = useCurrentProfile()
  const { isDark } = useAppearance()
  const shellIdRef = React.useRef(createShellId())
  const viewportRef = React.useRef<ElectronWebContentsViewport | null>(null)
  const viewportAnchorRef = React.useRef<HTMLDivElement | null>(null)
  const legacyViewportRef = React.useRef<ContentViewElement | null>(null)
  const [legacyViewport, setLegacyViewport] = React.useState<ContentViewElement | null>(null)
  const [usesLegacyViewport, setUsesLegacyViewport] = React.useState(false)
  const [reducedMotion, setReducedMotion] = React.useState(() =>
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true,
  )
  const shownRef = React.useRef(false)
  const unavailableRef = React.useRef(false)
  const faviconCacheVersion = React.useSyncExternalStore(
    subscribeFaviconCache,
    getFaviconCacheSnapshot,
    getFaviconCacheSnapshot,
  )

  const sidebarMinimumWidth = getMinimumSidebarWidth(
    window.browserShell.platform.macOSMajorVersion,
  )
  const [sidebarWidth, setSidebarWidth] = React.useState(() =>
    readPersistedSidebarWidth(sidebarMinimumWidth),
  )
  const nativeMetrics = React.useMemo(() => ({
    sidebarWidth,
    sidebarMinimumWidth,
    sidebarMaximumWidth: MAX_SIDEBAR_WIDTH_PX,
    toolbarHeight: readCssPixels('--window-titlebar-height', NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT),
    sidebarHeaderHeight: readCssPixels('--window-titlebar-height', NATIVE_BROWSER_SHELL_TOOLBAR_HEIGHT),
    listTopInset: 8,
    listBottomInset: 4,
    normalLeftInset: readCssPixels('--tabs-sidebar-row-left-inset', 8),
    normalRightInset: readCssPixels('--tabs-sidebar-row-right-inset', 2),
    groupedLeftInset: 32,
    groupedRightInset: readCssPixels('--tabs-sidebar-group-tab-right-inset', 6),
    groupHeaderRightInset: readCssPixels('--tabs-sidebar-group-header-right-inset', 8),
    rowHeight: readCssPixels('--sidebar-row-height', 34),
    rowSpacing: readCssPixels('--sidebar-row-gap', 4),
    rowCornerRadius: readCssPixels('--sidebar-group-radius', 12),
    groupHeaderHeight: readCssPixels('--sidebar-grouped-row-height', 34),
    pinnedTileHeight: readCssPixels('--tabs-sidebar-pinned-tile-height', 40),
    pinnedTileMinimumWidth: readCssPixels('--tabs-sidebar-pinned-tile-min-width', 50),
    pinnedTileSpacing: readCssPixels('--tabs-sidebar-pinned-grid-gap', 6),
    pinnedTileCornerRadius: readCssPixels('--tabs-sidebar-pinned-radius', 11),
    pinnedSectionBottomInset: 6,
  }), [sidebarMinimumWidth, sidebarWidth])
  const nativeMotion = React.useMemo(() => ({
    rowDurationMilliseconds: readCssDurationMilliseconds('--sidebar-motion-row-duration', 200),
    fastDurationMilliseconds: readCssDurationMilliseconds('--sidebar-motion-fast-duration', 120),
    collapseDurationMilliseconds: readCssDurationMilliseconds('--sidebar-motion-collapse-duration', 220),
    springResponse: 0.3,
    springDampingRatio: 0.82,
    dragLiftScale: 1.015,
    dragLiftShadowOpacity: 0.18,
    reducedMotion,
  }), [reducedMotion])
  const activeUrl = activeWebContents?.url
    ?? tabs.find((tab) => tab.tabId === activeTabId)?.url
    ?? ''
  const dispatchFindCommand = React.useCallback((command: FindCommand) => {
    window.dispatchEvent(new CustomEvent(FIND_COMMAND_EVENT, { detail: { command } }))
  }, [])
  const getContentContainer = React.useCallback(() => viewportAnchorRef.current, [])

  useBrowserShortcut('page.find', () => dispatchFindCommand('open'))
  useBrowserShortcut('page.find-next', () => dispatchFindCommand('next'))
  useBrowserShortcut('page.find-prev', () => dispatchFindCommand('previous'))
  useFindInPageSession({
    webContents: activeWebContents,
    contentViewElement: legacyViewport,
    getContentContainer,
    url: activeUrl,
  })

  const setLegacyViewportNode = React.useCallback((node: ContentViewElement | null) => {
    legacyViewportRef.current = node
    setLegacyViewport(node)
  }, [])

  const focusActiveViewport = React.useCallback(() => {
    if (viewportRef.current) {
      viewportRef.current.focus()
      return
    }
    legacyViewportRef.current?.focusGuest?.()
  }, [])

  const reportUnavailable = React.useCallback(
    (reason: string) => {
      if (unavailableRef.current) return
      unavailableRef.current = true
      onUnavailable(reason)
    },
    [onUnavailable],
  )

  const state = React.useMemo<NativeBrowserShellState>(() => {
    // Re-read cached data URIs whenever Chromium resolves another favicon.
    void faviconCacheVersion
    const profileColor = resolveProfileColor(currentProfile)
    const activeTab = tabs.find((tab) => tab.tabId === activeTabId) ?? null
    const activeTitle = activeTab ? getBrowserTabChromeTitle(activeTab) : ''
    const internalAddress = activeUrl.startsWith('radius://') || activeUrl === 'about:blank'
    return {
      shellId: shellIdRef.current,
      profileName: currentProfile?.name || 'Profile',
      accentColor: profileColor.hex,
      dark: isDark,
      sidebarCollapsed,
      activeTabId,
      activeUrl,
      activeAddressDisplayValue: internalAddress ? activeTitle : activeUrl,
      activeAddressEditValue: internalAddress ? '' : activeUrl,
      canGoBack: activeWebContents?.canGoBack === true,
      canGoForward: activeWebContents?.canGoForward === true,
      loading: activeWebContents?.loading === true,
      tabs: tabs.map((tab) => ({
        tabId: tab.tabId,
        title: getBrowserTabChromeTitle(tab),
        url: tab.url,
        active: tab.tabId === activeTabId,
        pinned: tab.pinned,
        loading: tab.loading,
        audible: tab.audible,
        muted: tab.muted,
        favicons: (() => {
          const favicon = getCachedFaviconDataUri(tab.favicons[0])
          return favicon ? [favicon] : []
        })(),
      })),
      tabGroups: tabGroups.map((group) => ({
        id: group.id,
        name: group.name,
        tabIds: [...group.tabIds],
        collapsed: group.collapsed,
        ...(group.color ? { color: group.color } : {}),
        pinned: group.pinned === true,
        ...(group.kind ? { kind: group.kind } : {}),
        managed: group.managed === true,
      })),
      splitLayout: {
        slots: splitLayout.slots.map((slot) => ({
          id: slot.id,
          root: toNativeTabSlotNode(slot.root),
        })),
        activeSlotId: splitLayout.activeSlotId,
        focusedCellId: splitLayout.focusedCellId,
      },
      metrics: nativeMetrics,
      motion: nativeMotion,
    }
  }, [
    activeTabId,
    activeUrl,
    activeWebContents,
    currentProfile,
    faviconCacheVersion,
    isDark,
    nativeMetrics,
    nativeMotion,
    sidebarCollapsed,
    splitLayout,
    tabGroups,
    tabs,
  ])
  const latestStateRef = React.useRef(state)
  latestStateRef.current = state

  const actionsRef = React.useRef({
    activeTabId,
    activeWebContents,
    tabs,
    tabGroups,
    tabSlots,
    addTab,
    addTabToRight,
    addTabToGroupRight,
    duplicateTab,
    removeTab,
    closeOtherTabs,
    closeTabsToRight,
    reorderTabEntryBlock,
    reorderTabGroup,
    moveTabToSidebarSlot,
    setActiveTab,
    splitTabWithNewTab,
    separateTabFromSplit,
    moveSplitTab,
    createGroupWithTab,
    renameTabGroup,
    toggleTabGroupCollapsed,
    setTabGroupPinned,
    ungroupTabGroup,
    setTabPinned,
    setTabMuted,
    deleteTabGroup,
    loadAddress,
    goBack,
    goForward,
    reload,
    onToggleSidebar,
  })
  actionsRef.current = {
    activeTabId,
    activeWebContents,
    tabs,
    tabGroups,
    tabSlots,
    addTab,
    addTabToRight,
    addTabToGroupRight,
    duplicateTab,
    removeTab,
    closeOtherTabs,
    closeTabsToRight,
    reorderTabEntryBlock,
    reorderTabGroup,
    moveTabToSidebarSlot,
    setActiveTab,
    splitTabWithNewTab,
    separateTabFromSplit,
    moveSplitTab,
    createGroupWithTab,
    renameTabGroup,
    toggleTabGroupCollapsed,
    setTabGroupPinned,
    ungroupTabGroup,
    setTabPinned,
    setTabMuted,
    deleteTabGroup,
    loadAddress,
    goBack,
    goForward,
    reload,
    onToggleSidebar,
  }

  React.useLayoutEffect(() => {
    const namespace = window.webContents
    if (!namespace || typeof namespace.createViewport !== 'function') {
      setUsesLegacyViewport(true)
      return
    }
    let viewport: ElectronWebContentsViewport
    try {
      viewport = namespace.createViewport()
    } catch (error) {
      console.warn(
        '[native-browser-shell] standalone viewport unavailable; using contentview compatibility path',
        error,
      )
      setUsesLegacyViewport(true)
      return
    }
    viewportRef.current = viewport
    viewport.setCornerRadii({ topLeft: 8 })
    return () => {
      viewport.destroy()
      viewportRef.current = null
    }
  }, [reportUnavailable])

  React.useLayoutEffect(() => {
    const syncBounds = () => {
      viewportRef.current?.setBounds({
        x: sidebarCollapsed ? 0 : nativeMetrics.sidebarWidth,
        y: nativeMetrics.toolbarHeight,
        width: Math.max(0, window.innerWidth - (sidebarCollapsed ? 0 : nativeMetrics.sidebarWidth)),
        height: Math.max(0, window.innerHeight - nativeMetrics.toolbarHeight),
      })
    }
    syncBounds()
    window.addEventListener('resize', syncBounds)
    return () => window.removeEventListener('resize', syncBounds)
  }, [nativeMetrics.sidebarWidth, nativeMetrics.toolbarHeight, sidebarCollapsed])

  React.useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    if (!media) return
    const updatePreference = () => setReducedMotion(media.matches)
    media.addEventListener('change', updatePreference)
    return () => media.removeEventListener('change', updatePreference)
  }, [])

  React.useEffect(() => {
    if (!activeWebContents || activeWebContents.isDestroyed) return
    const handleIpcMessage = (event: Event) => {
      const ipcEvent = event as Event & {
        channel?: string
        args?: unknown
        detail?: { channel?: string; args?: unknown }
      }
      const channel = ipcEvent.channel ?? ipcEvent.detail?.channel
      if (channel !== 'browser-shell:keybinding-event') return
      const rawPayload = ipcEvent.args ?? ipcEvent.detail?.args
      const payload = (Array.isArray(rawPayload) ? rawPayload[0] : rawPayload) as
        | WebsiteKeybindingEventDetail
        | undefined
      if (!payload?.accelerator) return
      window.dispatchEvent(
        new CustomEvent<WebsiteKeybindingEventDetail>(WEBSITE_KEYBINDING_EVENT, {
          detail: {
            accelerator: payload.accelerator,
            defaultPrevented: Boolean(payload.defaultPrevented),
          },
        }),
      )
    }
    activeWebContents.addEventListener?.('ipc-message', handleIpcMessage)
    return () => activeWebContents.removeEventListener?.('ipc-message', handleIpcMessage)
  }, [activeWebContents])

  React.useLayoutEffect(() => {
    if (!legacyViewport) return
    legacyViewport.setFirstMouseBehavior?.('focus-and-forward')
    return () => {
      try {
        if (legacyViewport.getBoundWebContentsId?.()) {
          void legacyViewport.unbindWebContents()
        }
      } catch {
        // The custom element may already have torn down its native viewport.
      }
    }
  }, [legacyViewport])

  React.useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      if (!legacyViewport) return
      if (!activeWebContents || activeWebContents.isDestroyed) {
        if (legacyViewport.getBoundWebContentsId?.()) {
          void legacyViewport.unbindWebContents()
        }
        return
      }
      let cancelled = false
      try {
        void legacyViewport.bindWebContents(activeWebContents).catch((error) => {
          if (!cancelled) {
            reportUnavailable(error instanceof Error ? error.message : String(error))
          }
        })
      } catch (error) {
        reportUnavailable(error instanceof Error ? error.message : String(error))
      }
      return () => {
        cancelled = true
      }
    }
    if (!activeWebContents || activeWebContents.isDestroyed) {
      viewport.setVisible(false)
      if (viewport.boundWebContentsId !== null) viewport.unbind()
      return
    }

    let cancelled = false
    viewport.setVisible(true)
    void viewport.bind(activeWebContents)
      .then((result) => {
        if (cancelled || result.success) return
        reportUnavailable(result.error || 'Failed to bind the active browser tab.')
      })
      .catch((error) => {
        if (!cancelled) {
          reportUnavailable(error instanceof Error ? error.message : String(error))
        }
      })
    return () => {
      cancelled = true
    }
  }, [activeWebContents, legacyViewport, reportUnavailable])

  React.useEffect(() => {
    if (unavailableRef.current) return
    const shellId = shellIdRef.current
    const handleIntent = (intent: NativeBrowserShellIntent) => {
      if (intent.shellId !== shellId) return
      const actions = actionsRef.current
      switch (intent.action) {
        case 'activate-tab':
          void actions.setActiveTab(intent.tabId).then(focusActiveViewport)
          break
        case 'close-tab':
          void actions.removeTab(intent.tabId).then(focusActiveViewport)
          break
        case 'new-tab':
          void actions.addTab()
          break
        case 'toggle-sidebar':
          actions.onToggleSidebar()
          break
        case 'resize-sidebar': {
          const width = clampSidebarWidth(intent.width, sidebarMinimumWidth)
          setSidebarWidth(width)
          writePersistedSidebarWidth(width)
          break
        }
        case 'go-back':
          actions.goBack({ tabId: actions.activeTabId })
          break
        case 'go-forward':
          actions.goForward({ tabId: actions.activeTabId })
          break
        case 'reload':
          actions.reload({ tabId: actions.activeTabId })
          break
        case 'stop':
          actions.activeWebContents?.stop()
          break
        case 'navigate':
          void actions
            .loadAddress(intent.value, { tabId: actions.activeTabId })
            .then(focusActiveViewport)
          break
        case 'tab-command': {
          const tabIndex = actions.tabs.findIndex((tab) => tab.tabId === intent.tabId)
          switch (intent.command) {
            case 'new-tab-right':
              void actions.addTabToRight(intent.tabId)
              break
            case 'duplicate':
              void actions.duplicateTab(intent.tabId)
              break
            case 'pin':
              actions.setTabPinned(intent.tabId, true)
              break
            case 'unpin':
              actions.setTabPinned(intent.tabId, false)
              break
            case 'mute':
              actions.setTabMuted(intent.tabId, true)
              break
            case 'unmute':
              actions.setTabMuted(intent.tabId, false)
              break
            case 'new-group':
              actions.createGroupWithTab(intent.tabId)
              break
            case 'split':
              void actions.setActiveTab(intent.tabId).then(() => actions.splitTabWithNewTab('right'))
              break
            case 'separate-split':
              void actions.separateTabFromSplit(intent.tabId)
              break
            case 'move-left':
            case 'move-right': {
              const splitSlot = actions.tabSlots.find((slot) =>
                slot.leaves.some((leaf) => leaf.tabId === intent.tabId),
              )
              if (splitSlot && splitSlot.leaves.length > 1) {
                void actions.moveSplitTab(intent.tabId, intent.command === 'move-left' ? 'left' : 'right')
              } else if (tabIndex >= 0) {
                actions.reorderTabEntryBlock(
                  intent.tabId,
                  Math.max(0, Math.min(actions.tabs.length - 1, tabIndex + (intent.command === 'move-left' ? -1 : 1))),
                )
              }
              break
            }
            case 'close-others':
              void actions.closeOtherTabs(intent.tabId)
              break
            case 'close-to-right':
              void actions.closeTabsToRight(intent.tabId)
              break
            case 'close':
              void actions.removeTab(intent.tabId)
              break
          }
          break
        }
        case 'group-command': {
          const group = actions.tabGroups.find((candidate) => candidate.id === intent.groupId)
          if (!group) break
          switch (intent.command) {
            case 'toggle-collapsed':
              actions.toggleTabGroupCollapsed(group.id)
              break
            case 'new-tab-in-group':
              void actions.addTabToGroupRight(group.id)
              break
            case 'rename-group':
              if (intent.value?.trim()) actions.renameTabGroup(group.id, intent.value)
              break
            case 'pin-group':
              actions.setTabGroupPinned(group.id, true)
              break
            case 'unpin-group':
              actions.setTabGroupPinned(group.id, false)
              break
            case 'ungroup':
              actions.ungroupTabGroup(group.id)
              break
            case 'close-group':
              if (group.managed) {
                for (const tabId of group.tabIds) void actions.removeTab(tabId)
              } else {
                actions.deleteTabGroup(group.id)
              }
              break
          }
          break
        }
        case 'reorder-tab': {
          const targetIndex = actions.tabs.findIndex((tab) => tab.tabId === intent.targetTabId)
          if (targetIndex < 0) break
          void actions.moveTabToSidebarSlot(
            [intent.tabId],
            targetIndex,
            intent.targetGroupId
              ? {
                  groupId: intent.targetGroupId,
                  ...(intent.targetGroupTabIndex === null
                    ? {}
                    : { tabIndex: intent.targetGroupTabIndex }),
                }
              : null,
          )
          break
        }
        case 'reorder-group':
          actions.reorderTabGroup(intent.groupId, intent.index)
          break
      }
    }

    const unsubscribe = window.browserShell.onNativeBrowserShellIntent(handleIntent)
    let cancelled = false
    void window.browserShell.showNativeBrowserShell(state)
      .then((shown) => {
        if (cancelled) return
        shownRef.current = shown
        if (!shown) {
          reportUnavailable('The native browser shell could not attach to this window.')
          return
        }
        void window.browserShell.updateNativeBrowserShell(latestStateRef.current)
      })
      .catch((error) => {
        if (!cancelled) {
          reportUnavailable(error instanceof Error ? error.message : String(error))
        }
      })

    return () => {
      cancelled = true
      unsubscribe()
      shownRef.current = false
      void window.browserShell.hideNativeBrowserShell(shellId)
    }
    // The initial snapshot is followed by the update effect below. Recreating
    // the native hierarchy for every tab mutation would disrupt AppKit focus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusActiveViewport])

  React.useEffect(() => {
    if (unavailableRef.current || !shownRef.current) return
    void window.browserShell.updateNativeBrowserShell(state)
  }, [state])

  React.useEffect(() => {
    const focusAddress = async (requestId?: number) => {
      if (unavailableRef.current || !shownRef.current) return false
      const focused = await window.browserShell.focusNativeBrowserShellAddress(shellIdRef.current)
      if (focused && typeof requestId === 'number') {
        consumeAddressBarFocusIntent(activeTabId, requestId)
      }
      return focused
    }
    const consumePendingFocus = () => {
      const intent = peekAddressBarFocusIntent()
      if (!intent || intent.targetTabId !== activeTabId) return
      void focusAddress(intent.requestId)
    }
    const handleFocusActiveAddressBar = (event: Event) => {
      const targetTabId = (event as CustomEvent<{ targetTabId?: number }>).detail?.targetTabId
      if (typeof targetTabId === 'number' && targetTabId !== activeTabId) return
      void focusAddress()
    }

    const unsubscribe = subscribeAddressBarFocusIntent(consumePendingFocus)
    window.addEventListener('browser-shell:focus-active-address-bar', handleFocusActiveAddressBar)
    consumePendingFocus()
    return () => {
      unsubscribe()
      window.removeEventListener('browser-shell:focus-active-address-bar', handleFocusActiveAddressBar)
    }
  }, [activeTabId])

  const viewportStyle: React.CSSProperties = {
    position: 'fixed',
    left: sidebarCollapsed ? 0 : nativeMetrics.sidebarWidth,
    top: nativeMetrics.toolbarHeight,
    width: `calc(100vw - ${sidebarCollapsed ? 0 : nativeMetrics.sidebarWidth}px)`,
    height: `calc(100vh - ${nativeMetrics.toolbarHeight}px)`,
    borderTopLeftRadius: 8,
  }

  return (
    <>
      <div
        ref={viewportAnchorRef}
        aria-hidden="true"
        style={{ ...viewportStyle, pointerEvents: 'none' }}
      />
      {usesLegacyViewport ? (
      <contentview
        ref={setLegacyViewportNode}
        webcontents-only=""
        firstmousebehavior="focus-and-forward"
        aria-hidden="true"
        style={{
          ...viewportStyle,
          display: activeWebContents && !activeWebContents.isDestroyed ? 'block' : 'none',
        }}
      />
      ) : null}
    </>
  )
}

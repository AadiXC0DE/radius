import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Toaster } from 'sonner'
import { ProfilesProvider } from '@renderer/features/profiles/context/profiles-context'
import { useProfiles } from '@renderer/features/profiles/hooks/use-profiles'
import { useCurrentProfile } from '@renderer/features/profiles/hooks/use-current-profile'
import BrowserFrame from '@renderer/features/shell/components/browser-frame'
import { useLayoutDebug } from '@renderer/shared/hooks/use-layout-debug'
import { AppearanceProvider, useAppearance } from '@renderer/shared/hooks/use-appearance'
import { ChatPanelProvider, useChatPanelSurfaceState } from '@renderer/features/chat/context/chat-panel-context'
import { ChatConversationsProvider } from '@renderer/features/chat/context/chat-conversations-context'
import { BrowserShellChatHostProvider } from '@renderer/features/chat/host/browser-shell-chat-host'
import { ChatSidePanel } from '@renderer/features/chat/components/chat-side-panel'
import { NativeBrowserShell } from '@renderer/features/native-shell/native-browser-shell'
import { TwoPaneLayout } from '@renderer/features/shell/components/two-pane-layout'
import { TabsBar } from '@renderer/features/tabs/components/tabs-bar'
import { TabsSidebar } from '@renderer/features/tabs/components/tabs-sidebar'
import {
  TabsContextProvider,
  useTabsBar,
  useTabsFrame,
} from '@renderer/features/tabs/context/tabs-context'
import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
} from '@renderer/shared/lib/favicon-cache'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import { useTabLayoutPreference } from '@renderer/features/tabs/hooks/use-tab-layout-preference'
import { useFocusModeTabsOverlayGate } from '@renderer/features/sidebar-overlay/hooks/use-focus-mode-tabs-overlay-gate'
import { resolvePageTopBarTint } from '@renderer/features/shell/lib/page-topbar-tint'
import {
  getCachedPageTopBarTintColor,
  rememberPageTopBarTintColor,
} from '@renderer/features/shell/lib/page-topbar-tint-cache'
import { BrowserShortcutsProvider } from '@renderer/lib/shortcuts/browser-shortcuts-provider'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import { recordBenchmarkSample } from '@renderer/features/tabs/lib/benchmark-diagnostics'
import {
  applyTabSearchPopoverResponse,
  buildTabSearchPopoverEntries,
  loadTabSearchRecentlyClosedEntries,
  prefetchTabSearchFavicons,
} from '@renderer/features/tabs/lib/tab-search-menu'
import { resolveProfileColor } from '@shared/profiles/palette'
import { usesExpandedMacOSTitlebarSpacing } from '@shared/platform/macos-version'
import { buildProfileFrameStyle } from '@renderer/features/profiles/lib/profile-frame-style'
import type { PwaWindowContext } from '@shared/pwa/contracts'
import type { BrowserShortcutId } from '@shared/shortcuts/contracts'
import { AuthGate } from './AuthGate'

const SIDEBAR_OVERLAY_PROMPT_ID = 'sidebar-overlay:hover'
const NATIVE_BROWSER_SHELL_ENABLED = import.meta.env.VITE_RADIUS_NATIVE_SHELL === '1'

function generateSidebarOverlayTabSearchPromptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sidebar-overlay:tab-search:${crypto.randomUUID()}`
  }
  return `sidebar-overlay:tab-search:${Math.random().toString(36).slice(2)}-${Date.now()}`
}

type SidebarOverlaySnapshotTab = {
  active?: boolean
  faviconDataUri?: string | null
  favicons?: string[]
  leaves?: SidebarOverlaySnapshotTab[]
  title?: string
}

const handleBenchmarkProfilerRender: React.ProfilerOnRenderCallback = (
  id,
  phase,
  actualDuration,
  baseDuration,
  startTime,
  commitTime,
) => {
  if (window.__browserShellBenchmarkProfilerEnabled !== true) return
  recordBenchmarkSample(`reactProfiler.${id}.${phase}`, actualDuration, {
    baseDuration,
    startTime,
    commitTime,
  })
}

function BrowserBenchmarkProfiler({
  children,
  id,
}: {
  children: React.ReactNode
  id: string
}) {
  return (
    <React.Profiler id={id} onRender={handleBenchmarkProfilerRender}>
      {children}
    </React.Profiler>
  )
}

function loadImageForSnapshot(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => resolve(null)
    image.src = src
  })
}

async function buildSidebarOverlayTabSnapshotDataUrl(
  tab: SidebarOverlaySnapshotTab | undefined,
  rect: { width: number; height: number },
): Promise<string | undefined> {
  if (!tab) return undefined
  const width = Math.max(1, Math.round(rect.width))
  const height = Math.max(1, Math.round(rect.height))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return undefined

  const frame = document.querySelector<HTMLElement>('.window-frame')
  const frameStyles = frame ? window.getComputedStyle(frame) : null
  const rootStyles = window.getComputedStyle(document.documentElement)
  const cssColor = (name: string, fallback: string) => {
    const value =
      frameStyles?.getPropertyValue(name).trim() ||
      rootStyles.getPropertyValue(name).trim()
    return value || fallback
  }

  const active = Boolean(tab.active)
  const activeBg = document.documentElement.classList.contains('dark')
    ? cssColor('--theme-surface-panel', 'rgba(60, 60, 65, 0.95)')
    : '#ffffff'
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = active
    ? activeBg
    : cssColor('--window-c-tab-hover-bg', 'rgba(255, 255, 255, 0.5)')
  ctx.beginPath()
  ctx.roundRect(0, 0, width, height, 8)
  ctx.fill()

  const drawCloseIcon = (centerX: number, centerY: number) => {
    ctx.save()
    ctx.strokeStyle = active
      ? cssColor('--window-c-tab-active-text', '#000000')
      : cssColor('--window-c-tab-inactive-text', '#000000')
    ctx.globalAlpha = 0.7
    ctx.lineWidth = 1.5
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(centerX - 3, centerY - 3)
    ctx.lineTo(centerX + 3, centerY + 3)
    ctx.moveTo(centerX + 3, centerY - 3)
    ctx.lineTo(centerX - 3, centerY + 3)
    ctx.stroke()
    ctx.restore()
  }

  const drawFavicon = async (
    snapshotTab: SidebarOverlaySnapshotTab,
    x: number,
    y: number,
    tileRadius: number,
  ) => {
    const favicon = snapshotTab.favicons?.[0]
    const faviconDataUri =
      snapshotTab.faviconDataUri ??
      getCachedFaviconDataUri(favicon) ??
      await ensureFaviconDataUri(favicon)
    const image = faviconDataUri ? await loadImageForSnapshot(faviconDataUri) : null
    if (image) {
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x + 1, y + 1, 16, 16, 3)
      ctx.clip()
      ctx.drawImage(image, x + 1, y + 1, 16, 16)
      ctx.restore()
      return
    }

    ctx.fillStyle = snapshotTab.active
      ? cssColor('--window-c-tab-active-favicon-bg', 'rgba(0, 0, 0, 0.08)')
      : cssColor('--window-c-tab-favicon-bg', 'rgba(0, 0, 0, 0.06)')
    ctx.beginPath()
    ctx.roundRect(x, y, 18, 18, tileRadius)
    ctx.fill()
    ctx.fillStyle = 'rgba(0,0,0,0.28)'
    ctx.beginPath()
    ctx.arc(x + 9, y + 9, 6, 0, Math.PI * 2)
    ctx.fill()
  }

  const leaves = tab.leaves?.filter(Boolean) ?? []
  if (leaves.length > 1) {
    const gap = 2
    const groupX = 8
    const groupWidth = Math.max(1, width - groupX * 2)
    const segmentWidth = (groupWidth - gap * (leaves.length - 1)) / leaves.length
    const iconY = Math.max(0, Math.round((height - 18) / 2))

    for (let index = 0; index < leaves.length; index++) {
      const leaf = leaves[index]
      const segmentX = groupX + index * (segmentWidth + gap)
      const contentInsetLeft = index === 0 ? 0 : 4
      await drawFavicon(leaf, segmentX + contentInsetLeft, iconY, 3)

      const titleX = segmentX + contentInsetLeft + 18 + 4
      const closeCenterX = segmentX + segmentWidth - 11
      ctx.fillStyle = active
        ? cssColor('--window-c-tab-active-text', '#000000')
        : cssColor('--window-c-tab-inactive-text', '#000000')
      ctx.font = '12px system-ui'
      ctx.textBaseline = 'middle'
      ctx.save()
      ctx.beginPath()
      ctx.rect(titleX, 0, Math.max(1, closeCenterX - titleX - 8), height)
      ctx.clip()
      ctx.fillText(leaf.title || 'New Tab', titleX, height / 2)
      ctx.restore()
      drawCloseIcon(closeCenterX, height / 2)
    }

    try {
      return canvas.toDataURL('image/png')
    } catch {
      return undefined
    }
  }

  const iconY = Math.max(0, Math.round((height - 16) / 2))
  const favicon = tab.favicons?.[0]
  const faviconDataUri = tab.faviconDataUri ?? getCachedFaviconDataUri(favicon) ?? await ensureFaviconDataUri(favicon)
  const image = faviconDataUri ? await loadImageForSnapshot(faviconDataUri) : null
  const tileX = 8
  const tileY = Math.max(0, Math.round((height - 18) / 2))
  if (image) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(9, iconY, 16, 16, 3)
    ctx.clip()
    ctx.drawImage(image, 9, iconY, 16, 16)
    ctx.restore()
  } else {
    ctx.fillStyle = active
      ? cssColor('--window-c-tab-active-favicon-bg', 'rgba(0, 0, 0, 0.08)')
      : cssColor('--window-c-tab-favicon-bg', 'rgba(0, 0, 0, 0.06)')
    ctx.beginPath()
    ctx.roundRect(tileX, tileY, 18, 18, 4)
    ctx.fill()
    ctx.fillStyle = 'rgba(0,0,0,0.28)'
    ctx.beginPath()
    ctx.arc(17, Math.round(height / 2), 6, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.fillStyle = active
    ? cssColor('--window-c-tab-active-text', '#000000')
    : cssColor('--window-c-tab-inactive-text', '#000000')
  ctx.font = '12px system-ui'
  ctx.textBaseline = 'middle'
  ctx.fillText(getBrowserTabChromeTitle(tab), 34, height / 2)
  try {
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}

function isCssHexColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
}

function buildPwaFrameStyle(
  baseStyle: React.CSSProperties,
  context: PwaWindowContext,
): React.CSSProperties {
  if (context.mode !== 'pwa') return baseStyle
  const themeColor = isCssHexColor(context.themeColor) ? context.themeColor : undefined
  const backgroundColor = isCssHexColor(context.backgroundColor) ? context.backgroundColor : undefined
  return {
    ...baseStyle,
    ...(themeColor
      ? {
          ['--pwa-theme-color' as string]: themeColor,
          ['--profile-color' as string]: themeColor,
          ['--profile-loader-color' as string]: themeColor,
        }
      : {}),
    ...(backgroundColor
      ? {
          ['--pwa-background-color' as string]: backgroundColor,
          ['--pane-bg' as string]: backgroundColor,
          ['--pane-bg-solid' as string]: backgroundColor,
        }
      : {}),
  }
}

function SidebarOverlayTabSearchShortcut({ onTrigger }: { onTrigger: () => void }) {
  useBrowserShortcut('tabs.search', onTrigger)
  return null
}

function SidebarOverlayEntryPoints({ enabled }: { enabled: boolean }) {
  return enabled ? <SidebarOverlayEntryPointsInner /> : null
}

const ACTIVE_PAGE_TINT_FRAME_VARS = [
  '--window-c-tab-active-bg',
  '--window-c-tab-active-text',
  '--window-c-tab-active-favicon-bg',
] as const

function ActivePageTintFrameSync({ enabled }: { enabled: boolean }) {
  const { activeTabId, getWebContentsById, tabs } = useTabsFrame()
  const activeWebContents = getWebContentsById(activeTabId)
  const activeTab = React.useMemo(
    () => tabs.find((tab) => tab.tabId === activeTabId) ?? null,
    [activeTabId, tabs],
  )
  const activeWebContentsTab = activeWebContents ? activeTab : null
  const tintTab = activeWebContentsTab ?? activeTab
  const activePageTintUrl = activeWebContents?.url || tintTab?.url || null
  const activeWebContentsTopEdgeColor =
    typeof activeWebContents?.topEdgeColor === 'string'
      ? activeWebContents.topEdgeColor
      : null
  const sampledActivePageTintColor =
    typeof tintTab?.topEdgeColor === 'string'
      ? tintTab.topEdgeColor
      : activeWebContentsTopEdgeColor
  const cachedActivePageTintColor = React.useMemo(
    () => getCachedPageTopBarTintColor(activePageTintUrl),
    [activePageTintUrl],
  )
  React.useEffect(() => {
    rememberPageTopBarTintColor(activePageTintUrl, sampledActivePageTintColor)
  }, [activePageTintUrl, sampledActivePageTintColor])
  const pageTint = React.useMemo(
    () => resolvePageTopBarTint(
      sampledActivePageTintColor ?? cachedActivePageTintColor,
      activePageTintUrl,
    ),
    [activePageTintUrl, cachedActivePageTintColor, sampledActivePageTintColor],
  )

  React.useLayoutEffect(() => {
    const frame = document.querySelector<HTMLElement>('.window-frame')
    if (!frame) return

    const clearTint = () => {
      frame.removeAttribute('data-page-topbar-tint')
      for (const name of ACTIVE_PAGE_TINT_FRAME_VARS) {
        frame.style.removeProperty(name)
      }
    }

    clearTint()
    if (!enabled || !pageTint) return clearTint

    frame.setAttribute('data-page-topbar-tint', 'true')
    frame.style.setProperty('--window-c-tab-active-bg', pageTint.background)
    frame.style.setProperty('--window-c-tab-active-text', pageTint.foregroundColor)
    frame.style.setProperty('--window-c-tab-active-favicon-bg', pageTint.surfaceInput)
    return clearTint
  }, [enabled, pageTint])

  return null
}

function SidebarOverlayEntryPointsInner() {
  const { currentProfile, openProfileWindow } = useProfiles()
  const {
    tabs,
    tabSlots,
    activeTabId,
    activeCellId,
    setActiveTab,
    addTab,
    restoreRecentlyClosedEntry,
    removeTab,
    reorderTabEntryBlock,
    splitTabWithTab,
    beginTabTearOutPreview,
    beginTabTearOutLift,
    returnTabTearOutToDockedReplica,
    cancelTabTearOutPreview,
    commitTabTearOut,
    updateTabTearOutPreview,
    primeTabTearOutPreview,
    discardTabTearOutPrime,
  } = useTabsBar()
  const promptIdRef = React.useRef(SIDEBAR_OVERLAY_PROMPT_ID)
  const overlayVisibleRef = React.useRef(false)
  const showInFlightRef = React.useRef(false)
  const pendingRefreshRef = React.useRef(false)
  const pendingTabSearchOpenRef = React.useRef(false)
  const overlayDragPreviewSessionIdRef = React.useRef<string | null>(null)
  const overlayDragTabIdRef = React.useRef<number | null>(null)
  const overlayDragPendingLiftRef = React.useRef(false)
  const overlayDragPendingUpdateRef = React.useRef<{
    phase: 'reordering' | 'lifting'
    pointer: { x: number; y: number }
    tabRect?: { x: number; y: number; width: number; height: number } | null
  } | null>(null)
  const overlayDragPendingEndRef = React.useRef<{
    tabId: number
    phase?: 'pressed' | 'reordering' | 'lifting' | null
    releasedOutside?: boolean | null
  } | null>(null)

  const finishOverlayDrag = React.useCallback(
    async (
      previewSessionId: string,
      options: {
        tabId: number
        phase?: 'pressed' | 'reordering' | 'lifting' | null
        releasedOutside?: boolean | null
      },
    ) => {
      overlayDragPreviewSessionIdRef.current = null
      overlayDragTabIdRef.current = null
      overlayDragPendingLiftRef.current = false
      overlayDragPendingUpdateRef.current = null
      overlayDragPendingEndRef.current = null

      if (options.phase === 'lifting' && options.releasedOutside) {
        const splitDropDirection = await (window.browserShell as typeof window.browserShell & {
          getTabTearOutSplitIntent: (request: { previewSessionId: string }) => Promise<'left' | 'right' | null>
        }).getTabTearOutSplitIntent({ previewSessionId })
        if (splitDropDirection) {
          await cancelTabTearOutPreview(previewSessionId, { mode: 'discard' })
          await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
          await splitTabWithTab(options.tabId, splitDropDirection, {
            createNewTabForSameSplitDrop: true,
            createNewTabOnSelfDrop: true,
          })
          return
        }
        await commitTabTearOut(previewSessionId, options.tabId)
        return
      }

      if (options.phase === 'reordering') {
        await cancelTabTearOutPreview(previewSessionId, { mode: 'discard' })
        return
      }

      await cancelTabTearOutPreview(previewSessionId)
    },
    [cancelTabTearOutPreview, commitTabTearOut, splitTabWithTab],
  )

  // Build / refresh the native overlay with the current React state.
  //
  // Used both as the initial show on hover-enter AND as the refresh
  // trigger after a tab select / new-tab / close-tab (now that the
  // native panel no longer auto-dismisses on click). The native side
  // recognises a same-`promptId` show as a refresh request and rebuilds
  // its tab rows in place — see `refreshContentsWithPayload:` in
  // `sidebar_overlay_bridge.mm` — so subsequent calls do not flicker
  // the user's hover-peek. We deliberately do NOT pass a `width`: the
  // overlay has its own opinionated width that should not follow the
  // resizable React sidebar.
  const showOrRefreshOverlay = React.useCallback(async (options?: { openTabSearch?: boolean }) => {
    if (showInFlightRef.current) {
      pendingRefreshRef.current = true
      pendingTabSearchOpenRef.current ||= Boolean(options?.openTabSearch)
      return
    }
    showInFlightRef.current = true
    try {
      await Promise.all(tabs.map((tab) => ensureFaviconDataUri(tab.favicons[0])))
      const tabById = new Map(tabs.map((tab) => [tab.tabId, tab]))
      const overlayTabs = tabSlots.length > 0
        ? tabSlots
          .map((slot) => {
            const leaves = slot.leaves
              .map((leaf) => {
                const tab = tabById.get(leaf.tabId)
                if (!tab) return null
                return {
                  cellId: leaf.id,
                  tabId: tab.tabId,
                  title: getBrowserTabChromeTitle(tab),
                  url: tab.url || '',
                  faviconDataUri: getCachedFaviconDataUri(tab.favicons[0]) ?? null,
                  active: leaf.id === activeCellId || tab.tabId === activeTabId,
                }
              })
              .filter((leaf): leaf is NonNullable<typeof leaf> => Boolean(leaf))
            const firstLeaf = leaves[0]
            if (!firstLeaf) return null
            return {
              tabId: firstLeaf.tabId,
              title: firstLeaf.title,
              url: firstLeaf.url,
              faviconDataUri: firstLeaf.faviconDataUri,
              active: leaves.some((leaf) => leaf.active),
              split: leaves.length > 1,
              leaves,
            }
          })
          .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
        : tabs.map((tab) => ({
          tabId: tab.tabId,
          title: getBrowserTabChromeTitle(tab),
          url: tab.url || '',
          faviconDataUri: getCachedFaviconDataUri(tab.favicons[0]) ?? null,
          active: tab.tabId === activeTabId,
        }))
      const didShow = await window.browserShell.showSidebarOverlay({
        promptId: promptIdRef.current,
        activeTabId,
        openTabSearch: Boolean(options?.openTabSearch),
        profileName: currentProfile?.name ?? null,
        tabs: overlayTabs,
      })
      overlayVisibleRef.current = didShow
    } finally {
      showInFlightRef.current = false
      if (pendingRefreshRef.current) {
        const openTabSearch = pendingTabSearchOpenRef.current
        pendingRefreshRef.current = false
        pendingTabSearchOpenRef.current = false
        void showOrRefreshOverlay({ openTabSearch })
      }
    }
  }, [activeCellId, activeTabId, currentProfile?.name, tabSlots, tabs])

  useEffect(() => {
    return window.browserShell.onSidebarOverlayIntent((event) => {
      if (event.promptId !== promptIdRef.current) return
      // Only the explicit dismiss path (mouse exit / explicit hide)
      // marks the overlay as not visible. Tab actions keep the panel
      // open — see the `handleSelect/Close/NewTab` methods in the
      // native bridge — so flipping `overlayVisibleRef` here would
      // disable the auto-refresh effect below right when we need it.
      if (event.action === 'dismiss') {
        overlayVisibleRef.current = false
        return
      }
      if (event.action === 'select' && typeof event.tabId === 'number') {
        void setActiveTab(event.tabId)
        return
      }
      if (event.action === 'new-tab') {
        void addTab()
        return
      }
      if (event.action === 'close-tab' && typeof event.tabId === 'number') {
        void removeTab(event.tabId)
        return
      }
      if (event.action === 'drag-prime' && typeof event.tabId === 'number') {
        overlayDragTabIdRef.current = event.tabId
        overlayDragPreviewSessionIdRef.current = null
        overlayDragPendingLiftRef.current = false
        overlayDragPendingUpdateRef.current = null
        overlayDragPendingEndRef.current = null
        void primeTabTearOutPreview()
        return
      }
      if (
        event.action === 'drag-begin-preview' &&
        typeof event.tabId === 'number' &&
        event.pointer &&
        event.tabRect &&
        (event.phase === 'reordering' || event.phase === 'lifting')
      ) {
        const tabId = event.tabId
        const pointer = event.pointer
        const tabRect = event.tabRect
        const phase = event.phase
        overlayDragTabIdRef.current = tabId
        const draggedSlot = tabSlots.find((slot) =>
          slot.leaves.some((leaf) => leaf.tabId === tabId),
        )
        const draggedTab = tabs.find((tab) => tab.tabId === tabId)
        const draggedSnapshotTab: SidebarOverlaySnapshotTab | undefined =
          draggedSlot && draggedSlot.leaves.length > 1
            ? {
              active: draggedSlot.leaves.some((leaf) => leaf.id === activeCellId || leaf.tabId === activeTabId),
              leaves: draggedSlot.leaves
                .map<SidebarOverlaySnapshotTab | null>((leaf) => {
                  const tab = tabs.find((candidate) => candidate.tabId === leaf.tabId)
                  if (!tab) return null
                  return {
                    active: leaf.id === activeCellId || tab.tabId === activeTabId,
                    favicons: tab.favicons,
                    title: getBrowserTabChromeTitle(tab),
                  }
                })
                .filter((leaf): leaf is SidebarOverlaySnapshotTab => leaf !== null),
            }
            : draggedTab
        void (async () => {
          const tabSnapshotDataUrl = await buildSidebarOverlayTabSnapshotDataUrl(
            draggedSnapshotTab,
            tabRect,
          )
          const result = await beginTabTearOutPreview(tabId, pointer, tabRect, {
            initialPhase: phase,
            orientation: 'vertical',
            tabSnapshotDataUrl,
          })
          overlayDragPreviewSessionIdRef.current = result?.previewSessionId ?? null
          const previewSessionId = result?.previewSessionId
          if (!previewSessionId) return

          if (phase === 'lifting' || overlayDragPendingLiftRef.current) {
            overlayDragPendingLiftRef.current = false
            void beginTabTearOutLift(previewSessionId)
          }

          const pendingUpdate = overlayDragPendingUpdateRef.current
          if (pendingUpdate) {
            overlayDragPendingUpdateRef.current = null
            void updateTabTearOutPreview(previewSessionId, pendingUpdate.pointer, {
              phase: pendingUpdate.phase,
              tabRect: pendingUpdate.tabRect ?? undefined,
            })
          }

          const pendingEnd = overlayDragPendingEndRef.current
          if (pendingEnd) {
            void finishOverlayDrag(previewSessionId, pendingEnd).catch((error) => {
              console.error('[browser-shell] sidebar overlay pending drag-end failed', error)
              void cancelTabTearOutPreview(previewSessionId)
            })
          }
        })()
        return
      }
      if (
        event.action === 'drag-reorder' &&
        typeof event.tabId === 'number' &&
        typeof event.targetIndex === 'number'
      ) {
        // Overlay indexes are entry-aligned (a split row is one item);
        // move the whole block via the entry-index consumer so index
        // bases cannot skew against the live tab strip.
        reorderTabEntryBlock(event.tabId, event.targetIndex)
        return
      }
      if (
        event.action === 'drag-update' &&
        event.pointer &&
        (event.phase === 'reordering' || event.phase === 'lifting')
      ) {
        const pointer = event.pointer
        const phase = event.phase
        const tabRect = event.tabRect
        const previewSessionId = overlayDragPreviewSessionIdRef.current
        if (previewSessionId) {
          void updateTabTearOutPreview(previewSessionId, pointer, {
            phase,
            tabRect: tabRect ?? undefined,
          })
        } else {
          overlayDragPendingUpdateRef.current = {
            phase,
            pointer,
            tabRect,
          }
        }
        return
      }
      if (event.action === 'drag-lift') {
        const previewSessionId = overlayDragPreviewSessionIdRef.current
        if (previewSessionId) {
          void beginTabTearOutLift(previewSessionId)
        } else {
          overlayDragPendingLiftRef.current = true
        }
        return
      }
      if (event.action === 'drag-return' && event.pointer) {
        const previewSessionId = overlayDragPreviewSessionIdRef.current
        if (previewSessionId) {
          void returnTabTearOutToDockedReplica(previewSessionId, event.pointer)
        }
        return
      }
      if (event.action === 'drag-end' && typeof event.tabId === 'number') {
        const previewSessionId = overlayDragPreviewSessionIdRef.current
        if (!previewSessionId) {
          overlayDragPendingEndRef.current = {
            tabId: event.tabId,
            phase: event.phase,
            releasedOutside: event.releasedOutside,
          }
          return
        }
        void finishOverlayDrag(previewSessionId, {
          tabId: event.tabId,
          phase: event.phase,
          releasedOutside: event.releasedOutside,
        }).catch((error) => {
          console.error('[browser-shell] sidebar overlay drag-end failed', error)
          void cancelTabTearOutPreview(previewSessionId)
        })
        return
      }
      if (event.action === 'drag-cancel') {
        const previewSessionId = overlayDragPreviewSessionIdRef.current
        overlayDragPreviewSessionIdRef.current = null
        overlayDragTabIdRef.current = null
        overlayDragPendingLiftRef.current = false
        overlayDragPendingUpdateRef.current = null
        overlayDragPendingEndRef.current = null
        if (previewSessionId) {
          void cancelTabTearOutPreview(previewSessionId)
        } else {
          void discardTabTearOutPrime()
        }
        return
      }
      if (event.action === 'target-layout' && event.tabBarRect && event.slots) {
        window.browserShell.publishTearOutTargetBarLayout({
          tabBarRect: event.tabBarRect,
          slots: event.slots,
          orientation: 'vertical',
        })
        return
      }
      if (
        event.action === 'profile-menu' &&
        typeof event.screenX === 'number' &&
        typeof event.screenY === 'number'
      ) {
        const screenX = event.screenX
        const screenY = event.screenY
        void (async () => {
          const result = await window.browserShell.profiles.showProfileSwitcherMenu(
            screenX,
            screenY,
          )
          if (!result) return
          if (result.action === 'select-profile') {
            await openProfileWindow(result.profileId)
          } else if (result.action === 'edit-profiles') {
            await window.browserShell.openSettings({
              section: 'profiles',
              profileId: currentProfile?.id,
            })
          }
        })()
        return
      }
      if (
        event.action === 'tab-search' &&
        typeof event.screenX === 'number' &&
        typeof event.screenY === 'number' &&
        typeof event.width === 'number' &&
        typeof event.height === 'number'
      ) {
        const screenX = event.screenX
        const screenY = event.screenY
        const width = event.width
        const height = event.height
        void (async () => {
          await prefetchTabSearchFavicons(tabs)
          const recentlyClosedEntries = await loadTabSearchRecentlyClosedEntries()
          const result = await window.browserShell.showTabSearchPopover({
            promptId: generateSidebarOverlayTabSearchPromptId(),
            anchorRect: {
              x: screenX - window.screenX,
              y: screenY - window.screenY,
              width,
              height,
            },
            tabs: buildTabSearchPopoverEntries(tabs, activeTabId),
            recentlyClosedEntries,
            placement: 'left',
          })
          await applyTabSearchPopoverResponse(result, {
            addTab,
            restoreRecentlyClosedEntry,
            selectTab: setActiveTab,
          })
        })().catch((error) => {
          console.error('[browser-shell] sidebar overlay tab search failed', error)
        })
      }
    })
  }, [
    activeCellId,
    activeTabId,
    addTab,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    cancelTabTearOutPreview,
    commitTabTearOut,
    currentProfile?.id,
    discardTabTearOutPrime,
    finishOverlayDrag,
    openProfileWindow,
    primeTabTearOutPreview,
    removeTab,
    reorderTabEntryBlock,
    returnTabTearOutToDockedReplica,
    restoreRecentlyClosedEntry,
    setActiveTab,
    splitTabWithTab,
    tabSlots,
    tabs,
    updateTabTearOutPreview,
  ])

  // While the overlay is open, push state changes (tab list, active
  // tab, profile name) into the native panel so the visible UI stays
  // in sync. The native side debounces same-prompt re-shows via its
  // refresh-in-place path; the in-flight ref guards against overlapping
  // calls during the favicon-prefetch await.
  useEffect(() => {
    if (!overlayVisibleRef.current) return
    void showOrRefreshOverlay()
  }, [showOrRefreshOverlay])

  useEffect(() => {
    const promptId = promptIdRef.current
    return () => {
      overlayVisibleRef.current = false
      showInFlightRef.current = false
      pendingRefreshRef.current = false
      pendingTabSearchOpenRef.current = false
      void window.browserShell.hideSidebarOverlay(promptId)
    }
  }, [])

  return (
    <SidebarOverlayTabSearchShortcut
      onTrigger={() => {
        void showOrRefreshOverlay({ openTabSearch: true })
      }}
    />
  )
}

function AppShell() {
  useLayoutDebug()
  const currentProfile = useCurrentProfile()
  const [windowContext, setWindowContext] = useState<PwaWindowContext>({ mode: 'browser' })
  const profileColor = resolveProfileColor(currentProfile)
  const profileFrameStyle = React.useMemo(
    () => buildProfileFrameStyle(profileColor.hex, profileColor.id),
    [profileColor.hex, profileColor.id],
  )
  const frameStyle = React.useMemo(
    () => buildPwaFrameStyle(profileFrameStyle, windowContext),
    [profileFrameStyle, windowContext],
  )
  const tabLayout = useTabLayoutPreference()
  const isSidebar = tabLayout === 'sidebar'
  const focusModeTabsOverlayEnabled = useFocusModeTabsOverlayGate()
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [windowFullscreen, setWindowFullscreen] = useState(false)
  const [nativeShellUnavailable, setNativeShellUnavailable] = useState(false)
  const chatPanel = useChatPanelSurfaceState()
  const chatPanelOpen = chatPanel.mode !== 'closed'
  const isPwaWindow = windowContext.mode === 'pwa'
  const isPagePopupWindow = windowContext.mode === 'page-popup'
  const isStandaloneWindow = isPwaWindow || isPagePopupWindow
  const useNativeBrowserShell =
    NATIVE_BROWSER_SHELL_ENABLED && !isStandaloneWindow && !nativeShellUnavailable
  const macOSTitlebarSpacing = usesExpandedMacOSTitlebarSpacing(
    window.browserShell.platform.macOSMajorVersion,
  )
    ? 'expanded'
    : 'default'
  const standaloneInitialUrl =
    windowContext.mode === 'pwa' || windowContext.mode === 'page-popup'
      ? windowContext.url
      : undefined
  const privateBrowsing = currentProfile?.offTheRecord === true
  const handleToggleSidebar = useCallback(() => {
    setSidebarCollapsed((prev) => !prev)
  }, [])
  const handleEnterFocusMode = useCallback(() => {
    setSidebarCollapsed(true)
  }, [])
  const handleNativeShellUnavailable = useCallback(() => {
    setNativeShellUnavailable(true)
  }, [])

  useEffect(() => {
    let cancelled = false
    void window.browserShell.getPwaWindowContext()
      .then((context) => {
        if (!cancelled) setWindowContext(context)
      })
      .catch(() => {
        if (!cancelled) setWindowContext({ mode: 'browser' })
      })
    return () => {
      cancelled = true
    }
  }, [])

  useBrowserShortcut('sidebar.toggle', () => {
    if (isStandaloneWindow || !isSidebar) return
    handleToggleSidebar()
  })

  useEffect(() => {
    void window.browserShell.setTrafficLightsVisible(
      !(
        isPwaWindow ||
        (!useNativeBrowserShell && !isStandaloneWindow && isSidebar && sidebarCollapsed)
      ),
    )
  }, [isPwaWindow, isSidebar, isStandaloneWindow, sidebarCollapsed, useNativeBrowserShell])

  useEffect(() => {
    let disposed = false
    let observedFullscreenChange = false
    const unsubscribe = window.browserShell.onWindowFullscreenChanged((fullscreen) => {
      observedFullscreenChange = true
      if (!disposed) setWindowFullscreen(fullscreen)
    })

    void window.browserShell.getWindowFullscreenState()
      .then((fullscreen) => {
        if (!disposed && !observedFullscreenChange) setWindowFullscreen(fullscreen)
      })
      .catch(() => {})

    return () => {
      disposed = true
      unsubscribe()
    }
  }, [])

  // CRITICAL: keep `<BrowserFrame />` (which owns the native
  // `<contentview>` element) at a STABLE position in the JSX tree
  // regardless of layout. The native NSView attached to the DOM
  // contentview cannot survive an unmount + remount during a layout
  // toggle — its tab handles, observers, and ref captured by
  // the active ContentViewport binding would point at a detached host.
  // That stale native host can crash the renderer the next time browser
  // chrome routes focus or navigation into it. The tabs surface (titlebar
  // strip vs. left sidebar) is the only thing that swaps; the
  // content pane and its child contentview are rendered exactly
  // once in the same parent slot in both branches.
  return (
    <TabsContextProvider
      closeWindowOnLastTab={isPagePopupWindow}
      initialUrl={standaloneInitialUrl}
    >
      {useNativeBrowserShell ? (
        <NativeBrowserShell
          sidebarCollapsed={sidebarCollapsed}
          onToggleSidebar={handleToggleSidebar}
          onUnavailable={handleNativeShellUnavailable}
        />
      ) : (
        <>
          <ActivePageTintFrameSync enabled={!isStandaloneWindow && !isSidebar && !privateBrowsing} />
          <div
            className="window-frame"
            data-app-mode={windowContext.mode}
            data-macos-titlebar-spacing={macOSTitlebarSpacing}
            data-private-browsing={privateBrowsing ? 'true' : 'false'}
            data-tab-layout={isStandaloneWindow ? 'top' : tabLayout}
            data-window-fullscreen={windowFullscreen ? 'true' : 'false'}
            data-sidebar-collapsed={
              !isStandaloneWindow && isSidebar && sidebarCollapsed ? 'true' : 'false'
            }
            style={frameStyle}
          >
            <SidebarOverlayEntryPoints
              enabled={
                focusModeTabsOverlayEnabled && !isStandaloneWindow && isSidebar && sidebarCollapsed
              }
            />
            {isPagePopupWindow ? null : isPwaWindow ? (
              <div className="window-titlebar window-titlebar--pwa" />
            ) : isSidebar ? (
              // Sidebar layout: tabs are pinned to the left, the content
              // pane reclaims the full vertical strip on the right (its
              // own `BrowserTopBar` still drives URL / nav controls).
              <BrowserBenchmarkProfiler id="TabsSidebar">
                <TabsSidebar
                  collapsed={sidebarCollapsed}
                  onEnterFocusMode={handleEnterFocusMode}
                />
              </BrowserBenchmarkProfiler>
            ) : (
              // Top-of-window layout: tabs ride in the macOS titlebar.
              <div className="window-titlebar">
                <BrowserBenchmarkProfiler id="TabsBar">
                  <TabsBar />
                </BrowserBenchmarkProfiler>
              </div>
            )}
            <div
              className={
                !isStandaloneWindow && isSidebar
                  ? 'window-content window-content--sidebar'
                  : 'window-content'
              }
            >
              <TwoPaneLayout
                open={!isStandaloneWindow && chatPanelOpen}
                openStateKey={chatPanel.activeBrowserViewId}
                mode={chatPanel.mode}
                onOpenChange={(open) => {
                  if (open) return
                  chatPanel.close()
                }}
                leftContent={
                  <BrowserBenchmarkProfiler id="BrowserFrame">
                    <BrowserFrame
                      chromeVisible={!isPwaWindow}
                      chromeVariant={isPagePopupWindow ? 'page-popup' : 'browser'}
                      closeWindowOnLastTab={isPagePopupWindow}
                      showSidebarToggle={!isStandaloneWindow && isSidebar}
                      sidebarCollapsed={sidebarCollapsed}
                      onToggleSidebar={handleToggleSidebar}
                    />
                  </BrowserBenchmarkProfiler>
                }
                rightContent={
                  isPwaWindow || isPagePopupWindow ? undefined : (
                    <BrowserBenchmarkProfiler id="ChatSidePanel">
                      <ChatSidePanel />
                    </BrowserBenchmarkProfiler>
                  )
                }
              />
            </div>
          </div>
        </>
      )}
    </TabsContextProvider>
  )
}

// App-level shortcut handlers (theme + profile switching) live here
// instead of in their feature components because:
//   - they touch state owned at the App root (`useAppearance`,
//     `useProfiles`).
//   - they are window-keydown style — every browser-shell window
//     should respond to them regardless of which feature is mounted.
// Tab / navigation / address-bar / bookmark / devtools shortcuts stay
// co-located with their features via `useBrowserShortcut` in
// `tabs-context.tsx` and `browser-top-bar.tsx`.
function AppShortcuts({ children }: { children: React.ReactNode }) {
  const { profiles, openProfileWindow, currentProfile } = useProfiles()
  const privateBrowsing = currentProfile?.offTheRecord === true
  const { toggle: toggleTheme } = useAppearance()

  const handlers = useMemo(() => {
    const map: Partial<Record<BrowserShortcutId, () => void>> = {}
    if (!privateBrowsing) map['theme.toggle'] = () => toggleTheme()
    for (let n = 1; n <= 9; n++) {
      const id = `profiles.switch-${n}` as BrowserShortcutId
      map[id] = () => {
        const profile = profiles[n - 1]
        if (!profile) return
        void openProfileWindow(profile.id)
      }
    }
    return map
  }, [openProfileWindow, privateBrowsing, profiles, toggleTheme])

  return (
    <BrowserShortcutsProvider handlers={handlers}>
      {children}
      <Toaster
        className="browser-shell-toast-host"
        position="bottom-right"
        closeButton={false}
        duration={4500}
        expand={false}
        gap={10}
        offset={24}
        mobileOffset={16}
        containerAriaLabel="Notifications"
      />
    </BrowserShortcutsProvider>
  )
}

function WindowAppearanceProvider({ children }: { children: React.ReactNode }) {
  const currentProfile = useCurrentProfile()
  return (
    <AppearanceProvider mode={currentProfile?.offTheRecord === true ? 'private' : 'standard'}>
      {children}
    </AppearanceProvider>
  )
}

export default function App() {
  return (
    <ProfilesProvider>
      <WindowAppearanceProvider>
        <BrowserShellChatHostProvider>
          <ChatConversationsProvider>
            <ChatPanelProvider>
              <AppShortcuts>
                <AuthGate>
                  <AppShell />
                </AuthGate>
              </AppShortcuts>
            </ChatPanelProvider>
          </ChatConversationsProvider>
        </BrowserShellChatHostProvider>
      </WindowAppearanceProvider>
    </ProfilesProvider>
  )
}

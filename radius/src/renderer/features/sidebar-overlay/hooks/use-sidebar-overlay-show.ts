import * as React from 'react'

import {
  ensureFaviconDataUri,
} from '@renderer/shared/lib/favicon-cache'
import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

import {
  buildSidebarOverlayTabs,
  type OverlaySourceTab,
} from '../lib/build-sidebar-overlay-tabs'

interface UseSidebarOverlayShowOptions {
  enabled: boolean
  promptId: string
  tabs: readonly OverlaySourceTab[]
  tabSlots: readonly TabSlotView[]
  activeTabId: number | null
  activeCellId: string | null
  profileName: string | null
}

interface SidebarOverlayShowController {
  showOrRefreshOverlay: (options?: { openTabSearch?: boolean }) => Promise<void>
  /** External signal the visibility ref so other hooks can read it. */
  isVisible: () => boolean
  /** Explicitly mark the overlay as no longer visible (used by `dismiss`). */
  markDismissed: () => void
}

/**
 * Owns the native sidebar-overlay show/refresh lifecycle.
 *
 * Responsibilities:
 *   - Build the payload via {@link buildSidebarOverlayTabs} after
 *     pre-warming the favicon cache.
 *   - Serialize concurrent `showOrRefreshOverlay` calls (the native
 *     panel debounces same-`promptId` shows as a refresh, but we still
 *     need to coalesce overlapping JS requests so a burst of state
 *     updates collapses into the latest payload).
 *   - Auto-refresh the panel while it's open whenever a tracked input
 *     changes (active tab, tab order, profile name).
 *   - Hide the panel and reset internal flags when `enabled` flips to
 *     false (e.g. user un-collapses the sidebar).
 */
export function useSidebarOverlayShow({
  enabled,
  promptId,
  tabs,
  tabSlots,
  activeTabId,
  activeCellId,
  profileName,
}: UseSidebarOverlayShowOptions): SidebarOverlayShowController {
  const overlayVisibleRef = React.useRef(false)
  const showInFlightRef = React.useRef(false)
  const pendingRefreshRef = React.useRef(false)
  const pendingTabSearchOpenRef = React.useRef(false)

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
    if (!enabled) return
    if (showInFlightRef.current) {
      pendingRefreshRef.current = true
      pendingTabSearchOpenRef.current ||= Boolean(options?.openTabSearch)
      return
    }
    showInFlightRef.current = true
    try {
      await Promise.all(tabs.map((tab) => ensureFaviconDataUri(tab.favicons[0])))
      const overlayTabs = buildSidebarOverlayTabs(tabSlots, tabs, activeTabId, activeCellId)
      const didShow = await window.browserShell.showSidebarOverlay({
        promptId,
        activeTabId,
        openTabSearch: Boolean(options?.openTabSearch),
        profileName,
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
  }, [activeCellId, activeTabId, enabled, profileName, promptId, tabSlots, tabs])

  // While the overlay is open, push state changes (tab list, active
  // tab, profile name) into the native panel so the visible UI stays
  // in sync. The native side debounces same-prompt re-shows via its
  // refresh-in-place path; the in-flight ref guards against overlapping
  // calls during the favicon-prefetch await.
  React.useEffect(() => {
    if (!enabled || !overlayVisibleRef.current) return
    void showOrRefreshOverlay()
  }, [enabled, showOrRefreshOverlay])

  React.useEffect(() => {
    if (enabled) return
    overlayVisibleRef.current = false
    showInFlightRef.current = false
    pendingRefreshRef.current = false
    pendingTabSearchOpenRef.current = false
    void window.browserShell.hideSidebarOverlay(promptId)
  }, [enabled, promptId])

  return {
    showOrRefreshOverlay,
    isVisible: () => overlayVisibleRef.current,
    markDismissed: () => {
      overlayVisibleRef.current = false
    },
  }
}

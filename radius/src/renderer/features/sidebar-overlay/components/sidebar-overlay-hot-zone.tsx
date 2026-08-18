import * as React from 'react'

import { useProfiles } from '@renderer/features/profiles/hooks/use-profiles'
import { useTabsBar } from '@renderer/features/tabs/context/tabs-context'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'

import { useSidebarOverlayDragBridge } from '../hooks/use-sidebar-overlay-drag-bridge'
import { useSidebarOverlayShow } from '../hooks/use-sidebar-overlay-show'

const SIDEBAR_OVERLAY_PROMPT_ID = 'sidebar-overlay:hover'

function SidebarOverlayTabSearchShortcut({ onTrigger }: { onTrigger: () => void }) {
  useBrowserShortcut('tabs.search', onTrigger)
  return null
}

/**
 * The hover hot-zone that drives the native sidebar-overlay panel
 * when the React sidebar is collapsed.
 *
 * The component itself only wires:
 *   - Hover trigger that asks the show controller to open / refresh.
 *   - The Cmd+K-style tab-search shortcut that opens the overlay
 *     directly into the search popover.
 *   - The single window-level subscription that funnels every native
 *     intent event into the drag-bridge dispatcher.
 *
 * The actual show/refresh lifecycle lives in
 * `use-sidebar-overlay-show`, the per-action dispatch (including the
 * 8-phase tear-out drag bridge) lives in
 * `use-sidebar-overlay-drag-bridge`.
 */
export function SidebarOverlayHotZone({ enabled }: { enabled: boolean }) {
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

  const show = useSidebarOverlayShow({
    enabled,
    promptId: SIDEBAR_OVERLAY_PROMPT_ID,
    tabs,
    tabSlots,
    activeTabId,
    activeCellId,
    profileName: currentProfile?.name ?? null,
  })

  const dragBridge = useSidebarOverlayDragBridge({
    promptId: SIDEBAR_OVERLAY_PROMPT_ID,
    tabs,
    tabSlots,
    activeTabId,
    activeCellId,
    currentProfileId: currentProfile?.id ?? null,
    setActiveTab,
    addTab,
    restoreRecentlyClosedEntry,
    removeTab,
    reorderTabEntryBlock,
    splitTabWithTab,
    primeTabTearOutPreview,
    discardTabTearOutPrime,
    beginTabTearOutPreview,
    beginTabTearOutLift,
    updateTabTearOutPreview,
    cancelTabTearOutPreview,
    commitTabTearOut,
    returnTabTearOutToDockedReplica,
    openProfileWindow,
    markDismissed: show.markDismissed,
  })

  React.useEffect(() => {
    return window.browserShell.onSidebarOverlayIntent(dragBridge.handleOverlayIntent)
  }, [dragBridge.handleOverlayIntent])

  if (!enabled) return null
  return (
    <>
      <SidebarOverlayTabSearchShortcut
        onTrigger={() => {
          void show.showOrRefreshOverlay({ openTabSearch: true })
        }}
      />
      <div
        aria-hidden="true"
        className="sidebar-overlay-hot-zone"
        onMouseEnter={() => {
          void show.showOrRefreshOverlay()
        }}
      />
    </>
  )
}

import * as React from 'react'

import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import type { BrowserTabDisplayTitleSource } from '@renderer/features/tabs/lib/browser-tab-display-metadata'
import {
  applyTabSearchPopoverResponse,
  buildTabSearchPopoverEntries,
  loadTabSearchRecentlyClosedEntries,
  prefetchTabSearchFavicons,
} from '@renderer/features/tabs/lib/tab-search-menu'
import { useLatestRef } from '@renderer/shared/hooks/use-latest-ref'
import { randomId } from '@renderer/shared/lib/random-id'
import type { SidebarOverlayIntentEvent } from '@shared/sidebar-overlay/contracts'
import type { BrowserShellRecentlyClosedEntryType } from '@shared/tabs/recently-closed'

import {
  buildSidebarOverlayTabSnapshotDataUrl,
  type SidebarOverlaySnapshotTab,
} from '../lib/snapshot-canvas'
import {
  createSidebarOverlayDragSession,
  type SidebarOverlayDragSession,
} from '../lib/sidebar-overlay-drag-session'

interface OverlayBridgeTab {
  displayTitle?: string | null
  displayTitleSource?: BrowserTabDisplayTitleSource | null
  tabId: number
  title: string
  url: string
  favicons: string[]
}

interface OverlayBridgeSlot {
  leaves: ReadonlyArray<{ id: string; tabId: number }>
}

interface UseSidebarOverlayDragBridgeOptions {
  promptId: string
  tabs: readonly OverlayBridgeTab[]
  tabSlots: readonly OverlayBridgeSlot[]
  activeTabId: number | null
  activeCellId: string | null
  currentProfileId: string | null

  // Tab manager callbacks
  setActiveTab: (tabId: number) => Promise<void> | void
  addTab: (url?: string) => Promise<unknown> | void
  restoreRecentlyClosedEntry: (
    target: { id: string; type?: BrowserShellRecentlyClosedEntryType },
  ) => Promise<unknown> | void
  removeTab: (tabId: number) => Promise<unknown> | void
  /** Entry-aligned reorder: `targetIndex` indexes the overlay's entry list
   *  (a split row is one entry), and the whole block moves. */
  reorderTabEntryBlock: (tabId: number, targetIndex: number) => void
  splitTabWithTab: (
    tabId: number,
    direction: 'left' | 'right' | 'up' | 'down',
    options?: {
      createNewTabForSameSplitDrop?: boolean
      createNewTabOnSelfDrop?: boolean
      targetClientPoint?: { x: number; y: number } | null
    },
  ) => Promise<void> | void

  // Tear-out lifecycle callbacks
  primeTabTearOutPreview: (options?: { debugRunId?: string }) => Promise<void>
  discardTabTearOutPrime: () => Promise<void>
  beginTabTearOutPreview: (
    tabId: number,
    pointer: { x: number; y: number },
    tabRect: { x: number; y: number; width: number; height: number },
    options?: {
      initialPhase?: 'reordering' | 'lifting'
      orientation?: 'horizontal' | 'vertical'
      tabSnapshotDataUrl?: string
    },
  ) => Promise<{ previewSessionId: string } | null>
  beginTabTearOutLift: (previewSessionId: string) => Promise<void>
  updateTabTearOutPreview: (
    previewSessionId: string,
    pointer: { x: number; y: number },
    options?: {
      phase?: 'reordering' | 'lifting'
      tabRect?: { x: number; y: number; width: number; height: number }
    },
  ) => Promise<void>
  cancelTabTearOutPreview: (
    previewSessionId: string,
    options?: { mode?: 'cancel' | 'discard' },
  ) => Promise<void>
  commitTabTearOut: (previewSessionId: string, tabId: number) => Promise<void>
  returnTabTearOutToDockedReplica: (
    previewSessionId: string,
    pointer: { x: number; y: number },
  ) => Promise<void>

  // Profile + tab-search routing
  openProfileWindow: (profileId: string) => Promise<unknown> | void
  markDismissed: () => void
}

interface SidebarOverlayDragBridge {
  handleOverlayIntent: (event: SidebarOverlayIntentEvent) => void
}

/**
 * Drives the native sidebar overlay's intent stream. Consumes the
 * `SidebarOverlayIntentEvent` union and:
 *
 *   - Routes `select` / `new-tab` / `close-tab` / `dismiss` /
 *     `target-layout` / `profile-menu` / `tab-search` directly to the
 *     React tab manager + host APIs.
 *   - Drives the 8-phase tear-out preview lifecycle through a
 *     {@link SidebarOverlayDragSession}, buffering events that arrive
 *     before `beginTabTearOutPreview` resolves.
 *
 * The whole options bag is parked in a `useLatestRef` so the returned
 * `handleOverlayIntent` is stable across renders. The component can
 * subscribe in a single `useEffect(() => bridge.subscribe(), [])`-style
 * effect without re-attaching when callback identities change.
 */
export function useSidebarOverlayDragBridge(
  options: UseSidebarOverlayDragBridgeOptions,
): SidebarOverlayDragBridge {
  const dragSessionRef = React.useRef<SidebarOverlayDragSession | null>(null)
  if (!dragSessionRef.current) {
    dragSessionRef.current = createSidebarOverlayDragSession()
  }
  const optionsRef = useLatestRef(options)

  const finishOverlayDrag = React.useCallback(
    async (
      previewSessionId: string,
      finishOptions: {
        tabId: number
        phase?: 'pressed' | 'reordering' | 'lifting' | null
        releasedOutside?: boolean | null
      },
    ) => {
      const opts = optionsRef.current
      const drag = dragSessionRef.current
      if (!drag) return
      drag.reset()

      if (finishOptions.phase === 'lifting' && finishOptions.releasedOutside) {
        const splitDropDirection = await window.browserShell.getTabTearOutSplitIntent({ previewSessionId })
        if (splitDropDirection) {
          await opts.cancelTabTearOutPreview(previewSessionId, { mode: 'discard' })
          await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
          await opts.splitTabWithTab(finishOptions.tabId, splitDropDirection, {
            createNewTabForSameSplitDrop: true,
            createNewTabOnSelfDrop: true,
          })
          return
        }
        await opts.commitTabTearOut(previewSessionId, finishOptions.tabId)
        return
      }

      await opts.cancelTabTearOutPreview(previewSessionId)
    },
    [optionsRef],
  )

  const handleOverlayIntent = React.useCallback((event: SidebarOverlayIntentEvent) => {
    const opts = optionsRef.current
    if (event.promptId !== opts.promptId) return
    const drag = dragSessionRef.current
    if (!drag) return

    switch (event.action) {
      case 'dismiss': {
        // Only the explicit dismiss path (mouse exit / explicit hide)
        // marks the overlay as not visible. Tab actions keep the panel
        // open — see the `handleSelect/Close/NewTab` methods in the
        // native bridge — so flipping visibility on tab actions would
        // disable the auto-refresh effect right when we need it.
        opts.markDismissed()
        return
      }
      case 'select': {
        if (typeof event.tabId === 'number') void opts.setActiveTab(event.tabId)
        return
      }
      case 'new-tab': {
        void opts.addTab()
        return
      }
      case 'close-tab': {
        if (typeof event.tabId === 'number') void opts.removeTab(event.tabId)
        return
      }
      case 'drag-prime': {
        if (typeof event.tabId !== 'number') return
        drag.prime(event.tabId)
        void opts.primeTabTearOutPreview()
        return
      }
      case 'drag-begin-preview': {
        if (
          typeof event.tabId !== 'number' ||
          !event.pointer ||
          !event.tabRect ||
          (event.phase !== 'reordering' && event.phase !== 'lifting')
        ) return
        const tabId = event.tabId
        const pointer = event.pointer
        const tabRect = event.tabRect
        const phase = event.phase
        drag.prime(tabId)
        const draggedSnapshotTab = buildDraggedSnapshotTab(opts, tabId)
        void (async () => {
          const tabSnapshotDataUrl = await buildSidebarOverlayTabSnapshotDataUrl(
            draggedSnapshotTab,
            tabRect,
          )
          const result = await opts.beginTabTearOutPreview(tabId, pointer, tabRect, {
            initialPhase: phase,
            orientation: 'vertical',
            tabSnapshotDataUrl,
          })
          drag.setPreviewSessionId(result?.previewSessionId ?? null)
          const previewSessionId = result?.previewSessionId
          if (!previewSessionId) return

          if (phase === 'lifting' || drag.hasPendingLift()) {
            void opts.beginTabTearOutLift(previewSessionId)
          }

          const pendingUpdate = drag.takePendingUpdate()
          if (pendingUpdate) {
            void opts.updateTabTearOutPreview(previewSessionId, pendingUpdate.pointer, {
              phase: pendingUpdate.phase,
              tabRect: pendingUpdate.tabRect ?? undefined,
            })
          }

          const pendingEnd = drag.takePendingEnd()
          if (pendingEnd) {
            void finishOverlayDrag(previewSessionId, pendingEnd).catch((error) => {
              console.error('[browser-shell] sidebar overlay pending drag-end failed', error)
              void opts.cancelTabTearOutPreview(previewSessionId)
            })
          }
        })()
        return
      }
      case 'drag-reorder': {
        if (typeof event.tabId === 'number' && typeof event.targetIndex === 'number') {
          opts.reorderTabEntryBlock(event.tabId, event.targetIndex)
        }
        return
      }
      case 'drag-update': {
        if (
          !event.pointer ||
          (event.phase !== 'reordering' && event.phase !== 'lifting')
        ) return
        const previewSessionId = drag.getPreviewSessionId()
        if (previewSessionId) {
          void opts.updateTabTearOutPreview(previewSessionId, event.pointer, {
            phase: event.phase,
            tabRect: event.tabRect ?? undefined,
          })
        } else {
          drag.recordPendingUpdate({
            phase: event.phase,
            pointer: event.pointer,
            tabRect: event.tabRect,
          })
        }
        return
      }
      case 'drag-lift': {
        const previewSessionId = drag.getPreviewSessionId()
        if (previewSessionId) {
          void opts.beginTabTearOutLift(previewSessionId)
        } else {
          drag.recordPendingLift()
        }
        return
      }
      case 'drag-return': {
        if (!event.pointer) return
        const previewSessionId = drag.getPreviewSessionId()
        if (previewSessionId) {
          void opts.returnTabTearOutToDockedReplica(previewSessionId, event.pointer)
        }
        return
      }
      case 'drag-end': {
        if (typeof event.tabId !== 'number') return
        const previewSessionId = drag.getPreviewSessionId()
        if (!previewSessionId) {
          drag.recordPendingEnd({
            tabId: event.tabId,
            phase: event.phase,
            releasedOutside: event.releasedOutside,
          })
          return
        }
        void finishOverlayDrag(previewSessionId, {
          tabId: event.tabId,
          phase: event.phase,
          releasedOutside: event.releasedOutside,
        }).catch((error) => {
          console.error('[browser-shell] sidebar overlay drag-end failed', error)
          void opts.cancelTabTearOutPreview(previewSessionId)
        })
        return
      }
      case 'drag-cancel': {
        const previewSessionId = drag.getPreviewSessionId()
        drag.reset()
        if (previewSessionId) {
          void opts.cancelTabTearOutPreview(previewSessionId)
        } else {
          void opts.discardTabTearOutPrime()
        }
        return
      }
      case 'target-layout': {
        if (event.tabBarRect && event.slots) {
          window.browserShell.publishTearOutTargetBarLayout({
            tabBarRect: event.tabBarRect,
            slots: event.slots,
            orientation: 'vertical',
          })
        }
        return
      }
      case 'profile-menu': {
        if (typeof event.screenX !== 'number' || typeof event.screenY !== 'number') return
        const screenX = event.screenX
        const screenY = event.screenY
        void (async () => {
          const result = await window.browserShell.profiles.showProfileSwitcherMenu(screenX, screenY)
          if (!result) return
          if (result.action === 'select-profile') {
            await opts.openProfileWindow(result.profileId)
          } else if (result.action === 'edit-profiles') {
            await window.browserShell.openSettings({
              section: 'profiles',
              profileId: opts.currentProfileId ?? undefined,
            })
          }
        })()
        return
      }
      case 'tab-search': {
        if (
          typeof event.screenX !== 'number' ||
          typeof event.screenY !== 'number' ||
          typeof event.width !== 'number' ||
          typeof event.height !== 'number'
        ) return
        const screenX = event.screenX
        const screenY = event.screenY
        const width = event.width
        const height = event.height
        void (async () => {
          await prefetchTabSearchFavicons(opts.tabs)
          const recentlyClosedEntries = await loadTabSearchRecentlyClosedEntries()
          const result = await window.browserShell.showTabSearchPopover({
            promptId: randomId('sidebar-overlay:tab-search'),
            anchorRect: {
              x: screenX - window.screenX,
              y: screenY - window.screenY,
              width,
              height,
            },
            tabs: buildTabSearchPopoverEntries(opts.tabs, opts.activeTabId),
            recentlyClosedEntries,
            placement: 'left',
          })
          await applyTabSearchPopoverResponse(result, {
            addTab: opts.addTab,
            restoreRecentlyClosedEntry: opts.restoreRecentlyClosedEntry,
            selectTab: opts.setActiveTab,
          })
        })().catch((error) => {
          console.error('[browser-shell] sidebar overlay tab search failed', error)
        })
        return
      }
    }
  }, [finishOverlayDrag, optionsRef])

  return { handleOverlayIntent }
}

function buildDraggedSnapshotTab(
  opts: UseSidebarOverlayDragBridgeOptions,
  tabId: number,
): SidebarOverlaySnapshotTab | undefined {
  const { tabs, tabSlots, activeTabId, activeCellId } = opts
  const draggedSlot = tabSlots.find((slot) =>
    slot.leaves.some((leaf) => leaf.tabId === tabId),
  )
  const draggedTab = tabs.find((tab) => tab.tabId === tabId)
  if (draggedSlot && draggedSlot.leaves.length > 1) {
    return {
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
  }
  return draggedTab
    ? {
        active: draggedTab.tabId === activeTabId,
        favicons: draggedTab.favicons,
        title: getBrowserTabChromeTitle(draggedTab),
      }
    : undefined
}

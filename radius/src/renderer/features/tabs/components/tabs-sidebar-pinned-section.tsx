import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'

import { SidebarFavicon } from '@renderer/features/tabs/components/tabs-sidebar-primitives'
import { SplitTabIcon } from '@renderer/features/tabs/components/tabs-split-icon'
import type { TabsSidebarRowActions } from '@renderer/features/tabs/components/tabs-sidebar-row-types'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import {
  getPinnedFaviconBorderColors,
  type PinnedFaviconBorderColors,
} from '@renderer/features/tabs/lib/pinned-favicon-border'
import { buildTabHoverCardPreviewItems } from '@renderer/features/tabs/lib/tab-hover-card-preview-items'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import { isTabSlotEntryVisiblyActive } from '@renderer/features/tabs/lib/tab-slot-active-state'
import { buildSidebarPinnedSectionItems } from '@renderer/features/tabs/lib/sidebar-pinned-section-items'
import {
  captureSidebarPinnedLayoutDebugState,
  diffSidebarPinnedLayoutDebugState,
  isSidebarDragDebugAlwaysEnabled,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'

type TabsSidebarPinnedSectionProps = {
  activeCellId: string | null
  activeTabId: number | null
  agentClaimedTabIds: ReadonlySet<number>
  collapseSingleDraggedOut: boolean
  draggingTabId: number | null
  draggedOutTabId: number | null
  isDropTargetActive: boolean
  isTabDragInProgress: boolean
  onPinnedDragSettledLayout: () => void
  onPinnedTabPointerDown: (event: ReactPointerEvent<HTMLElement>, entry: TabSlotEntry) => void
  pinnedEntries: readonly TabSlotEntry[]
  previewInsertionIndex: number | null
  refs: {
    setSidebarItemElementRef: (itemId: string, element: HTMLElement | null) => void
    setSidebarSlotElementRef: (slotId: string, element: HTMLElement | null) => void
    setTabElementRef: (tabId: number, element: HTMLElement | null) => void
  }
  sectionRef: (element: HTMLDivElement | null) => void
  tabById: ReadonlyMap<number, BrowserTab>
  actions: Pick<
    TabsSidebarRowActions,
    'selectTab' | 'showTabContextMenu' | 'tabMouseEnter' | 'tabMouseLeave'
  >
  popoverPreviewTabId: number | null
  reorderingTabId: number | null
  tabSwitcherHighlightedTabId: number | null
  tornOutTabId: number | null
}

function isPinnedEntryActive(
  entry: TabSlotEntry,
  activeCellId: string | null,
  activeTabId: number | null,
  draggingTabId: number | null,
  isTabDragInProgress: boolean,
): boolean {
  return isTabSlotEntryVisiblyActive(entry.leaves, {
    activeCellId,
    activeTabId,
    draggingTabId,
    isTabDragInProgress,
  })
}

type PinnedTileRect = {
  height: number
  left: number
  top: number
  width: number
}

type PinnedFaviconBorderStyle = CSSProperties & {
  '--tabs-sidebar-pinned-active-border-bottom'?: string
  '--tabs-sidebar-pinned-active-border-left'?: string
  '--tabs-sidebar-pinned-active-border-right'?: string
  '--tabs-sidebar-pinned-active-border-top'?: string
}

const PINNED_TILE_MOTION_DURATION_MS = 170
const PINNED_TILE_MOTION_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const PINNED_POST_DRAG_LAYOUT_SUPPRESSION_MS = 250

function pinnedTileRect(element: HTMLElement): PinnedTileRect {
  const rect = element.getBoundingClientRect()
  return {
    height: rect.height,
    left: rect.left,
    top: rect.top,
    width: rect.width,
  }
}

function clearPinnedTileMotion(element: HTMLElement) {
  element.style.removeProperty('transform-origin')
  element.style.removeProperty('will-change')
}

function summarizePinnedTileMotionState(
  elements: ReadonlyMap<string, HTMLElement>,
  activeAnimations: ReadonlyMap<string, Animation>,
) {
  return [...elements].map(([slotId, element]) => {
    const rect = element.getBoundingClientRect()
    const animation = activeAnimations.get(slotId)
    const currentTime = animation?.currentTime
    return {
      activeAnimationCurrentTime:
        typeof currentTime === 'number' ? Math.round(currentTime * 100) / 100 : null,
      activeAnimationPlayState: animation?.playState ?? null,
      computedTransform: window.getComputedStyle(element).transform,
      connected: element.isConnected,
      inlineTransform: element.style.transform || null,
      inlineTransition: element.style.transition || null,
      rect: {
        height: rect.height,
        left: rect.left,
        top: rect.top,
        width: rect.width,
      },
      runtimeTransform: element.dataset.sidebarPinnedRuntimeTransform === 'true',
      slotId,
    }
  })
}

function TabsSidebarPinnedSectionComponent({
  activeCellId,
  activeTabId,
  agentClaimedTabIds,
  collapseSingleDraggedOut,
  draggingTabId,
  draggedOutTabId,
  isDropTargetActive,
  isTabDragInProgress,
  onPinnedDragSettledLayout,
  onPinnedTabPointerDown,
  pinnedEntries,
  previewInsertionIndex,
  refs,
  sectionRef,
  tabById,
  actions,
  popoverPreviewTabId,
  reorderingTabId,
  tabSwitcherHighlightedTabId,
  tornOutTabId,
}: TabsSidebarPinnedSectionProps) {
  const pinnedMotionElementsRef = useRef(new Map<string, HTMLElement>())
  const previousPinnedRectsRef = useRef(new Map<string, PinnedTileRect>())
  const activePinnedAnimationsRef = useRef(new Map<string, Animation>())
  const pendingPinnedMotionRemovalsRef = useRef(new Map<string, number>())
  const pinnedCommitLayoutTraceGenerationRef = useRef(0)
  const postDragLayoutAnimationSuppressionUntilRef = useRef(0)
  const previousPinnedLayoutSignatureRef = useRef<string | null>(null)
  const wasTabDragInProgressRef = useRef(false)
  const setPinnedMotionElementRef = useCallback((slotId: string, element: HTMLElement | null) => {
    const pendingRemoval = pendingPinnedMotionRemovalsRef.current.get(slotId)
    if (pendingRemoval !== undefined) {
      window.cancelAnimationFrame(pendingRemoval)
      pendingPinnedMotionRemovalsRef.current.delete(slotId)
    }
    if (element) {
      pinnedMotionElementsRef.current.set(slotId, element)
      return
    }

    const removalFrame = window.requestAnimationFrame(() => {
      pendingPinnedMotionRemovalsRef.current.delete(slotId)
      const currentElement = pinnedMotionElementsRef.current.get(slotId)
      if (currentElement?.isConnected) return

      const animation = activePinnedAnimationsRef.current.get(slotId)
      if (animation) {
        animation.cancel()
        activePinnedAnimationsRef.current.delete(slotId)
      }
      pinnedMotionElementsRef.current.delete(slotId)
      previousPinnedRectsRef.current.delete(slotId)
    })
    pendingPinnedMotionRemovalsRef.current.set(slotId, removalFrame)
  }, [])

  const {
    hasPinnedContent,
    hasPinnedPreview,
    hasPinnedTabs,
    pinnedItems,
    visiblePinnedEntries,
  } = buildSidebarPinnedSectionItems({
    collapseSingleDraggedOut,
    draggedOutTabId,
    draggingTabId,
    pinnedEntries,
    previewInsertionIndex,
  })
  const hasPreviewOnlyPinnedContent = hasPinnedPreview && !hasPinnedTabs
  const pinnedLayoutSignature = pinnedItems
    .map((entry) => entry?.slotId ?? 'pinned-preview-placeholder')
    .join('|')
  const pinnedFaviconSignature = visiblePinnedEntries
    .flatMap((entry) => {
      if (entry.kind === 'split') return []
      const favicon = entry.tab.favicons[0] || ''
      return favicon ? [favicon] : []
    })
    .join('\n')
  const [pinnedFaviconBorderColorsByFavicon, setPinnedFaviconBorderColorsByFavicon] = useState(
    () => new Map<string, PinnedFaviconBorderColors>(),
  )

  useEffect(() => {
    if (!pinnedFaviconSignature) return

    let cancelled = false
    const favicons = pinnedFaviconSignature.split('\n').filter(Boolean)

    for (const favicon of favicons) {
      if (pinnedFaviconBorderColorsByFavicon.has(favicon)) continue
      void getPinnedFaviconBorderColors(favicon).then((colors) => {
        if (cancelled || !colors) return
        setPinnedFaviconBorderColorsByFavicon((current) => {
          if (current.has(favicon)) return current
          const next = new Map(current)
          next.set(favicon, colors)
          return next
        })
      })
    }

    return () => {
      cancelled = true
    }
  }, [pinnedFaviconBorderColorsByFavicon, pinnedFaviconSignature])

  useLayoutEffect(() => {
    const previousRects = previousPinnedRectsRef.current
    const nextRects = new Map<string, PinnedTileRect>()
    const activeAnimations = activePinnedAnimationsRef.current
    const now = window.performance.now()
    const previousPinnedLayoutSignature = previousPinnedLayoutSignatureRef.current
    const dragJustEnded = !isTabDragInProgress && wasTabDragInProgressRef.current
    if (dragJustEnded) {
      postDragLayoutAnimationSuppressionUntilRef.current =
        now + PINNED_POST_DRAG_LAYOUT_SUPPRESSION_MS
    }
    const layoutSignatureChanged =
      previousPinnedLayoutSignature !== null &&
      previousPinnedLayoutSignature !== pinnedLayoutSignature
    const suppressPostDragCommitAnimation =
      !isTabDragInProgress &&
      layoutSignatureChanged &&
      now <= postDragLayoutAnimationSuppressionUntilRef.current
    const skipLayoutAnimation = dragJustEnded || suppressPostDragCommitAnimation
    if (suppressPostDragCommitAnimation) {
      postDragLayoutAnimationSuppressionUntilRef.current = 0
    }
    const traceCommitLayout = skipLayoutAnimation && isSidebarDragDebugAlwaysEnabled()
    const beforeCleanup = traceCommitLayout
      ? summarizePinnedTileMotionState(pinnedMotionElementsRef.current, activeAnimations)
      : null
    const beforeCleanupLayout = traceCommitLayout
      ? captureSidebarPinnedLayoutDebugState()
      : null

    // The committed native order is now installed in the DOM. Drop the
    // preview transforms before measuring it so they are not applied again
    // relative to the new grid positions for one compositor frame.
    if (skipLayoutAnimation) {
      onPinnedDragSettledLayout()
    }
    if (traceCommitLayout) {
      const afterCleanupLayout = captureSidebarPinnedLayoutDebugState()
      logSidebarDragDebugAlways('pinned-drag:commit-layout:preview-cleared', {
        afterCleanup: summarizePinnedTileMotionState(
          pinnedMotionElementsRef.current,
          activeAnimations,
        ),
        beforeCleanup,
        layoutAfterCleanup: afterCleanupLayout,
        layoutBeforeCleanup: beforeCleanupLayout,
        layoutDelta: diffSidebarPinnedLayoutDebugState(
          beforeCleanupLayout,
          afterCleanupLayout,
        ),
        dragJustEnded,
        layoutSignatureChanged,
        pinnedLayoutSignature,
        previousPinnedLayoutSignature,
        suppressPostDragCommitAnimation,
      })
    }

    const motionDecisions: Array<Record<string, unknown>> | null = traceCommitLayout ? [] : null
    for (const [slotId, element] of pinnedMotionElementsRef.current) {
      if (!element.isConnected) {
        if (traceCommitLayout) {
          motionDecisions?.push({ action: 'remove-disconnected', slotId })
        }
        const animation = activeAnimations.get(slotId)
        if (animation) {
          animation.cancel()
          activeAnimations.delete(slotId)
        }
        pinnedMotionElementsRef.current.delete(slotId)
        previousRects.delete(slotId)
        continue
      }
      const nextRect = pinnedTileRect(element)
      nextRects.set(slotId, nextRect)
      if (skipLayoutAnimation) {
        if (traceCommitLayout) {
          const previousRect = previousRects.get(slotId) ?? null
          motionDecisions?.push({
            action: 'clear-post-drag-motion',
            delta: previousRect
              ? {
                  height: nextRect.height - previousRect.height,
                  left: nextRect.left - previousRect.left,
                  top: nextRect.top - previousRect.top,
                  width: nextRect.width - previousRect.width,
                }
              : null,
            nextRect,
            previousRect,
            slotId,
          })
        }
        const animation = activeAnimations.get(slotId)
        if (animation) {
          animation.cancel()
          activeAnimations.delete(slotId)
        }
        clearPinnedTileMotion(element)
        continue
      }
      const previousRect = previousRects.get(slotId)
      if (!previousRect) {
        if (traceCommitLayout) {
          motionDecisions?.push({ action: 'missing-previous-rect', nextRect, slotId })
        }
        continue
      }

      const deltaX = previousRect.left - nextRect.left
      const deltaY = previousRect.top - nextRect.top
      const scaleX = nextRect.width > 0 ? previousRect.width / nextRect.width : 1
      const scaleY = nextRect.height > 0 ? previousRect.height / nextRect.height : 1
      if (
        Math.abs(deltaX) < 0.5 &&
        Math.abs(deltaY) < 0.5 &&
        Math.abs(scaleX - 1) < 0.01 &&
        Math.abs(scaleY - 1) < 0.01
      ) {
        if (traceCommitLayout) {
          motionDecisions?.push({
            action: 'stable',
            deltaX,
            deltaY,
            scaleX,
            scaleY,
            slotId,
          })
        }
        continue
      }

      const existingAnimation = activeAnimations.get(slotId)
      if (existingAnimation) {
        existingAnimation.cancel()
      }
      element.style.setProperty('transform-origin', 'top left')
      element.style.setProperty('will-change', 'transform')
      const animation = element.animate(
        [
          {
            transform: `translate3d(${deltaX}px, ${deltaY}px, 0) scale(${scaleX}, ${scaleY})`,
          },
          {
            transform: 'translate3d(0, 0, 0) scale(1, 1)',
          },
        ],
        {
          duration: PINNED_TILE_MOTION_DURATION_MS,
          easing: PINNED_TILE_MOTION_EASING,
          fill: 'none',
        },
      )
      if (traceCommitLayout) {
        motionDecisions?.push({
          action: 'animate',
          deltaX,
          deltaY,
          scaleX,
          scaleY,
          slotId,
        })
      }
      activeAnimations.set(slotId, animation)
      void animation.finished
        .catch(() => {})
        .then(() => {
          if (activeAnimations.get(slotId) !== animation) return
          activeAnimations.delete(slotId)
          clearPinnedTileMotion(element)
        })
    }

    previousPinnedRectsRef.current = nextRects
    previousPinnedLayoutSignatureRef.current = pinnedLayoutSignature
    wasTabDragInProgressRef.current = isTabDragInProgress
    if (traceCommitLayout) {
      const measuredLayout = captureSidebarPinnedLayoutDebugState()
      const traceGeneration = pinnedCommitLayoutTraceGenerationRef.current + 1
      pinnedCommitLayoutTraceGenerationRef.current = traceGeneration
      const traceStartedAtMs = window.performance.now()
      logSidebarDragDebugAlways('pinned-drag:commit-layout:measured', {
        activeAnimationSlotIds: [...activeAnimations.keys()],
        layout: measuredLayout,
        layoutDeltaFromBeforeCleanup: diffSidebarPinnedLayoutDebugState(
          beforeCleanupLayout,
          measuredLayout,
        ),
        motionDecisions,
        dragJustEnded,
        pinnedLayoutSignature,
        previousPinnedLayoutSignature,
        rects: [...nextRects].map(([slotId, rect]) => ({ rect, slotId })),
        suppressPostDragCommitAnimation,
      })

      const logPostCommitFrame = (phase: 'first-raf' | 'second-raf' | 'motion-deadline') => {
        if (pinnedCommitLayoutTraceGenerationRef.current !== traceGeneration) return
        const layout = captureSidebarPinnedLayoutDebugState()
        logSidebarDragDebugAlways(`pinned-drag:commit-layout:${phase}`, {
          elapsedMs: window.performance.now() - traceStartedAtMs,
          layout,
          layoutDeltaFromMeasured: diffSidebarPinnedLayoutDebugState(measuredLayout, layout),
          layoutDeltaFromBeforeCleanup: diffSidebarPinnedLayoutDebugState(
            beforeCleanupLayout,
            layout,
          ),
          pinnedLayoutSignature,
        })
      }
      window.requestAnimationFrame(() => {
        logPostCommitFrame('first-raf')
        window.requestAnimationFrame(() => logPostCommitFrame('second-raf'))
      })
      window.setTimeout(
        () => logPostCommitFrame('motion-deadline'),
        PINNED_TILE_MOTION_DURATION_MS + 50,
      )
    }
  }, [
    isTabDragInProgress,
    onPinnedDragSettledLayout,
    pinnedLayoutSignature,
  ])

  useLayoutEffect(() => {
    const pendingRemovals = pendingPinnedMotionRemovalsRef.current
    const activeAnimations = activePinnedAnimationsRef.current
    const motionElements = pinnedMotionElementsRef.current
    return () => {
      pinnedCommitLayoutTraceGenerationRef.current += 1
      for (const removalFrame of pendingRemovals.values()) {
        window.cancelAnimationFrame(removalFrame)
      }
      pendingRemovals.clear()
      for (const animation of activeAnimations.values()) {
        animation.cancel()
      }
      activeAnimations.clear()
      for (const element of motionElements.values()) {
        clearPinnedTileMotion(element)
      }
    }
  }, [])

  return (
    <div
      ref={sectionRef}
      className="tabs-sidebar__pinned-section"
      data-drop-target-active={isDropTargetActive ? 'true' : 'false'}
      data-empty={hasPinnedContent ? 'false' : 'true'}
      data-preview-only={hasPreviewOnlyPinnedContent ? 'true' : 'false'}
    >
      {hasPinnedContent ? (
        <div className="tabs-sidebar__pinned-grid">
          {pinnedItems.map((entry) => {
            if (!entry) {
              return (
                <div
                  key="pinned-preview-placeholder"
                  className="tabs-sidebar__pinned-tab tabs-sidebar__pinned-tab--preview"
                  data-slot-id="pinned-preview-placeholder"
                  aria-hidden="true"
                />
              )
            }
            const tab = entry.tab
            const tabTitle = getBrowserTabChromeTitle(tab)
            const isSplitGroup = entry.kind === 'split'
            const splitPreviewItems = isSplitGroup
              ? buildTabHoverCardPreviewItems(
                  entry.leaves.map((leaf) => tabById.get(leaf.tabId)),
                  { includeDefaultRows: true },
                )
              : undefined
            const favicon = isSplitGroup ? '' : tab.favicons[0] || ''
            const isActive = isPinnedEntryActive(
              entry,
              activeCellId,
              activeTabId,
              draggingTabId,
              isTabDragInProgress,
            )
            const isAgentClaimed = entry.leaves.some((leaf) => agentClaimedTabIds.has(leaf.tabId))
            const isReordering = reorderingTabId === tab.tabId
            const isTornOut = tornOutTabId === tab.tabId
            const isVisuallyHovered =
              popoverPreviewTabId === tab.tabId || draggingTabId === tab.tabId
            const isSwitcherHighlighted = entry.leaves.some(
              (leaf) => tabSwitcherHighlightedTabId === leaf.tabId,
            )
            const faviconBorderColors = favicon
              ? pinnedFaviconBorderColorsByFavicon.get(favicon)
              : undefined
            const activePinnedStyle: PinnedFaviconBorderStyle | undefined =
              isActive && faviconBorderColors
                ? {
                    '--tabs-sidebar-pinned-active-border-bottom': faviconBorderColors.bottom,
                    '--tabs-sidebar-pinned-active-border-left': faviconBorderColors.left,
                    '--tabs-sidebar-pinned-active-border-right': faviconBorderColors.right,
                    '--tabs-sidebar-pinned-active-border-top': faviconBorderColors.top,
                  }
                : undefined

            return (
              <button
                key={entry.slotId}
                ref={(element) => {
                  setPinnedMotionElementRef(entry.slotId, element)
                  for (const leaf of entry.leaves) {
                    refs.setTabElementRef(leaf.tabId, element)
                  }
                  refs.setSidebarItemElementRef(`pinned:${entry.slotId}`, element)
                  refs.setSidebarSlotElementRef(`pinned-tab:${entry.slotId}`, element)
                }}
                type="button"
                className="tabs-sidebar__pinned-tab"
                data-active={isActive ? 'true' : 'false'}
                data-agent-claimed={isAgentClaimed ? 'true' : undefined}
                data-favicon-border={isActive && faviconBorderColors ? 'true' : 'false'}
                data-hovered={!isTabDragInProgress && isVisuallyHovered ? 'true' : 'false'}
                data-reordering={isReordering ? 'true' : 'false'}
                data-slot-id={entry.slotId}
                data-switcher-highlighted={isSwitcherHighlighted ? 'true' : undefined}
                data-tab-id={tab.tabId}
                data-tab-ids={entry.leaves.map((leaf) => leaf.tabId).join(',')}
                data-torn-out={isTornOut ? 'true' : 'false'}
                aria-label={tabTitle}
                style={activePinnedStyle}
                onMouseEnter={(event) =>
                  actions.tabMouseEnter(event.currentTarget, tab, {
                    anchorOffsetX: -8,
                    anchorOffsetY: 'anchor-height',
                    items: splitPreviewItems,
                  })
                }
                onMouseLeave={() => actions.tabMouseLeave(tab.tabId)}
                onClick={(event) => {
                  if (event.currentTarget.dataset.active === 'true') return
                  actions.selectTab(tab.tabId)
                }}
                onContextMenu={(event) => actions.showTabContextMenu(event, tab.tabId, null)}
                onPointerDown={(event) => onPinnedTabPointerDown(event, entry)}
              >
                {isSplitGroup ? (
                  <span className="tabs-sidebar__favicon" data-has-image="false" data-icon="split">
                    <SplitTabIcon />
                  </span>
                ) : (
                  <SidebarFavicon src={favicon} />
                )}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

export const TabsSidebarPinnedSection = memo(TabsSidebarPinnedSectionComponent)

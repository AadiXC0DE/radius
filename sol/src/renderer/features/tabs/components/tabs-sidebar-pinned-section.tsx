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
import { ensureFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import { buildTabHoverCardPreviewItems } from '@renderer/features/tabs/lib/tab-hover-card-preview-items'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import { isTabSlotEntryVisiblyActive } from '@renderer/features/tabs/lib/tab-slot-active-state'
import { buildSidebarPinnedSectionItems } from '@renderer/features/tabs/lib/sidebar-pinned-section-items'
import {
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

type FaviconEdge = 'bottom' | 'left' | 'right' | 'top'

type PinnedFaviconBorderColors = Record<FaviconEdge, string>

type PinnedFaviconBorderStyle = CSSProperties & {
  '--tabs-sidebar-pinned-active-border-bottom'?: string
  '--tabs-sidebar-pinned-active-border-left'?: string
  '--tabs-sidebar-pinned-active-border-right'?: string
  '--tabs-sidebar-pinned-active-border-top'?: string
}

const PINNED_TILE_MOTION_DURATION_MS = 170
const PINNED_TILE_MOTION_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'
const FAVICON_BORDER_SAMPLE_SIZE = 32
const pinnedFaviconBorderCache = new Map<string, PinnedFaviconBorderColors | null>()
const pinnedFaviconBorderInflight = new Map<string, Promise<PinnedFaviconBorderColors | null>>()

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

function loadFaviconImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Failed to load favicon for pinned tab border'))
    image.src = src
  })
}

function isOpaquePixel(data: Uint8ClampedArray, index: number): boolean {
  return data[index + 3] > 24
}

function getPixelSaturation(data: Uint8ClampedArray, index: number): number {
  const red = data[index]
  const green = data[index + 1]
  const blue = data[index + 2]
  const max = Math.max(red, green, blue)
  const min = Math.min(red, green, blue)
  return max === 0 ? 0 : (max - min) / max
}

function isColorfulPixel(data: Uint8ClampedArray, index: number): boolean {
  if (!isOpaquePixel(data, index)) return false
  const max = Math.max(data[index], data[index + 1], data[index + 2])
  return getPixelSaturation(data, index) > 0.12 && max < 248
}

function toSoftBorderColor(red: number, green: number, blue: number): string {
  const mixWithWhite = 0.34
  const softRed = Math.round(red * (1 - mixWithWhite) + 255 * mixWithWhite)
  const softGreen = Math.round(green * (1 - mixWithWhite) + 255 * mixWithWhite)
  const softBlue = Math.round(blue * (1 - mixWithWhite) + 255 * mixWithWhite)
  return `rgba(${softRed}, ${softGreen}, ${softBlue}, 0.88)`
}

function sampleAverageColor(
  imageData: ImageData,
  bounds: { maxX: number; maxY: number; minX: number; minY: number },
  edge: FaviconEdge,
  colorfulOnly: boolean,
): string | null {
  const { data, width } = imageData
  const bandSize = Math.max(1, Math.ceil(Math.min(
    bounds.maxX - bounds.minX + 1,
    bounds.maxY - bounds.minY + 1,
  ) * 0.28))
  let red = 0
  let green = 0
  let blue = 0
  let weight = 0

  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const inEdge =
        edge === 'top'
          ? y <= bounds.minY + bandSize - 1
          : edge === 'right'
            ? x >= bounds.maxX - bandSize + 1
            : edge === 'bottom'
              ? y >= bounds.maxY - bandSize + 1
              : x <= bounds.minX + bandSize - 1
      if (!inEdge) continue

      const index = (y * width + x) * 4
      if (colorfulOnly ? !isColorfulPixel(data, index) : !isOpaquePixel(data, index)) continue

      const alphaWeight = data[index + 3] / 255
      red += data[index] * alphaWeight
      green += data[index + 1] * alphaWeight
      blue += data[index + 2] * alphaWeight
      weight += alphaWeight
    }
  }

  if (weight === 0) return null
  return toSoftBorderColor(red / weight, green / weight, blue / weight)
}

function hasMeaningfulFaviconColor(
  imageData: ImageData,
  bounds: { maxX: number; maxY: number; minX: number; minY: number },
): boolean {
  const { data, width } = imageData
  let opaqueWeight = 0
  let colorfulWeight = 0

  for (let y = bounds.minY; y <= bounds.maxY; y += 1) {
    for (let x = bounds.minX; x <= bounds.maxX; x += 1) {
      const index = (y * width + x) * 4
      if (!isOpaquePixel(data, index)) continue

      const alphaWeight = data[index + 3] / 255
      opaqueWeight += alphaWeight
      const maxChannel = Math.max(data[index], data[index + 1], data[index + 2])
      if (getPixelSaturation(data, index) > 0.18 && maxChannel < 248) {
        colorfulWeight += alphaWeight
      }
    }
  }

  if (opaqueWeight === 0) return false
  return colorfulWeight >= 4 && colorfulWeight / opaqueWeight >= 0.08
}

async function sampleFaviconBorderColors(src: string): Promise<PinnedFaviconBorderColors | null> {
  const image = await loadFaviconImage(src)
  const canvas = document.createElement('canvas')
  canvas.width = FAVICON_BORDER_SAMPLE_SIZE
  canvas.height = FAVICON_BORDER_SAMPLE_SIZE
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) return null

  context.clearRect(0, 0, FAVICON_BORDER_SAMPLE_SIZE, FAVICON_BORDER_SAMPLE_SIZE)
  context.drawImage(image, 0, 0, FAVICON_BORDER_SAMPLE_SIZE, FAVICON_BORDER_SAMPLE_SIZE)

  const imageData = context.getImageData(0, 0, FAVICON_BORDER_SAMPLE_SIZE, FAVICON_BORDER_SAMPLE_SIZE)
  const { data, width, height } = imageData
  const bounds = {
    maxX: -1,
    maxY: -1,
    minX: width,
    minY: height,
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4
      if (!isOpaquePixel(data, index)) continue
      bounds.minX = Math.min(bounds.minX, x)
      bounds.maxX = Math.max(bounds.maxX, x)
      bounds.minY = Math.min(bounds.minY, y)
      bounds.maxY = Math.max(bounds.maxY, y)
    }
  }

  if (bounds.maxX < bounds.minX || bounds.maxY < bounds.minY) return null
  if (!hasMeaningfulFaviconColor(imageData, bounds)) return null

  const edgeColor = (edge: FaviconEdge) =>
    sampleAverageColor(imageData, bounds, edge, true) ??
    sampleAverageColor(imageData, bounds, edge, false)

  const top = edgeColor('top')
  const right = edgeColor('right')
  const bottom = edgeColor('bottom')
  const left = edgeColor('left')
  if (!top || !right || !bottom || !left) return null

  return { bottom, left, right, top }
}

async function getPinnedFaviconBorderColors(
  favicon: string,
): Promise<PinnedFaviconBorderColors | null> {
  if (pinnedFaviconBorderCache.has(favicon)) {
    return pinnedFaviconBorderCache.get(favicon) ?? null
  }

  const existing = pinnedFaviconBorderInflight.get(favicon)
  if (existing) return existing

  const task = ensureFaviconDataUri(favicon)
    .then((dataUri) => dataUri ? sampleFaviconBorderColors(dataUri) : null)
    .then((colors) => {
      pinnedFaviconBorderCache.set(favicon, colors)
      pinnedFaviconBorderInflight.delete(favicon)
      return colors
    })
    .catch(() => {
      pinnedFaviconBorderCache.set(favicon, null)
      pinnedFaviconBorderInflight.delete(favicon)
      return null
    })

  pinnedFaviconBorderInflight.set(favicon, task)
  return task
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
    const skipLayoutAnimation = !isTabDragInProgress && wasTabDragInProgressRef.current
    const traceCommitLayout = skipLayoutAnimation && isSidebarDragDebugAlwaysEnabled()
    const beforeCleanup = traceCommitLayout
      ? summarizePinnedTileMotionState(pinnedMotionElementsRef.current, activeAnimations)
      : null

    // The committed native order is now installed in the DOM. Drop the
    // preview transforms before measuring it so they are not applied again
    // relative to the new grid positions for one compositor frame.
    if (skipLayoutAnimation) {
      onPinnedDragSettledLayout()
    }
    if (traceCommitLayout) {
      logSidebarDragDebugAlways('pinned-drag:commit-layout:preview-cleared', {
        afterCleanup: summarizePinnedTileMotionState(
          pinnedMotionElementsRef.current,
          activeAnimations,
        ),
        beforeCleanup,
        pinnedLayoutSignature,
      })
    }

    for (const [slotId, element] of pinnedMotionElementsRef.current) {
      if (!element.isConnected) {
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
        const animation = activeAnimations.get(slotId)
        if (animation) {
          animation.cancel()
          activeAnimations.delete(slotId)
        }
        clearPinnedTileMotion(element)
        continue
      }
      const previousRect = previousRects.get(slotId)
      if (!previousRect) continue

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
    wasTabDragInProgressRef.current = isTabDragInProgress
    if (traceCommitLayout) {
      logSidebarDragDebugAlways('pinned-drag:commit-layout:measured', {
        activeAnimationSlotIds: [...activeAnimations.keys()],
        pinnedLayoutSignature,
        rects: [...nextRects].map(([slotId, rect]) => ({ rect, slotId })),
      })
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
                data-switcher-highlighted={isSwitcherHighlighted ? 'true' : undefined}
                data-tab-id={tab.tabId}
                data-torn-out={isTornOut ? 'true' : 'false'}
                aria-label={tabTitle}
                title={tabTitle}
                style={activePinnedStyle}
                onMouseEnter={(event) =>
                  actions.tabMouseEnter(event.currentTarget, tab, {
                    anchorOffsetX: -8,
                    anchorOffsetY: 'anchor-height',
                    items: splitPreviewItems,
                  })
                }
                onMouseLeave={() => actions.tabMouseLeave(tab.tabId)}
                onClick={() => actions.selectTab(tab.tabId)}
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

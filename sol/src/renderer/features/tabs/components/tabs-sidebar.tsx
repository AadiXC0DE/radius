import {
  type CSSProperties,
  type PointerEvent,
  type SetStateAction,
  type UIEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import {
  TabsSidebarFooter,
  TabsSidebarHeader,
  TabsSidebarResizeHandle,
} from '@renderer/features/tabs/components/tabs-sidebar-chrome'
import { TabsSidebarRows } from '@renderer/features/tabs/components/tabs-sidebar-rows'
import {
  TabsSidebarDragGhost,
  type SidebarRendererDragGhost,
} from '@renderer/features/tabs/components/tabs-sidebar-drag-ghost'
import { TabsSidebarPinnedSection } from '@renderer/features/tabs/components/tabs-sidebar-pinned-section'
import { useTabs } from '@renderer/features/tabs/context/tabs-context'
import { useTabHoverCard } from '@renderer/features/tabs/hooks/use-tab-hover-card'
import { useSidebarCollapsedGroupDwell } from '@renderer/features/tabs/hooks/use-sidebar-collapsed-group-dwell'
import { useSidebarDragGeometry } from '@renderer/features/tabs/hooks/use-sidebar-drag-geometry'
import { useSidebarGroupDragController } from '@renderer/features/tabs/hooks/use-sidebar-group-drag-controller'
import { useSidebarHoverInsertion } from '@renderer/features/tabs/hooks/use-sidebar-hover-insertion'
import { useSidebarLayoutState } from '@renderer/features/tabs/hooks/use-sidebar-layout-state'
import { useSidebarPendingGroupDrop } from '@renderer/features/tabs/hooks/use-sidebar-pending-group-drop'
import { useSidebarPinnedSectionLayout } from '@renderer/features/tabs/hooks/use-sidebar-pinned-section-layout'
import { useSidebarPointerGestureController } from '@renderer/features/tabs/hooks/use-sidebar-pointer-gesture-controller'
import { useRafCoalescedPreviewUpdate } from '@renderer/features/tabs/hooks/use-raf-coalesced-preview-update'
import {
  applySidebarRuntimeTransformCommandFrame,
  clearSidebarRuntimeTransformCommandFrame,
  useSidebarRowTransformProjection,
} from '@renderer/features/tabs/hooks/use-sidebar-row-transform-projection'
import { useSidebarRowActions } from '@renderer/features/tabs/hooks/use-sidebar-row-actions'
import { useSidebarRowProps } from '@renderer/features/tabs/hooks/use-sidebar-row-props'
import { useSidebarTabDragController } from '@renderer/features/tabs/hooks/use-sidebar-tab-drag-controller'
import { useSidebarTabReorderShims } from '@renderer/features/tabs/hooks/use-sidebar-tab-reorder-shims'
import {
  useSidebarMeasuredVerticalMotion,
  useSidebarMotionController,
} from '@renderer/features/tabs/hooks/use-sidebar-motion-controller'
import { useSidebarWidth } from '@renderer/features/tabs/hooks/use-sidebar-width'
import {
  buildSidebarLayoutSnapshot,
  buildSidebarSlotsWithPlaceholder,
  type SidebarBlockReorderPreviewState,
  type SidebarSourceGroupPlaceholder,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
import {
  projectSidebarTabGroupsForPreview,
  type SidebarTabPreviewShape,
} from '@renderer/features/tabs/lib/sidebar-drag-model'
import {
  createSidebarTabPreviewDataUrl,
} from '@renderer/features/tabs/lib/sidebar-preview-renderer'
import {
  type SidebarPendingGroupDropProjection,
} from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import {
  assertSidebarRuntimeGroupBackgroundInvariant,
  createSidebarPendingDropProjection,
  sidebarDragProjectionBackgroundGroupId,
  type SidebarDragProjection,
} from '@renderer/features/tabs/lib/sidebar-drag-projection'
import {
  buildSidebarTabGroupIdByTabId,
} from '@renderer/features/tabs/lib/sidebar-tab-groups'
import {
  shouldFadeSidebarPinnedGroupDivider,
} from '@renderer/features/tabs/lib/sidebar-pinned-section-layout'
import {
  applySidebarPinnedRuntimeTransformCommandFrame,
  buildSidebarPinnedRuntimeTransformCommand,
  clearSidebarPinnedRuntimeTransformCommandFrame,
  type SidebarPinnedRuntimePreviewState,
} from '@renderer/features/tabs/lib/sidebar-pinned-runtime-preview'
import { recordSidebarDragPerformanceCounter } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import {
  SIDEBAR_FOOTER_RUNTIME_ROW_KEY,
  createSidebarRuntimeTransformCommand,
  type SidebarDragTransactionActiveDrag,
  type SidebarRuntimeTransformCommand,
} from '@renderer/features/tabs/lib/sidebar-drag-transaction'
import {
  logSidebarDragDebug,
  logSidebarDragDebugAlways,
} from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import {
  prepareSidebarDragScene,
  resolvePreparedSidebarDragSceneTargetCommand,
  type PreparedSidebarDragScene,
} from '@renderer/features/tabs/lib/sidebar-drag-scene'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import {
  type TabGroupMembershipTarget,
} from '@renderer/features/tabs/groups/tab-groups'
import {
  SIDEBAR_TAB_GEOMETRY,
} from '@renderer/features/tabs/lib/sidebar-drag-constants'
import { getScreenRect } from '@renderer/features/tabs/lib/sidebar-screen-geometry'
import { useDragOrClick } from '@renderer/shared/hooks/use-drag-or-click'

type SidebarStyle = CSSProperties & Record<`--${string}`, string | number | undefined>
type DraggingGroupVisual = { groupId: string; offsetY: number }
type PinnedGroupReorderPreview = { groupId: string; targetGroupIndex: number }
type SidebarRenderRows = ReturnType<typeof useSidebarLayoutState>['renderRows']
const SIDEBAR_SCROLL_AFFORDANCE_EPSILON_PX = 0.5

const SIDEBAR_WINDOW_DRAG_INTERACTIVE_SELECTOR = [
  'button',
  'input',
  'textarea',
  'select',
  'a',
  '[role="button"]',
  '[data-no-window-drag]',
  '.tabs-sidebar__tab',
  '.tabs-sidebar__pinned-tab',
  '.tabs-sidebar__group-header',
  '.tabs-sidebar__footer-item',
  '.tabs-sidebar__resize-handle',
].join(',')

function shouldStartSidebarWindowDrag(event: PointerEvent<HTMLElement>): boolean {
  const target = event.target
  if (!(target instanceof Element)) return true
  return !target.closest(SIDEBAR_WINDOW_DRAG_INTERACTIVE_SELECTOR)
}

function omitFooterRuntimeTransform(
  command: SidebarRuntimeTransformCommand,
  footerDocked: boolean,
): SidebarRuntimeTransformCommand {
  if (!footerDocked || !command.transforms.has(SIDEBAR_FOOTER_RUNTIME_ROW_KEY)) {
    return command
  }

  const transforms = new Map(command.transforms)
  transforms.delete(SIDEBAR_FOOTER_RUNTIME_ROW_KEY)
  return {
    ...command,
    transforms,
  }
}

type PreparedSidebarRenderRows = {
  groupHeaderIndexById: ReadonlyMap<string, number>
  insertionTopByIndex: readonly number[]
  rowsWithoutPhantom: SidebarRenderRows
}

function dragFramePx(value: number): string {
  return `${Math.round(value * 100) / 100}px`
}

function projectPinnedTabGroupsForReorder<T extends { id: string }>(
  groups: readonly T[],
  preview: PinnedGroupReorderPreview | null,
): T[] {
  if (!preview) return [...groups]
  const sourceIndex = groups.findIndex((group) => group.id === preview.groupId)
  if (sourceIndex < 0) return [...groups]
  const next = [...groups]
  const [draggedGroup] = next.splice(sourceIndex, 1)
  if (!draggedGroup) return [...groups]
  const targetIndex = Math.max(0, Math.min(preview.targetGroupIndex, next.length))
  next.splice(targetIndex, 0, draggedGroup)
  return next
}

function resolvePinnedGroupEntryOrder(
  entry: TabSlotEntry,
  tabOrderById: ReadonlyMap<number, number>,
): number {
  const orders = [
    tabOrderById.get(entry.tab.tabId),
    ...entry.leaves.map((leaf) => tabOrderById.get(leaf.tabId)),
  ].filter((order): order is number => order !== undefined)
  return Math.min(...orders, Number.MAX_SAFE_INTEGER)
}

function sidebarDebugRect(element: Element | null | undefined) {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  return {
    bottom: Math.round(rect.bottom * 100) / 100,
    height: Math.round(rect.height * 100) / 100,
    left: Math.round(rect.left * 100) / 100,
    right: Math.round(rect.right * 100) / 100,
    top: Math.round(rect.top * 100) / 100,
    width: Math.round(rect.width * 100) / 100,
  }
}

function sidebarDebugElementSnapshot(element: HTMLElement | null | undefined) {
  if (!element) return null
  const style = window.getComputedStyle(element)
  return {
    className: element.className,
    dataset: {
      dragState: element.dataset.dragState ?? null,
      dragging: element.dataset.dragging ?? null,
      groupPinPreview: element.dataset.groupPinPreview ?? null,
      groupUnpinPreview: element.dataset.groupUnpinPreview ?? null,
      groupId: element.dataset.groupId ?? null,
      normalGroupPreview: element.dataset.normalGroupPreview ?? null,
      rowKind: element.dataset.rowKind ?? null,
    },
    overflow: {
      x: style.overflowX,
      y: style.overflowY,
    },
    position: style.position,
    rect: sidebarDebugRect(element),
    transform: style.transform === 'none' ? null : style.transform,
    zIndex: style.zIndex,
  }
}

function dragGhostNeedsReactCommit(
  previous: SidebarRendererDragGhost | null,
  next: SidebarRendererDragGhost,
): boolean {
  return (
    previous === null ||
    previous.entry !== next.entry ||
    previous.shape !== next.shape ||
    previous.tabId !== next.tabId
  )
}

function applyRendererDragGhostFrame(
  element: HTMLDivElement | null,
  ghost: SidebarRendererDragGhost,
  previous: SidebarRendererDragGhost | null,
) {
  if (!element) return
  element.style.transform = `translate3d(${dragFramePx(ghost.left)}, ${dragFramePx(ghost.top)}, 0)`
  if (previous?.width !== ghost.width) {
    element.style.width = dragFramePx(ghost.width)
  }
  if (previous?.height !== ghost.height) {
    element.style.height = dragFramePx(ghost.height)
  }
}

type DraggingGroupOverlayRow = {
  clone: HTMLElement
  source: HTMLElement
}

type DraggingGroupOverlay = {
  container: HTMLDivElement
  groupId: string
  rows: DraggingGroupOverlayRow[]
}

let activeDraggingGroupOverlay: DraggingGroupOverlay | null = null

function sortedDraggingGroupRows(rowElements: ReadonlySet<HTMLElement>): HTMLElement[] {
  return [...rowElements].sort((a, b) => {
    const aRect = a.getBoundingClientRect()
    const bRect = b.getBoundingClientRect()
    if (aRect.top !== bRect.top) return aRect.top - bRect.top
    return aRect.left - bRect.left
  })
}

function clearDraggingGroupOverlay() {
  const overlay = activeDraggingGroupOverlay
  if (!overlay) return
  for (const { source } of overlay.rows) {
    source.style.removeProperty('opacity')
    source.style.removeProperty('pointer-events')
  }
  overlay.container.remove()
  activeDraggingGroupOverlay = null
}

function cloneDraggingGroupRow(source: HTMLElement): HTMLElement {
  const clone = source.cloneNode(true) as HTMLElement
  clone.removeAttribute('id')
  clone.setAttribute('aria-hidden', 'true')
  clone.dataset.dragOverlay = 'true'
  clone.querySelectorAll<HTMLElement>('[id]').forEach((element) => element.removeAttribute('id'))
  clone.querySelectorAll<HTMLElement>('button, input, [tabindex]').forEach((element) => {
    element.tabIndex = -1
  })
  clone.style.position = 'fixed'
  clone.style.margin = '0'
  clone.style.pointerEvents = 'none'
  clone.style.transform = 'none'
  clone.style.zIndex = '2147483647'
  return clone
}

function ensureDraggingGroupOverlay(
  groupId: string,
  rowElements: readonly HTMLElement[],
): DraggingGroupOverlay {
  const current = activeDraggingGroupOverlay
  const sourcesMatch =
    current?.groupId === groupId &&
    current.rows.length === rowElements.length &&
    current.rows.every((row, index) => row.source === rowElements[index])
  if (current && sourcesMatch) return current

  clearDraggingGroupOverlay()
  const container = document.createElement('div')
  container.className = 'tabs-sidebar__group-drag-overlay'
  container.setAttribute('aria-hidden', 'true')
  const rows = rowElements.map((source) => {
    const clone = cloneDraggingGroupRow(source)
    container.append(clone)
    return { clone, source }
  })
  document.body.append(container)
  activeDraggingGroupOverlay = { container, groupId, rows }
  return activeDraggingGroupOverlay
}

function applyDraggingGroupVisualFrame(
  groupRowElements: ReadonlyMap<string, ReadonlySet<HTMLElement>>,
  visual: DraggingGroupVisual,
) {
  const rowElements = groupRowElements.get(visual.groupId)
  if (!rowElements) return
  const sortedRows = sortedDraggingGroupRows(rowElements)
  for (const element of sortedRows) {
    element.style.setProperty('--tabs-sidebar-group-drag-y', dragFramePx(visual.offsetY))
  }
  const overlay = ensureDraggingGroupOverlay(visual.groupId, sortedRows)
  for (const { clone, source } of overlay.rows) {
    source.style.setProperty('opacity', '0', 'important')
    source.style.setProperty('pointer-events', 'none')
    const rect = source.getBoundingClientRect()
    clone.style.left = dragFramePx(rect.left)
    clone.style.top = dragFramePx(rect.top)
    clone.style.width = dragFramePx(rect.width)
    clone.style.height = dragFramePx(rect.height)
  }
}

function clearDraggingGroupVisualFrame(
  groupRowElements: ReadonlyMap<string, ReadonlySet<HTMLElement>>,
  groupId: string,
) {
  clearDraggingGroupOverlay()
  const rowElements = groupRowElements.get(groupId)
  if (!rowElements) return
  for (const element of rowElements) {
    element.style.removeProperty('--tabs-sidebar-group-drag-y')
  }
}

function setRuntimePreviewGroupBackground(
  rowElements: ReadonlyMap<string, HTMLElement>,
  previousGroupId: string | null,
  nextGroupId: string | null,
  previousSuppressedGroupId: string | null,
  nextSuppressedGroupId: string | null,
  previousHeightGroupIds: ReadonlySet<string>,
  nextGroupBackgroundHeights: ReadonlyMap<string, string>,
): { groupId: string | null; heightGroupIds: Set<string>; suppressedGroupId: string | null } {
  if (import.meta.env?.DEV) {
    assertSidebarRuntimeGroupBackgroundInvariant({
      backgroundGroupId: nextGroupId,
      groupBackgroundHeights: nextGroupBackgroundHeights,
    })
  }

  if (previousGroupId && previousGroupId !== nextGroupId) {
    const previousHeader = rowElements.get(`group-header:${previousGroupId}`)
    if (previousHeader) {
      delete previousHeader.dataset.runtimePendingDrop
    }
  }
  if (previousSuppressedGroupId && previousSuppressedGroupId !== nextSuppressedGroupId) {
    const previousSuppressedHeader = rowElements.get(`group-header:${previousSuppressedGroupId}`)
    if (previousSuppressedHeader) {
      delete previousSuppressedHeader.dataset.runtimeSuppressBackground
    }
  }
  for (const groupId of previousHeightGroupIds) {
    if (nextGroupBackgroundHeights.has(groupId)) continue
    rowElements
      .get(`group-header:${groupId}`)
      ?.style.removeProperty('--tabs-sidebar-runtime-group-background-height')
  }
  const nextHeightGroupIds = new Set<string>()
  for (const [groupId, height] of nextGroupBackgroundHeights) {
    nextHeightGroupIds.add(groupId)
    rowElements
      .get(`group-header:${groupId}`)
      ?.style.setProperty('--tabs-sidebar-runtime-group-background-height', height)
  }
  if (nextGroupId) {
    const nextHeader = rowElements.get(`group-header:${nextGroupId}`)
    if (nextHeader) {
      nextHeader.dataset.runtimePendingDrop = 'true'
    }
  }
  if (nextSuppressedGroupId) {
    const nextSuppressedHeader = rowElements.get(`group-header:${nextSuppressedGroupId}`)
    if (nextSuppressedHeader) {
      nextSuppressedHeader.dataset.runtimeSuppressBackground = 'true'
    }
  }
  return {
    groupId: nextGroupId,
    heightGroupIds: nextHeightGroupIds,
    suppressedGroupId: nextSuppressedGroupId,
  }
}

function prepareSidebarRenderRows(rows: SidebarRenderRows): PreparedSidebarRenderRows {
  const rowsWithoutPhantom = rows.filter((row) => row.kind !== 'phantom')
  const groupHeaderIndexById = new Map<string, number>()
  const insertionTopByIndex: number[] = [SIDEBAR_TAB_GEOMETRY.listPaddingTop]
  let localTop = SIDEBAR_TAB_GEOMETRY.listPaddingTop

  for (let index = 0; index < rowsWithoutPhantom.length; index += 1) {
    const row = rowsWithoutPhantom[index]
    if (row.kind === 'group-header') {
      groupHeaderIndexById.set(row.group.id, index)
    }
    localTop += row.layout.height + SIDEBAR_TAB_GEOMETRY.listGap
    insertionTopByIndex.push(localTop)
  }

  return {
    groupHeaderIndexById,
    insertionTopByIndex,
    rowsWithoutPhantom,
  }
}

function summarizeSidebarDebugRows(rows: SidebarRenderRows) {
  return rows.map((row, index) => ({
    groupId: row.kind === 'group-header' || row.kind === 'group-tab'
      ? row.group.id
      : row.kind === 'group-spacer'
        ? row.groupId
        : null,
    height: row.layout.height,
    index,
    kind: row.kind,
    motionKey: row.motionKey,
    pendingDrop: row.kind === 'group-tab' ? row.isPendingDrop : false,
    renderKey: row.renderKey,
    tabId: row.kind === 'group-tab' || row.kind === 'ungrouped-tab'
      ? row.tabId
      : null,
    top: row.layout.top,
  }))
}

function summarizeSidebarDebugGroups(groups: readonly { id: string; pinned?: boolean; tabIds: readonly number[] }[]) {
  return groups.map((group, index) => ({
    id: group.id,
    index,
    pinned: group.pinned ?? false,
    tabIds: group.tabIds,
  }))
}

/**
 * Vertical-tabs sidebar layout. Activated by Settings → Tabs → Sidebar.
 *
 * Composition (top → bottom) — mirrors the user-facing screenshot:
 *   1. Header row sitting just to the right of the macOS traffic lights:
 *      profile-switcher button on the left, tab-search chevron pinned to
 *      the right edge.
 *   2. Scrollable list of vertical tab rows (favicon + title + close).
 *   3. "+ New Tab" affordance in the footer below the tab list.
 *   4. Vertical drag handle pinned to the right edge — pointer-resizes
 *      the sidebar between `MIN_SIDEBAR_WIDTH_PX` and
 *      `MAX_SIDEBAR_WIDTH_PX`. Width persists across sessions via
 *      localStorage so the user's preferred size sticks.
 *
 * Drag / tear-out / reorder behavior mirrors `tabs-bar.tsx` with axes
 * swapped. The state machine is identical (`pressed` → `reordering` /
 * `lifting`); the only difference is which axis triggers each
 * transition: vertical motion drives in-strip reorder, horizontal
 * motion outside the sidebar's X band escalates to a full tear-out
 * lift. Cross-window hover IPC + same-profile hit-test in main are
 * shared with the horizontal layout — the orientation flag in the
 * shared contracts tells main and the receiving renderer which axis
 * to use.
 */
interface TabsSidebarProps {
  collapsed?: boolean
}

export function TabsSidebar({ collapsed = false }: TabsSidebarProps = {}) {
  const {
    tabs,
    tabGroups,
    editingTabGroupId,
    tabSlots,
    activeTabId,
    activeCellId,
    addTab,
    addTabToRight,
    addTabToGroupRight,
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    cancelTabTearOutPreview,
    commitTabTearOut,
    discardTabTearOutPrime,
    reorderTabBlock,
    reorderTabGroup,
    returnTabTearOutToDockedReplica,
    setActiveTab,
    splitTabWithTab,
    focusSplitCell,
    removeTab,
    commitTabGroupTearOut,
    closeOtherTabs,
    closeTabsOutsideGroup,
    closeTabsToRight,
    closeTabsToRightOfGroup,
    createGroupWithTab,
    createWorktreeFromProjectGroup,
    deleteWorktreeFromProjectGroup,
    duplicateTab,
    moveTabToSidebarSlot,
    renameChatTab,
    renameTabGroup,
    reload,
    restoreLastRecentlyClosedEntry,
    toggleTabGroupCollapsed,
    setTabGroupPinned,
    setTabMuted,
    ungroupTab,
    ungroupTabGroup,
    setTabPinned,
    stopTabMediaCapture,
    deleteTabGroup,
    setEditingTabGroupId,
    updateTabTearOutPreview,
    popoverPreviewTabId,
    setPopoverPreviewTabId,
  } = useTabs()
  const tabHoverCard = useTabHoverCard()
  // Managed project groups are auto-pinned by `reconcileProjectChatTabGroups`
  // and rendered through the same pinned-groups section as user-pinned
  // groups. Drag/rename/unpin are gated on `!group.managed` at the action
  // sites (see `useSidebarRowActions`, `pinnedGroupRowDragHandlers`).
  const sidebarTabGroups = tabGroups

  // ---------- Resizable sidebar width ----------
  const {
    handleResizePointerDown,
    isResizingSidebar,
    setSidebarWidth,
    sidebarWidth,
  } = useSidebarWidth()

  // ---------- rAF-coalesced preview update ----------
  const scheduleUpdatePreview = useRafCoalescedPreviewUpdate(updateTabTearOutPreview)

  // ---------- Hover / drag state ----------
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null)
  const [draggingTabId, setDraggingTabId] = useState<number | null>(null)
  const [draggingGroupVisual, setDraggingGroupVisual] = useState<DraggingGroupVisual | null>(null)
  const [normalGroupDragPreviewGroupId, setNormalGroupDragPreviewGroupId] = useState<string | null>(null)
  const [pinnedGroupReorderPreview, setPinnedGroupReorderPreview] = useState<PinnedGroupReorderPreview | null>(null)
  const [tornOutGroupId, setTornOutGroupId] = useState<string | null>(null)
  const [pinnedGroupDragPreviewGroupId, setPinnedGroupDragPreviewGroupId] = useState<string | null>(null)
  const [tornOutTabId, setTornOutTabId] = useState<number | null>(null)
  const [reorderingTabId, setReorderingTabId] = useState<number | null>(null)
  const [pinnedDropTargetActive, setPinnedDropTargetActive] = useState(false)
  const [pinnedDropPreviewIndex, setPinnedDropPreviewIndex] = useState<number | null>(null)
  const [rendererDragGhost, setRendererDragGhost] = useState<SidebarRendererDragGhost | null>(null)
  const [dragSourceGroupPlaceholder, setDragSourceGroupPlaceholder] = useState<SidebarSourceGroupPlaceholder | null>(null)
  const [sidebarBlockReorderPreviewState, setSidebarBlockReorderPreviewState] =
    useState<SidebarBlockReorderPreviewState | null>(null)
  const [holdNormalRowsForPinnedTabHandoff, setHoldNormalRowsForPinnedTabHandoff] = useState(false)
  const [normalTabsScrolledUnderPinned, setNormalTabsScrolledUnderPinned] = useState(false)
  const [normalTabsScrolledUnderFooter, setNormalTabsScrolledUnderFooter] = useState(false)
  const draggingGroupVisualRef = useRef<DraggingGroupVisual | null>(null)
  const rendererDragGhostRef = useRef<SidebarRendererDragGhost | null>(null)
  const rendererDragGhostElementRef = useRef<HTMLDivElement | null>(null)
  const suppressedGroupHeaderClickRef = useRef<Set<string>>(new Set())
  const pinnedSectionElementRef = useRef<HTMLDivElement | null>(null)
  const scrollAreaElementRef = useRef<HTMLDivElement | null>(null)
  const scrollDividerRafRef = useRef<number | null>(null)
  const scrollAreaResizeObserverRef = useRef<ResizeObserver | null>(null)
  const sidebarRuntimeTransformFrameRef = useRef(new Map<string, string>())
  const sidebarPinnedRuntimeTransformFrameRef = useRef(new Map<string, string>())
  const runtimePreviewGroupIdRef = useRef<string | null>(null)
  const runtimePreviewGroupBackgroundIdsRef = useRef<Set<string>>(new Set())
  const runtimeSuppressedGroupIdRef = useRef<string | null>(null)
  const sidebarDragSceneRef = useRef<PreparedSidebarDragScene<TabSlotEntry> | null>(null)
  const sidebarRuntimeProjectionSettleRafRef = useRef<{ first: number | null; second: number | null }>({
    first: null,
    second: null,
  })
  const sidebarLayoutDebugFrameBudgetRef = useRef(0)
  const sidebarLayoutDebugSignatureRef = useRef<string | null>(null)
  const [sidebarMotionSuppressed, setSidebarMotionSuppressed] = useState(false)
  const sidebarDragVisualActive =
    draggingTabId !== null ||
    draggingGroupVisual !== null ||
    reorderingTabId !== null ||
    tornOutGroupId !== null ||
    tornOutTabId !== null
  useEffect(() => {
    if (sidebarDragVisualActive) {
      recordSidebarDragPerformanceCounter('cssSuppressionFrames')
      setSidebarMotionSuppressed(true)
      return
    }

    let firstFrameId: number | null = null
    let secondFrameId: number | null = null
    firstFrameId = window.requestAnimationFrame(() => {
      firstFrameId = null
      secondFrameId = window.requestAnimationFrame(() => {
        secondFrameId = null
        setSidebarMotionSuppressed(false)
      })
    })
    return () => {
      if (firstFrameId !== null) window.cancelAnimationFrame(firstFrameId)
      if (secondFrameId !== null) window.cancelAnimationFrame(secondFrameId)
    }
  }, [sidebarDragVisualActive])
  const {
    moveTabToUnpinnedSidebarSlot,
    reorderPinnedTabGroup,
    reorderUnpinnedTabBlock,
    reorderUnpinnedTabGroup,
  } = useSidebarTabReorderShims({
    tabs,
    tabGroups: sidebarTabGroups,
    moveTabToSidebarSlot,
    reorderTabBlock,
    reorderTabGroup,
  })
  const {
    clearPendingGroupDrop,
    commitPendingGroupDrop,
    pendingGroupDrop,
    pendingGroupDropRef,
    updatePendingGroupDropCommitIntent,
    updatePendingGroupDrop,
  } = useSidebarPendingGroupDrop({ moveTabToSidebarSlot: moveTabToUnpinnedSidebarSlot })
  const suppressSidebarHoverInsertion =
    pinnedDropTargetActive ||
    Boolean(
      pendingGroupDrop?.targetGroupId &&
      sidebarTabGroups.some((group) =>
        group.id === pendingGroupDrop.targetGroupId &&
        group.pinned,
      ),
    )
  const pinningPreviewTabId = pinnedDropTargetActive ? draggingTabId : null

  const {
    clearLocalHoverInsertionState,
    hoverInsertionState,
    phantomGhostRef,
    phantomSlotRef,
  } = useSidebarHoverInsertion({
    suppressHoverInsertion: suppressSidebarHoverInsertion,
  })

  const tabGroupIdByTabId = useMemo(
    () => buildSidebarTabGroupIdByTabId(tabs, sidebarTabGroups),
    [sidebarTabGroups, tabs],
  )
  const tabById = useMemo(() => new Map(tabs.map((tab) => [tab.tabId, tab])), [tabs])
  const unpinnedTabs = useMemo(() => tabs.filter((tab) => !tab.pinned), [tabs])

  const tabGroupIdByTabIdRef = useRef(tabGroupIdByTabId)
  const dragBoundaryLineCacheRef = useRef(new Map<string, number>())
  const pinnedTabHandoffHoldTokenRef = useRef(0)
  tabGroupIdByTabIdRef.current = tabGroupIdByTabId

  const {
    hoverPhantomSlotHeight,
    renderRows,
    renderPendingGroupDrop,
    sidebarLayout,
    sidebarMotionContext,
    sidebarRowTransformProjection,
    computeSidebarRuntimeRowTransformProjection,
    prepareSidebarRuntimeDragTransaction,
    sidebarSlots,
    pinnedTabSlotEntries,
    tabSlotEntries,
  } = useSidebarLayoutState({
    blockReorderPreviewState: sidebarBlockReorderPreviewState,
    draggingGroupVisual,
    dragSourceGroupPlaceholder,
    hoverInsertionState,
    normalGroupDragPreviewGroupId,
    pendingGroupDrop,
    pinnedGroupDragPreviewGroupId,
    pinningPreviewTabId,
    reorderingTabId,
    tabById,
    tabGroups: sidebarTabGroups,
    tabs,
    tabSlots,
  })
  const preparedSidebarRenderRows = useMemo(
    () => prepareSidebarRenderRows(renderRows),
    [renderRows],
  )
  const draggedOutPinnedTabId =
    pendingGroupDrop?.tabId !== undefined &&
    pinnedTabSlotEntries.some((entry) =>
      entry.leaves.some((leaf) => leaf.tabId === pendingGroupDrop.tabId),
    )
      ? pendingGroupDrop.tabId
      : draggingTabId !== null &&
          !pinnedDropTargetActive &&
          pinnedTabSlotEntries.some((entry) =>
            entry.leaves.some((leaf) => leaf.tabId === draggingTabId),
          )
        ? draggingTabId
        : null
  const shouldCollapseSinglePinnedDragOut =
    pinnedTabSlotEntries.length === 1 &&
    draggedOutPinnedTabId !== null
  const pinnedTabGroups = useMemo(
    () => sidebarTabGroups.filter((group) =>
      group.pinned && group.id !== normalGroupDragPreviewGroupId
    ),
    [normalGroupDragPreviewGroupId, sidebarTabGroups],
  )
  const previewPinnedTabGroups = useMemo(() => {
    if (!pinnedGroupDragPreviewGroupId) return pinnedTabGroups
    const previewGroup = sidebarTabGroups.find((group) =>
      group.id === pinnedGroupDragPreviewGroupId && !group.pinned
    )
    if (!previewGroup) return pinnedTabGroups
    return [
      ...pinnedTabGroups,
      {
        ...previewGroup,
        pinned: true,
      },
    ]
  }, [pinnedGroupDragPreviewGroupId, pinnedTabGroups, sidebarTabGroups])
  const reorderedPreviewPinnedTabGroups = useMemo(
    () => projectPinnedTabGroupsForReorder(previewPinnedTabGroups, pinnedGroupReorderPreview),
    [pinnedGroupReorderPreview, previewPinnedTabGroups],
  )
  const visualPinnedTabGroups = useMemo(
    () => projectSidebarTabGroupsForPreview(reorderedPreviewPinnedTabGroups, renderPendingGroupDrop),
    [reorderedPreviewPinnedTabGroups, renderPendingGroupDrop],
  )
  const pinnedGroupTabIds = useMemo(
    () => new Set(visualPinnedTabGroups.flatMap((group) => group.tabIds)),
    [visualPinnedTabGroups],
  )
  const pinnedGroupTabOrderById = useMemo(
    () => new Map(
      visualPinnedTabGroups
        .flatMap((group) => group.tabIds)
        .map((tabId, index) => [tabId, index] as const),
    ),
    [visualPinnedTabGroups],
  )
  const pendingPinnedGroupTabId = useMemo(() => {
    if (!renderPendingGroupDrop?.targetGroupId) return null
    return visualPinnedTabGroups.some((group) => group.id === renderPendingGroupDrop.targetGroupId)
      ? renderPendingGroupDrop.tabId
      : null
  }, [renderPendingGroupDrop, visualPinnedTabGroups])
  const pinnedSourceGroupPlaceholder = useMemo(
    () =>
      renderPendingGroupDrop &&
      dragSourceGroupPlaceholder?.group.pinned &&
      dragSourceGroupPlaceholder.group.id === renderPendingGroupDrop.sourceGroupId &&
      !visualPinnedTabGroups.some((group) => group.id === dragSourceGroupPlaceholder.group.id)
        ? dragSourceGroupPlaceholder
        : null,
    [dragSourceGroupPlaceholder, renderPendingGroupDrop, visualPinnedTabGroups],
  )
  const pinnedGroupTabSlotEntries = useMemo(
    () => tabSlotEntries
      .filter((entry) =>
        pinnedGroupTabIds.has(entry.tab.tabId) ||
        entry.leaves.some((leaf) => leaf.tabId === pendingPinnedGroupTabId),
      )
      .sort((left, right) =>
        resolvePinnedGroupEntryOrder(left, pinnedGroupTabOrderById) -
        resolvePinnedGroupEntryOrder(right, pinnedGroupTabOrderById)
      ),
    [pendingPinnedGroupTabId, pinnedGroupTabIds, pinnedGroupTabOrderById, tabSlotEntries],
  )
  const pinnedGroupSidebarSlots = useMemo(
    () => buildSidebarSlotsWithPlaceholder(
      pinnedGroupTabSlotEntries,
      visualPinnedTabGroups,
      (entry) => entry.tab.tabId,
      (entry) => entry.leaves.map((leaf) => leaf.tabId),
      pinnedSourceGroupPlaceholder,
      renderPendingGroupDrop?.sourceGroupPlaceholderSide ?? 'before-dragged-tab',
    ),
    [
      pinnedGroupTabSlotEntries,
      pinnedSourceGroupPlaceholder,
      renderPendingGroupDrop?.sourceGroupPlaceholderSide,
      visualPinnedTabGroups,
    ],
  )
  const pinnedGroupLayout = useMemo(
    () => buildSidebarLayoutSnapshot({
      pendingGroupDrop: renderPendingGroupDrop,
      slots: pinnedGroupSidebarSlots,
    }),
    [pinnedGroupSidebarSlots, renderPendingGroupDrop],
  )
  const pinnedGroupRows = pinnedGroupLayout.rows
  const pinnedGroupMotionContext = useMemo(() => {
    const pendingTargetGroupId =
      renderPendingGroupDrop?.previewState?.kind === 'insideGroup'
        ? renderPendingGroupDrop.previewState.targetGroupId
        : renderPendingGroupDrop?.targetGroupId ?? null
    const activePreviewGroupId =
      pendingTargetGroupId && pinnedTabGroups.some((group) => group.id === pendingTargetGroupId)
        ? pendingTargetGroupId
        : null
    return {
      activePreviewGroupId,
      animateRowsDuringGroupDrag: pinnedGroupReorderPreview !== null,
      draggingGroupId: draggingGroupVisual?.groupId ?? null,
      holdRemovedGroupId: normalGroupDragPreviewGroupId,
      isDraggingGroupVisual: Boolean(draggingGroupVisual),
      pendingPreviewTabId: renderPendingGroupDrop?.tabId ?? null,
      reorderingTabId,
    }
  }, [
    draggingGroupVisual,
    normalGroupDragPreviewGroupId,
    pinnedGroupReorderPreview,
    pinnedTabGroups,
    renderPendingGroupDrop,
    reorderingTabId,
  ])

  const {
    computeSidebarBlockTargetIndex,
    computePinnedGroupPlacementSlot,
    computePinnedGroupSlotDropTarget,
    computeSidebarPlacementSlot,
    computeSidebarSlotDropTarget,
    findCollapsedGroupTitleAtPointer,
    getSidebarDragItems,
    readDragPreviewTargetScreenRect,
    readDraggedTabSlotScreenRect,
    readGroupedDropSlotScreenRect,
    readGroupClientRect,
    readSidebarListClientRect,
    readNormalSidebarSlotScreenRect,
    readStableGroupBottomClientY,
    readStableGroupTopClientY,
    refreshSidebarDragGeometry,
    setSidebarItemElementRef,
    setSidebarRowElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
    sidebarItemElementRefs,
    sidebarGroupRowElementRefs,
    sidebarRowElementRefs,
    stripRef,
    tabElementRefs,
    tabSlotEntriesRef,
  } = useSidebarDragGeometry({
    hoverInsertionState,
    pendingGroupDrop: renderPendingGroupDrop,
    pendingGroupDropRef,
    pinnedGroupSidebarSlots,
    sidebarDragSceneRef,
    sidebarSlots,
    sidebarWidth,
    tabGroupIdByTabIdRef,
    tabGroups: sidebarTabGroups,
    tabs: unpinnedTabs,
    tabSlotEntries,
    tabSlots,
    tornOutGroupId,
    tornOutTabId,
  })
  const updateSidebarScrollAffordances = useCallback((element: HTMLDivElement | null) => {
    const nextScrolled = element ? element.scrollTop > 0.5 : false
    const listElement = stripRef.current
    const listBottom = element && listElement
      ? listElement.offsetTop + listElement.offsetHeight
      : null
    const viewportBottom = element
      ? element.scrollTop + element.clientHeight
      : null
    const nextScrolledUnderFooter =
      listBottom !== null && viewportBottom !== null
        ? viewportBottom < listBottom - SIDEBAR_SCROLL_AFFORDANCE_EPSILON_PX
        : false
    setNormalTabsScrolledUnderPinned((previous) =>
      previous === nextScrolled ? previous : nextScrolled
    )
    setNormalTabsScrolledUnderFooter((previous) =>
      previous === nextScrolledUnderFooter ? previous : nextScrolledUnderFooter
    )
  }, [stripRef])
  const scheduleSidebarScrollAffordanceUpdate = useCallback((element?: HTMLDivElement | null) => {
    const target = element ?? scrollAreaElementRef.current
    if (scrollDividerRafRef.current !== null) return
    scrollDividerRafRef.current = window.requestAnimationFrame(() => {
      scrollDividerRafRef.current = null
      updateSidebarScrollAffordances(target)
    })
  }, [updateSidebarScrollAffordances])
  const setScrollAreaElement = useCallback((element: HTMLDivElement | null) => {
    scrollAreaElementRef.current = element
    scrollAreaResizeObserverRef.current?.disconnect()
    scrollAreaResizeObserverRef.current = null
    if (scrollDividerRafRef.current !== null) {
      window.cancelAnimationFrame(scrollDividerRafRef.current)
      scrollDividerRafRef.current = null
    }
    updateSidebarScrollAffordances(element)

    const ResizeObserverCtor = window.ResizeObserver
    if (!element || !ResizeObserverCtor) return

    const observer = new ResizeObserverCtor(() => {
      scheduleSidebarScrollAffordanceUpdate(element)
    })
    observer.observe(element)
    scrollAreaResizeObserverRef.current = observer
  }, [scheduleSidebarScrollAffordanceUpdate, updateSidebarScrollAffordances])
  const handleSidebarScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const element = event.currentTarget
    scrollAreaElementRef.current = element
    scheduleSidebarScrollAffordanceUpdate(element)
  }, [scheduleSidebarScrollAffordanceUpdate])
  useEffect(() => () => {
    if (scrollDividerRafRef.current !== null) {
      window.cancelAnimationFrame(scrollDividerRafRef.current)
      scrollDividerRafRef.current = null
    }
    scrollAreaResizeObserverRef.current?.disconnect()
    scrollAreaResizeObserverRef.current = null
  }, [])
  useLayoutEffect(() => {
    scheduleSidebarScrollAffordanceUpdate()
  }, [
    collapsed,
    pinnedGroupLayout.totalHeight,
    renderRows.length,
    scheduleSidebarScrollAffordanceUpdate,
    sidebarLayout.totalHeight,
    sidebarWidth,
  ])
  const readRendererDragGhost = useCallback(() => rendererDragGhostRef.current, [])
  const setRendererDragGhostFast = useCallback((action: SetStateAction<SidebarRendererDragGhost | null>) => {
    const previous = rendererDragGhostRef.current
    const next = typeof action === 'function' ? action(previous) : action
    if (!next) {
      rendererDragGhostRef.current = null
      setRendererDragGhost(null)
      return
    }

    applyRendererDragGhostFrame(rendererDragGhostElementRef.current, next, previous)
    rendererDragGhostRef.current = next
    if (dragGhostNeedsReactCommit(previous, next)) {
      setRendererDragGhost(next)
    }
  }, [])
  const setDraggingGroupVisualFast = useCallback((action: SetStateAction<DraggingGroupVisual | null>) => {
    const previous = draggingGroupVisualRef.current
    const next = typeof action === 'function' ? action(previous) : action
    if (!next) {
      if (previous) {
        clearDraggingGroupVisualFrame(sidebarGroupRowElementRefs.current, previous.groupId)
      }
      draggingGroupVisualRef.current = null
      setDraggingGroupVisual(null)
      return
    }

    applyDraggingGroupVisualFrame(sidebarGroupRowElementRefs.current, next)
    draggingGroupVisualRef.current = next
    if (previous?.groupId !== next.groupId) {
      if (previous && previous.groupId !== next.groupId) {
        clearDraggingGroupVisualFrame(sidebarGroupRowElementRefs.current, previous.groupId)
      }
      setDraggingGroupVisual(next)
    }
  }, [sidebarGroupRowElementRefs])
  useEffect(() => clearDraggingGroupOverlay, [])

  const cancelSidebarRuntimeReorderPreviewSettle = useCallback(() => {
    const scheduled = sidebarRuntimeProjectionSettleRafRef.current
    if (scheduled.first !== null) {
      window.cancelAnimationFrame(scheduled.first)
      scheduled.first = null
    }
    if (scheduled.second !== null) {
      window.cancelAnimationFrame(scheduled.second)
      scheduled.second = null
    }
  }, [])

  const prepareSidebarDragTransactionForGesture = useCallback((options: {
    activeDrag?: SidebarDragTransactionActiveDrag
    dragSourceGroupPlaceholder?: SidebarSourceGroupPlaceholder | null
  } = {}) => {
    cancelSidebarRuntimeReorderPreviewSettle()
    sidebarDragSceneRef.current = prepareSidebarDragScene(
      prepareSidebarRuntimeDragTransaction(options),
    )
  }, [cancelSidebarRuntimeReorderPreviewSettle, prepareSidebarRuntimeDragTransaction])
  const clearSidebarDragScene = useCallback(() => {
    sidebarDragSceneRef.current = null
  }, [])
  const suppressNextGroupHeaderClick = useCallback((groupId: string) => {
    suppressedGroupHeaderClickRef.current.add(groupId)
  }, [])
  const consumeGroupHeaderClickSuppression = useCallback((groupId: string) => {
    const suppressed = suppressedGroupHeaderClickRef.current.delete(groupId)
    if (suppressed) logSidebarDragDebug('group-drag:click:suppressed', { groupId })
    return suppressed
  }, [])

  const clearSidebarRuntimeReorderPreview = useCallback(() => {
    cancelSidebarRuntimeReorderPreviewSettle()
    const runtimeGroupBackground = setRuntimePreviewGroupBackground(
      sidebarRowElementRefs.current,
      runtimePreviewGroupIdRef.current,
      null,
      runtimeSuppressedGroupIdRef.current,
      null,
      runtimePreviewGroupBackgroundIdsRef.current,
      new Map(),
    )
    runtimePreviewGroupIdRef.current = runtimeGroupBackground.groupId
    runtimePreviewGroupBackgroundIdsRef.current = runtimeGroupBackground.heightGroupIds
    runtimeSuppressedGroupIdRef.current = runtimeGroupBackground.suppressedGroupId
    clearSidebarRuntimeTransformCommandFrame(
      sidebarRowElementRefs.current,
      sidebarRuntimeTransformFrameRef.current,
    )
  }, [cancelSidebarRuntimeReorderPreviewSettle, sidebarRowElementRefs])

  const clearSidebarPinnedRuntimePreview = useCallback(() => {
    cancelSidebarRuntimeReorderPreviewSettle()
    clearSidebarPinnedRuntimeTransformCommandFrame(
      sidebarItemElementRefs.current,
      sidebarPinnedRuntimeTransformFrameRef.current,
      pinnedSectionElementRef.current,
    )
  }, [cancelSidebarRuntimeReorderPreviewSettle, sidebarItemElementRefs])

  const settleSidebarRuntimeReorderPreviewAfterCommit = useCallback(() => {
    cancelSidebarRuntimeReorderPreviewSettle()
    if (
      sidebarRuntimeTransformFrameRef.current.size === 0 &&
      sidebarPinnedRuntimeTransformFrameRef.current.size === 0
    ) return
    sidebarRuntimeProjectionSettleRafRef.current.first = window.requestAnimationFrame(() => {
      sidebarRuntimeProjectionSettleRafRef.current.first = null
      sidebarRuntimeProjectionSettleRafRef.current.second = window.requestAnimationFrame(() => {
        sidebarRuntimeProjectionSettleRafRef.current.second = null
        clearSidebarRuntimeTransformCommandFrame(
          sidebarRowElementRefs.current,
          sidebarRuntimeTransformFrameRef.current,
        )
        const runtimeGroupBackground = setRuntimePreviewGroupBackground(
          sidebarRowElementRefs.current,
          runtimePreviewGroupIdRef.current,
          null,
          runtimeSuppressedGroupIdRef.current,
          null,
          runtimePreviewGroupBackgroundIdsRef.current,
          new Map(),
        )
        runtimePreviewGroupIdRef.current = runtimeGroupBackground.groupId
        runtimePreviewGroupBackgroundIdsRef.current = runtimeGroupBackground.heightGroupIds
        runtimeSuppressedGroupIdRef.current = runtimeGroupBackground.suppressedGroupId
        clearSidebarPinnedRuntimeTransformCommandFrame(
          sidebarItemElementRefs.current,
          sidebarPinnedRuntimeTransformFrameRef.current,
          pinnedSectionElementRef.current,
        )
      })
    })
  }, [cancelSidebarRuntimeReorderPreviewSettle, sidebarItemElementRefs, sidebarRowElementRefs])

  const updateSidebarRuntimeDragProjectionPreview = useCallback((projection: SidebarDragProjection | null) => {
    const next = projection?.pendingGroupDrop ?? null
    if (!next) {
      updatePendingGroupDropCommitIntent(null)
      clearSidebarRuntimeReorderPreview()
      recordSidebarDragPerformanceCounter('runtimeProjectionFrames')
      return true
    }

    cancelSidebarRuntimeReorderPreviewSettle()
    const transactionTarget = {
      kind: 'pending-drop' as const,
      pendingGroupDrop: next,
    }
    const preparedCommand = resolvePreparedSidebarDragSceneTargetCommand(
      sidebarDragSceneRef.current,
      transactionTarget,
    )
    if (sidebarDragSceneRef.current && !preparedCommand) {
      logSidebarDragDebug('normal-drag:runtime-preview:target-table-miss', {
        next,
        targetKind: transactionTarget.kind,
      })
      recordSidebarDragPerformanceCounter('targetTableMisses')
      recordSidebarDragPerformanceCounter('structuralFallbacks')
      clearSidebarRuntimeReorderPreview()
      return false
    }
    if (preparedCommand) {
      recordSidebarDragPerformanceCounter('targetTableHits')
    }
    const rawRuntimeCommand =
      preparedCommand?.runtimeCommand ??
      (() => {
        const projection = computeSidebarRuntimeRowTransformProjection({
          pendingGroupDrop: next,
        })
        return projection ? createSidebarRuntimeTransformCommand(projection) : null
      })()
    if (!rawRuntimeCommand) {
      logSidebarDragDebug('normal-drag:runtime-preview:runtime-command-null', {
        next,
        preparedCommand: Boolean(preparedCommand),
      })
      recordSidebarDragPerformanceCounter('structuralFallbacks')
      clearSidebarRuntimeReorderPreview()
      return false
    }
    const runtimeCommand = omitFooterRuntimeTransform(rawRuntimeCommand, normalTabsScrolledUnderFooter)

    logSidebarDragDebug('normal-drag:runtime-preview:apply', {
      footerElementFound: sidebarRowElementRefs.current.has(SIDEBAR_FOOTER_RUNTIME_ROW_KEY),
      footerTransformSuppressed:
        normalTabsScrolledUnderFooter && rawRuntimeCommand.transforms.has(SIDEBAR_FOOTER_RUNTIME_ROW_KEY),
      footerTransform: runtimeCommand.transforms.get(SIDEBAR_FOOTER_RUNTIME_ROW_KEY) ?? null,
      next,
      preparedCommand: Boolean(preparedCommand),
      targetLayout: runtimeCommand.targetLayout,
      transformCount: runtimeCommand.transforms.size,
      transformKeys: [...runtimeCommand.transforms.keys()].slice(0, 40),
    })
    updatePendingGroupDropCommitIntent(next)
    recordSidebarDragPerformanceCounter('runtimeProjectionFrames')
    const runtimeGroupBackground = setRuntimePreviewGroupBackground(
      sidebarRowElementRefs.current,
      runtimePreviewGroupIdRef.current,
      sidebarDragProjectionBackgroundGroupId(projection),
      runtimeSuppressedGroupIdRef.current,
      null,
      runtimePreviewGroupBackgroundIdsRef.current,
      runtimeCommand.groupBackgroundHeights,
    )
    runtimePreviewGroupIdRef.current = runtimeGroupBackground.groupId
    runtimePreviewGroupBackgroundIdsRef.current = runtimeGroupBackground.heightGroupIds
    runtimeSuppressedGroupIdRef.current = runtimeGroupBackground.suppressedGroupId
    sidebarRuntimeTransformFrameRef.current = applySidebarRuntimeTransformCommandFrame(
      runtimeCommand,
      sidebarRowElementRefs.current,
      sidebarRuntimeTransformFrameRef.current,
    )
    if (runtimeCommand.transforms.has(SIDEBAR_FOOTER_RUNTIME_ROW_KEY)) {
      window.requestAnimationFrame(() => {
        const footerElement = sidebarRowElementRefs.current.get(SIDEBAR_FOOTER_RUNTIME_ROW_KEY)
        const footerButton = footerElement?.querySelector<HTMLElement>('.tabs-sidebar__footer-item') ?? null
        logSidebarDragDebug('normal-drag:runtime-preview:footer-rect', {
          buttonRect: footerButton ? {
            bottom: Math.round(footerButton.getBoundingClientRect().bottom * 100) / 100,
            top: Math.round(footerButton.getBoundingClientRect().top * 100) / 100,
          } : null,
          footerDataset: footerElement ? {
            projection: footerElement.dataset.sidebarProjectionTransform ?? null,
            runtimeProjection: footerElement.dataset.sidebarRuntimeProjectionTransform ?? null,
          } : null,
          footerRect: footerElement ? {
            bottom: Math.round(footerElement.getBoundingClientRect().bottom * 100) / 100,
            top: Math.round(footerElement.getBoundingClientRect().top * 100) / 100,
          } : null,
          footerStyleTransform: footerElement?.style.transform || null,
          footerTransform: runtimeCommand.transforms.get(SIDEBAR_FOOTER_RUNTIME_ROW_KEY) ?? null,
        })
      })
    }
    return true
  }, [
    cancelSidebarRuntimeReorderPreviewSettle,
    clearSidebarRuntimeReorderPreview,
    computeSidebarRuntimeRowTransformProjection,
    normalTabsScrolledUnderFooter,
    sidebarRowElementRefs,
    updatePendingGroupDropCommitIntent,
  ])
  const updateSidebarRuntimeReorderPreview = useCallback((next: SidebarPendingGroupDropProjection | null) => {
    return updateSidebarRuntimeDragProjectionPreview(next
      ? createSidebarPendingDropProjection({
          isPinnedGroupId: (groupId) => sidebarTabGroups.some((group) => group.id === groupId && group.pinned),
          pendingGroupDrop: next,
        })
      : null)
  }, [sidebarTabGroups, updateSidebarRuntimeDragProjectionPreview])
  const updateSidebarRuntimeBlockReorderPreview = useCallback((next: SidebarBlockReorderPreviewState | null) => {
    if (!next) {
      logSidebarDragDebug('group-drag:runtime-block-preview:clear', {
        activeTransformCount: sidebarRuntimeTransformFrameRef.current.size,
        activeTransformKeys: [...sidebarRuntimeTransformFrameRef.current.keys()].slice(0, 40),
      })
      clearSidebarRuntimeReorderPreview()
      recordSidebarDragPerformanceCounter('runtimeProjectionFrames')
      return true
    }

    cancelSidebarRuntimeReorderPreviewSettle()
    const hasPreparedScene = sidebarDragSceneRef.current !== null
    const transactionTarget = {
      kind: 'block-reorder' as const,
      previewState: next,
    }
    const preparedCommand = resolvePreparedSidebarDragSceneTargetCommand(
      sidebarDragSceneRef.current,
      transactionTarget,
    )
    if (sidebarDragSceneRef.current && !preparedCommand) {
      logSidebarDragDebug('group-drag:runtime-block-preview:target-table-miss', {
        next,
        targetKind: transactionTarget.kind,
      })
      recordSidebarDragPerformanceCounter('targetTableMisses')
      recordSidebarDragPerformanceCounter('structuralFallbacks')
      clearSidebarRuntimeReorderPreview()
      return false
    }
    if (preparedCommand) {
      recordSidebarDragPerformanceCounter('targetTableHits')
    }
    const rawRuntimeCommand =
      preparedCommand?.runtimeCommand ??
      (() => {
        const projection = computeSidebarRuntimeRowTransformProjection({
          blockReorderPreviewState: next,
        })
        return projection ? createSidebarRuntimeTransformCommand(projection) : null
      })()
    if (!rawRuntimeCommand) {
      logSidebarDragDebug('group-drag:runtime-block-preview:runtime-command-null', {
        hasPreparedScene,
        next,
        preparedCommand: Boolean(preparedCommand),
      })
      recordSidebarDragPerformanceCounter('structuralFallbacks')
      clearSidebarRuntimeReorderPreview()
      return false
    }
    const runtimeCommand = omitFooterRuntimeTransform(rawRuntimeCommand, normalTabsScrolledUnderFooter)

    const missingRowKeys = [...runtimeCommand.transforms.keys()]
      .filter((rowKey) => !sidebarRowElementRefs.current.has(rowKey))
      .slice(0, 40)
    logSidebarDragDebug('group-drag:runtime-block-preview:apply', {
      groupBackgroundHeights: [...runtimeCommand.groupBackgroundHeights.entries()].slice(0, 20),
      footerTransformSuppressed:
        normalTabsScrolledUnderFooter && rawRuntimeCommand.transforms.has(SIDEBAR_FOOTER_RUNTIME_ROW_KEY),
      hasPreparedScene,
      missingRowKeys,
      next,
      preparedCommand: Boolean(preparedCommand),
      targetLayout: runtimeCommand.targetLayout,
      transformCount: runtimeCommand.transforms.size,
      transformKeys: [...runtimeCommand.transforms.keys()].slice(0, 40),
    })
    recordSidebarDragPerformanceCounter('runtimeProjectionFrames')
    sidebarRuntimeTransformFrameRef.current = applySidebarRuntimeTransformCommandFrame(
      runtimeCommand,
      sidebarRowElementRefs.current,
      sidebarRuntimeTransformFrameRef.current,
    )
    return true
  }, [
    cancelSidebarRuntimeReorderPreviewSettle,
    clearSidebarRuntimeReorderPreview,
    computeSidebarRuntimeRowTransformProjection,
    normalTabsScrolledUnderFooter,
    sidebarRowElementRefs,
  ])

  useEffect(() => {
    const sidebarItemElements = sidebarItemElementRefs.current
    const pinnedSectionElement = pinnedSectionElementRef.current
    return () => {
      cancelSidebarRuntimeReorderPreviewSettle()
      clearSidebarPinnedRuntimeTransformCommandFrame(
        sidebarItemElements,
        sidebarPinnedRuntimeTransformFrameRef.current,
        pinnedSectionElement,
      )
    }
  }, [cancelSidebarRuntimeReorderPreviewSettle, sidebarItemElementRefs])

  const pinnedSectionRefs = useMemo(() => ({
    setSidebarItemElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
  }), [
    setSidebarItemElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
  ])
  const {
    setPinnedSectionElement,
    setPinnedGroupsSectionElement,
    readPinnedDropZoneClientRect,
    readPinnedGroupDropZoneClientRect,
    readPinnedBoundaryClientRect,
    readPinnedDropGeometryClientRects,
    readPinnedPreviewTargetScreenRect,
    readPinnedPreviewLayout,
    readPinnedPreviewTargetTable,
    readPinnedDropInsertionIndex,
  } = useSidebarPinnedSectionLayout({
    pinnedTabSlotEntriesLength: pinnedTabSlotEntries.length,
    shouldCollapseSinglePinnedDragOut,
    pinnedGroupRowsLength: pinnedGroupRows.length,
    stripRef,
  })
  const setPinnedSectionElementWithRuntime = useCallback((element: HTMLDivElement | null) => {
    pinnedSectionElementRef.current = element
    setPinnedSectionElement(element)
  }, [setPinnedSectionElement])
  const updateSidebarPinnedRuntimePreview = useCallback((next: SidebarPinnedRuntimePreviewState | null) => {
    if (!next) {
      logSidebarDragDebug('pinned-drag:runtime-preview:clear', {
        activeTransformCount: sidebarPinnedRuntimeTransformFrameRef.current.size,
        activeTransformKeys: [...sidebarPinnedRuntimeTransformFrameRef.current.keys()].slice(0, 40),
      })
      clearSidebarPinnedRuntimePreview()
      recordSidebarDragPerformanceCounter('runtimeProjectionFrames')
      return true
    }

    cancelSidebarRuntimeReorderPreviewSettle()
    const currentTable = readPinnedPreviewTargetTable(true)
    const previewTable = readPinnedPreviewTargetTable(next.sourcePinned)
    const runtimeCommand = buildSidebarPinnedRuntimeTransformCommand({
      currentTable,
      entries: pinnedTabSlotEntries,
      preview: next,
      previewTable,
    })
    if (!runtimeCommand) {
      logSidebarDragDebug('pinned-drag:runtime-preview:miss', {
        currentTable: currentTable
          ? {
              columns: currentTable.columns,
              nextPinnedCount: currentTable.nextPinnedCount,
              rowCount: currentTable.rowCount,
              sourcePinned: currentTable.sourcePinned,
              targets: currentTable.targets.map((target) => target.index),
            }
          : null,
        entryCount: pinnedTabSlotEntries.length,
        next,
        previewTable: previewTable
          ? {
              columns: previewTable.columns,
              nextPinnedCount: previewTable.nextPinnedCount,
              rowCount: previewTable.rowCount,
              sourcePinned: previewTable.sourcePinned,
              targets: previewTable.targets.map((target) => target.index),
            }
          : null,
      })
      recordSidebarDragPerformanceCounter('targetTableMisses')
      recordSidebarDragPerformanceCounter('structuralFallbacks')
      clearSidebarPinnedRuntimePreview()
      return false
    }

    logSidebarDragDebug('pinned-drag:runtime-preview:apply', {
      entryCount: pinnedTabSlotEntries.length,
      next,
      sectionMarginBottomPx: runtimeCommand.sectionMarginBottomPx,
      sectionMinHeightPx: runtimeCommand.sectionMinHeightPx,
      transformCount: runtimeCommand.transforms.size,
      transformKeys: [...runtimeCommand.transforms.keys()].slice(0, 40),
    })
    recordSidebarDragPerformanceCounter('targetTableHits')
    recordSidebarDragPerformanceCounter('runtimeProjectionFrames')
    sidebarPinnedRuntimeTransformFrameRef.current = applySidebarPinnedRuntimeTransformCommandFrame(
      runtimeCommand,
      sidebarItemElementRefs.current,
      sidebarPinnedRuntimeTransformFrameRef.current,
      pinnedSectionElementRef.current,
    )
    return true
  }, [
    cancelSidebarRuntimeReorderPreviewSettle,
    clearSidebarPinnedRuntimePreview,
    pinnedTabSlotEntries,
    readPinnedPreviewTargetTable,
    sidebarItemElementRefs,
  ])
  const pinnedGroupsSectionRef = useRef<HTMLUListElement | null>(null)
  const footerRef = useRef<HTMLDivElement | null>(null)
  const setFooterElement = useCallback((element: HTMLDivElement | null) => {
    footerRef.current = element
    if (element) {
      sidebarRowElementRefs.current.set(SIDEBAR_FOOTER_RUNTIME_ROW_KEY, element)
    } else {
      sidebarRowElementRefs.current.delete(SIDEBAR_FOOTER_RUNTIME_ROW_KEY)
    }
  }, [sidebarRowElementRefs])
  const previousPinnedGroupsDividerBottomRef = useRef<number | null>(null)
  const pinnedGroupsDividerFadeTimeoutRef = useRef<number | null>(null)
  const pinnedGroupsDividerSignature = pinnedGroupRows
    .map((row) => `${row.motionKey}:${row.layout.top}:${row.layout.height}`)
    .join('|')
  const holdNormalRowsDuringPinnedTabHandoff = useCallback(() => {
    const token = pinnedTabHandoffHoldTokenRef.current + 1
    pinnedTabHandoffHoldTokenRef.current = token
    setHoldNormalRowsForPinnedTabHandoff(true)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        if (pinnedTabHandoffHoldTokenRef.current !== token) return
        setHoldNormalRowsForPinnedTabHandoff(false)
      })
    })
  }, [])
  const setPinnedGroupsSectionRefs = useCallback(
    (element: HTMLUListElement | null) => {
      pinnedGroupsSectionRef.current = element
      setPinnedGroupsSectionElement(element)
      if (!element) {
        previousPinnedGroupsDividerBottomRef.current = null
      }
    },
    [setPinnedGroupsSectionElement],
  )

  useLayoutEffect(() => {
    const previewGroupId = pinnedGroupDragPreviewGroupId ?? normalGroupDragPreviewGroupId
    if (!previewGroupId) return
    const previewKind = pinnedGroupDragPreviewGroupId ? 'pin' : 'unpin'

    const logGroupPinPreviewDom = (phase: 'layout' | 'raf' | 'second-raf') => {
      const groupHeaderElement = sidebarRowElementRefs.current.get(
        `group-header:${previewGroupId}`,
      )
      const groupHeaderRect = sidebarDebugRect(groupHeaderElement)
      const samplePoint = groupHeaderRect
        ? {
            x: Math.round((groupHeaderRect.left + groupHeaderRect.right) / 2),
            y: Math.round((groupHeaderRect.top + groupHeaderRect.bottom) / 2),
          }
        : null
      const stackAtPreviewCenter = samplePoint
        ? document.elementsFromPoint(samplePoint.x, samplePoint.y)
            .slice(0, 8)
            .map((element) => ({
              className: element.className,
              dataset: element instanceof HTMLElement
                ? {
                    dragState: element.dataset.dragState ?? null,
                    dragging: element.dataset.dragging ?? null,
                    groupPinPreview: element.dataset.groupPinPreview ?? null,
                    groupUnpinPreview: element.dataset.groupUnpinPreview ?? null,
                    groupId: element.dataset.groupId ?? null,
                    normalGroupPreview: element.dataset.normalGroupPreview ?? null,
                    rowKind: element.dataset.rowKind ?? null,
                  }
                : null,
              tagName: element.tagName,
            }))
        : []
      logSidebarDragDebug('group-drag:pin-state-preview:dom', {
        groupHeader: sidebarDebugElementSnapshot(groupHeaderElement),
        groupId: previewGroupId,
        phase,
        pinnedGroupRowsLength: pinnedGroupRows.length,
        pinnedGroupTotalHeight: pinnedGroupLayout.totalHeight,
        pinnedGroupsSection: sidebarDebugElementSnapshot(pinnedGroupsSectionRef.current),
        pinnedSection: sidebarDebugElementSnapshot(pinnedSectionElementRef.current),
        previewKind,
        samplePoint,
        scrollArea: sidebarDebugElementSnapshot(scrollAreaElementRef.current),
        sidebar: sidebarDebugElementSnapshot(scrollAreaElementRef.current?.closest('.tabs-sidebar') as HTMLElement | null),
        stackAtPreviewCenter,
      })
    }

    logGroupPinPreviewDom('layout')
    const rafId = window.requestAnimationFrame(() => {
      logGroupPinPreviewDom('raf')
      window.requestAnimationFrame(() => {
        logGroupPinPreviewDom('second-raf')
      })
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [
    normalGroupDragPreviewGroupId,
    pinnedGroupDragPreviewGroupId,
    pinnedGroupLayout.totalHeight,
    pinnedGroupRows.length,
    sidebarRowElementRefs,
  ])

  useLayoutEffect(() => {
    const element = pinnedGroupsSectionRef.current
    if (!element) return

    const nextBottom = element.getBoundingClientRect().bottom
    const previousBottom = previousPinnedGroupsDividerBottomRef.current
    previousPinnedGroupsDividerBottomRef.current = nextBottom
    if (!shouldFadeSidebarPinnedGroupDivider({ nextBottom, previousBottom })) {
      return
    }

    element.dataset.dividerMotion = 'fading'
    if (pinnedGroupsDividerFadeTimeoutRef.current !== null) {
      window.clearTimeout(pinnedGroupsDividerFadeTimeoutRef.current)
    }
    pinnedGroupsDividerFadeTimeoutRef.current = window.setTimeout(() => {
      if (element.dataset.dividerMotion === 'fading') {
        delete element.dataset.dividerMotion
      }
      pinnedGroupsDividerFadeTimeoutRef.current = null
    }, 140)
  }, [pinnedGroupsDividerSignature])

  useEffect(() => {
    return () => {
      if (pinnedGroupsDividerFadeTimeoutRef.current !== null) {
        window.clearTimeout(pinnedGroupsDividerFadeTimeoutRef.current)
      }
    }
  }, [])

  const createSidebarDragPreviewSnapshot = useCallback(
    (
      tabId: number,
      shape: SidebarTabPreviewShape,
      rect: { height: number; width: number },
    ): Promise<string | undefined> => {
      recordSidebarDragPerformanceCounter('nativeSnapshotGenerations')
      const entry = tabSlotEntriesRef.current.find((candidate: TabSlotEntry) =>
        candidate.leaves.some((leaf) => leaf.tabId === tabId),
      )
      if (!entry) return Promise.resolve(undefined)
      return createSidebarTabPreviewDataUrl(entry, tabs, {
        activeCellId,
        activeTabId,
        height: rect.height,
        shape,
        width: rect.width,
      })
    },
    [activeCellId, activeTabId, tabSlotEntriesRef, tabs],
  )

  const {
    groupDragSessionRef,
    handleGroupHeaderPointerDown,
  } = useSidebarGroupDragController({
    getSidebarDragItems,
    onBeforeDragStart: (options) => {
      dragBoundaryLineCacheRef.current.clear()
      setSidebarBlockReorderPreviewState(null)
      refreshSidebarDragGeometry()
      prepareSidebarDragTransactionForGesture(options)
    },
    readGroupClientRect,
  })

  const {
    dragSessionRef,
    handleGroupTabPointerDown,
    handlePinnedTabPointerDown,
    handleUngroupedTabPointerDown,
  } = useSidebarTabDragController({
    createSidebarDragPreviewSnapshot: (tabId, shape, rect) =>
      createSidebarDragPreviewSnapshot(tabId, shape, rect),
    normalTabHeight: SIDEBAR_TAB_GEOMETRY.normalHeight,
    onBeforeDragStart: (options) => {
      dragBoundaryLineCacheRef.current.clear()
      setSidebarBlockReorderPreviewState(null)
      refreshSidebarDragGeometry()
      prepareSidebarDragTransactionForGesture(options)
    },
    readNormalSidebarSlotScreenRect,
    setActiveTab,
    tabElementRefs,
    tabHoverCard,
    tabs: unpinnedTabs,
  })

  const readSidebarDropInsertionIndex = useCallback(
    (
      targetOrderIndex: number,
      targetGroup: TabGroupMembershipTarget,
    ): number | null => {
      const rows = preparedSidebarRenderRows.rowsWithoutPhantom
      if (targetGroup) {
        const groupHeaderIndex = preparedSidebarRenderRows.groupHeaderIndexById.get(targetGroup.groupId) ?? -1
        if (groupHeaderIndex < 0) return null

        const targetGroupTabIndex = Math.max(0, Math.floor(targetGroup.tabIndex ?? 0))
        let insertionIndex = groupHeaderIndex + 1
        for (let rowIndex = groupHeaderIndex + 1; rowIndex < rows.length; rowIndex++) {
          const row = rows[rowIndex]
          if (row.kind !== 'group-tab' || row.group.id !== targetGroup.groupId) break
          if (row.groupTabIndex >= targetGroupTabIndex) {
            return rowIndex
          }
          insertionIndex = rowIndex + 1
        }
        return insertionIndex
      }

      let orderIndex = 0
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const row = rows[rowIndex]
        if (row.kind === 'group-spacer') continue
        if (row.kind === 'group-header') {
          if (targetOrderIndex <= orderIndex) return rowIndex
          if (row.group.collapsed) {
            orderIndex += row.group.tabIds.length
            if (targetOrderIndex <= orderIndex) return rowIndex + 1
          }
          continue
        }
        if (row.kind === 'group-tab' || row.kind === 'ungrouped-tab') {
          if (targetOrderIndex <= orderIndex) return rowIndex
          orderIndex += Math.max(1, row.entry.leaves.length)
          if (targetOrderIndex <= orderIndex) return rowIndex + 1
        }
      }
      return rows.length
    },
    [preparedSidebarRenderRows],
  )

  const readSidebarInsertionSlotScreenRect = useCallback(
    (
      insertionIndex: number,
      shape: SidebarTabPreviewShape = 'normal',
    ) => {
      const listRect = readSidebarListClientRect()
      if (!listRect) return null

      const rows = preparedSidebarRenderRows.rowsWithoutPhantom
      const clampedInsertionIndex = Math.max(0, Math.min(insertionIndex, rows.length))
      const localTop =
        preparedSidebarRenderRows.insertionTopByIndex[clampedInsertionIndex] ??
        SIDEBAR_TAB_GEOMETRY.listPaddingTop
      const grouped = shape === 'grouped'
      const leftInset = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedLeftInset
        : SIDEBAR_TAB_GEOMETRY.groupListPaddingX
      const rightInset = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedRightInset
        : SIDEBAR_TAB_GEOMETRY.groupListPaddingX
      const height = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedHeight
        : SIDEBAR_TAB_GEOMETRY.normalHeight

      return getScreenRect(new DOMRect(
        listRect.left + leftInset,
        listRect.top + localTop,
        Math.max(1, listRect.width - leftInset - rightInset),
        height,
      ))
    },
    [preparedSidebarRenderRows, readSidebarListClientRect],
  )
  const readSidebarRuntimePendingDropTargetScreenRect = useCallback(
    (
      pendingGroupDrop: SidebarPendingGroupDropProjection,
      shape: SidebarTabPreviewShape,
    ) => {
      const scene = sidebarDragSceneRef.current
      if (!scene) return null

      const preparedCommand = resolvePreparedSidebarDragSceneTargetCommand(scene, {
        kind: 'pending-drop',
        pendingGroupDrop,
      })
      const targetLayout = preparedCommand?.runtimeCommand.targetLayout ?? null
      if (!targetLayout) return null

      const listRect = readSidebarListClientRect()
      if (!listRect) return null

      const grouped = shape === 'grouped'
      const leftInset = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedLeftInset
        : SIDEBAR_TAB_GEOMETRY.groupListPaddingX
      const rightInset = grouped
        ? SIDEBAR_TAB_GEOMETRY.groupedRightInset
        : SIDEBAR_TAB_GEOMETRY.groupListPaddingX

      return getScreenRect(new DOMRect(
        listRect.left + leftInset,
        listRect.top + targetLayout.top,
        Math.max(1, listRect.width - leftInset - rightInset),
        targetLayout.height,
      ))
    },
    [readSidebarListClientRect],
  )

  const {
    allowedCollapsedGroupDropRef,
    collapsedGroupDragOpenRef,
    resetCollapsedGroupDragOpenDwell,
  } = useSidebarCollapsedGroupDwell()
  const clearSidebarBlockReorderPreview = useCallback(() => {
    setSidebarBlockReorderPreviewState(null)
  }, [])
  const updateSidebarBlockReorderPreview = useCallback((next: SidebarBlockReorderPreviewState | null) => {
    setSidebarBlockReorderPreviewState(next)
  }, [])

  useSidebarPointerGestureController({
    allowedCollapsedGroupDropRef,
    beginTabGroupTearOutPreview,
    beginTabTearOutLift,
    beginTabTearOutPreview,
    cancelTabTearOutPreview,
    clearSidebarBlockReorderPreview,
    clearSidebarDragScene,
    clearSidebarPinnedRuntimePreview,
    clearSidebarRuntimeReorderPreview,
    clearLocalHoverInsertionState,
    clearPendingGroupDrop,
    collapsedGroupDragOpenRef,
    commitPendingGroupDrop,
    commitTabGroupTearOut,
    commitTabTearOut,
    computeSidebarBlockTargetIndex,
    computePinnedGroupPlacementSlot,
    computePinnedGroupSlotDropTarget,
    computeSidebarPlacementSlot,
    computeSidebarSlotDropTarget,
    createSidebarDragPreviewSnapshot,
    discardTabTearOutPrime,
    dragBoundaryLineCacheRef,
    dragSessionRef,
    findCollapsedGroupTitleAtPointer,
    groupDragSessionRef,
    holdNormalRowsForPinnedTabHandoff: holdNormalRowsDuringPinnedTabHandoff,
    pendingGroupDropRef,
    pinnedTabSlotEntriesLength: pinnedTabSlotEntries.length,
    readPinnedGroupDropZoneClientRect,
    readPinnedBoundaryClientRect,
    readPinnedDropGeometryClientRects,
    readPinnedDropInsertionIndex,
    readPinnedDropZoneClientRect,
    readPinnedPreviewLayout,
    readPinnedPreviewTargetTable,
    readPinnedPreviewTargetScreenRect,
    readRendererDragGhost,
    readSidebarDropInsertionIndex,
    readSidebarInsertionSlotScreenRect,
    readSidebarListClientRect,
    readSidebarRuntimePendingDropTargetScreenRect,
    readDragPreviewTargetScreenRect,
    readDraggedTabSlotScreenRect,
    readGroupedDropSlotScreenRect,
    readGroupClientRect,
    readStableGroupBottomClientY,
    readStableGroupTopClientY,
    rendererDragGhost,
    reorderPinnedTabGroup,
    reorderTabBlock: reorderUnpinnedTabBlock,
    reorderTabGroup: reorderUnpinnedTabGroup,
    resetCollapsedGroupDragOpenDwell,
    returnTabTearOutToDockedReplica,
    scheduleUpdatePreview,
    settleSidebarRuntimeReorderPreviewAfterCommit,
    setActiveTab,
    setDragSourceGroupPlaceholder,
    setDraggingGroupVisual: setDraggingGroupVisualFast,
    setDraggingTabId,
    setNormalGroupDragPreviewGroupId,
    setPinnedDropPreviewIndex,
    setPinnedDropTargetActive,
    setPinnedGroupDragPreviewGroupId,
    setPinnedGroupReorderPreview,
    setTabGroupPinned,
    setTabPinned,
    setRendererDragGhost: setRendererDragGhostFast,
    setReorderingTabId,
    setTornOutGroupId,
    setTornOutTabId,
    suppressNextGroupHeaderClick,
    splitTabWithTab,
    stripRef,
    tabElementRefs,
    tabGroupIdByTabIdRef,
    tabGroups: sidebarTabGroups,
    tabs: unpinnedTabs,
    tabSlotEntriesRef,
    updatePendingGroupDrop,
    updatePendingGroupDropCommitIntent,
    updateSidebarPinnedRuntimePreview,
    updateSidebarRuntimeBlockReorderPreview,
    updateSidebarRuntimeDragProjectionPreview,
    updateSidebarRuntimeReorderPreview,
    updateSidebarBlockReorderPreview,
    updateTabTearOutPreview,
  })

  const {
    handleNewTab,
    rowActions,
  } = useSidebarRowActions({
    addTab,
    addTabToRight,
    addTabToGroupRight,
    closeOtherTabs,
    closeTabsOutsideGroup,
    closeTabsToRight,
    closeTabsToRightOfGroup,
    consumeGroupHeaderClickSuppression,
    createGroupWithTab,
    createWorktreeFromProjectGroup,
    deleteWorktreeFromProjectGroup,
    deleteTabGroup,
    dragSessionRef,
    duplicateTab,
    focusSplitCell,
    removeTab,
    renameChatTab,
    renameTabGroup,
    reload,
    restoreLastRecentlyClosedEntry,
    setActiveTab,
    setEditingTabGroupId,
    setTabGroupPinned,
    setTabMuted,
    setTabPinned,
    setHoveredGroupId,
    stopTabMediaCapture,
    tabById,
    tabHoverCard,
    toggleTabGroupCollapsed,
    ungroupTab,
    ungroupTabGroup,
  })

  const effectiveSidebarMotionContext = useMemo(() => ({
    ...sidebarMotionContext,
    holdRowsForPinnedTabHandoff: holdNormalRowsForPinnedTabHandoff,
    holdRemovedGroupId: pinnedGroupDragPreviewGroupId,
  }), [holdNormalRowsForPinnedTabHandoff, pinnedGroupDragPreviewGroupId, sidebarMotionContext])
  const normalSidebarMotionEnabled =
    !sidebarMotionSuppressed ||
    normalGroupDragPreviewGroupId !== null
  const pinnedGroupSidebarMotionEnabled =
    !sidebarMotionSuppressed ||
    pinnedGroupReorderPreview !== null

  useLayoutEffect(() => {
    const dragRelatedStateActive =
      sidebarDragVisualActive ||
      sidebarMotionSuppressed ||
      sidebarBlockReorderPreviewState !== null ||
      pinnedGroupReorderPreview !== null ||
      normalGroupDragPreviewGroupId !== null ||
      pinnedGroupDragPreviewGroupId !== null
    if (dragRelatedStateActive) {
      sidebarLayoutDebugFrameBudgetRef.current = 8
    } else if (sidebarLayoutDebugFrameBudgetRef.current > 0) {
      sidebarLayoutDebugFrameBudgetRef.current -= 1
    } else {
      return
    }

    const rowRefKeys = [...sidebarRowElementRefs.current.keys()]
      .filter((key) => key !== SIDEBAR_FOOTER_RUNTIME_ROW_KEY)
      .sort()
    const expectedRowKeys = [...renderRows, ...pinnedGroupRows].map((row) => row.renderKey)
    const missingRowRefs = expectedRowKeys
      .filter((rowKey) => !sidebarRowElementRefs.current.has(rowKey))
      .slice(0, 40)
    const extraRowRefs = rowRefKeys
      .filter((rowKey) => !expectedRowKeys.includes(rowKey))
      .slice(0, 40)
    const runtimeTransformKeys = [...sidebarRuntimeTransformFrameRef.current.keys()].sort()
    const pinnedRuntimeTransformKeys = [...sidebarPinnedRuntimeTransformFrameRef.current.keys()].sort()
    const signature = JSON.stringify({
      draggingGroupVisual,
      draggingTabId,
      expectedRowKeys,
      missingRowRefs,
      normalGroupDragPreviewGroupId,
      pinnedGroupDragPreviewGroupId,
      pinnedGroupReorderPreview,
      pinnedRuntimeTransformKeys,
      renderPendingGroupDrop,
      reorderingTabId,
      rowRefKeys,
      runtimeTransformKeys,
      sidebarBlockReorderPreviewState,
      sidebarDragVisualActive,
      sidebarMotionSuppressed,
      tornOutGroupId,
      tornOutTabId,
    })
    if (signature === sidebarLayoutDebugSignatureRef.current) return
    sidebarLayoutDebugSignatureRef.current = signature

    logSidebarDragDebugAlways('sidebar:layout-debug-snapshot', {
      activeTabId,
      dragRelatedStateActive,
      draggingGroupVisual,
      draggingTabId,
      extraRowRefs,
      missingRowRefs,
      normalGroupDragPreviewGroupId,
      normalRows: summarizeSidebarDebugRows(renderRows),
      pinnedGroupDragPreviewGroupId,
      pinnedGroupReorderPreview,
      pinnedGroups: summarizeSidebarDebugGroups(visualPinnedTabGroups),
      pinnedRows: summarizeSidebarDebugRows(pinnedGroupRows),
      pinnedRuntimeTransformCount: pinnedRuntimeTransformKeys.length,
      pinnedRuntimeTransformKeys: pinnedRuntimeTransformKeys.slice(0, 40),
      renderPendingGroupDrop,
      reorderingTabId,
      rowRefCount: rowRefKeys.length,
      rowRefKeys: rowRefKeys.slice(0, 80),
      runtimeTransformCount: runtimeTransformKeys.length,
      runtimeTransformKeys: runtimeTransformKeys.slice(0, 40),
      sidebarBlockReorderPreviewState,
      sidebarDragVisualActive,
      sidebarMotionSuppressed,
      tabGroups: summarizeSidebarDebugGroups(sidebarTabGroups),
      tabOrder: tabs.map((tab) => ({
        pinned: tab.pinned,
        tabId: tab.tabId,
      })),
      tornOutGroupId,
      tornOutTabId,
    })
  }, [
    activeTabId,
    draggingGroupVisual,
    draggingTabId,
    normalGroupDragPreviewGroupId,
    pinnedGroupDragPreviewGroupId,
    pinnedGroupReorderPreview,
    pinnedGroupRows,
    renderPendingGroupDrop,
    renderRows,
    reorderingTabId,
    sidebarBlockReorderPreviewState,
    sidebarDragVisualActive,
    sidebarMotionSuppressed,
    sidebarRowElementRefs,
    sidebarTabGroups,
    tabs,
    tornOutGroupId,
    tornOutTabId,
    visualPinnedTabGroups,
  ])

  useSidebarMotionController({
    containerRef: stripRef,
    context: effectiveSidebarMotionContext,
    enabled: normalSidebarMotionEnabled,
    layout: sidebarLayout,
    rowElementsRef: sidebarRowElementRefs,
  })
  useSidebarMotionController({
    containerRef: pinnedGroupsSectionRef,
    context: pinnedGroupMotionContext,
    enabled: pinnedGroupSidebarMotionEnabled,
    layout: pinnedGroupLayout,
    rowElementsRef: sidebarRowElementRefs,
  })
  useSidebarRowTransformProjection({
    projection: sidebarRowTransformProjection,
    rowElementsRef: sidebarRowElementRefs,
  })
  useSidebarMeasuredVerticalMotion({
    elementRef: footerRef,
    enabled: !sidebarMotionSuppressed && !normalTabsScrolledUnderFooter,
    motionKey: SIDEBAR_FOOTER_RUNTIME_ROW_KEY,
    preserveRuntimeProjectionTransform: true,
  })
  const {
    isTabDragInProgress,
    sidebarRowActions,
    sidebarRowDragHandlers,
    sidebarRowRefs,
    sidebarRowState,
  } = useSidebarRowProps({
    activeCellId,
    activeTabId,
    draggingGroupVisual,
    draggingTabId,
    editingTabGroupId,
    groupHeaderPointerDown: handleGroupHeaderPointerDown,
    groupTabPointerDown: handleGroupTabPointerDown,
    hoveredGroupId,
    normalGroupDragPreviewGroupId,
    pendingGroupDrop: renderPendingGroupDrop,
    phantomGhostRef,
    phantomSlotRef,
    popoverPreviewTabId,
    reorderingTabId,
    rowActions,
    setSidebarItemElementRef,
    setSidebarRowElementRef,
    setSidebarSlotElementRef,
    setTabElementRef,
    tabById,
    tornOutGroupId,
    tornOutTabId,
    ungroupedTabPointerDown: handleUngroupedTabPointerDown,
  })
  const pinnedGroupRowDragHandlers = useMemo<typeof sidebarRowDragHandlers>(() => ({
    ...sidebarRowDragHandlers,
    groupHeaderPointerDown: (event, group) => {
      event.stopPropagation()
      logSidebarDragDebug('group-drag:pinned-header:pointerdown:forward', {
        groupId: group.id,
        groupPinned: group.pinned ?? false,
        pointer: {
          clientX: event.clientX,
          clientY: event.clientY,
          pointerId: event.pointerId,
        },
        targetClassName: (event.target as HTMLElement | null)?.className ?? null,
        targetTagName: (event.target as HTMLElement | null)?.tagName ?? null,
      })
      sidebarRowDragHandlers.groupHeaderPointerDown(event, group)
    },
  }), [sidebarRowDragHandlers])
  const { onPointerDown: handleSidebarWindowDragPointerDown } = useDragOrClick({
    onClick: () => {
      // Empty-space click on the sidebar is a no-op.
    },
    onDragStart: ({ screenX, screenY }) => {
      void window.browserShell.beginWindowDrag({ screenX, screenY })
    },
  })
  const handleSidebarPointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    if (!shouldStartSidebarWindowDrag(event)) return
    handleSidebarWindowDragPointerDown(event)
  }, [handleSidebarWindowDragPointerDown])
  const groupDragPreviewFloating =
    pinnedGroupDragPreviewGroupId !== null ||
    normalGroupDragPreviewGroupId !== null
  const shouldRenderPinnedGroupsSection =
    pinnedGroupRows.length > 0 ||
    normalGroupDragPreviewGroupId !== null
  const pinnedGroupsSectionStyle = useMemo<CSSProperties | undefined>(
    () => shouldRenderPinnedGroupsSection
      ? { height: `${pinnedGroupLayout.totalHeight}px` }
      : undefined,
    [pinnedGroupLayout.totalHeight, shouldRenderPinnedGroupsSection],
  )
  const scrollAreaStyle = useMemo<CSSProperties | undefined>(
    () => groupDragPreviewFloating
      ? {
          overflow: 'visible',
          position: 'relative',
          zIndex: 20,
        }
      : undefined,
    [groupDragPreviewFloating],
  )

  return (
    <aside
      className="tabs-sidebar"
      data-collapsed={collapsed ? 'true' : 'false'}
      data-group-pin-preview={pinnedGroupDragPreviewGroupId !== null ? 'true' : 'false'}
      data-group-unpin-preview={normalGroupDragPreviewGroupId !== null ? 'true' : 'false'}
      data-normal-tabs-scrolled={normalTabsScrolledUnderPinned ? 'true' : 'false'}
      data-normal-tabs-scrolled-under-footer={normalTabsScrolledUnderFooter ? 'true' : 'false'}
      data-resizing={isResizingSidebar ? 'true' : 'false'}
      data-tab-dragging={sidebarMotionSuppressed ? 'true' : 'false'}
      aria-hidden={collapsed}
      onPointerDown={handleSidebarPointerDown}
      style={{
        '--tabs-sidebar-width': collapsed ? '0px' : `${sidebarWidth}px`,
      } as SidebarStyle}
    >
      <TabsSidebarHeader
        activeTabId={activeTabId}
        collapsed={collapsed}
        onPopoverPreviewTab={setPopoverPreviewTabId}
        onSelectTab={setActiveTab}
        sidebarWidth={sidebarWidth}
        tabs={tabs}
      />

      <TabsSidebarPinnedSection
        activeCellId={activeCellId}
        activeTabId={activeTabId}
        actions={sidebarRowActions}
        collapseSingleDraggedOut={shouldCollapseSinglePinnedDragOut}
        draggedOutTabId={draggedOutPinnedTabId}
        draggingTabId={draggingTabId}
        isDropTargetActive={pinnedDropTargetActive}
        isTabDragInProgress={isTabDragInProgress}
        onPinnedTabPointerDown={handlePinnedTabPointerDown}
        pinnedEntries={pinnedTabSlotEntries}
        popoverPreviewTabId={popoverPreviewTabId}
        previewInsertionIndex={pinnedDropPreviewIndex}
        refs={pinnedSectionRefs}
        reorderingTabId={reorderingTabId}
        sectionRef={setPinnedSectionElementWithRuntime}
        tabById={tabById}
        tornOutTabId={tornOutTabId}
      />

      <div
        ref={setScrollAreaElement}
        className="tabs-sidebar__scroll-area"
        onScroll={handleSidebarScroll}
        style={scrollAreaStyle}
      >
        {shouldRenderPinnedGroupsSection ? (
          <ul
            ref={setPinnedGroupsSectionRefs}
            className="tabs-sidebar__pinned-groups-section"
            data-empty={pinnedGroupRows.length === 0 ? 'true' : 'false'}
            data-pending-drop={
              renderPendingGroupDrop?.targetGroupId &&
              pinnedTabGroups.some((group) => group.id === renderPendingGroupDrop.targetGroupId)
                ? 'true'
                : 'false'
            }
            style={pinnedGroupsSectionStyle}
          >
            <TabsSidebarRows
              actions={sidebarRowActions}
              dragHandlers={pinnedGroupRowDragHandlers}
              hoverInsertionState={null}
              hoverPhantomSlotHeight={hoverPhantomSlotHeight}
              refs={sidebarRowRefs}
              renderRows={pinnedGroupRows}
              state={sidebarRowState}
            />
          </ul>
        ) : null}

        <ul ref={stripRef} className="tabs-sidebar__list">
          <TabsSidebarRows
            actions={sidebarRowActions}
            dragHandlers={sidebarRowDragHandlers}
            hoverInsertionState={hoverInsertionState}
            hoverPhantomSlotHeight={hoverPhantomSlotHeight}
            refs={sidebarRowRefs}
            renderRows={renderRows}
            state={sidebarRowState}
          />
        </ul>

        {normalTabsScrolledUnderFooter ? null : (
          <TabsSidebarFooter footerRef={setFooterElement} onNewTab={handleNewTab} />
        )}
      </div>

      {normalTabsScrolledUnderFooter ? (
        <TabsSidebarFooter footerRef={setFooterElement} onNewTab={handleNewTab} />
      ) : null}

      <TabsSidebarDragGhost
        activeCellId={activeCellId}
        activeTabId={activeTabId}
        dragGhostElementRef={rendererDragGhostElementRef}
        dragGhost={rendererDragGhost}
        tabById={tabById}
      />

      <TabsSidebarResizeHandle
        collapsed={collapsed}
        onResizePointerDown={handleResizePointerDown}
        onResetWidth={setSidebarWidth}
        sidebarWidth={sidebarWidth}
      />
    </aside>
  )
}

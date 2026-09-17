import {
  enqueueRendererDebugLog,
  serializeRendererDebugPayload,
} from './renderer-debug-log-queue'

const SIDEBAR_DRAG_DEBUG_PORT = import.meta.env?.VITE_SIDEBAR_DRAG_DEBUG_PORT || '7432'
const SIDEBAR_DRAG_DEBUG_ENDPOINT = `http://127.0.0.1:${SIDEBAR_DRAG_DEBUG_PORT}/sidebar-drag`
const SIDEBAR_PINNED_GROUP_DEBUG_RUN_ID = 'sidebar-drag-forensics-r2'
const SIDEBAR_DRAG_DEBUG_STORAGE_KEY = 'browser-shell:sidebar-drag-debug'
const LEGACY_PINNED_GROUP_DRAG_DEBUG_STORAGE_KEY = 'browser-shell:pinned-group-drag-debug'

let sidebarDragDebugSeq = 0

type SidebarDragDebugHypothesisId = 'H0' | 'H1' | 'H2' | 'H3' | 'H4' | 'H5'

type SidebarVisualDebugRow = Record<string, unknown> & {
  elementKey: string
  groupId: string | null
  rect: {
    bottom: number
    height: number
    left: number
    right: number
    top: number
    width: number
  }
  rowKind: string | null
  tabIds: number[]
  transform: string | null
}

type SidebarPinnedLayoutDebugRect = {
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}

type SidebarPinnedLayoutDebugElement = {
  clientSize: { height: number; width: number }
  dataset: Record<string, string | null>
  offsetSize: { height: number; width: number }
  rect: SidebarPinnedLayoutDebugRect
  scrollSize: { height: number; width: number }
  style: Record<string, string>
}

export type SidebarPinnedLayoutDebugState = {
  devicePixelRatio: number
  grid: SidebarPinnedLayoutDebugElement | null
  section: SidebarPinnedLayoutDebugElement | null
  tiles: Array<{
    animations: Array<{
      currentTime: number | null
      playState: AnimationPlayState
      progress: number | null
      playbackRate: number
    }>
    dataset: Record<string, string | null>
    domIndex: number
    elementKey: string
    layout: {
      height: number
      left: number
      top: number
      width: number
    }
    rect: SidebarPinnedLayoutDebugRect
    slotId: string | null
    style: Record<string, string>
    tabIds: number[]
  }>
}

function roundDebugPx(value: number): number {
  return Math.round(value * 100) / 100
}

function pinnedLayoutDebugRect(rect: DOMRect): SidebarPinnedLayoutDebugRect {
  return {
    bottom: roundDebugPx(rect.bottom),
    height: roundDebugPx(rect.height),
    left: roundDebugPx(rect.left),
    right: roundDebugPx(rect.right),
    top: roundDebugPx(rect.top),
    width: roundDebugPx(rect.width),
  }
}

function capturePinnedLayoutDebugElement(
  element: HTMLElement | null,
): SidebarPinnedLayoutDebugElement | null {
  if (!element) return null
  const style = window.getComputedStyle(element)
  return {
    clientSize: {
      height: roundDebugPx(element.clientHeight),
      width: roundDebugPx(element.clientWidth),
    },
    dataset: {
      pinnedRuntimeSection: element.dataset.sidebarPinnedRuntimeSection ?? null,
      previewOnly: element.dataset.previewOnly ?? null,
    },
    offsetSize: {
      height: roundDebugPx(element.offsetHeight),
      width: roundDebugPx(element.offsetWidth),
    },
    rect: pinnedLayoutDebugRect(element.getBoundingClientRect()),
    scrollSize: {
      height: roundDebugPx(element.scrollHeight),
      width: roundDebugPx(element.scrollWidth),
    },
    style: {
      columnGap: style.columnGap,
      display: style.display,
      gridAutoColumns: style.gridAutoColumns,
      gridAutoFlow: style.gridAutoFlow,
      gridAutoRows: style.gridAutoRows,
      gridTemplateColumns: style.gridTemplateColumns,
      gridTemplateRows: style.gridTemplateRows,
      height: style.height,
      marginBottom: style.marginBottom,
      minHeight: style.minHeight,
      paddingBottom: style.paddingBottom,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      paddingTop: style.paddingTop,
      rowGap: style.rowGap,
      transition: style.transition,
      width: style.width,
    },
  }
}

function parsePinnedLayoutTabIds(element: HTMLElement): number[] {
  const explicitTabIds = element.dataset.tabIds
    ?.split(',')
    .map((value) => Number(value))
    .filter(Number.isFinite) ?? []
  if (explicitTabIds.length > 0) return explicitTabIds
  const ownTabId = Number(element.dataset.tabId)
  return Number.isFinite(ownTabId) ? [ownTabId] : []
}

export function captureSidebarPinnedLayoutDebugState(): SidebarPinnedLayoutDebugState {
  if (typeof document === 'undefined') {
    return { devicePixelRatio: 1, grid: null, section: null, tiles: [] }
  }
  const section = document.querySelector<HTMLElement>('.tabs-sidebar__pinned-section')
  const grid = section?.querySelector<HTMLElement>('.tabs-sidebar__pinned-grid') ?? null
  const tiles = grid
    ? Array.from(grid.children)
        .filter((candidate): candidate is HTMLElement => (
          candidate instanceof HTMLElement &&
          candidate.classList.contains('tabs-sidebar__pinned-tab')
        ))
        .map((element, domIndex) => {
          const style = window.getComputedStyle(element)
          const slotId = element.dataset.slotId ?? null
          const tabIds = parsePinnedLayoutTabIds(element)
          const animations = (element.getAnimations?.() ?? []).map((animation) => {
            const timing = animation.effect?.getComputedTiming()
            const currentTime = animation.currentTime
            return {
              currentTime: typeof currentTime === 'number'
                ? roundDebugPx(currentTime)
                : null,
              playbackRate: animation.playbackRate,
              playState: animation.playState,
              progress: typeof timing?.progress === 'number'
                ? roundDebugPx(timing.progress)
                : null,
            }
          })
          return {
            animations,
            dataset: {
              active: element.dataset.active ?? null,
              reordering: element.dataset.reordering ?? null,
              runtimeCleanupToken: element.dataset.sidebarPinnedRuntimeCleanupToken ?? null,
              runtimeTransform: element.dataset.sidebarPinnedRuntimeTransform ?? null,
              tornOut: element.dataset.tornOut ?? null,
            },
            domIndex,
            elementKey: slotId ?? `tabs:${tabIds.join(',') || domIndex}`,
            layout: {
              height: roundDebugPx(element.offsetHeight),
              left: roundDebugPx(element.offsetLeft),
              top: roundDebugPx(element.offsetTop),
              width: roundDebugPx(element.offsetWidth),
            },
            rect: pinnedLayoutDebugRect(element.getBoundingClientRect()),
            slotId,
            style: {
              display: style.display,
              gridColumn: style.gridColumn,
              gridRow: style.gridRow,
              inlineTransform: element.style.transform || '',
              inlineTransition: element.style.transition || '',
              opacity: style.opacity,
              transform: style.transform,
              transition: style.transition,
              visibility: style.visibility,
              width: style.width,
            },
            tabIds,
          }
        })
    : []
  return {
    devicePixelRatio: window.devicePixelRatio,
    grid: capturePinnedLayoutDebugElement(grid),
    section: capturePinnedLayoutDebugElement(section),
    tiles,
  }
}

function pinnedLayoutRectDelta(
  before: SidebarPinnedLayoutDebugRect | null | undefined,
  after: SidebarPinnedLayoutDebugRect | null | undefined,
): Record<string, number> | null {
  if (!before || !after) return null
  return {
    height: roundDebugPx(after.height - before.height),
    left: roundDebugPx(after.left - before.left),
    top: roundDebugPx(after.top - before.top),
    width: roundDebugPx(after.width - before.width),
  }
}

export function diffSidebarPinnedLayoutDebugState(
  before: SidebarPinnedLayoutDebugState | null,
  after: SidebarPinnedLayoutDebugState,
): Record<string, unknown> {
  if (!before) return { baselineMissing: true }
  const beforeTiles = new Map(before.tiles.map((tile) => [tile.elementKey, tile]))
  const afterTiles = new Map(after.tiles.map((tile) => [tile.elementKey, tile]))
  const changedTiles = after.tiles.flatMap((tile) => {
    const previous = beforeTiles.get(tile.elementKey)
    if (!previous) return [{ elementKey: tile.elementKey, status: 'added' }]
    const rectDelta = pinnedLayoutRectDelta(previous.rect, tile.rect)
    const layoutDelta = {
      height: roundDebugPx(tile.layout.height - previous.layout.height),
      left: roundDebugPx(tile.layout.left - previous.layout.left),
      top: roundDebugPx(tile.layout.top - previous.layout.top),
      width: roundDebugPx(tile.layout.width - previous.layout.width),
    }
    const changed =
      previous.domIndex !== tile.domIndex ||
      Object.values(rectDelta ?? {}).some((value) => Math.abs(value) >= 0.01) ||
      Object.values(layoutDelta).some((value) => Math.abs(value) >= 0.01) ||
      previous.style.transform !== tile.style.transform ||
      previous.style.width !== tile.style.width ||
      previous.animations.length !== tile.animations.length
    return changed
      ? [{
          animationCount: {
            after: tile.animations.length,
            before: previous.animations.length,
          },
          domIndex: { after: tile.domIndex, before: previous.domIndex },
          elementKey: tile.elementKey,
          layoutDelta,
          rectDelta,
          transform: {
            after: tile.style.transform,
            before: previous.style.transform,
          },
          width: { after: tile.style.width, before: previous.style.width },
        }]
      : []
  })
  return {
    changedTiles,
    gridRectDelta: pinnedLayoutRectDelta(before.grid?.rect, after.grid?.rect),
    removedTileKeys: before.tiles
      .filter((tile) => !afterTiles.has(tile.elementKey))
      .map((tile) => tile.elementKey),
    sectionRectDelta: pinnedLayoutRectDelta(before.section?.rect, after.section?.rect),
  }
}

function sidebarDragDebugHypothesisId(event: string): SidebarDragDebugHypothesisId {
  if (event.startsWith('user-marker:')) return 'H0'
  if (event.includes('placeholder')) return 'H1'
  if (event.startsWith('handoff-opacity:')) return 'H2'
  if (event.startsWith('handoff-frame:')) return 'H3'
  if (event.includes('hysteresis')) return 'H2'
  if (
    event.includes('native-transaction') ||
    event.includes('native-committed') ||
    event.includes('authoritative-flush') ||
    event.includes('commit-layout') ||
    event.includes('commit-settle') ||
    event.includes('runtime-settle') ||
    event.includes('snapshot') ||
    event.includes('reconcile')
  ) {
    return 'H3'
  }
  if (
    event.includes('boundary') ||
    event.includes('candidate-coherence') ||
    event.includes('group-decision') ||
    event.includes('pin-state') ||
    event.includes('surface-change') ||
    event.includes('zones')
  ) {
    return 'H4'
  }
  return 'H5'
}

type BrowserShellDebugLogWindow = Window & {
  browserShell?: {
    debugLog?: (payload: {
      runId: string
      hypothesisId: string
      location: string
      message: string
      data: Record<string, unknown>
    }) => Promise<boolean>
  }
}

export function isSidebarDragDebugEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (typeof window === 'undefined') return false
  if (
    import.meta.env?.VITE_SIDEBAR_DRAG_DEBUG === '1' ||
    import.meta.env?.VITE_SIDEBAR_DRAG_DEBUG_ALWAYS === '1'
  ) return true
  try {
    return (
      window.localStorage.getItem(SIDEBAR_DRAG_DEBUG_STORAGE_KEY) === '1' ||
      window.sessionStorage.getItem(SIDEBAR_DRAG_DEBUG_STORAGE_KEY) === '1' ||
      window.localStorage.getItem(LEGACY_PINNED_GROUP_DRAG_DEBUG_STORAGE_KEY) === '1' ||
      window.sessionStorage.getItem(LEGACY_PINNED_GROUP_DRAG_DEBUG_STORAGE_KEY) === '1'
    )
  } catch {
    return false
  }
}

export function logSidebarDragDebug(event: string, data: Record<string, unknown> = {}): void {
  if (!isSidebarDragDebugEnabled()) return
  writeSidebarDragDebug(event, data)
}

export function isSidebarDragDebugAlwaysEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (typeof window === 'undefined') return false
  return (
    import.meta.env?.VITE_SIDEBAR_DRAG_DEBUG_ALWAYS === '1' ||
    isSidebarDragDebugEnabled()
  )
}

export function logSidebarDragDebugAlways(event: string, data: Record<string, unknown> = {}): void {
  if (!isSidebarDragDebugAlwaysEnabled()) return
  writeSidebarDragDebug(event, data)
}

function sidebarVisualDebugElements(): HTMLElement[] {
  const seen = new Set<HTMLElement>()
  const elements: HTMLElement[] = []
  for (const candidate of document.querySelectorAll<HTMLElement>(
    '.tabs-sidebar [data-row-kind], .tabs-sidebar [data-tab-id]',
  )) {
    const visualElement = candidate.closest<HTMLElement>('[data-row-kind]') ?? candidate
    if (seen.has(visualElement)) continue
    seen.add(visualElement)
    elements.push(visualElement)
  }
  return elements
}

export function captureSidebarVisualDebugState(): SidebarVisualDebugRow[] {
  if (typeof document === 'undefined') return []
  // Call sites pass this as an eager log argument; the log itself early-returns
  // when debugging is off, but the capture (up to 120 rects, computed styles and
  // sub-queries, each forcing layout) had already run on every native
  // transaction fold, i.e. every tab switch, in every build.
  if (!isSidebarDragDebugEnabled() && !isSidebarDragDebugAlwaysEnabled()) return []
  return sidebarVisualDebugElements().slice(0, 120).map((visualElement, index) => {
    const rect = visualElement.getBoundingClientRect()
    const style = window.getComputedStyle(visualElement)
    const tabIds = Array.from(visualElement.querySelectorAll<HTMLElement>('[data-tab-id]'))
      .map((element) => Number(element.dataset.tabId))
      .filter(Number.isFinite)
    if (visualElement.dataset.tabId) {
      const ownTabId = Number(visualElement.dataset.tabId)
      if (Number.isFinite(ownTabId) && !tabIds.includes(ownTabId)) tabIds.unshift(ownTabId)
    }
    const rowKind = visualElement.dataset.rowKind ?? null
    const groupId = visualElement.dataset.groupId ?? null
    return {
      dataset: {
        dragOverlay: visualElement.dataset.dragOverlay ?? null,
        dragState: visualElement.dataset.dragState ?? null,
        groupPinPreview: visualElement.dataset.groupPinPreview ?? null,
        groupUnpinPreview: visualElement.dataset.groupUnpinPreview ?? null,
        normalGroupPreview: visualElement.dataset.normalGroupPreview ?? null,
        pendingDrop: visualElement.dataset.pendingDrop ?? null,
        projectionTransform: visualElement.dataset.sidebarProjectionTransform ?? null,
        runtimeProjectionTransform: visualElement.dataset.sidebarRuntimeProjectionTransform ?? null,
        tornOut: visualElement.dataset.tornOut ?? null,
      },
      elementKey: `${rowKind ?? 'tab'}:${groupId ?? '-'}:${tabIds.join(',') || index}`,
      groupId,
      opacity: style.opacity,
      rect: {
        bottom: roundDebugPx(rect.bottom),
        height: roundDebugPx(rect.height),
        left: roundDebugPx(rect.left),
        right: roundDebugPx(rect.right),
        top: roundDebugPx(rect.top),
        width: roundDebugPx(rect.width),
      },
      rowKind,
      tabIds,
      transform: style.transform === 'none' ? null : style.transform,
      transition: {
        delay: style.transitionDelay,
        duration: style.transitionDuration,
        property: style.transitionProperty,
      },
      visibility: style.visibility,
    }
  })
}

export function captureSidebarTabHandoffDebugState(tabId: number): Record<string, unknown> {
  if (typeof document === 'undefined') return { tabId }
  const authoritativeTabs = Array.from(document.querySelectorAll<HTMLElement>(
    `.tabs-sidebar__tab[data-tab-id="${tabId}"]`,
  )).filter((element) => !element.closest('.tabs-sidebar__drag-ghost'))
  const authoritativeTab = authoritativeTabs[0] ?? null
  const row = authoritativeTab?.closest<HTMLElement>('[data-row-kind]') ?? null
  const ghost = document.querySelector<HTMLElement>(
    `.tabs-sidebar__drag-ghost[data-tab-id="${tabId}"]`,
  )
  const tabStyle = authoritativeTab ? window.getComputedStyle(authoritativeTab) : null
  const ghostStyle = ghost ? window.getComputedStyle(ghost) : null
  return {
    authoritativeTabCount: authoritativeTabs.length,
    authoritativeTabOpacity: tabStyle?.opacity ?? null,
    authoritativeTabTransition: tabStyle
      ? {
          delay: tabStyle.transitionDelay,
          duration: tabStyle.transitionDuration,
          property: tabStyle.transitionProperty,
        }
      : null,
    ghostOpacity: ghostStyle?.opacity ?? null,
    ghostPresent: ghost !== null,
    rowKind: row?.dataset.rowKind ?? null,
    rowReordering: row?.dataset.reordering ?? null,
    tabId,
  }
}

export function captureSidebarVisualDebugSnapshot(): Record<string, unknown> {
  if (typeof document === 'undefined') return { adjacency: [], anomalies: [], rows: [] }
  const rows = captureSidebarVisualDebugState()
  const visuallyOrderedRows = [...rows]
    .filter((row) => row.rect.height > 0 && row.visibility !== 'hidden')
    .sort((left, right) => left.rect.top - right.rect.top || left.rect.left - right.rect.left)
  const adjacency = visuallyOrderedRows.slice(1).flatMap((row, index) => {
    const previous = visuallyOrderedRows[index]
    const horizontalOverlapPx = Math.max(
      0,
      Math.min(row.rect.right, previous.rect.right) - Math.max(row.rect.left, previous.rect.left),
    )
    const comparableWidth = Math.min(row.rect.width, previous.rect.width)
    if (horizontalOverlapPx < comparableWidth * 0.5) return []
    const gapPx = roundDebugPx(row.rect.top - previous.rect.bottom)
    const centerDistancePx = roundDebugPx(
      (row.rect.top + row.rect.bottom - previous.rect.top - previous.rect.bottom) / 2,
    )
    return [{
      centerDistancePx,
      from: previous.elementKey,
      gapPx,
      horizontalOverlapPx: roundDebugPx(horizontalOverlapPx),
      overlapPx: roundDebugPx(Math.max(0, -gapPx)),
      to: row.elementKey,
    }]
  })
  const anomalies = adjacency
    .filter((pair) => pair.overlapPx > 0.5 || Math.abs(pair.centerDistancePx) < 4)
    .map((pair) => ({ ...pair }))
  const sidebar = document.querySelector<HTMLElement>('.tabs-sidebar')
  const sidebarRect = sidebar?.getBoundingClientRect() ?? null
  return {
    adjacency,
    anomalies,
    rows,
    sidebarRect: sidebarRect
      ? {
          bottom: roundDebugPx(sidebarRect.bottom),
          height: roundDebugPx(sidebarRect.height),
          left: roundDebugPx(sidebarRect.left),
          right: roundDebugPx(sidebarRect.right),
          top: roundDebugPx(sidebarRect.top),
          width: roundDebugPx(sidebarRect.width),
        }
      : null,
  }
}

export function captureSidebarPointerHitDebugState(
  clientX: number,
  clientY: number,
): Array<Record<string, unknown>> {
  if (typeof document === 'undefined') return []
  return document.elementsFromPoint(clientX, clientY).slice(0, 12).map((element) => ({
    className: typeof element.className === 'string' ? element.className : null,
    dataset: element instanceof HTMLElement
      ? {
          boundaryId: element.dataset.boundaryId ?? null,
          groupId: element.dataset.groupId ?? null,
          rowKind: element.dataset.rowKind ?? null,
          sectionId: element.dataset.sectionId ?? null,
          tabId: element.dataset.tabId ?? null,
        }
      : null,
    tagName: element.tagName,
  }))
}

function writeSidebarDragDebug(event: string, data: Record<string, unknown> = {}): void {
  const performanceTime = typeof performance === 'undefined' ? null : performance.now()
  const timeOriginMs = typeof performance === 'undefined' ? null : performance.timeOrigin
  const wallUnixMs = performanceTime === null || timeOriginMs === null
    ? Date.now()
    : timeOriginMs + performanceTime
  const payload = {
    data,
    event,
    href: typeof window === 'undefined' ? null : window.location.href,
    seq: ++sidebarDragDebugSeq,
    time: performanceTime ?? Date.now(),
    timeOriginMs,
    wallTime: new Date().toISOString(),
    wallUnixMs,
  }

  enqueueRendererDebugLog(() => {
    const serialized = serializeRendererDebugPayload(payload)
    if (!serialized) return

    try {
      const request = (window as BrowserShellDebugLogWindow).browserShell?.debugLog?.({
        runId: SIDEBAR_PINNED_GROUP_DEBUG_RUN_ID,
        hypothesisId: sidebarDragDebugHypothesisId(event),
        location: event,
        message: event.startsWith('user-marker:')
          ? 'User observed a sidebar drag defect'
          : 'Sidebar drag forensic event',
        data: serialized.value as Record<string, unknown>,
      })
      void request?.catch(() => undefined)
    } catch {
      // IPC structured-clone failures must not escape into the drag commit.
    }

    try {
      void fetch(SIDEBAR_DRAG_DEBUG_ENDPOINT, {
        body: serialized.json,
        headers: { 'content-type': 'text/plain' },
        keepalive: true,
        method: 'POST',
      }).catch(() => undefined)
    } catch {
      // Debug transport failures are intentionally ignored.
    }
  })
}

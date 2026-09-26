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
type SidebarDragDebugData = Record<string, unknown> | (() => Record<string, unknown>)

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

function roundDebugPx(value: number): number {
  return Math.round(value * 100) / 100
}

function sidebarDragDebugHypothesisId(event: string): SidebarDragDebugHypothesisId {
  if (event.startsWith('user-marker:')) return 'H0'
  if (event.includes('placeholder')) return 'H1'
  if (event.startsWith('handoff-opacity:')) return 'H2'
  if (event.startsWith('handoff-frame:')) return 'H3'
  if (event.includes('hysteresis')) return 'H2'
  if (
    event.includes('native-transaction') ||
    event.includes('commit-settle') ||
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

export function logSidebarDragDebug(event: string, data: SidebarDragDebugData = {}): void {
  if (!isSidebarDragDebugEnabled()) return
  writeSidebarDragDebug(event, typeof data === 'function' ? data() : data)
}

export function isSidebarDragDebugAlwaysEnabled(): boolean {
  if (!import.meta.env?.DEV) return false
  if (typeof window === 'undefined') return false
  return (
    import.meta.env?.VITE_SIDEBAR_DRAG_DEBUG_ALWAYS === '1' ||
    isSidebarDragDebugEnabled()
  )
}

export function logSidebarDragDebugAlways(event: string, data: SidebarDragDebugData = {}): void {
  if (!isSidebarDragDebugAlwaysEnabled()) return
  writeSidebarDragDebug(event, typeof data === 'function' ? data() : data)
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
  // Capture can be an eager log argument; gate before querying or measuring.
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

import type {
  NativeBrowserShellGeometry,
  NativeBrowserShellRect,
  NativeBrowserShellState,
  NativeBrowserShellViewportsReady,
} from './contracts'

export interface NativeBrowserShellBrowserTabViewport {
  webContentsHandleId: number
  bounds: NativeBrowserShellRect
  visible: boolean
  /** Clockwise DIP radii: top-left, top-right, bottom-right, bottom-left. */
  cornerRadii?: [number, number, number, number]
}

export interface NativeBrowserShellViewportHostTarget {
  setBrowserTabViewports: (
    viewports: readonly NativeBrowserShellBrowserTabViewport[],
  ) => boolean
  focusBrowserTabViewport?: (webContentsHandleId: number) => boolean
}

export interface NativeBrowserShellMainRendererTarget {
  setMainWebContentsViewBoundsOverride: (
    rect: NativeBrowserShellRect | null,
  ) => boolean
}

export type NativeBrowserGeometryApplyResult =
  | 'applied'
  | 'ignored'
  | 'pending'
  | 'released'

function setBrowserTabViewports(
  target: NativeBrowserShellViewportHostTarget,
  viewports: readonly NativeBrowserShellBrowserTabViewport[],
): boolean {
  try {
    return target.setBrowserTabViewports(viewports)
  } catch {
    // A destroyed BrowserWindow has no remaining viewport ownership to
    // release. Every non-empty batch must be retried against a live window.
    return viewports.length === 0
  }
}

type NativeBrowserShellViewportIdentity = {
  cellId: string | null
  tabId: number
  targetWebContentsId: number
  viewportRect: NativeBrowserShellRect
}

function flattenSplitLeaves(
  node: NativeBrowserShellState['splitLayout']['slots'][number]['root'],
): Array<{ cellId: string; tabId: number }> {
  return node.kind === 'leaf'
    ? [{ cellId: node.id, tabId: node.tabId }]
    : node.children.flatMap(flattenSplitLeaves)
}

function activeViewportLeaves(
  state: NativeBrowserShellState,
): Array<{ cellId: string; tabId: number }> {
  if (state.activeTabId !== null) {
    const slot = state.splitLayout.slots.find((candidate) => (
      flattenSplitLeaves(candidate.root).some((leaf) => leaf.tabId === state.activeTabId)
    ))
    return slot ? flattenSplitLeaves(slot.root) : []
  }
  const activeSlot = (
    state.splitLayout.activeSlotId
      ? state.splitLayout.slots.find((slot) => slot.id === state.splitLayout.activeSlotId) ?? null
      : null
  ) ?? state.splitLayout.slots[0] ?? null
  return activeSlot ? flattenSplitLeaves(activeSlot.root) : []
}

function activeSplitLeaves(
  state: NativeBrowserShellState,
): Array<{ cellId: string; tabId: number }> {
  const leaves = activeViewportLeaves(state)
  return leaves.length >= 2 ? leaves : []
}

function sameIntegerSet(left: readonly number[], right: readonly number[]): boolean {
  if (left.length !== right.length) return false
  const rightIds = new Set(right)
  return left.every((id) => rightIds.has(id))
}

function sameViewport(left: NativeBrowserShellBrowserTabViewport,
  right: NativeBrowserShellBrowserTabViewport | undefined): boolean {
  return right !== undefined && left.webContentsHandleId === right.webContentsHandleId
    && left.visible === right.visible
    && left.bounds.x === right.bounds.x && left.bounds.y === right.bounds.y
    && left.bounds.width === right.bounds.width && left.bounds.height === right.bounds.height
    && left.cornerRadii?.length === right.cornerRadii?.length
    && (left.cornerRadii?.every((radius, index) => radius === right.cornerRadii?.[index]) ?? true)
}

function normalizedRendererBounds(
  bounds: NativeBrowserShellRect,
  leadingInset: number,
): NativeBrowserShellRect {
  const width = Math.max(0, Math.round(bounds.width))
  const height = Math.max(0, Math.round(bounds.height))
  const x = Math.min(width, Math.max(0, Math.round(leadingInset)))
  return { x, y: 0, width: Math.max(0, width - x), height }
}

const DEFAULT_NATIVE_CHAT_PANEL_WIDTH = 420
const MINIMUM_NATIVE_CHAT_PANEL_WIDTH = 340
const MAXIMUM_NATIVE_CHAT_PANEL_WIDTH = 800
const MINIMUM_NATIVE_BROWSER_WIDTH = 280
const NATIVE_CHAT_PANEL_GAP = 6

export function nativeBrowserShellMainRendererBoundsForState(
  state: NativeBrowserShellState,
  windowContentBounds: NativeBrowserShellRect,
): NativeBrowserShellRect {
  const leadingInset = state.contentFullscreen || state.sidebarCollapsed
    ? 0
    : Math.max(state.sidebarMinimumWidth, state.sidebarWidth)
  const browserRegion = normalizedRendererBounds(windowContentBounds, leadingInset)
  if (state.contentFullscreen || state.chatPanel.mode !== 'docked') return browserRegion
  const maximumWidth = Math.min(
    browserRegion.width,
    Math.min(
      MAXIMUM_NATIVE_CHAT_PANEL_WIDTH,
      Math.max(
        MINIMUM_NATIVE_CHAT_PANEL_WIDTH,
        browserRegion.width - MINIMUM_NATIVE_BROWSER_WIDTH - NATIVE_CHAT_PANEL_GAP,
      ),
    ),
  )
  const minimumWidth = Math.min(MINIMUM_NATIVE_CHAT_PANEL_WIDTH, maximumWidth)
  const width = Math.min(maximumWidth, Math.max(minimumWidth, DEFAULT_NATIVE_CHAT_PANEL_WIDTH))
  return {
    x: browserRegion.x + browserRegion.width - width,
    y: browserRegion.y,
    width,
    height: browserRegion.height,
  }
}

export function nativeBrowserShellMainRendererBoundsForGeometry(
  geometry: NativeBrowserShellGeometry,
): NativeBrowserShellRect {
  return { ...geometry.mainRendererFrame }
}

/**
 * Applies AppKit-owned window partition geometry to BrowserWindow's primary
 * renderer view. The AppKit overlay remains full-window while the renderer is
 * physically inset, so React no longer needs to reserve sidebar space.
 */
export class NativeBrowserShellMainRendererGeometryController {
  private latestGeometry: NativeBrowserShellGeometry | null = null
  private lastReceivedSequence = -1
  private lastAppliedSequence = -1

  constructor(private readonly target: NativeBrowserShellMainRendererTarget) {}

  applyState(
    state: NativeBrowserShellState,
    windowContentBounds: NativeBrowserShellRect,
  ): NativeBrowserGeometryApplyResult {
    return this.target.setMainWebContentsViewBoundsOverride(
      nativeBrowserShellMainRendererBoundsForState(state, windowContentBounds),
    ) ? 'applied' : 'pending'
  }

  receive(
    geometry: NativeBrowserShellGeometry,
    state: NativeBrowserShellState,
  ): NativeBrowserGeometryApplyResult {
    if (geometry.shellId !== state.shellId) return 'ignored'
    if (geometry.sequence <= this.lastReceivedSequence) return 'ignored'
    this.lastReceivedSequence = geometry.sequence
    this.latestGeometry = geometry
    return this.reconcile(state)
  }

  reconcile(state: NativeBrowserShellState): NativeBrowserGeometryApplyResult {
    const geometry = this.latestGeometry
    if (!geometry) return 'pending'
    if (geometry.shellId !== state.shellId) return 'ignored'
    if (geometry.sequence <= this.lastAppliedSequence) return 'ignored'
    return this.reapplyLatest(state)
  }

  reapplyLatest(state: NativeBrowserShellState): NativeBrowserGeometryApplyResult {
    const geometry = this.latestGeometry
    if (!geometry) return 'pending'
    if (geometry.shellId !== state.shellId) return 'ignored'
    if (!this.target.setMainWebContentsViewBoundsOverride(
      nativeBrowserShellMainRendererBoundsForGeometry(geometry),
    )) return 'pending'
    this.lastAppliedSequence = geometry.sequence
    return 'applied'
  }

  release(): NativeBrowserGeometryApplyResult {
    this.latestGeometry = null
    this.lastReceivedSequence = -1
    this.lastAppliedSequence = -1
    return this.target.setMainWebContentsViewBoundsOverride(null)
      ? 'released'
      : 'pending'
  }
}

/**
 * Reconciles AppKit-owned geometry with BrowserWindow-owned native viewports.
 * One validated call replaces the complete hosted set, so a split layout can
 * never expose a half-applied combination of old and new pane ownership.
 */
export class NativeBrowserShellViewportGeometryController {
  private latestGeometry: NativeBrowserShellGeometry | null = null
  private lastReceivedSequence = -1
  private readonly lastBoundsByWebContentsId = new Map<number, NativeBrowserShellRect>()
  private auxiliaryViewports: NativeBrowserShellBrowserTabViewport[] = []
  private lastReadyIdentity: string | null = null
  // Presentation only: the last batch actually accepted by the native host.
  // Never use this to infer tab membership, selection, or new pane bounds.
  private appliedViewports: readonly NativeBrowserShellBrowserTabViewport[] = []

  constructor(
    private readonly target: NativeBrowserShellViewportHostTarget,
    private readonly onViewportsReady?: (receipt: NativeBrowserShellViewportsReady) => void,
  ) {}

  setAuxiliaryViewports(
    viewports: readonly NativeBrowserShellBrowserTabViewport[],
  ): void {
    this.auxiliaryViewports = viewports.map((viewport) => ({
      webContentsHandleId: viewport.webContentsHandleId,
      bounds: { ...viewport.bounds },
      visible: viewport.visible,
    }))
  }

  receive(
    geometry: NativeBrowserShellGeometry,
    state: NativeBrowserShellState,
  ): NativeBrowserGeometryApplyResult {
    if (geometry.shellId !== state.shellId) return 'ignored'
    if (geometry.sequence <= this.lastReceivedSequence) return 'ignored'
    this.lastReceivedSequence = geometry.sequence
    this.latestGeometry = geometry
    return this.reconcile(state)
  }

  reconcile(state: NativeBrowserShellState): NativeBrowserGeometryApplyResult {
    const geometry = this.latestGeometry
    if (!geometry) return 'pending'
    if (geometry.shellId !== state.shellId) {
      this.release()
      return 'ignored'
    }

    if (!geometry.viewportVisibilityAuthoritative) {
      this.release()
      return 'released'
    }

    if (geometry.nativeLayoutRevision !== state.nativeLayoutRevision) {
      return this.awaitMatchingGeometry(state)
    }

    const fullscreenWebContentsId = state.contentFullscreenWebContentsId
    const expectedManagedIds = state.singlePaneLayout.enabled
      && state.singlePaneLayout.targetWebContentsId !== null
      ? [state.singlePaneLayout.targetWebContentsId]
      : activeViewportLeaves(state).map((leaf) => leaf.tabId)
    const expectedVisibleIds = fullscreenWebContentsId !== null
      ? [fullscreenWebContentsId]
      : state.browserContentHidden
        ? []
        : expectedManagedIds
    if (
      !sameIntegerSet(geometry.managedViewportTargetWebContentsIds, expectedManagedIds)
      || !sameIntegerSet(geometry.visibleViewportTargetWebContentsIds, expectedVisibleIds)
    ) {
      return this.awaitMatchingGeometry(state)
    }

    const input = state.singlePaneLayout
    const splitLeaves = activeSplitLeaves(state)
    if (
      fullscreenWebContentsId === null
      && (!input.enabled || input.targetWebContentsId === null)
      && splitLeaves.length === 0
    ) {
      return this.release() ? 'released' : 'pending'
    }

    let desired: NativeBrowserShellViewportIdentity[]
    if (fullscreenWebContentsId !== null) {
      if (
        geometry.targetWebContentsId !== fullscreenWebContentsId
        || !geometry.enabled
        || !geometry.viewportRect
        || geometry.splitViewports.length > 0
      ) {
        this.release()
        return 'ignored'
      }
      desired = [{
        cellId: null,
        tabId: fullscreenWebContentsId,
        targetWebContentsId: fullscreenWebContentsId,
        viewportRect: geometry.viewportRect,
      }]
    } else if (input.enabled && input.targetWebContentsId !== null) {
      if (geometry.layoutRevision !== input.layoutRevision) {
        return this.awaitMatchingGeometry(state)
      }
      if (
        geometry.targetWebContentsId !== input.targetWebContentsId
        || !geometry.enabled
        || !geometry.viewportRect
        || geometry.splitViewports.length > 0
      ) {
        this.release()
        return 'ignored'
      }
      desired = [{
        cellId: null,
        tabId: input.targetWebContentsId,
        targetWebContentsId: input.targetWebContentsId,
        viewportRect: geometry.viewportRect,
      }]
    } else {
      if (
        geometry.enabled
        || geometry.targetWebContentsId !== null
        || geometry.viewportRect !== null
        || geometry.splitViewports.length !== splitLeaves.length
      ) {
        this.release()
        return 'ignored'
      }
      const geometryByCellId = new Map(
        geometry.splitViewports.map((viewport) => [viewport.cellId, viewport]),
      )
      desired = splitLeaves.flatMap((leaf) => {
        const viewport = geometryByCellId.get(leaf.cellId)
        return viewport?.tabId === leaf.tabId ? [{
          cellId: leaf.cellId,
          tabId: leaf.tabId,
          targetWebContentsId: viewport.targetWebContentsId,
          viewportRect: viewport.viewportRect,
        }] : []
      })
      if (desired.length !== splitLeaves.length) {
        this.release()
        return 'ignored'
      }
    }

    const focusedTabId = state.activeTabId
    desired.sort((left, right) => {
      const leftFocused = left.tabId === focusedTabId
      const rightFocused = right.tabId === focusedTabId
      return Number(leftFocused) - Number(rightFocused)
    })
    for (const viewport of desired) {
      this.lastBoundsByWebContentsId.set(
        viewport.targetWebContentsId,
        viewport.viewportRect,
      )
    }
    const desiredById = new Map(
      desired.map((viewport) => [viewport.targetWebContentsId, viewport]),
    )
    const visibleIds = new Set(geometry.visibleViewportTargetWebContentsIds)
    const viewports = expectedManagedIds.map((webContentsId): NativeBrowserShellBrowserTabViewport => {
      const viewport = desiredById.get(webContentsId)
      return {
        webContentsHandleId: webContentsId,
        bounds: viewport?.viewportRect
          ?? this.lastBoundsByWebContentsId.get(webContentsId)
          ?? { x: 0, y: 0, width: 0, height: 0 },
        visible: visibleIds.has(webContentsId),
        cornerRadii: state.contentFullscreen
          ? [0, 0, 0, 0]
          : !geometry.enabled ? [0, 0, 9, 9]
            : geometry.toolbarFrame ? [0, 0, 10, 10] : [10, 10, 10, 10],
      }
    })
    viewports.sort((left, right) => {
      if (left.visible !== right.visible) return Number(left.visible) - Number(right.visible)
      const leftFocused = left.webContentsHandleId === focusedTabId
      const rightFocused = right.webContentsHandleId === focusedTabId
      return Number(leftFocused) - Number(rightFocused)
    })
    const applied = this.applyViewports([...viewports, ...this.auxiliaryViewports])
    if (!applied) {
      this.lastReadyIdentity = null
      return 'pending'
    }
    const receipt: NativeBrowserShellViewportsReady = {
      shellId: state.shellId,
      nativeLayoutRevision: state.nativeLayoutRevision,
      activeTabId: state.activeTabId,
      focusedCellId: activeViewportLeaves(state)
        .find((leaf) => leaf.tabId === state.activeTabId)?.cellId ?? null,
      visibleWebContentsIds: viewports
        .filter((viewport) => viewport.visible)
        .map((viewport) => viewport.webContentsHandleId),
    }
    const identity = JSON.stringify(receipt)
    if (identity !== this.lastReadyIdentity) {
      this.lastReadyIdentity = identity
      this.onViewportsReady?.(receipt)
    }
    return 'applied'
  }

  private applyViewports(viewports: readonly NativeBrowserShellBrowserTabViewport[]): boolean {
    if (!setBrowserTabViewports(this.target, viewports)) return false
    this.appliedViewports = viewports
    return true
  }

  private awaitMatchingGeometry(state: NativeBrowserShellState): NativeBrowserGeometryApplyResult {
    this.lastReadyIdentity = null
    // AppKit geometry is delivered asynchronously. A close commits its native
    // layout first; tearing down the entire previous batch in that gap unbinds
    // every surviving Chromium view and produces a full-split flash. Keep only
    // still-authorized views at their *accepted* bounds until the replacement
    // geometry arrives. No new pane, visibility grant or readiness receipt may
    // be synthesized from the old layout.
    const managed = new Set(state.singlePaneLayout.enabled
      && state.singlePaneLayout.targetWebContentsId !== null
      ? [state.singlePaneLayout.targetWebContentsId]
      : activeViewportLeaves(state).map(leaf => leaf.tabId))
    const retained = this.appliedViewports
      .filter(viewport => managed.has(viewport.webContentsHandleId))
      .map(viewport => ({ ...viewport, visible: viewport.visible && (
        state.contentFullscreenWebContentsId !== null
          ? viewport.webContentsHandleId === state.contentFullscreenWebContentsId
          : !state.browserContentHidden
      ) }))
    const next = [...retained, ...this.auxiliaryViewports]
    if (next.length !== this.appliedViewports.length
      || next.some((viewport, index) => !sameViewport(viewport, this.appliedViewports[index]))) {
      this.applyViewports(next)
    }
    return 'pending'
  }

  release(): boolean {
    this.lastReadyIdentity = null
    this.appliedViewports = []
    return setBrowserTabViewports(this.target, [])
  }
}

import type { TabsOrientation } from '@shared/tabs/tab-tearout'
import type { Rectangle } from 'electron'

export type TearOutScreenPoint = {
  x: number
  y: number
}

export type TearOutScreenRect = TearOutScreenPoint & {
  width: number
  height: number
}

export type TearOutPreviewSize = {
  height: number
  width: number
}

// Independently reconstructed from the pinned Dia 1.46 preview-size path.
// See docs/native-dia-tearout-preview-reconstruction.md for evidence and limits.
const PREVIEW_WIDTH = 210
const PREVIEW_SOURCE_CHROME_HEIGHT = 80
const PREVIEW_FALLBACK_HEIGHT = 138.6

/**
 * Default flare expansion applied around the docked tab snapshot. Mirrors
 * `kDockedTabFlareOutsetX` / `kDockedTabFlareOutsetBottom` in the native
 * bridge so the reordering panel matches the size the panel was created at
 * during `startPreview`. If the debug-tunable values diverge significantly
 * we'll surface them through the renderer; for now the defaults are stable
 * enough to hardcode.
 */
const DOCKED_REPLICA_FLARE_X_PX = 19
const DOCKED_REPLICA_FLARE_BOTTOM_PX = 4

export function getTargetWindowBoundsForSourceBounds(
  sourceBounds: Rectangle,
  pointer: TearOutScreenPoint,
  tabRect: TearOutScreenRect,
): Rectangle {
  const offsetX = Math.round(pointer.x - tabRect.x)
  const offsetY = Math.round(pointer.y - tabRect.y)

  return {
    x: Math.round(pointer.x - offsetX),
    y: Math.round(pointer.y - offsetY),
    width: sourceBounds.width,
    height: sourceBounds.height,
  }
}

export function getPreviewSizeForSourceBounds(sourceBounds: Rectangle): TearOutPreviewSize {
  const validSource = Number.isFinite(sourceBounds.width) && sourceBounds.width > 0 &&
    Number.isFinite(sourceBounds.height) && sourceBounds.height > PREVIEW_SOURCE_CHROME_HEIGHT
  const height = validSource
    ? (sourceBounds.height - PREVIEW_SOURCE_CHROME_HEIGHT) * (PREVIEW_WIDTH / sourceBounds.width)
    : PREVIEW_FALLBACK_HEIGHT
  return {
    width: PREVIEW_WIDTH,
    height: Number.isFinite(height) ? Math.max(1, Math.round(height)) : Math.round(PREVIEW_FALLBACK_HEIGHT),
  }
}

export function getPreviewOffset(
  _pointer: TearOutScreenPoint,
  _tabRect: TearOutScreenRect,
  previewSize: TearOutPreviewSize,
  _orientation: TabsOrientation = 'horizontal',
): TearOutScreenPoint {
  // Only the detached preview is centered. In-strip row dragging retains its
  // original grab point via getDockedReplicaPointerOffset below.
  return {
    x: previewSize.width / 2,
    y: previewSize.height / 2,
  }
}

export function getPreviewBounds(
  pointer: TearOutScreenPoint,
  previewOffset: TearOutScreenPoint,
  previewSize: TearOutPreviewSize,
): TearOutScreenRect {
  return {
    x: Math.round(pointer.x - previewOffset.x),
    y: Math.round(pointer.y - previewOffset.y),
    width: previewSize.width,
    height: previewSize.height,
  }
}

/**
 * Pointer-along-main-axis offset within the docked replica panel,
 * captured at session begin. Used by `getDockedReplicaBoundsForReorder`
 * so the panel tracks the cursor at the same offset throughout the
 * in-strip drag — i.e. the cursor stays grabbing the same point on the
 * tab.
 *
 * For horizontal active tabs the panel is flare-expanded (the panel's
 * left edge sits `flareX` to the left of the tab's left edge), so the
 * offset includes the flare width. Inactive horizontal tabs and ALL
 * vertical sidebar tabs have no flare in the renderer, so the panel
 * matches the tab rect exactly and the offset is just
 * `pointer.<main> - tab.<main>`.
 */
export function getDockedReplicaPointerOffset(
  pointer: TearOutScreenPoint,
  tabRect: TearOutScreenRect,
  isActive: boolean,
  orientation: TabsOrientation = 'horizontal',
): number {
  if (orientation === 'vertical') {
    // Vertical sidebar: main axis is Y, no flare adjustment.
    return Math.round(pointer.y - tabRect.y)
  }
  const flareX = isActive ? DOCKED_REPLICA_FLARE_X_PX : 0
  return Math.round(pointer.x - tabRect.x + flareX)
}

/**
 * Compute the panel bounds for the in-strip reordering stage. Keeps the
 * panel's docked size intact and locks the off-axis coordinate to the
 * source tab strip; the main axis slides with the pointer.
 *
 * Horizontal: Y locked to `tabRect.y`, X slides with `pointer.x`.
 * Vertical:   X locked to `tabRect.x`, Y slides with `pointer.y`.
 *
 * For horizontal active tabs the panel is flare-expanded (extra `flareX`
 * on each side, `flareBottom` below) so the visible curved wings + tab
 * body line up with the source slot. Inactive horizontal tabs and all
 * vertical sidebar tabs have no flare in the renderer (see
 * `.tab-flare { opacity: 0 }` in browser-shell.css; only
 * `.tab[data-active='true'] .tab-flare` lights up, and the sidebar tab
 * styles use a simple pill with no flare element at all), so the panel
 * matches the tab rect exactly to avoid showing empty strip background
 * around the dragged tab.
 *
 * Bounds are in screen coordinates (Y down from the top).
 */
export function getDockedReplicaBoundsForReorder(
  pointer: TearOutScreenPoint,
  tabRect: TearOutScreenRect,
  pointerOffsetMain: number,
  isActive: boolean,
  orientation: TabsOrientation = 'horizontal',
): TearOutScreenRect {
  if (orientation === 'vertical') {
    // Vertical sidebar: lock X to the strip, slide Y with the pointer.
    // No flares on sidebar tabs, so the panel matches the slot rect.
    return {
      x: Math.round(tabRect.x),
      y: Math.round(pointer.y - pointerOffsetMain),
      width: Math.round(tabRect.width),
      height: Math.round(tabRect.height),
    }
  }
  const flareX = isActive ? DOCKED_REPLICA_FLARE_X_PX : 0
  const flareBottom = isActive ? DOCKED_REPLICA_FLARE_BOTTOM_PX : 0
  return {
    x: Math.round(pointer.x - pointerOffsetMain),
    y: Math.round(tabRect.y),
    width: Math.round(tabRect.width + flareX * 2),
    height: Math.round(tabRect.height + flareBottom),
  }
}

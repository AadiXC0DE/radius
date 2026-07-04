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

const PREVIEW_POINTER_INSET_PX = 28
const PREVIEW_POINTER_MAX_Y_PX = 48
const PREVIEW_POINTER_MAX_X_PX = 48
const PREVIEW_SCALE = 0.15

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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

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
  const scaledWidth = Math.round(sourceBounds.width * PREVIEW_SCALE)
  const scaledHeight = Math.round(sourceBounds.height * PREVIEW_SCALE)

  return {
    width: Math.max(1, scaledWidth),
    height: Math.max(1, scaledHeight),
  }
}

export function getPreviewOffset(
  pointer: TearOutScreenPoint,
  tabRect: TearOutScreenRect,
  previewSize: TearOutPreviewSize,
  orientation: TabsOrientation = 'horizontal',
): TearOutScreenPoint {
  if (orientation === 'vertical') {
    // Vertical sidebar: tab strip is tall, so the pointer can travel
    // freely along Y within the slot but X is clamped to a small band
    // (the strip itself is narrow). This keeps the lifted preview card
    // hugging the cursor naturally as the user drags out laterally.
    return {
      x: Math.round(clamp(pointer.x - tabRect.x, PREVIEW_POINTER_INSET_PX, PREVIEW_POINTER_MAX_X_PX)),
      y: Math.round(clamp(pointer.y - tabRect.y, PREVIEW_POINTER_INSET_PX, previewSize.height - PREVIEW_POINTER_INSET_PX)),
    }
  }
  return {
    x: Math.round(clamp(pointer.x - tabRect.x, PREVIEW_POINTER_INSET_PX, previewSize.width - PREVIEW_POINTER_INSET_PX)),
    y: Math.round(clamp(pointer.y - tabRect.y, PREVIEW_POINTER_INSET_PX, PREVIEW_POINTER_MAX_Y_PX)),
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

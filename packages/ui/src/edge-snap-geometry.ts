export type SnapEdge = 'top' | 'bottom' | 'left' | 'right'

export const SNAP_MARGIN = 8
export const DRAG_THRESHOLD = 5
export const VELOCITY_MULTIPLIER = 150
export const COLLAPSED_SIZE = 20

export interface ToolbarState {
  edge: SnapEdge
  ratio: number
  collapsed: boolean
}

/**
 * For vertical edges (left/right), the toolbar is rotated 90° around top-left.
 * After rotation, visual dimensions are swapped:
 * - Visual width = original height
 * - Visual height = original width
 */
export const getPositionFromEdgeAndRatio = (
  edge: SnapEdge,
  ratio: number,
  elementWidth: number,
  elementHeight: number,
  bounds: { width: number; height: number }
) => {
  const viewportWidth = bounds.width > 0 ? bounds.width : window.innerWidth
  const viewportHeight = bounds.height > 0 ? bounds.height : window.innerHeight

  if (edge === 'top' || edge === 'bottom') {
    const minX = SNAP_MARGIN
    const maxX = Math.max(SNAP_MARGIN, viewportWidth - elementWidth - SNAP_MARGIN)
    const minY = SNAP_MARGIN
    const maxY = Math.max(SNAP_MARGIN, viewportHeight - elementHeight - SNAP_MARGIN)

    const availableWidth = Math.max(0, viewportWidth - elementWidth - SNAP_MARGIN * 2)
    const positionX = Math.min(maxX, Math.max(minX, SNAP_MARGIN + availableWidth * ratio))
    const positionY = edge === 'top' ? minY : maxY
    return { x: positionX, y: positionY }
  }

  const visualHeight = elementWidth

  const minY = SNAP_MARGIN
  const maxY = Math.max(SNAP_MARGIN, viewportHeight - visualHeight - SNAP_MARGIN)

  const availableHeight = Math.max(0, viewportHeight - visualHeight - SNAP_MARGIN * 2)
  const positionY = Math.min(maxY, Math.max(minY, SNAP_MARGIN + availableHeight * ratio))

  if (edge === 'left') {
    return { x: SNAP_MARGIN + elementHeight, y: positionY }
  }
  return { x: viewportWidth - SNAP_MARGIN, y: positionY }
}

export const getRatioFromPosition = (
  edge: SnapEdge,
  positionX: number,
  positionY: number,
  elementWidth: number,
  _elementHeight: number,
  bounds: { width: number; height: number }
) => {
  const viewportWidth = bounds.width > 0 ? bounds.width : window.innerWidth
  const viewportHeight = bounds.height > 0 ? bounds.height : window.innerHeight

  if (edge === 'top' || edge === 'bottom') {
    const availableWidth = viewportWidth - elementWidth - SNAP_MARGIN * 2
    if (availableWidth <= 0) return 0.5
    return Math.max(0, Math.min(1, (positionX - SNAP_MARGIN) / availableWidth))
  }

  const visualHeight = elementWidth
  const availableHeight = viewportHeight - visualHeight - SNAP_MARGIN * 2
  if (availableHeight <= 0) return 0.5
  return Math.max(0, Math.min(1, (positionY - SNAP_MARGIN) / availableHeight))
}

export const getSnapPosition = (
  currentX: number,
  currentY: number,
  elementWidth: number,
  elementHeight: number,
  velocityX: number,
  velocityY: number,
  bounds: { width: number; height: number },
  currentEdge?: SnapEdge,
): { edge: SnapEdge; x: number; y: number } => {
  const viewportWidth = bounds.width > 0 ? bounds.width : window.innerWidth
  const viewportHeight = bounds.height > 0 ? bounds.height : window.innerHeight
  const isCurrentlyVertical = currentEdge === 'left' || currentEdge === 'right'

  // Convert transform-pivot position to visual center, accounting for rotation.
  // When rotated 90° CW around top-left (vertical edges):
  //   visual bounding box = [x-H, x] × [y, y+W]
  //   visual center = (x - H/2, y + W/2)
  // When not rotated (horizontal edges):
  //   visual center = (x + W/2, y + H/2)
  let vcx: number, vcy: number
  if (isCurrentlyVertical) {
    vcx = currentX - elementHeight / 2
    vcy = currentY + elementWidth / 2
  } else {
    vcx = currentX + elementWidth / 2
    vcy = currentY + elementHeight / 2
  }

  const projCX = vcx + velocityX * VELOCITY_MULTIPLIER
  const projCY = vcy + velocityY * VELOCITY_MULTIPLIER

  // Clamp projected center inside the viewport to prevent off-screen snaps
  const clampedCX = Math.max(0, Math.min(projCX, viewportWidth))
  const clampedCY = Math.max(0, Math.min(projCY, viewportHeight))

  const distTop = clampedCY
  const distBottom = viewportHeight - clampedCY
  const distLeft = clampedCX
  const distRight = viewportWidth - clampedCX

  const minDist = Math.min(distTop, distBottom, distLeft, distRight)

  let targetEdge: SnapEdge
  if (minDist === distTop) targetEdge = 'top'
  else if (minDist === distLeft) targetEdge = 'left'
  else if (minDist === distRight) targetEdge = 'right'
  else targetEdge = 'bottom'

  // Compute the transform-pivot snap position for the target edge.
  // For horizontal edges the element is not rotated (top-left = transform pivot).
  // For vertical edges the element is rotated; getPositionFromEdgeAndRatio
  // already handles the coordinate system.
  if (targetEdge === 'top' || targetEdge === 'bottom') {
    const snapX = clampedCX - elementWidth / 2
    return {
      edge: targetEdge,
      x: Math.max(SNAP_MARGIN, Math.min(snapX, viewportWidth - elementWidth - SNAP_MARGIN)),
      y: targetEdge === 'top' ? SNAP_MARGIN : viewportHeight - elementHeight - SNAP_MARGIN,
    }
  }

  // Vertical target — toolbar will be rotated, visual height = elementWidth
  const snapY = clampedCY - elementWidth / 2
  const clampedSnapY = Math.max(SNAP_MARGIN, Math.min(snapY, viewportHeight - elementWidth - SNAP_MARGIN))
  return {
    edge: targetEdge,
    x: targetEdge === 'left' ? SNAP_MARGIN + elementHeight : viewportWidth - SNAP_MARGIN,
    y: clampedSnapY,
  }
}

export const saveToolbarState = (storageKey: string, state: ToolbarState): void => {
  try {
    localStorage.setItem(storageKey, JSON.stringify(state))
  } catch {
    // Ignore localStorage errors
  }
}

export const loadToolbarState = (storageKey: string): ToolbarState | null => {
  try {
    const raw = localStorage.getItem(storageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed.edge === 'string' &&
      typeof parsed.ratio === 'number' &&
      typeof parsed.collapsed === 'boolean'
    ) {
      return parsed as ToolbarState
    }
    return null
  } catch {
    return null
  }
}


import * as React from 'react'
import {
  type SnapEdge,
  SNAP_MARGIN,
  DRAG_THRESHOLD,
  COLLAPSED_SIZE,
  getPositionFromEdgeAndRatio,
  getRatioFromPosition,
  getSnapPosition,
  saveToolbarState,
  loadToolbarState,
} from './edge-snap-geometry'


export interface EdgeSnapDragOptions {
  isExpanded: boolean
  storageKey: string
  elementWidth: number
  elementHeight: number
  getBounds: () => { width: number; height: number; top: number; left: number }
  /** Pass an external ref if you need access to the container element outside the hook (e.g. for DOM walking in getBounds) */
  containerRef?: React.RefObject<HTMLDivElement | null>
}

export interface EdgeSnapDragResult {
  containerRef: React.RefObject<HTMLDivElement | null>
  snapEdge: SnapEdge
  position: { x: number; y: number }
  collapsedPosition: { x: number; y: number }
  currentPosition: { x: number; y: number }
  isDragging: boolean
  isSnapping: boolean
  isInitialized: boolean
  isVertical: boolean
  collapseExpandDuration: number
  recalculate: () => void
  pointerHandlers: {
    onPointerDown: (e: React.PointerEvent) => void
    onPointerMove: (e: React.PointerEvent) => void
    onPointerUp: () => void
  }
}

export function useEdgeSnapDrag(opts: EdgeSnapDragOptions): EdgeSnapDragResult {
  const { isExpanded, storageKey, elementWidth, elementHeight, getBounds } = opts

  const internalRef = React.useRef<HTMLDivElement>(null)
  const containerRef = opts.containerRef ?? internalRef

  const [snapEdge, setSnapEdge] = React.useState<SnapEdge>('bottom')
  const [positionRatio, setPositionRatio] = React.useState(0.5)
  const [position, setPosition] = React.useState({ x: 0, y: 0 })
  const [isDragging, setIsDragging] = React.useState(false)
  const [isSnapping, setIsSnapping] = React.useState(false)
  const hasDragMoved = React.useRef(false)
  const [dragOffset, setDragOffset] = React.useState({ x: 0, y: 0 })
  const [velocity, setVelocity] = React.useState({ x: 0, y: 0 })
  const [isInitialized, setIsInitialized] = React.useState(false)
  const [containerBounds, setContainerBounds] = React.useState({ width: 0, height: 0, top: 0, left: 0 })

  const lastPointerPosition = React.useRef({ x: 0, y: 0, time: 0 })
  const pointerStartPosition = React.useRef({ x: 0, y: 0 })

  // Initialize position on first render
  React.useLayoutEffect(() => {
    if (isInitialized) return
    if (!containerRef.current) return

    let bounds = getBounds()
    if (bounds.width === 0 || bounds.height === 0) {
      bounds = { width: window.innerWidth, height: window.innerHeight, top: 0, left: 0 }
    }

    setContainerBounds(bounds)

    const saved = loadToolbarState(storageKey)
    const edge = saved?.edge ?? 'bottom'
    const ratio = saved?.ratio ?? 0.5

    const pos = getPositionFromEdgeAndRatio(edge, ratio, elementWidth, elementHeight, bounds)

    setSnapEdge(edge)
    setPositionRatio(ratio)
    setPosition(pos)
    setIsInitialized(true)
  })

  const recalculatePosition = React.useCallback(() => {
    if (!containerRef.current) return

    const bounds = getBounds()
    setContainerBounds(bounds)

    const newPosition = getPositionFromEdgeAndRatio(
      snapEdge,
      positionRatio,
      elementWidth,
      elementHeight,
      bounds
    )
    setPosition(newPosition)
  }, [snapEdge, positionRatio, getBounds, elementWidth, elementHeight])

  // Recalculate on window resize
  React.useEffect(() => {
    if (!isInitialized) return

    const handleResize = () => {
      if (isDragging) return
      recalculatePosition()
    }

    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [isDragging, recalculatePosition, isInitialized])

  const collapsedPosition = React.useMemo(() => {
    const width = containerBounds.width > 0 ? containerBounds.width : window.innerWidth
    const height = containerBounds.height > 0 ? containerBounds.height : window.innerHeight

    if (snapEdge === 'top') return { x: position.x, y: 0 }
    if (snapEdge === 'bottom') return { x: position.x, y: height - COLLAPSED_SIZE }
    if (snapEdge === 'left') return { x: COLLAPSED_SIZE, y: position.y }
    if (snapEdge === 'right') return { x: width, y: position.y }
    return position
  }, [containerBounds.width, containerBounds.height, snapEdge, position.x, position.y])

  // Refs to hold drag state for window-level listeners (avoids stale closures)
  const boundsRef = React.useRef(containerBounds)
  boundsRef.current = containerBounds
  const dragOffsetRef = React.useRef(dragOffset)
  dragOffsetRef.current = dragOffset
  const positionRef = React.useRef(position)
  positionRef.current = position
  const velocityRef = React.useRef(velocity)
  velocityRef.current = velocity
  const snapEdgeRef = React.useRef(snapEdge)
  snapEdgeRef.current = snapEdge
  const isDraggingRef = React.useRef(isDragging)
  isDraggingRef.current = isDragging

  // Window-level move/up handlers attached on pointer down, removed on pointer up.
  // This prevents the Electron webview from stealing pointer events mid-drag.
  const windowMoveHandler = React.useRef<((e: PointerEvent) => void) | null>(null)
  const windowUpHandler = React.useRef<((e: PointerEvent) => void) | null>(null)

  const cleanupWindowListeners = React.useCallback(() => {
    if (windowMoveHandler.current) {
      window.removeEventListener('pointermove', windowMoveHandler.current)
      windowMoveHandler.current = null
    }
    if (windowUpHandler.current) {
      window.removeEventListener('pointerup', windowUpHandler.current)
      window.removeEventListener('pointercancel', windowUpHandler.current)
      windowUpHandler.current = null
    }
  }, [])

  // Clean up on unmount
  React.useEffect(() => cleanupWindowListeners, [cleanupWindowListeners])

  const handlePointerDown = React.useCallback((event: React.PointerEvent) => {
    if (!isExpanded) return
    if (!containerRef.current) return

    const bounds = getBounds()
    setContainerBounds(bounds)
    boundsRef.current = bounds

    pointerStartPosition.current = { x: event.clientX, y: event.clientY }

    const newDragOffset = {
      x: event.clientX - bounds.left - position.x,
      y: event.clientY - bounds.top - position.y,
    }
    setDragOffset(newDragOffset)
    dragOffsetRef.current = newDragOffset
    setIsDragging(true)
    isDraggingRef.current = true
    hasDragMoved.current = false
    setVelocity({ x: 0, y: 0 })
    velocityRef.current = { x: 0, y: 0 }
    lastPointerPosition.current = {
      x: event.clientX,
      y: event.clientY,
      time: performance.now(),
    }

    // Remove any stale listeners from a previous interrupted drag
    cleanupWindowListeners()

    // Attach move/up to window so the webview can't steal them
    const onMove = (e: PointerEvent) => {
      const distanceMoved = Math.sqrt(
        Math.pow(e.clientX - pointerStartPosition.current.x, 2) +
        Math.pow(e.clientY - pointerStartPosition.current.y, 2)
      )
      if (distanceMoved > DRAG_THRESHOLD) hasDragMoved.current = true
      if (!hasDragMoved.current) return

      const now = performance.now()
      const dt = now - lastPointerPosition.current.time
      if (dt > 0) {
        const vx = (e.clientX - lastPointerPosition.current.x) / dt
        const vy = (e.clientY - lastPointerPosition.current.y) / dt
        setVelocity({ x: vx, y: vy })
        velocityRef.current = { x: vx, y: vy }
      }
      lastPointerPosition.current = { x: e.clientX, y: e.clientY, time: now }

      const b = boundsRef.current
      const d = dragOffsetRef.current
      const newX = e.clientX - b.left - d.x
      const newY = e.clientY - b.top - d.y
      setPosition({ x: newX, y: newY })
      positionRef.current = { x: newX, y: newY }
    }

    const onUp = () => {
      cleanupWindowListeners()

      if (!isDraggingRef.current) return
      const didMove = hasDragMoved.current
      setIsDragging(false)
      isDraggingRef.current = false

      if (!didMove) return
      if (!containerRef.current) return

      const pos = positionRef.current
      const vel = velocityRef.current
      const cb = boundsRef.current
      const curEdge = snapEdgeRef.current

      const snap = getSnapPosition(
        pos.x, pos.y,
        elementWidth, elementHeight,
        vel.x, vel.y,
        cb, curEdge,
      )
      const ratio = getRatioFromPosition(snap.edge, snap.x, snap.y, elementWidth, elementHeight, cb)

      setSnapEdge(snap.edge)
      snapEdgeRef.current = snap.edge
      setPositionRatio(ratio)
      setPosition({ x: snap.x, y: snap.y })
      positionRef.current = { x: snap.x, y: snap.y }
      setIsSnapping(true)
      saveToolbarState(storageKey, { edge: snap.edge, ratio, collapsed: !isExpanded })

      setTimeout(() => {
        setIsSnapping(false)
      }, 300)
    }

    windowMoveHandler.current = onMove
    windowUpHandler.current = onUp
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }, [isExpanded, getBounds, position, elementWidth, elementHeight, storageKey, snapEdge, cleanupWindowListeners])

  // No-op handlers for the React spread — all real work is done via window listeners
  const noopMove = React.useCallback((_e: React.PointerEvent) => {}, [])
  const noopUp = React.useCallback(() => {}, [])

  const currentPosition = isExpanded ? position : collapsedPosition
  const isVertical = snapEdge === 'left' || snapEdge === 'right'

  const collapseExpandDuration = React.useMemo(() => {
    const dx = Math.abs(position.x - collapsedPosition.x)
    const dy = Math.abs(position.y - collapsedPosition.y)
    const distance = Math.max(dx, dy)

    const isLongDistance = distance > 30
    const vel = isLongDistance ? 110 : 64
    const duration = distance / vel

    return Math.max(0.15, Math.min(0.5, duration))
  }, [position.x, position.y, collapsedPosition.x, collapsedPosition.y])

  return {
    containerRef,
    snapEdge,
    position,
    collapsedPosition,
    currentPosition,
    isDragging,
    isSnapping,
    isInitialized,
    isVertical,
    collapseExpandDuration,
    recalculate: recalculatePosition,
    pointerHandlers: {
      onPointerDown: handlePointerDown,
      onPointerMove: noopMove,
      onPointerUp: noopUp,
    },
  }
}

import * as React from 'react'

import { useLatestRef } from './use-latest-ref'

interface UseDragHandleOptions {
  /** Which axis the drag delta is read from. */
  axis: 'x' | 'y'
  /** Snapshot of the controlled value at drag-start. */
  getCurrentValue: () => number
  /**
   * Called on every pointer-move with the next clamped value. Caller is
   * responsible for clamping (the hook just hands raw deltas through
   * the supplied `clamp`). The pointer event is forwarded so callers
   * can read auxiliary fields like `clientX`/`clientY`.
   */
  onChange: (next: number, event: PointerEvent) => void
  onDragStart?: () => void
  onDragEnd?: () => void
  /** Optional clamp applied before `onChange` fires. */
  clamp?: (value: number) => number
  /** Direction of accumulation. `'inverted'` = positive delta moves left/up. */
  direction?: 'natural' | 'inverted'
  /** Multiplies pointer delta before applying it to the controlled value. */
  sensitivity?: number
  /** Stops new drags from starting. */
  disabled?: boolean
}

/**
 * Generic pointer-drag accumulator.
 *
 * Consumers wire `onPointerDown` onto the drag handle element. While
 * a drag is in progress, the hook subscribes to `window` pointer-move
 * and pointer-up events and forwards each clamped value through
 * `onChange`. Cleans up on pointer-up or unmount.
 */
export function useDragHandle({
  axis,
  getCurrentValue,
  onChange,
  onDragStart,
  onDragEnd,
  clamp,
  direction = 'natural',
  sensitivity = 1,
  disabled = false,
}: UseDragHandleOptions): {
  isDragging: boolean
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
} {
  const [isDragging, setIsDragging] = React.useState(false)
  const startCursorRef = React.useRef(0)
  const startValueRef = React.useRef(0)
  const onChangeRef = useLatestRef(onChange)
  const onDragStartRef = useLatestRef(onDragStart)
  const onDragEndRef = useLatestRef(onDragEnd)
  const clampRef = useLatestRef(clamp)
  const directionRef = useLatestRef(direction)
  const sensitivityRef = useLatestRef(sensitivity)

  React.useEffect(() => {
    if (!isDragging) return

    const onMove = (event: PointerEvent) => {
      const cursor = axis === 'x' ? event.clientX : event.clientY
      const rawDelta = cursor - startCursorRef.current
      const signedDelta = (directionRef.current === 'inverted' ? -rawDelta : rawDelta) * sensitivityRef.current
      const candidate = startValueRef.current + signedDelta
      const next = clampRef.current ? clampRef.current(candidate) : candidate
      onChangeRef.current(next, event)
    }

    let didEnd = false
    const endDrag = () => {
      if (didEnd) return
      didEnd = true
      onDragEndRef.current?.()
    }
    const onUp = () => {
      endDrag()
      setIsDragging(false)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      endDrag()
    }
  }, [axis, clampRef, directionRef, isDragging, onChangeRef, onDragEndRef, sensitivityRef])

  const onPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (disabled) return
      startCursorRef.current = axis === 'x' ? event.clientX : event.clientY
      startValueRef.current = getCurrentValue()
      event.currentTarget.setPointerCapture(event.pointerId)
      setIsDragging(true)
      onDragStartRef.current?.()
    },
    [axis, disabled, getCurrentValue, onDragStartRef],
  )

  return { isDragging, onPointerDown }
}

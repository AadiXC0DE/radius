import { useEffect, useRef } from 'react'

export function useWindowPointerDragListeners({
  onPointerCancel,
  onPointerEnd,
  onPointerMove,
}: {
  /**
   * `pointercancel` means the system revoked the pointer stream (gesture
   * takeover, device change) — the gesture must CANCEL, never commit.
   * Falls back to `onPointerEnd` when not provided (legacy consumers).
   */
  onPointerCancel?: (event: PointerEvent) => void
  onPointerEnd: (event: PointerEvent) => void
  onPointerMove: (event: PointerEvent) => void
}) {
  const pointerMoveRef = useRef(onPointerMove)
  const pointerEndRef = useRef(onPointerEnd)
  const pointerCancelRef = useRef(onPointerCancel)
  pointerMoveRef.current = onPointerMove
  pointerEndRef.current = onPointerEnd
  pointerCancelRef.current = onPointerCancel

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => pointerMoveRef.current(event)
    const handlePointerEnd = (event: PointerEvent) => pointerEndRef.current(event)
    const handlePointerCancel = (event: PointerEvent) => {
      const cancel = pointerCancelRef.current
      if (cancel) {
        cancel(event)
      } else {
        pointerEndRef.current(event)
      }
    }

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerEnd)
    window.addEventListener('pointercancel', handlePointerCancel)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerEnd)
      window.removeEventListener('pointercancel', handlePointerCancel)
    }
  }, [])
}

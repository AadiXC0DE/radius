import { useEffect, useRef } from 'react'

export function useWindowPointerDragListeners({
  onPointerEnd,
  onPointerMove,
}: {
  onPointerEnd: (event: PointerEvent) => void
  onPointerMove: (event: PointerEvent) => void
}) {
  const pointerMoveRef = useRef(onPointerMove)
  const pointerEndRef = useRef(onPointerEnd)
  pointerMoveRef.current = onPointerMove
  pointerEndRef.current = onPointerEnd

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => pointerMoveRef.current(event)
    const handlePointerEnd = (event: PointerEvent) => pointerEndRef.current(event)

    window.addEventListener('pointermove', handlePointerMove)
    window.addEventListener('pointerup', handlePointerEnd)
    window.addEventListener('pointercancel', handlePointerEnd)
    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      window.removeEventListener('pointerup', handlePointerEnd)
      window.removeEventListener('pointercancel', handlePointerEnd)
    }
  }, [])
}

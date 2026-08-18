import { useCallback, useRef } from 'react'

export function useSidebarCollapsedGroupDwell() {
  const collapsedGroupDragOpenRef = useRef<{
    groupId: string
    pointerId: number
    timeoutId: number
  } | null>(null)
  const allowedCollapsedGroupDropRef = useRef<string | null>(null)

  const resetCollapsedGroupDragOpenDwell = useCallback(() => {
    const dwell = collapsedGroupDragOpenRef.current
    if (dwell) {
      window.clearTimeout(dwell.timeoutId)
      collapsedGroupDragOpenRef.current = null
    }
    allowedCollapsedGroupDropRef.current = null
  }, [])

  return {
    allowedCollapsedGroupDropRef,
    collapsedGroupDragOpenRef,
    resetCollapsedGroupDragOpenDwell,
  }
}

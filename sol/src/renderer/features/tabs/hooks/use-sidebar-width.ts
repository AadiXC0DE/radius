import {
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'

import {
  clampSidebarWidth,
  readPersistedSidebarWidth,
  writePersistedSidebarWidth,
} from '@renderer/features/tabs/lib/sidebar-width'

type SidebarResizeSession = {
  pointerId: number
  startClientX: number
  startWidth: number
}

export function useSidebarWidth(): {
  handleResizePointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  isResizingSidebar: boolean
  setSidebarWidth: Dispatch<SetStateAction<number>>
  sidebarWidth: number
} {
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readPersistedSidebarWidth())
  const [isResizingSidebar, setIsResizingSidebar] = useState(false)
  const resizeStateRef = useRef<SidebarResizeSession | null>(null)

  useEffect(() => {
    writePersistedSidebarWidth(sidebarWidth)
  }, [sidebarWidth])

  const handleResizePointerMove = useCallback((event: PointerEvent) => {
    const session = resizeStateRef.current
    if (!session || event.pointerId !== session.pointerId) return
    const delta = event.clientX - session.startClientX
    setSidebarWidth(clampSidebarWidth(session.startWidth + delta))
  }, [])

  const handleResizePointerEnd = useCallback(
    (event: PointerEvent) => {
      const session = resizeStateRef.current
      if (!session || event.pointerId !== session.pointerId) return
      resizeStateRef.current = null
      window.removeEventListener('pointermove', handleResizePointerMove)
      window.removeEventListener('pointerup', handleResizePointerEnd)
      window.removeEventListener('pointercancel', handleResizePointerEnd)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setIsResizingSidebar(false)
    },
    [handleResizePointerMove],
  )

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      resizeStateRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startWidth: sidebarWidth,
      }
      setIsResizingSidebar(true)
      window.addEventListener('pointermove', handleResizePointerMove)
      window.addEventListener('pointerup', handleResizePointerEnd)
      window.addEventListener('pointercancel', handleResizePointerEnd)
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
    },
    [handleResizePointerEnd, handleResizePointerMove, sidebarWidth],
  )

  useEffect(() => {
    return () => {
      window.removeEventListener('pointermove', handleResizePointerMove)
      window.removeEventListener('pointerup', handleResizePointerEnd)
      window.removeEventListener('pointercancel', handleResizePointerEnd)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setIsResizingSidebar(false)
    }
  }, [handleResizePointerEnd, handleResizePointerMove])

  return {
    handleResizePointerDown,
    isResizingSidebar,
    setSidebarWidth,
    sidebarWidth,
  }
}

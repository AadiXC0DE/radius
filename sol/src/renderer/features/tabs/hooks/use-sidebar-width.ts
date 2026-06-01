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
  latestWidth: number
  pointerId: number
  rafId: number | null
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
  const lastPersistedWidthRef = useRef(sidebarWidth)

  useEffect(() => {
    if (isResizingSidebar) return
    if (lastPersistedWidthRef.current === sidebarWidth) return
    lastPersistedWidthRef.current = sidebarWidth
    writePersistedSidebarWidth(sidebarWidth)
  }, [isResizingSidebar, sidebarWidth])

  const flushPendingSidebarWidth = useCallback((session: SidebarResizeSession) => {
    if (session.rafId !== null) {
      window.cancelAnimationFrame(session.rafId)
      session.rafId = null
    }
    setSidebarWidth(session.latestWidth)
  }, [])

  const handleResizePointerMove = useCallback((event: PointerEvent) => {
    const session = resizeStateRef.current
    if (!session || event.pointerId !== session.pointerId) return
    const delta = event.clientX - session.startClientX
    session.latestWidth = clampSidebarWidth(session.startWidth + delta)
    if (session.rafId !== null) return
    session.rafId = window.requestAnimationFrame(() => {
      session.rafId = null
      setSidebarWidth(session.latestWidth)
    })
  }, [])

  const handleResizePointerEnd = useCallback(
    (event: PointerEvent) => {
      const session = resizeStateRef.current
      if (!session || event.pointerId !== session.pointerId) return
      flushPendingSidebarWidth(session)
      resizeStateRef.current = null
      window.removeEventListener('pointermove', handleResizePointerMove)
      window.removeEventListener('pointerup', handleResizePointerEnd)
      window.removeEventListener('pointercancel', handleResizePointerEnd)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      setIsResizingSidebar(false)
    },
    [flushPendingSidebarWidth, handleResizePointerMove],
  )

  const handleResizePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      resizeStateRef.current = {
        latestWidth: sidebarWidth,
        pointerId: event.pointerId,
        rafId: null,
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
      const session = resizeStateRef.current
      if (session && session.rafId !== null) {
        window.cancelAnimationFrame(session.rafId)
      }
      resizeStateRef.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [handleResizePointerEnd, handleResizePointerMove])

  return {
    handleResizePointerDown,
    isResizingSidebar,
    setSidebarWidth,
    sidebarWidth,
  }
}

import { useCallback, useEffect, useRef } from 'react'

import { handleHorizontalGroupPointerEnd, handleHorizontalGroupPointerMove } from '@renderer/features/tabs/hooks/horizontal-group-pointer-flow'
import { handleHorizontalTabPointerEnd, handleHorizontalTabPointerMove } from '@renderer/features/tabs/hooks/horizontal-tab-pointer-flow'
import { useWindowPointerDragListeners } from '@renderer/features/tabs/hooks/use-window-pointer-drag-listeners'

type MutableRef<T> = {
  current: T
}

type HorizontalPreviewSession = {
  previewSessionId: string | null
}

type UseHorizontalPointerGestureControllerOptions<
  TabSession extends HorizontalPreviewSession,
  GroupSession extends HorizontalPreviewSession,
> = {
  dragSessionRef: MutableRef<TabSession | null>
  groupDragSessionRef: MutableRef<GroupSession | null>
  onPointerEnd: (event: PointerEvent, sourceHoverActiveRef: MutableRef<boolean>) => void
  onPointerMove: (event: PointerEvent, sourceHoverActiveRef: MutableRef<boolean>) => void
  sourceHoverActiveRef?: MutableRef<boolean>
}

export function useHorizontalPointerGestureController<
  TabSession extends HorizontalPreviewSession,
  GroupSession extends HorizontalPreviewSession,
>({
  dragSessionRef,
  groupDragSessionRef,
  onPointerEnd,
  onPointerMove,
  sourceHoverActiveRef: providedSourceHoverActiveRef,
}: UseHorizontalPointerGestureControllerOptions<TabSession, GroupSession>) {
  const fallbackSourceHoverActiveRef = useRef(false)
  const sourceHoverActiveRef = providedSourceHoverActiveRef ?? fallbackSourceHoverActiveRef

  useEffect(() => {
    return window.browserShell.onTearOutSourceHoverState((event) => {
      const session = dragSessionRef.current ?? groupDragSessionRef.current
      if (!session || session.previewSessionId !== event.previewSessionId) {
        sourceHoverActiveRef.current = false
        return
      }
      sourceHoverActiveRef.current = event.active
    })
  }, [dragSessionRef, groupDragSessionRef, sourceHoverActiveRef])

  const handleTrackedPointerMove = useCallback(
    (event: PointerEvent) => {
      handleHorizontalGroupPointerMove(event, sourceHoverActiveRef, onPointerMove)
      handleHorizontalTabPointerMove(event, sourceHoverActiveRef, () => {})
    },
    [onPointerMove, sourceHoverActiveRef],
  )

  const handleTrackedPointerEnd = useCallback(
    (event: PointerEvent) => {
      handleHorizontalGroupPointerEnd(event, sourceHoverActiveRef, onPointerEnd)
      handleHorizontalTabPointerEnd(event, sourceHoverActiveRef, () => {})
    },
    [onPointerEnd, sourceHoverActiveRef],
  )

  useWindowPointerDragListeners({
    onPointerEnd: handleTrackedPointerEnd,
    onPointerMove: handleTrackedPointerMove,
  })

  return {
    sourceHoverActiveRef,
  }
}

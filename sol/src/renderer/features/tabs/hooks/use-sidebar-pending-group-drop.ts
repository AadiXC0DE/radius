import { useCallback, useRef, useState } from 'react'

import { logSidebarPreviewTransition } from '@renderer/features/tabs/lib/sidebar-drag-preview-log'
import {
  isSameSidebarPendingGroupDrop,
  type SidebarPendingGroupDropProjection,
} from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import { logSidebarDragDebug } from '@renderer/features/tabs/lib/sidebar-drag-debug-log'
import { recordSidebarDragPerformanceCounter } from '@renderer/features/tabs/lib/sidebar-drag-performance'
import {
  commitSidebarPendingGroupDrop,
} from '@renderer/features/tabs/lib/sidebar-pending-group-drop-commit'

type MoveTabToSidebarSlot = (
  tabIds: number[],
  targetOrderIndex: number,
  targetGroup: { groupId: string; tabIndex?: number } | null,
) => void

type UseSidebarPendingGroupDropOptions = {
  moveTabToSidebarSlot: MoveTabToSidebarSlot
}

export function useSidebarPendingGroupDrop({
  moveTabToSidebarSlot,
}: UseSidebarPendingGroupDropOptions) {
  const [pendingGroupDrop, setPendingGroupDrop] = useState<SidebarPendingGroupDropProjection | null>(null)
  const pendingGroupDropRef = useRef<SidebarPendingGroupDropProjection | null>(null)

  const updatePendingGroupDrop = useCallback(
    (next: SidebarPendingGroupDropProjection | null) => {
      const current = pendingGroupDropRef.current
      if (isSameSidebarPendingGroupDrop(current, next)) {
        return
      }
      pendingGroupDropRef.current = next
      logSidebarPreviewTransition(current, next)
      recordSidebarDragPerformanceCounter('reactPreviewUpdates')
      setPendingGroupDrop(next)
    },
    [],
  )

  const updatePendingGroupDropCommitIntent = useCallback(
    (next: SidebarPendingGroupDropProjection | null) => {
      const current = pendingGroupDropRef.current
      if (isSameSidebarPendingGroupDrop(current, next)) {
        return
      }
      pendingGroupDropRef.current = next
      logSidebarPreviewTransition(current, next)
    },
    [],
  )

  const clearPendingGroupDrop = useCallback(() => {
    pendingGroupDropRef.current = null
    setPendingGroupDrop(null)
  }, [])

  const commitPendingGroupDrop = useCallback(
    (tabId: number) => {
      const pending = pendingGroupDropRef.current
      if (!pending || pending.tabId !== tabId) {
        logSidebarDragDebug('commit-pending-group-drop:skipped', {
          pending: pending
            ? {
                sourceGroupId: pending.sourceGroupId,
                tabId: pending.tabId,
                targetGroupId: pending.targetGroupId,
                targetGroupTabIndex: pending.targetGroupTabIndex,
                targetOrderIndex: pending.targetOrderIndex,
              }
            : null,
          tabId,
        })
        return
      }
      logSidebarDragDebug('commit-pending-group-drop', {
        pending: {
          previewKind: pending.previewState?.kind ?? null,
          sourceGroupId: pending.sourceGroupId,
          tabId: pending.tabId,
          targetGroupId: pending.targetGroupId,
          targetGroupTabIndex: pending.targetGroupTabIndex,
          targetOrderIndex: pending.targetOrderIndex,
        },
        tabId,
      })
      recordSidebarDragPerformanceCounter('commitWrites')
      try {
        commitSidebarPendingGroupDrop({
          moveTabToSidebarSlot,
          pendingGroupDrop: pending,
          tabId,
        })
      } finally {
        clearPendingGroupDrop()
      }
    },
    [clearPendingGroupDrop, moveTabToSidebarSlot],
  )

  return {
    clearPendingGroupDrop,
    commitPendingGroupDrop,
    pendingGroupDrop,
    pendingGroupDropRef,
    updatePendingGroupDropCommitIntent,
    updatePendingGroupDrop,
  }
}

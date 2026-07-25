import { useCallback, useReducer, useRef, useState } from 'react'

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
import {
  initialSidebarDragCommitLifecycle,
  reduceSidebarDragCommitLifecycle,
} from '@renderer/features/tabs/lib/sidebar-drag-commit-lifecycle'

type SidebarPendingGroupDropCommitOptions = {
  onBeforeAuthoritativeSnapshotFold?: () => void
}

type MoveTabToSidebarSlot = (
  tabIds: number[],
  targetOrderIndex: number,
  targetGroup: { groupId: string; tabIndex?: number } | null,
  options?: {
    operationId?: string
    onBeforeAuthoritativeSnapshotFold?: () => void
  },
) => { acceptedRevision: number } | null | Promise<{ acceptedRevision: number } | null>

type UseSidebarPendingGroupDropOptions = {
  moveTabToSidebarSlot: MoveTabToSidebarSlot
}

export function useSidebarPendingGroupDrop({
  moveTabToSidebarSlot,
}: UseSidebarPendingGroupDropOptions) {
  const [pendingGroupDrop, setPendingGroupDrop] = useState<SidebarPendingGroupDropProjection | null>(null)
  const pendingGroupDropRef = useRef<SidebarPendingGroupDropProjection | null>(null)
  const [commitLifecycle, dispatchCommitLifecycle] = useReducer(
    reduceSidebarDragCommitLifecycle,
    initialSidebarDragCommitLifecycle,
  )
  const commitSequenceRef = useRef(0)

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
      if (!isSameSidebarPendingGroupDrop(current, next)) {
        pendingGroupDropRef.current = next
        logSidebarPreviewTransition(current, next)
      }
      // Runtime transforms own the visual preview once their command resolves.
      // Clear any earlier structural fallback even when the logical target is
      // unchanged, otherwise both DOM structures can remain visible at once.
      setPendingGroupDrop(null)
    },
    [],
  )

  const clearPendingGroupDrop = useCallback(() => {
    pendingGroupDropRef.current = null
    setPendingGroupDrop(null)
  }, [])

  const commitPendingGroupDrop = useCallback(
    async (
      tabId: number,
      options: SidebarPendingGroupDropCommitOptions = {},
    ): Promise<boolean> => {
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
        return false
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
      commitSequenceRef.current += 1
      const operationId = `sidebar-drop-${tabId}-${commitSequenceRef.current}`
      dispatchCommitLifecycle({ type: 'begin', operationId, tabId })
      recordSidebarDragPerformanceCounter('commitWrites')
      try {
        const result = await commitSidebarPendingGroupDrop({
          moveTabToSidebarSlot,
          onBeforeAuthoritativeSnapshotFold: options.onBeforeAuthoritativeSnapshotFold,
          operationId,
          pendingGroupDrop: pending,
          tabId,
        })
        if (!result) {
          dispatchCommitLifecycle({ type: 'reject', operationId })
          return false
        }
        dispatchCommitLifecycle({
          type: 'accept',
          acceptedRevision: result.acceptedRevision,
          operationId,
        })
        return true
      } catch (error) {
        // A failed semantic commit must not strand the drag preview. Report the
        // failure, then let the pointer-release path finish visual teardown.
        console.error('[browser-shell] failed to commit sidebar pending group drop', error)
        dispatchCommitLifecycle({ type: 'reject', operationId })
        return false
      } finally {
        // A newer gesture may begin while this native commit is awaiting its
        // reply. Never let the older operation clear the newer gesture's
        // independently projected target.
        if (pendingGroupDropRef.current === pending) {
          clearPendingGroupDrop()
        }
      }
    },
    [clearPendingGroupDrop, moveTabToSidebarSlot],
  )

  return {
    clearPendingGroupDrop,
    commitLifecycle,
    commitPendingGroupDrop,
    pendingGroupDrop,
    pendingGroupDropRef,
    updatePendingGroupDropCommitIntent,
    updatePendingGroupDrop,
  }
}

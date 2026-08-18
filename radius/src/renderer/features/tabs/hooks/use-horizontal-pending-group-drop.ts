import { useCallback, useRef, useState } from 'react'

import type { HorizontalGroupPreviewCandidate } from '@renderer/features/tabs/lib/horizontal-pending-group-drop'
import {
  HORIZONTAL_GROUP_PREVIEW_DEBOUNCE_MS,
  isSameHorizontalPendingGroupDrop,
  type HorizontalPendingGroupDropProjection,
} from '@renderer/features/tabs/lib/horizontal-pending-group-drop'
import type { HorizontalSourceGroupPlaceholderSide } from '@renderer/features/tabs/lib/horizontal-layout-model'

type UseHorizontalPendingGroupDropOptions = {
  addTabToGroup: (tabId: number, groupId: string, tabIndex?: number) => void
  ungroupTab: (tabId: number) => void
}

export function useHorizontalPendingGroupDrop({
  addTabToGroup,
  ungroupTab,
}: UseHorizontalPendingGroupDropOptions) {
  const [pendingGroupDrop, setPendingGroupDrop] = useState<HorizontalPendingGroupDropProjection | null>(null)
  const pendingGroupDropRef = useRef<HorizontalPendingGroupDropProjection | null>(null)

  const updatePendingGroupDrop = useCallback((next: HorizontalPendingGroupDropProjection | null) => {
    const current = pendingGroupDropRef.current
    if (isSameHorizontalPendingGroupDrop(current, next)) return
    pendingGroupDropRef.current = next
    setPendingGroupDrop(next)
  }, [])

  const clearPendingGroupDrop = useCallback(() => {
    pendingGroupDropRef.current = null
    setPendingGroupDrop(null)
  }, [])

  const commitPendingGroupDrop = useCallback(
    (tabId: number) => {
      const pending = pendingGroupDropRef.current
      if (!pending || pending.tabId !== tabId) return
      clearPendingGroupDrop()
      if (pending.targetGroupId) {
        addTabToGroup(tabId, pending.targetGroupId, pending.targetGroupTabIndex ?? undefined)
      } else if (pending.sourceGroupId) {
        ungroupTab(tabId)
      }
    },
    [addTabToGroup, clearPendingGroupDrop, ungroupTab],
  )

  const applyGroupPreviewCandidate = useCallback(
    (
      session: {
        candidateTarget: HorizontalGroupPreviewCandidate | null
        lastExitedGroupId: string | null
        previewTargetGroupId: string | null
        tabId: number
      },
      targetGroupId: string | null | undefined,
      targetGroupTabIndex: number | null,
      sourceGroupId: string | null,
      sourceGroupPlaceholderSide: HorizontalSourceGroupPlaceholderSide | null,
      effectiveTargetGroupId: string | null,
    ): boolean => {
      const pending = pendingGroupDropRef.current
      if (targetGroupId === undefined) {
        session.candidateTarget = null
        if (
          pending?.tabId === session.tabId &&
          pending.sourceGroupId === sourceGroupId &&
          pending.targetGroupId === null &&
          pending.sourceGroupPlaceholderSide !== sourceGroupPlaceholderSide
        ) {
          updatePendingGroupDrop({
            ...pending,
            sourceGroupPlaceholderSide,
          })
        }
        return false
      }

      const pendingIndex = pending?.tabId === session.tabId ? pending.targetGroupTabIndex : null
      const pendingSide = pending?.tabId === session.tabId ? pending.sourceGroupPlaceholderSide : null
      if (
        targetGroupId !== null &&
        targetGroupId === effectiveTargetGroupId &&
        pendingIndex !== targetGroupTabIndex
      ) {
        session.candidateTarget = null
        session.previewTargetGroupId = targetGroupId
        session.lastExitedGroupId = null
        updatePendingGroupDrop({
          sourceGroupId,
          sourceGroupPlaceholderSide,
          tabId: session.tabId,
          targetGroupId,
          targetGroupTabIndex,
        })
        window.browserShell.performTearOutHapticFeedback('alignment')
        return true
      }
      if (
        targetGroupId === null &&
        targetGroupId === effectiveTargetGroupId &&
        pending?.tabId === session.tabId &&
        pending.sourceGroupId === sourceGroupId &&
        pendingSide !== sourceGroupPlaceholderSide
      ) {
        session.candidateTarget = null
        updatePendingGroupDrop({
          ...pending,
          sourceGroupPlaceholderSide,
        })
        return false
      }
      if (
        targetGroupId === effectiveTargetGroupId &&
        (
          targetGroupId === null ||
          pendingIndex === targetGroupTabIndex
        )
      ) {
        session.candidateTarget = null
        return false
      }

      const now = window.performance.now()
      const candidate = session.candidateTarget
      if (
        !candidate ||
        candidate.sourceGroupId !== sourceGroupId ||
        candidate.sourceGroupPlaceholderSide !== sourceGroupPlaceholderSide ||
        candidate.targetGroupId !== targetGroupId
      ) {
        session.candidateTarget = {
          since: now,
          sourceGroupId,
          sourceGroupPlaceholderSide,
          targetGroupId,
        }
        return true
      }

      if (now - candidate.since < HORIZONTAL_GROUP_PREVIEW_DEBOUNCE_MS) {
        return true
      }

      session.candidateTarget = null
      session.previewTargetGroupId = targetGroupId
      if (targetGroupId === null && effectiveTargetGroupId) {
        session.lastExitedGroupId = effectiveTargetGroupId
      } else if (targetGroupId && targetGroupId === session.lastExitedGroupId) {
        session.lastExitedGroupId = null
      }
      updatePendingGroupDrop({
        sourceGroupId,
        sourceGroupPlaceholderSide,
        tabId: session.tabId,
        targetGroupId,
        targetGroupTabIndex,
      })
      window.browserShell.performTearOutHapticFeedback('alignment')
      return Boolean(targetGroupId)
    },
    [updatePendingGroupDrop],
  )

  return {
    applyGroupPreviewCandidate,
    clearPendingGroupDrop,
    commitPendingGroupDrop,
    pendingGroupDrop,
    pendingGroupDropRef,
    updatePendingGroupDrop,
  }
}

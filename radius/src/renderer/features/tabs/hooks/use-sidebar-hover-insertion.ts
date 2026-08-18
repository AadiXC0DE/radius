import { useCallback, useEffect, useRef, useState } from 'react'

import {
  resolveSidebarEffectiveHoverInsertionState,
  type SidebarHoverInsertionState,
} from '@renderer/features/tabs/lib/sidebar-hover-insertion'

type UseSidebarHoverInsertionOptions = {
  suppressHoverInsertion?: boolean
}

export function useSidebarHoverInsertion({
  suppressHoverInsertion = false,
}: UseSidebarHoverInsertionOptions = {}) {
  const [hoverInsertionState, setHoverInsertionState] = useState<SidebarHoverInsertionState | null>(null)
  const [localHoverInsertionState, setLocalHoverInsertionState] = useState<SidebarHoverInsertionState | null>(null)
  const phantomSlotRef = useRef<HTMLLIElement | null>(null)
  const phantomGhostRef = useRef<HTMLDivElement | null>(null)
  const cursorScreenYRef = useRef<number | null>(null)
  const suppressHoverInsertionRef = useRef(suppressHoverInsertion)
  suppressHoverInsertionRef.current = suppressHoverInsertion
  const effectiveHoverInsertionState = resolveSidebarEffectiveHoverInsertionState({
    hoverInsertionState,
    localHoverInsertionState,
    suppressHoverInsertion,
  })

  // The outer phantom row reserves space. The inner ghost follows the cursor
  // via direct DOM writes so cross-window hover updates do not re-render per frame.
  const applyPhantomCursorTransform = useCallback(() => {
    const slot = phantomSlotRef.current
    const ghost = phantomGhostRef.current
    const cursorScreenY = cursorScreenYRef.current
    if (!slot || !ghost || cursorScreenY === null) return
    const slotRect = slot.getBoundingClientRect()
    const cursorClientY = cursorScreenY - window.screenY
    const slotCenterClientY = slotRect.top + slotRect.height / 2
    const offsetY = cursorClientY - slotCenterClientY
    ghost.style.transform = `translateY(${offsetY}px)`
  }, [])

  useEffect(() => {
    const offEnter = window.browserShell.onTearOutTargetHoverEnter((event) => {
      // Sidebar phantom only renders for vertical-orientation events.
      // Horizontal-target events are handled by `tabs-bar.tsx`.
      if ((event.orientation ?? 'horizontal') !== 'vertical') return
      if (suppressHoverInsertionRef.current) {
        cursorScreenYRef.current = null
        setHoverInsertionState(null)
        return
      }
      cursorScreenYRef.current = event.cursorScreenY
      setHoverInsertionState({
        previewSessionId: event.previewSessionId,
        group: event.group,
        insertionIndex: event.insertionIndex,
        slotSizePx: event.slotSizePx,
        tab: event.tab,
      })
      window.requestAnimationFrame(applyPhantomCursorTransform)
    })
    const offUpdate = window.browserShell.onTearOutTargetHoverUpdate((event) => {
      if ((event.orientation ?? 'horizontal') !== 'vertical') return
      if (suppressHoverInsertionRef.current) {
        cursorScreenYRef.current = null
        setHoverInsertionState(null)
        return
      }
      cursorScreenYRef.current = event.cursorScreenY
      applyPhantomCursorTransform()
      setHoverInsertionState((prev) => {
        if (!prev || prev.previewSessionId !== event.previewSessionId) return prev
        if (
          prev.insertionIndex === event.insertionIndex &&
          prev.slotSizePx === event.slotSizePx
        ) {
          return prev
        }
        return { ...prev, insertionIndex: event.insertionIndex, slotSizePx: event.slotSizePx }
      })
    })
    const offLeave = window.browserShell.onTearOutTargetHoverLeave((event) => {
      cursorScreenYRef.current = null
      setHoverInsertionState((prev) => {
        if (!prev || prev.previewSessionId !== event.previewSessionId) return prev
        return null
      })
    })
    const offCommit = window.browserShell.onTearOutTargetCommit((event) => {
      cursorScreenYRef.current = null
      setHoverInsertionState((prev) => {
        if (prev && prev.previewSessionId === event.previewSessionId) return null
        return prev
      })
    })
    return () => {
      offEnter()
      offUpdate()
      offLeave()
      offCommit()
    }
  }, [applyPhantomCursorTransform])

  useEffect(() => {
    if (!suppressHoverInsertion) return
    cursorScreenYRef.current = null
    setHoverInsertionState(null)
    setLocalHoverInsertionState(null)
  }, [suppressHoverInsertion])

  useEffect(() => {
    if (!effectiveHoverInsertionState) return
    let rafId = window.requestAnimationFrame(function tick() {
      applyPhantomCursorTransform()
      rafId = window.requestAnimationFrame(tick)
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [effectiveHoverInsertionState, applyPhantomCursorTransform])

  const clearLocalHoverInsertionState = useCallback(() => {
    setLocalHoverInsertionState(null)
    setHoverInsertionState(null)
  }, [])

  return {
    clearLocalHoverInsertionState,
    hoverInsertionState: effectiveHoverInsertionState,
    phantomGhostRef,
    phantomSlotRef,
    setLocalHoverInsertionState,
  }
}

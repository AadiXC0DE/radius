import * as React from 'react'

import {
  dropdownPositionFromTrigger,
  isProjectDropdownInternalTarget,
  type DropdownPosition,
} from './project-dropdown.helpers'

export {
  computeDropdownLifecycleEffect,
  type DropdownLifecycleEffect,
} from './dropdown-lifecycle-state'

interface UseDropdownLifecycleOptions {
  isOpen: boolean
  triggerRef: React.RefObject<HTMLButtonElement | null>
  dropdownRef: React.RefObject<HTMLElement | null>
  inputRef: React.RefObject<HTMLInputElement | null>
  width: number
  height?: number
  verticalGap: number
  viewportPadding: number
  onDismiss: () => void
}

interface UseDropdownLifecycleResult {
  position: DropdownPosition | null
  query: string
  setQuery: React.Dispatch<React.SetStateAction<string>>
  highlightedIndex: number
  setHighlightedIndex: React.Dispatch<React.SetStateAction<number>>
}

/**
 * Owns the open/close-time concerns for the project dropdown:
 * - tracks the floating panel's anchor position via the trigger's bounding rect,
 * - keeps the position synced through scroll/resize while open,
 * - dismisses on outside pointerdown or Escape,
 * - resets the search query and keyboard highlight on each open,
 * - focuses the search input when the dropdown opens.
 *
 * Local search query / highlight state is owned here (instead of the
 * component) so the component renders only the JSX layer.
 */
export function useDropdownLifecycle({
  isOpen,
  triggerRef,
  dropdownRef,
  inputRef,
  width,
  height,
  verticalGap,
  viewportPadding,
  onDismiss,
}: UseDropdownLifecycleOptions): UseDropdownLifecycleResult {
  const [position, setPosition] = React.useState<DropdownPosition | null>(null)
  const [query, setQuery] = React.useState('')
  const [highlightedIndex, setHighlightedIndex] = React.useState(-1)

  const updatePosition = (): void => {
    const trigger = triggerRef.current
    if (!trigger) {
      setPosition(null)
      return
    }
    setPosition(
      dropdownPositionFromTrigger(trigger, {
        width,
        height,
        verticalGap,
        viewportPadding,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      }),
    )
  }

  React.useLayoutEffect(() => {
    if (!isOpen) {
      setPosition(null)
      return
    }
    updatePosition()
    // Position depends on triggerRef which is a stable ref; no need to
    // subscribe to changes besides isOpen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  React.useEffect(() => {
    if (!isOpen) return
    const onScroll = () => updatePosition()
    const onResize = () => updatePosition()
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  React.useEffect(() => {
    if (!isOpen) return

    const handlePointerDown = (event: PointerEvent) => {
      if (
        isProjectDropdownInternalTarget(
          event.target,
          triggerRef.current,
          dropdownRef.current,
        )
      ) {
        return
      }
      onDismiss()
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismiss()
    }

    document.addEventListener('pointerdown', handlePointerDown, true)
    document.addEventListener('keydown', handleKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true)
      document.removeEventListener('keydown', handleKeyDown, true)
    }
  }, [dropdownRef, isOpen, onDismiss, triggerRef])

  React.useEffect(() => {
    if (!isOpen) {
      setQuery('')
      setHighlightedIndex(-1)
      return
    }
    const id = window.setTimeout(() => inputRef.current?.focus(), 0)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  return { position, query, setQuery, highlightedIndex, setHighlightedIndex }
}

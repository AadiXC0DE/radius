import * as React from 'react'
import { createPortal } from 'react-dom'

import { NewtabDropdownMenu } from './newtab-dropdown-menu'

interface NewtabMenuAnchorProps<T extends string> {
  isOpen: boolean
  options: readonly T[]
  selectedValue?: T
  menuId?: string
  portalOwnerId?: string
  getOptionIcon?: (value: T) => React.ReactNode
  isOptionDisabled?: (value: T) => boolean
  onSelect: (value: T) => void
  align?: 'left' | 'right'
  children: React.ReactNode
}

const DROPDOWN_VERTICAL_GAP = 6
const VIEWPORT_PADDING = 8
const MIN_DROPDOWN_HEIGHT = 72

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max))
}

function stylesAreEqual(
  current: React.CSSProperties | null,
  next: React.CSSProperties | null,
): boolean {
  if (!current || !next) return current === next
  return current.left === next.left
    && current.top === next.top
    && current.maxHeight === next.maxHeight
}

/**
 * Positions a {@link NewtabDropdownMenu} relative to its trigger button.
 * The trigger itself is rendered as `children` so each callsite can keep
 * its own icon/label styling (control pill, model pill, bottom control).
 */
export function NewtabMenuAnchor<T extends string>({
  isOpen,
  options,
  selectedValue,
  menuId,
  portalOwnerId,
  getOptionIcon,
  isOptionDisabled,
  onSelect,
  align = 'left',
  children,
}: NewtabMenuAnchorProps<T>) {
  const anchorRef = React.useRef<HTMLDivElement | null>(null)
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  const resizeFrameRef = React.useRef<number | null>(null)
  const [menuElement, setMenuElement] = React.useState<HTMLDivElement | null>(null)
  const [menuStyle, setMenuStyle] = React.useState<React.CSSProperties | null>(null)
  const className = align === 'right'
    ? 'newtab-menu-anchor newtab-menu-anchor--right'
    : 'newtab-menu-anchor'

  const setMenuNode = React.useCallback((element: HTMLDivElement | null) => {
    menuRef.current = element
    setMenuElement(element)
  }, [])

  const updateMenuPosition = React.useCallback(() => {
    const anchor = anchorRef.current
    if (!anchor) {
      setMenuStyle(null)
      return
    }

    const rect = anchor.getBoundingClientRect()
    const menuWidth = menuRef.current?.offsetWidth ?? 178
    const menuHeight = menuRef.current?.offsetHeight ?? MIN_DROPDOWN_HEIGHT
    const maxHeight = Math.max(MIN_DROPDOWN_HEIGHT, window.innerHeight - (VIEWPORT_PADDING * 2))
    const visibleHeight = Math.min(menuHeight, maxHeight)
    const preferredLeft = align === 'right' ? rect.right - menuWidth : rect.left
    const nextStyle: React.CSSProperties = {
      position: 'fixed',
      left: clamp(preferredLeft, VIEWPORT_PADDING, window.innerWidth - menuWidth - VIEWPORT_PADDING),
      right: 'auto',
      top: clamp(
        rect.bottom + DROPDOWN_VERTICAL_GAP,
        VIEWPORT_PADDING,
        window.innerHeight - visibleHeight - VIEWPORT_PADDING,
      ),
      maxHeight,
      overflowY: 'auto',
    }

    setMenuStyle((current) => (stylesAreEqual(current, nextStyle) ? current : nextStyle))
  }, [align])

  const scheduleMenuPositionUpdate = React.useCallback(() => {
    if (resizeFrameRef.current !== null) return
    resizeFrameRef.current = window.requestAnimationFrame(() => {
      resizeFrameRef.current = null
      updateMenuPosition()
    })
  }, [updateMenuPosition])

  const cancelScheduledPositionUpdate = React.useCallback(() => {
    if (resizeFrameRef.current === null) return
    window.cancelAnimationFrame(resizeFrameRef.current)
    resizeFrameRef.current = null
  }, [])

  React.useLayoutEffect(() => {
    if (!isOpen) {
      cancelScheduledPositionUpdate()
      setMenuStyle(null)
      return undefined
    }

    updateMenuPosition()
    window.addEventListener('resize', scheduleMenuPositionUpdate)
    window.addEventListener('scroll', scheduleMenuPositionUpdate, true)
    return () => {
      window.removeEventListener('resize', scheduleMenuPositionUpdate)
      window.removeEventListener('scroll', scheduleMenuPositionUpdate, true)
      cancelScheduledPositionUpdate()
    }
  }, [cancelScheduledPositionUpdate, isOpen, scheduleMenuPositionUpdate, updateMenuPosition])

  React.useLayoutEffect(() => {
    if (!isOpen) return undefined
    scheduleMenuPositionUpdate()
    return undefined
  }, [getOptionIcon, isOpen, isOptionDisabled, options, scheduleMenuPositionUpdate, selectedValue])

  React.useLayoutEffect(() => {
    if (!isOpen || !menuElement) return undefined

    updateMenuPosition()
    scheduleMenuPositionUpdate()
    return undefined
  }, [isOpen, menuElement, scheduleMenuPositionUpdate, updateMenuPosition])

  React.useLayoutEffect(() => {
    if (!isOpen || typeof ResizeObserver === 'undefined') return undefined

    const observer = new ResizeObserver(scheduleMenuPositionUpdate)
    const anchor = anchorRef.current
    if (anchor) observer.observe(anchor)
    if (menuElement) observer.observe(menuElement)
    return () => observer.disconnect()
  }, [isOpen, menuElement, scheduleMenuPositionUpdate])

  React.useEffect(() => cancelScheduledPositionUpdate, [cancelScheduledPositionUpdate])

  return (
    <div ref={anchorRef} className={className}>
      {children}
      {isOpen && typeof document !== 'undefined'
        ? createPortal(
          <NewtabDropdownMenu
            options={options}
            selectedValue={selectedValue}
            menuRef={setMenuNode}
            menuId={menuId}
            portalOwnerId={portalOwnerId}
            style={menuStyle ?? undefined}
            getOptionIcon={getOptionIcon}
            isOptionDisabled={isOptionDisabled}
            onSelect={onSelect}
          />,
          document.body,
        )
        : null}
    </div>
  )
}

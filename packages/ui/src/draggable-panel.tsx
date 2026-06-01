import * as React from 'react'
import ReactDOM from 'react-dom'
import { X } from 'lucide-react'

import { cn } from './cn'

export interface DraggablePanelPosition {
  x: number
  y: number
}

export interface DraggablePanelProps {
  isOpen: boolean
  initialPosition: DraggablePanelPosition
  title: string
  onClose: () => void
  width?: number
  className?: string
  children: React.ReactNode
  panelRef?: React.RefObject<HTMLDivElement | null>
  showHeaderBorder?: boolean
  headerContent?: React.ReactNode
}

export function DraggablePanel({
  isOpen,
  initialPosition,
  title,
  onClose,
  width = 245,
  className,
  children,
  panelRef: externalPanelRef,
  showHeaderBorder = true,
  headerContent,
}: DraggablePanelProps) {
  const internalRef = React.useRef<HTMLDivElement>(null)
  const panelRef = externalPanelRef || internalRef
  const [position, setPosition] = React.useState(initialPosition)
  const [isDragging, setIsDragging] = React.useState(false)
  const dragStartRef = React.useRef({ x: 0, y: 0 })
  const panelStartRef = React.useRef({ x: 0, y: 0 })
  const panelSizeRef = React.useRef({ width: 0, height: 0 })

  React.useEffect(() => {
    setPosition(initialPosition)
  }, [initialPosition.x, initialPosition.y])

  React.useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose])

  const handleMouseDown = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button, input, textarea, select, a, [role=\"button\"], [data-no-drag]')) return

    event.preventDefault()
    event.stopPropagation()
    setIsDragging(true)
    dragStartRef.current = { x: event.clientX, y: event.clientY }
    panelStartRef.current = { ...position }

    const panelElement = panelRef.current
    if (panelElement) {
      const rect = panelElement.getBoundingClientRect()
      panelSizeRef.current = { width: rect.width, height: rect.height }
    }

    const handleMouseMove = (moveEvent: MouseEvent) => {
      const deltaX = moveEvent.clientX - dragStartRef.current.x
      const deltaY = moveEvent.clientY - dragStartRef.current.y
      const viewportPadding = 8
      const maxX = window.innerWidth - panelSizeRef.current.width - viewportPadding
      const maxY = window.innerHeight - panelSizeRef.current.height - viewportPadding
      const nextX = Math.max(viewportPadding, Math.min(maxX, panelStartRef.current.x + deltaX))
      const nextY = Math.max(viewportPadding, Math.min(maxY, panelStartRef.current.y + deltaY))
      setPosition({ x: nextX, y: nextY })
    }

    const handleMouseUp = () => {
      setIsDragging(false)
      window.removeEventListener('mousemove', handleMouseMove)
      window.removeEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }

    document.body.style.cursor = 'grabbing'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', handleMouseMove)
    window.addEventListener('mouseup', handleMouseUp)
  }, [panelRef, position])

  if (!isOpen || typeof document === 'undefined') return null

  return ReactDOM.createPortal(
    <div
      ref={panelRef as React.RefObject<HTMLDivElement | null>}
      data-dropdown-portal="true"
      className={cn(
        'z-50 rounded-lg border border-neutral-200 bg-white shadow-lg dark:border-neutral-700 dark:bg-neutral-900',
        isDragging && 'select-none',
        width === 245 && 'w-[245px]',
        className
      )}
      style={{
        position: 'fixed',
        left: position.x,
        top: position.y,
        width: width !== 245 ? width : undefined,
      }}
    >
      <div
        onMouseDown={handleMouseDown}
        className={cn(
          'flex items-center justify-between px-3 py-2',
          showHeaderBorder && 'border-b border-neutral-200 dark:border-neutral-700',
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        )}
      >
        {headerContent ?? (
          <>
            <span className="select-none text-[11px] font-medium text-neutral-900 dark:text-neutral-100">
              {title}
            </span>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation()
                onClose()
              }}
              className="rounded-md p-1 text-neutral-500 transition-colors hover:bg-neutral-100 dark:hover:bg-neutral-700"
              title="Close"
            >
              <X className="size-4" />
            </button>
          </>
        )}
      </div>
      {children}
    </div>,
    document.body
  )
}

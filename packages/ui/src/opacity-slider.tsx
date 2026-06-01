import * as React from 'react'

import { cn } from './cn'

export interface OpacitySliderProps {
  opacity: number
  color: string
  onChange: (opacity: number) => void
  onChangeEnd?: (opacity: number) => void
  isHighlighted?: boolean
}

export function OpacitySlider({ opacity, color: _color, onChange, onChangeEnd, isHighlighted }: OpacitySliderProps) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const isDragging = React.useRef(false)
  const lastOpacityRef = React.useRef<number | null>(null)

  const updateOpacity = React.useCallback((clientX: number) => {
    if (!containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width))
    const newOpacity = Math.round((x / rect.width) * 100)
    onChange(newOpacity)
    lastOpacityRef.current = newOpacity
  }, [onChange])

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative h-4 w-full cursor-pointer select-none rounded-full border border-neutral-200 dark:border-neutral-700',
        isHighlighted && 'ring-1 ring-[#0D99FF]'
      )}
      onMouseDown={(event) => {
        event.preventDefault()
        isDragging.current = true
        updateOpacity(event.clientX)
        const handleMouseMove = (moveEvent: MouseEvent) => {
          if (isDragging.current) updateOpacity(moveEvent.clientX)
        }
        const handleMouseUp = () => {
          isDragging.current = false
          document.removeEventListener('mousemove', handleMouseMove)
          document.removeEventListener('mouseup', handleMouseUp)
          if (lastOpacityRef.current !== null) {
            onChangeEnd?.(lastOpacityRef.current)
            lastOpacityRef.current = null
          }
        }
        document.addEventListener('mousemove', handleMouseMove)
        document.addEventListener('mouseup', handleMouseUp)
      }}
    >
      <div
        className="absolute inset-0 overflow-hidden rounded-full"
        style={{
          backgroundImage: `
            linear-gradient(45deg, #ddd 25%, transparent 25%),
            linear-gradient(-45deg, #ddd 25%, transparent 25%),
            linear-gradient(45deg, transparent 75%, #ddd 75%),
            linear-gradient(-45deg, transparent 75%, #ddd 75%)
          `,
          backgroundSize: '9px 9px',
          backgroundPosition: '0 0, 0 4.5px, 4.5px -4.5px, -4.5px 0px',
          backgroundColor: '#fff',
        }}
      />
      <div className="absolute inset-0 rounded-full" style={{ background: 'linear-gradient(to right, transparent 0%, white 100%)' }} />
      <div
        className="pointer-events-none absolute top-1/2"
        style={{
          left: `calc(8px + (100% - 16px) * ${opacity / 100})`,
          transform: 'translate(-50%, -50%)',
        }}
      >
        <div className="size-4 rounded-full border-[4px] border-white bg-transparent shadow-[0_0_0_1px_rgba(0,0,0,0.1),0_1px_3px_rgba(0,0,0,0.2)]" />
      </div>
    </div>
  )
}

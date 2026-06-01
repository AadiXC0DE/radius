import * as React from 'react'

import { cn } from './cn'

export interface HueSliderProps {
  hue: number
  onChange: (hue: number) => void
  onChangeEnd?: (hue: number) => void
  isHighlighted?: boolean
}

export function HueSlider({ hue, onChange, onChangeEnd, isHighlighted }: HueSliderProps) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const isDragging = React.useRef(false)
  const lastHueRef = React.useRef<number | null>(null)

  const updateHue = React.useCallback((clientX: number) => {
    if (!containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width))
    const newHue = (x / rect.width) * 360
    onChange(newHue)
    lastHueRef.current = newHue
  }, [onChange])

  return (
    <div
      ref={containerRef}
      className={cn('relative h-4 w-full cursor-pointer select-none rounded-full', isHighlighted && 'ring-1 ring-[#0D99FF]')}
      style={{ background: 'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)' }}
      onMouseDown={(event) => {
        event.preventDefault()
        isDragging.current = true
        updateHue(event.clientX)
        const handleMouseMove = (moveEvent: MouseEvent) => {
          if (isDragging.current) updateHue(moveEvent.clientX)
        }
        const handleMouseUp = () => {
          isDragging.current = false
          document.removeEventListener('mousemove', handleMouseMove)
          document.removeEventListener('mouseup', handleMouseUp)
          if (lastHueRef.current !== null) {
            onChangeEnd?.(lastHueRef.current)
            lastHueRef.current = null
          }
        }
        document.addEventListener('mousemove', handleMouseMove)
        document.addEventListener('mouseup', handleMouseUp)
      }}
    >
      <div
        className="pointer-events-none absolute top-1/2"
        style={{
          left: `calc(8px + (100% - 16px) * ${hue / 360})`,
          transform: 'translate(-50%, -50%)',
        }}
      >
        <div
          className="size-4 rounded-full border-[4px] border-white bg-transparent shadow-[0_0_0_1px_rgba(0,0,0,0.1),0_1px_3px_rgba(0,0,0,0.2)]"
          style={{ backgroundColor: `hsl(${hue}, 100%, 50%)` }}
        />
      </div>
    </div>
  )
}

import * as React from 'react'

import { cn } from './cn'

export interface ColorGradientProps {
  hue: number
  saturation: number
  brightness: number
  onChange: (saturation: number, brightness: number) => void
  onChangeEnd?: (saturation: number, brightness: number) => void
}

export function ColorGradient({
  hue,
  saturation,
  brightness,
  onChange,
  onChangeEnd,
}: ColorGradientProps) {
  const containerRef = React.useRef<HTMLDivElement>(null)
  const isDragging = React.useRef(false)
  const lastChangeRef = React.useRef<{ saturation: number; brightness: number } | null>(null)
  const [localSaturation, setLocalSaturation] = React.useState<number | null>(null)
  const [localBrightness, setLocalBrightness] = React.useState<number | null>(null)

  const updateColor = React.useCallback((clientX: number, clientY: number) => {
    if (!containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const x = Math.max(0, Math.min(clientX - rect.left, rect.width))
    const y = Math.max(0, Math.min(clientY - rect.top, rect.height))
    const newSaturation = (x / rect.width) * 100
    const newBrightness = 100 - (y / rect.height) * 100
    setLocalSaturation(newSaturation)
    setLocalBrightness(newBrightness)
    onChange(newSaturation, newBrightness)
    lastChangeRef.current = { saturation: newSaturation, brightness: newBrightness }
  }, [onChange])

  const displaySaturation = localSaturation ?? saturation
  const displayBrightness = localBrightness ?? brightness
  const s = displaySaturation / 100
  const v = displayBrightness / 100
  const c = v * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = v - c
  let r = 0, g = 0, b = 0
  if (hue < 60) { r = c; g = x; b = 0 }
  else if (hue < 120) { r = x; g = c; b = 0 }
  else if (hue < 180) { r = 0; g = c; b = x }
  else if (hue < 240) { r = 0; g = x; b = c }
  else if (hue < 300) { r = x; g = 0; b = c }
  else { r = c; g = 0; b = x }
  const thumbColor = `rgb(${Math.round((r + m) * 255)}, ${Math.round((g + m) * 255)}, ${Math.round((b + m) * 255)})`

  return (
    <div
      ref={containerRef}
      className={cn('relative aspect-square w-full cursor-crosshair select-none rounded-lg')}
      onPointerDown={(event) => {
        event.preventDefault()
        event.stopPropagation()
        isDragging.current = true
        ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
        updateColor(event.clientX, event.clientY)
      }}
      onPointerMove={(event) => {
        if (isDragging.current) updateColor(event.clientX, event.clientY)
      }}
      onPointerUp={(event) => {
        isDragging.current = false
        setLocalSaturation(null)
        setLocalBrightness(null)
        ;(event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId)
        if (lastChangeRef.current) {
          onChangeEnd?.(lastChangeRef.current.saturation, lastChangeRef.current.brightness)
          lastChangeRef.current = null
        }
      }}
    >
      <div className="absolute inset-0 rounded-lg" style={{ backgroundColor: `hsl(${hue}, 100%, 50%)` }} />
      <div className="absolute inset-0 rounded-lg" style={{ background: 'linear-gradient(to right, white, transparent)' }} />
      <div className="absolute inset-0 rounded-lg" style={{ background: 'linear-gradient(to top, black, transparent)' }} />
      <div
        className="pointer-events-none absolute z-10"
        style={{
          left: `${displaySaturation}%`,
          top: `${((100 - displayBrightness) / 100) * 100}%`,
          transform: 'translate(-50%, -50%)',
        }}
      >
        <div
          className="size-4 rounded-full border-[4px] border-white shadow-[0_0_0_1px_rgba(0,0,0,0.1),0_2px_4px_rgba(0,0,0,0.2)]"
          style={{ backgroundColor: thumbColor }}
        />
      </div>
    </div>
  )
}

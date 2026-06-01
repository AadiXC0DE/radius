import * as React from 'react'
import { Minus } from 'lucide-react'

import { cn } from './cn'
import { ColorSwatch } from './color-swatch'
import type { GradientStop } from './gradient-panel.types'

export interface GradientStopRowProps {
  stop: GradientStop
  isSelected: boolean
  canDelete: boolean
  onSelect: () => void
  onPositionChange: (position: number) => void
  onColorChange: (color: string) => void
  onOpacityChange: (opacity: number) => void
  onRemove: () => void
  onOpenColorPicker: (stopId: string, rect: DOMRect) => void
  isColorPickerOpen: boolean
}

export function GradientStopRow({
  stop,
  isSelected,
  canDelete,
  onSelect,
  onPositionChange,
  onColorChange,
  onOpacityChange,
  onRemove,
  onOpenColorPicker,
  isColorPickerOpen,
}: GradientStopRowProps) {
  const [positionInput, setPositionInput] = React.useState(String(stop.position))
  const [colorInput, setColorInput] = React.useState(stop.color.replace('#', ''))
  const [opacityInput, setOpacityInput] = React.useState(String(stop.opacity))
  const colorSwatchRef = React.useRef<HTMLButtonElement>(null)

  React.useEffect(() => {
    setPositionInput(String(stop.position))
    setColorInput(stop.color.replace('#', ''))
    setOpacityInput(String(stop.opacity))
  }, [stop.position, stop.color, stop.opacity])

  return (
    <div
      className={cn('mx-[-12px] flex items-center gap-2 px-3 py-1.5', isSelected && 'bg-[#0D99FF]/10')}
      onClick={onSelect}
    >
      <div className="flex h-[26px] shrink-0 items-center rounded-md bg-neutral-100 px-2 ring-1 ring-transparent hover:ring-[#E6E6E6] focus-within:ring-[#0D99FF] dark:bg-neutral-800 dark:hover:ring-neutral-600">
        <input
          type="text"
          value={positionInput}
          onChange={(event) => setPositionInput(event.target.value)}
          onBlur={() => {
            let value = parseInt(positionInput)
            if (Number.isNaN(value)) value = stop.position
            value = Math.max(0, Math.min(100, value))
            setPositionInput(String(value))
            onPositionChange(value)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.currentTarget.blur()
            } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault()
              const delta = event.key === 'ArrowUp' ? 1 : -1
              const multiplier = event.shiftKey ? 10 : 1
              const nextValue = Math.max(0, Math.min(100, (parseInt(positionInput) || stop.position) + delta * multiplier))
              setPositionInput(String(nextValue))
              onPositionChange(nextValue)
            }
          }}
          className="w-6 bg-transparent text-left text-xs text-neutral-900 focus:outline-none dark:text-neutral-100"
        />
        <span className="text-xs text-neutral-400">%</span>
      </div>

      <div className="flex h-[26px] min-w-0 flex-1 items-center rounded-md bg-neutral-100 ring-1 ring-transparent hover:ring-[#E6E6E6] focus-within:ring-[#0D99FF] dark:bg-neutral-800 dark:hover:ring-neutral-600">
        <div className="flex shrink-0 items-center px-1.5">
          <ColorSwatch
            ref={colorSwatchRef}
            color={stop.color}
            opacity={stop.opacity}
            onClick={() => {
              if (colorSwatchRef.current) {
                onOpenColorPicker(stop.id, colorSwatchRef.current.getBoundingClientRect())
              }
            }}
            isSelected={isSelected || isColorPickerOpen}
            className="hover:border-neutral-400 dark:hover:border-neutral-500"
          />
        </div>
        <input
          type="text"
          value={colorInput}
          onChange={(event) => setColorInput(event.target.value.toUpperCase())}
          onBlur={() => {
            const cleanHex = colorInput.trim().toUpperCase()
            if (/^[0-9A-F]{6}$/.test(cleanHex)) onColorChange(`#${cleanHex}`)
            else setColorInput(stop.color.replace('#', ''))
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          className="min-w-0 flex-1 bg-transparent px-1 py-1 font-mono text-xs text-neutral-900 focus:outline-none dark:text-neutral-100"
        />
        <div className="h-4 w-px bg-neutral-200 dark:bg-neutral-700" />
        <div className="flex shrink-0 items-center px-1.5">
          <input
            type="text"
            value={opacityInput}
            onChange={(event) => setOpacityInput(event.target.value)}
            onBlur={() => {
              let value = parseInt(opacityInput)
              if (Number.isNaN(value)) value = stop.opacity
              value = Math.max(0, Math.min(100, value))
              setOpacityInput(String(value))
              onOpacityChange(value)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur()
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault()
                const delta = event.key === 'ArrowUp' ? 1 : -1
                const multiplier = event.shiftKey ? 10 : 1
                const nextValue = Math.max(0, Math.min(100, (parseInt(opacityInput) || stop.opacity) + delta * multiplier))
                setOpacityInput(String(nextValue))
                onOpacityChange(nextValue)
              }
            }}
            className="w-7 bg-transparent py-1 text-right text-xs text-neutral-900 focus:outline-none dark:text-neutral-100"
          />
          <span className="ml-0.5 text-xs text-neutral-400">%</span>
        </div>
      </div>

      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          onRemove()
        }}
        disabled={!canDelete}
        className={cn(
          'shrink-0 rounded p-0.5 transition-colors',
          canDelete ? 'text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-300' : 'cursor-not-allowed text-neutral-300 dark:text-neutral-600'
        )}
      >
        <Minus className="size-3.5" />
      </button>
    </div>
  )
}

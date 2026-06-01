import * as React from 'react'
import { ArrowLeftRight, ChevronDown, Plus, RotateCw } from 'lucide-react'

import { cn } from './cn'
import { DraggablePanel } from './draggable-panel'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from './dropdown-menu'
import { hexToRgba } from './color-utils'
import { GradientStopRow } from './gradient-stop-row'
import { SolidColorPickerContent } from './solid-color-picker-content'
import type { GradientPanelProps, GradientStop } from './gradient-panel.types'
import {
  calculateGradientPickerPosition,
  DEFAULT_GRADIENT_STOPS,
  findLargestGapPosition,
  generateGradientString,
  GRADIENT_TYPE_OPTIONS,
} from './gradient-panel.types'
import { useEyedropperOptional } from './eyedropper-context'

export type { GradientPanelProps, GradientStop, GradientType } from './gradient-panel.types'

export function GradientPanel({
  stops: propStops,
  gradientType = 'linear',
  onStopsChange,
  onStopsChangeEnd,
  onGradientTypeChange,
}: GradientPanelProps) {
  const usedDefaults = !propStops || propStops.length === 0
  const initialStops = usedDefaults ? DEFAULT_GRADIENT_STOPS : propStops
  const [stops, setStops] = React.useState<GradientStop[]>(initialStops)
  const stopsRef = React.useRef<GradientStop[]>(initialStops)
  const [selectedStopId, setSelectedStopId] = React.useState<string | null>(stops[0]?.id || null)
  const gradientBarRef = React.useRef<HTMLDivElement>(null)
  const panelRef = React.useRef<HTMLDivElement>(null)
  const [colorPickerStopId, setColorPickerStopId] = React.useState<string | null>(null)
  const [colorPickerPosition, setColorPickerPosition] = React.useState<{ top: number; left: number } | null>(null)

  React.useEffect(() => {
    if (usedDefaults && onStopsChange) {
      onStopsChange(DEFAULT_GRADIENT_STOPS)
    }
  }, []) // intentional mount-only sync

  React.useEffect(() => {
    if (propStops && propStops.length > 0) {
      setStops(propStops)
    }
  }, [propStops])

  React.useEffect(() => {
    stopsRef.current = stops
  }, [stops])

  const updateStops = React.useCallback((newStops: GradientStop[]) => {
    setStops(newStops)
    onStopsChange?.(newStops)
  }, [onStopsChange])

  const commitStops = React.useCallback((newStops: GradientStop[]) => {
    onStopsChangeEnd?.(newStops)
  }, [onStopsChangeEnd])

  const handleStopPositionChange = React.useCallback((stopId: string, newPosition: number) => {
    const clampedPosition = Math.max(0, Math.min(100, newPosition))
    updateStops(stops.map((stop) => stop.id === stopId ? { ...stop, position: clampedPosition } : stop))
  }, [stops, updateStops])

  const handleStopColorChange = React.useCallback((stopId: string, newColor: string) => {
    updateStops(stops.map((stop) => stop.id === stopId ? { ...stop, color: newColor } : stop))
  }, [stops, updateStops])

  const handleStopOpacityChange = React.useCallback((stopId: string, newOpacity: number) => {
    const clampedOpacity = Math.max(0, Math.min(100, newOpacity))
    updateStops(stops.map((stop) => stop.id === stopId ? { ...stop, opacity: clampedOpacity } : stop))
  }, [stops, updateStops])

  const gradientString = generateGradientString(stops)
  const sortedStops = [...stops].sort((a, b) => a.position - b.position)
  const colorPickerStop = colorPickerStopId ? stops.find((stop) => stop.id === colorPickerStopId) : null

  return (
    <div ref={panelRef} className="space-y-3">
      <div className="flex items-center justify-between">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(
                'flex h-[26px] w-[96px] items-center justify-between rounded-md border border-neutral-200 bg-neutral-100 px-2 text-xs text-neutral-900 focus:outline-none dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-100'
              )}
              data-dropdown-portal
            >
              <span>{GRADIENT_TYPE_OPTIONS.find((o) => o.value === gradientType)?.label ?? 'Linear'}</span>
              <ChevronDown className="size-3 shrink-0 opacity-50" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="min-w-[96px] animate-none data-[state=closed]:animate-none data-[state=open]:animate-none"
            data-dropdown-portal
          >
            {GRADIENT_TYPE_OPTIONS.map((option) => (
              <DropdownMenuCheckboxItem
                key={option.value}
                checked={option.value === gradientType}
                className="text-[13px]"
                onCheckedChange={() => {
                  onGradientTypeChange?.(option.value)
                }}
              >
                {option.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => {
              const nextStops = stops.map((stop) => ({ ...stop, position: 100 - stop.position }))
              updateStops(nextStops)
              commitStops(nextStops)
            }}
            className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-700"
            title="Reverse gradient"
          >
            <ArrowLeftRight className="size-4" />
          </button>
          <button
            type="button"
            className="rounded-md p-1.5 text-neutral-500 transition-colors hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-700"
            title="Rotate 90°"
          >
            <RotateCw className="size-4 rotate-45" />
          </button>
        </div>
      </div>

      <div className="relative pt-8">
        {stops.map((stop) => (
          <div
            key={stop.id}
            className="absolute top-0"
            style={{ left: `${stop.position}%`, transform: 'translateX(-50%)' }}
          >
            <div className="relative flex cursor-pointer flex-col items-center" onMouseDown={(event) => {
              event.preventDefault()
              setSelectedStopId(stop.id)
              const handleMouseMove = (moveEvent: MouseEvent) => {
                if (!gradientBarRef.current) return
                const rect = gradientBarRef.current.getBoundingClientRect()
                const x = moveEvent.clientX - rect.left
                const position = Math.round((x / rect.width) * 100)
                handleStopPositionChange(stop.id, position)
              }
              const handleMouseUp = () => {
                document.removeEventListener('mousemove', handleMouseMove)
                document.removeEventListener('mouseup', handleMouseUp)
                commitStops(stopsRef.current)
              }
              document.addEventListener('mousemove', handleMouseMove)
              document.addEventListener('mouseup', handleMouseUp)
            }}>
              <div
                className={cn(
                  'relative h-5 w-5 overflow-hidden rounded',
                  selectedStopId === stop.id ? 'border-[3px] border-[#0D99FF]' : 'border-2 border-neutral-300 dark:border-neutral-600'
                )}
              >
                <div
                  className="absolute inset-0"
                  style={{
                    backgroundImage: `
                      linear-gradient(45deg, #ccc 25%, transparent 25%),
                      linear-gradient(-45deg, #ccc 25%, transparent 25%),
                      linear-gradient(45deg, transparent 75%, #ccc 75%),
                      linear-gradient(-45deg, transparent 75%, #ccc 75%)
                    `,
                    backgroundSize: '6px 6px',
                    backgroundPosition: '0 0, 0 3px, 3px -3px, -3px 0px',
                    backgroundColor: '#fff',
                  }}
                />
                <div className="absolute inset-0" style={{ backgroundColor: hexToRgba(stop.color, stop.opacity) }} />
              </div>
              <div
                className={cn(
                  '-mt-0.5 h-0 w-0 border-l-[7px] border-r-[7px] border-t-[7px] border-l-transparent border-r-transparent',
                  selectedStopId === stop.id ? 'border-t-[#0D99FF]' : 'border-t-neutral-400 dark:border-t-neutral-500'
                )}
              />
            </div>
          </div>
        ))}

        <div
          ref={gradientBarRef}
          className="relative h-8 cursor-pointer overflow-hidden rounded-md border border-neutral-200 dark:border-neutral-700"
          onClick={(event) => {
            if (!gradientBarRef.current) return
            const rect = gradientBarRef.current.getBoundingClientRect()
            const x = event.clientX - rect.left
            const position = Math.round((x / rect.width) * 100)
            const clickedStop = stops.find((stop) => Math.abs(stop.position - position) < 5)
            if (clickedStop) setSelectedStopId(clickedStop.id)
          }}
        >
          <div
            className="absolute inset-0"
            style={{
              backgroundImage: `
                linear-gradient(45deg, #ccc 25%, transparent 25%),
                linear-gradient(-45deg, #ccc 25%, transparent 25%),
                linear-gradient(45deg, transparent 75%, #ccc 75%),
                linear-gradient(-45deg, transparent 75%, #ccc 75%)
              `,
              backgroundSize: '12px 12px',
              backgroundPosition: '0 0, 0 6px, 6px -6px, -6px 0px',
              backgroundColor: '#fff',
            }}
          />
          <div className="absolute inset-0" style={{ background: `linear-gradient(to right, ${gradientString})` }} />
        </div>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">Stops</span>
        <button
          type="button"
          onClick={() => {
            const newStop: GradientStop = {
              id: Date.now().toString(),
              position: findLargestGapPosition(stops),
              color: '#CCCCCC',
              opacity: 100,
            }
            const nextStops = [...stops, newStop]
            updateStops(nextStops)
            commitStops(nextStops)
          }}
          className="rounded-md p-1 text-neutral-500 transition-colors hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-700"
          title="Add stop"
        >
          <Plus className="size-4" />
        </button>
      </div>

      <div className="space-y-1.5">
        {sortedStops.map((stop) => (
          <GradientStopRow
            key={stop.id}
            stop={stop}
            isSelected={selectedStopId === stop.id}
            canDelete={stops.length > 2}
            onSelect={() => setSelectedStopId(stop.id)}
            onPositionChange={(position) => handleStopPositionChange(stop.id, position)}
            onColorChange={(color) => handleStopColorChange(stop.id, color)}
            onOpacityChange={(opacity) => handleStopOpacityChange(stop.id, opacity)}
            onRemove={() => {
              if (stops.length <= 2) return
              const nextStops = stops.filter((item) => item.id !== stop.id)
              updateStops(nextStops)
              commitStops(nextStops)
              if (selectedStopId === stop.id) setSelectedStopId(nextStops[0]?.id || null)
            }}
            onOpenColorPicker={(stopId, rect) => {
              const containerRect = panelRef.current?.closest('.w-\\[245px\\]')?.getBoundingClientRect()
              setColorPickerStopId(stopId)
              setColorPickerPosition(calculateGradientPickerPosition(rect, containerRect))
              setSelectedStopId(stopId)
            }}
            isColorPickerOpen={colorPickerStopId === stop.id}
          />
        ))}
      </div>

      {colorPickerStopId && colorPickerPosition && colorPickerStop ? (
        <GradientStopColorPicker
          color={colorPickerStop.color}
          opacity={colorPickerStop.opacity}
          position={colorPickerPosition}
          onColorChange={(color) => handleStopColorChange(colorPickerStopId, color)}
          onOpacityChange={(opacity) => handleStopOpacityChange(colorPickerStopId, opacity)}
          onColorChangeEnd={(color) => {
            handleStopColorChange(colorPickerStopId, color)
            commitStops(stopsRef.current)
          }}
          onOpacityChangeEnd={(opacity) => {
            handleStopOpacityChange(colorPickerStopId, opacity)
            commitStops(stopsRef.current)
          }}
          onClose={() => {
            setColorPickerStopId(null)
            setColorPickerPosition(null)
          }}
        />
      ) : null}
    </div>
  )
}

interface GradientStopColorPickerProps {
  color: string
  opacity: number
  position: { top: number; left: number }
  onColorChange: (color: string) => void
  onOpacityChange: (opacity: number) => void
  onColorChangeEnd?: (color: string) => void
  onOpacityChangeEnd?: (opacity: number) => void
  onClose: () => void
  pageColors?: string[]
}

function GradientStopColorPicker({
  color,
  opacity,
  position,
  onColorChange,
  onOpacityChange,
  onColorChangeEnd,
  onOpacityChangeEnd,
  onClose,
  pageColors,
}: GradientStopColorPickerProps) {
  const eyedropper = useEyedropperOptional()
  const handleClose = React.useCallback(() => {
    if (eyedropper?.isEyedropperActive) {
      eyedropper.cancelEyedropper()
    }
    onClose()
  }, [eyedropper, onClose])

  return (
    <DraggablePanel
      isOpen={true}
      initialPosition={{ x: position.left, y: position.top }}
      title="Custom"
      onClose={handleClose}
      width={245}
    >
      <SolidColorPickerContent
        color={color}
        opacity={opacity}
        onColorChange={onColorChange}
        onColorChangeEnd={onColorChangeEnd}
        onOpacityChange={onOpacityChange}
        onOpacityChangeEnd={onOpacityChangeEnd}
        pageColors={pageColors}
        showSwatches={true}
        showSwatchesBorder={true}
      />
    </DraggablePanel>
  )
}

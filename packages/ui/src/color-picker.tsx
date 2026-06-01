import * as React from 'react'
import { X } from 'lucide-react'

import { cn } from './cn'
import type { ColorPickerProps, GradientStopData, LibrarySource } from './color-picker.types'
import { DEFAULT_PAGE_COLORS } from './color-picker.constants'
import { CustomColorPanel } from './custom-color-panel'
import { DraggablePanel } from './draggable-panel'
import type { GradientType } from './gradient-panel.types'
import { LibrariesPanel } from './libraries-panel'
import { createTailwindLibrarySource } from './tailwind-library-source'
import { useEyedropperOptional } from './eyedropper-context'

type ColorPickerTab = 'custom' | 'libraries'

export interface ColorPickerWithPositionProps extends ColorPickerProps {
  initialPosition?: { x: number; y: number }
  initialFillType?: 'solid' | 'gradient' | 'pattern' | 'image' | 'video'
  initialTab?: ColorPickerTab
  onGradientStopsChange?: (stops: GradientStopData[]) => void
  onGradientStopsChangeEnd?: (stops: GradientStopData[]) => void
  onGradientTypeChange?: (type: GradientType) => void
  gradientType?: GradientType
  imageUrl?: string
  onImageUrlChange?: (url: string) => void
  imageControls?: { header?: React.ReactNode; body?: React.ReactNode }
  solidOnly?: boolean
}

interface TabToggleProps {
  activeTab: ColorPickerTab
  onTabChange: (tab: ColorPickerTab) => void
  onClose: () => void
}

function TabToggle({ activeTab, onTabChange, onClose }: TabToggleProps) {
  return (
    <div className="flex w-full items-center justify-between">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onTabChange('custom')}
          className={cn(
            'rounded px-2 py-1 text-[11px] font-medium transition-colors',
            activeTab === 'custom'
              ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-700 dark:text-neutral-100'
              : 'text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-300'
          )}
        >
          Custom
        </button>
        <button
          type="button"
          onClick={() => onTabChange('libraries')}
          className={cn(
            'rounded px-2 py-1 text-[11px] font-medium transition-colors',
            activeTab === 'libraries'
              ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-700 dark:text-neutral-100'
              : 'text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-300'
          )}
        >
          Libraries
        </button>
      </div>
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
    </div>
  )
}

export function ColorPicker({
  color,
  opacity = 100,
  onColorChange,
  onColorChangeEnd,
  onOpacityChange,
  onOpacityChangeEnd,
  onClose,
  pageColors = [],
  initialPosition = { x: 100, y: 100 },
  initialFillType,
  initialTab = 'custom',
  gradientStops,
  onGradientStopsChange,
  onGradientStopsChangeEnd,
  onGradientTypeChange,
  gradientType,
  onFillTypeChange,
  designSystemColors = [],
  initialLibrarySourceId,
  selectedLibraryValue,
  librarySources = [],
  imageUrl,
  onImageUrlChange,
  imageControls,
  solidOnly,
}: ColorPickerWithPositionProps) {
  const eyedropper = useEyedropperOptional()
  const [activeTab, setActiveTab] = React.useState<ColorPickerTab>(initialTab)

  const sources = React.useMemo<LibrarySource[]>(() => {
    const pageEntries = (pageColors.length > 0 ? pageColors : DEFAULT_PAGE_COLORS).map((entry) => ({
      color: entry,
      value: entry,
      label: entry.toUpperCase(),
    }))

    const designSystemEntries = designSystemColors.map((entry) => ({
      color: entry.resolvedColor,
      value: entry.tokenValue,
      label: entry.tokenName || entry.tokenValue || entry.resolvedColor,
    }))

    const nextSources: LibrarySource[] = [
      { id: 'page', label: 'On this page', entries: pageEntries },
      { id: 'design-system', label: 'Design System', entries: designSystemEntries },
      ...librarySources,
    ]
    if (!nextSources.some((source) => source.id === 'tailwind')) {
      nextSources.push(createTailwindLibrarySource())
    }
    return nextSources
  }, [designSystemColors, librarySources, pageColors])

  const handleClose = React.useCallback(() => {
    if (eyedropper?.isEyedropperActive) {
      eyedropper.cancelEyedropper()
    }
    onClose?.()
  }, [eyedropper, onClose])

  const handleLibraryColorSelect = React.useCallback((libraryColor: string, libraryValue?: string) => {
    const appliedValue = libraryValue || libraryColor
    onColorChange?.(appliedValue)
    onColorChangeEnd?.(appliedValue)
  }, [onColorChange, onColorChangeEnd])

  return (
    <DraggablePanel
      isOpen={true}
      initialPosition={initialPosition}
      title="Color"
      onClose={handleClose}
      width={245}
      headerContent={<TabToggle activeTab={activeTab} onTabChange={setActiveTab} onClose={handleClose} />}
    >
      {activeTab === 'custom' ? (
        <CustomColorPanel
          color={color}
          opacity={opacity}
          onColorChange={onColorChange}
          onColorChangeEnd={onColorChangeEnd}
          onOpacityChange={onOpacityChange}
          onOpacityChangeEnd={onOpacityChangeEnd}
          pageColors={pageColors}
          initialFillType={initialFillType}
          gradientStops={gradientStops}
          onGradientStopsChange={onGradientStopsChange}
          onGradientStopsChangeEnd={onGradientStopsChangeEnd}
          onGradientTypeChange={onGradientTypeChange}
          gradientType={gradientType}
          onFillTypeChange={onFillTypeChange}
          imageUrl={imageUrl}
          onImageUrlChange={onImageUrlChange}
          imageControls={imageControls}
          designSystemColors={[]}
          solidOnly={solidOnly}
        />
      ) : (
        <LibrariesPanel
          sources={sources}
          selectedColor={color}
          selectedValue={selectedLibraryValue}
          initialSourceId={initialLibrarySourceId}
          onSelect={handleLibraryColorSelect}
        />
      )}
    </DraggablePanel>
  )
}

import * as React from 'react'

import { FillTypeToolbar } from './fill-type-toolbar'
import type { FillType, GradientStopData } from './color-picker.types'
import { GradientPanel } from './gradient-panel'
import type { GradientStop, GradientType } from './gradient-panel.types'
import { ImageFillPickerContent } from './image-fill-picker-content'
import { SolidColorPickerContent } from './solid-color-picker-content'

export interface CustomColorPanelProps {
  color: string
  opacity: number
  onColorChange?: (color: string) => void
  onColorChangeEnd?: (color: string) => void
  onOpacityChange?: (opacity: number) => void
  onOpacityChangeEnd?: (opacity: number) => void
  pageColors?: string[]
  designSystemColors?: Array<{ tokenName: string; tokenValue: string; resolvedColor: string }>
  initialFillType?: FillType
  gradientStops?: GradientStopData[]
  onGradientStopsChange?: (stops: GradientStopData[]) => void
  onGradientStopsChangeEnd?: (stops: GradientStopData[]) => void
  onGradientTypeChange?: (type: GradientType) => void
  gradientType?: GradientType
  onFillTypeChange?: (fillType: FillType) => void
  imageUrl?: string
  onImageUrlChange?: (url: string) => void
  imageControls?: { header?: React.ReactNode; body?: React.ReactNode }
  solidOnly?: boolean
}

export function CustomColorPanel({
  color,
  opacity,
  onColorChange,
  onColorChangeEnd,
  onOpacityChange,
  onOpacityChangeEnd,
  pageColors = [],
  designSystemColors = [],
  initialFillType = 'solid',
  gradientStops,
  onGradientStopsChange,
  onGradientStopsChangeEnd,
  onGradientTypeChange,
  gradientType = 'linear',
  onFillTypeChange,
  imageUrl,
  onImageUrlChange,
  imageControls,
  solidOnly,
}: CustomColorPanelProps) {
  const [fillType, setFillType] = React.useState<FillType>(initialFillType)

  React.useEffect(() => {
    setFillType(initialFillType)
  }, [initialFillType])

  const createDefaultGradientStops = React.useCallback((): GradientStopData[] => {
    return [
      { id: '1', position: 0, color, opacity },
      { id: '2', position: 100, color: '#999999', opacity: 100 },
    ]
  }, [color, opacity])

  const handleFillTypeChange = React.useCallback((newFillType: FillType) => {
    setFillType(newFillType)

    if (newFillType === 'image') {
      onFillTypeChange?.(newFillType)
      return
    }

    if (newFillType === 'gradient' && (!gradientStops || gradientStops.length === 0)) {
      onGradientStopsChange?.(createDefaultGradientStops())
    }

    onFillTypeChange?.(newFillType)
  }, [createDefaultGradientStops, gradientStops, onFillTypeChange, onGradientStopsChange])

  const handleGradientStopsChange = React.useCallback((stops: GradientStop[]) => {
    onGradientStopsChange?.(stops)
  }, [onGradientStopsChange])

  const handleGradientStopsChangeEnd = React.useCallback((stops: GradientStop[]) => {
    onGradientStopsChangeEnd?.(stops)
  }, [onGradientStopsChangeEnd])

  return (
    <div className="space-y-3">
      <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-700">
        <FillTypeToolbar selectedType={fillType} onTypeChange={handleFillTypeChange} solidOnly={solidOnly} />
      </div>

      {fillType === 'gradient' ? (
        <div className="px-3 pb-2 pt-0">
          <GradientPanel
            stops={gradientStops}
            gradientType={gradientType}
            onStopsChange={handleGradientStopsChange}
            onStopsChangeEnd={handleGradientStopsChangeEnd}
            onGradientTypeChange={onGradientTypeChange}
          />
        </div>
      ) : null}

      {fillType === 'solid' ? (
        <SolidColorPickerContent
          color={color}
          opacity={opacity}
          onColorChange={(nextColor) => onColorChange?.(nextColor)}
          onColorChangeEnd={onColorChangeEnd}
          onOpacityChange={(nextOpacity) => onOpacityChange?.(nextOpacity)}
          onOpacityChangeEnd={onOpacityChangeEnd}
          pageColors={pageColors}
          designSystemColors={designSystemColors}
          showSwatches={true}
          showSwatchesBorder={true}
        />
      ) : null}

      {fillType === 'image' ? (
        <ImageFillPickerContent
          imageUrl={imageUrl}
          onFillTypeChange={onFillTypeChange}
          onImageUrlChange={onImageUrlChange}
          headerControls={imageControls?.header}
        >
          {imageControls?.body}
        </ImageFillPickerContent>
      ) : null}

      {fillType !== 'solid' && fillType !== 'gradient' && fillType !== 'image' ? (
        <div className="px-3 py-8 text-center text-xs text-neutral-400 dark:text-neutral-500">
          {fillType.charAt(0).toUpperCase() + fillType.slice(1)} fill coming soon
        </div>
      ) : null}
    </div>
  )
}

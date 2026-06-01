import type { ReactNode } from 'react'

export interface GradientStopData {
  id: string
  position: number
  color: string
  opacity: number
}

export interface LibraryEntry {
  color: string
  value: string
  label: string
  tokenName?: string
}

export interface LibrarySource {
  id: string
  label: string
  entries: LibraryEntry[]
}

export type FillType = 'solid' | 'gradient' | 'pattern' | 'image' | 'video'
export type GradientType = 'linear' | 'radial' | 'angular' | 'diamond'

export interface FillTypeOption {
  type: FillType
  icon: ReactNode
  tooltip: string
}

export interface ColorGradientProps {
  hue: number
  saturation: number
  brightness: number
  onChange: (saturation: number, brightness: number) => void
  onChangeEnd?: (saturation: number, brightness: number) => void
}

export interface HueSliderProps {
  hue: number
  onChange: (hue: number) => void
  onChangeEnd?: (hue: number) => void
  isHighlighted?: boolean
}

export interface OpacitySliderProps {
  opacity: number
  color: string
  onChange: (opacity: number) => void
  onChangeEnd?: (opacity: number) => void
  isHighlighted?: boolean
}

export interface ColorSwatchesProps {
  colors?: string[]
  sources?: Array<{
    id: string
    label: string
    swatches: Array<{ color: string; value: string; tokenName?: string }>
  }>
  selectedSourceId?: string
  onSourceChange?: (sourceId: string) => void
  selectedColor?: string
  onSelect: (color: string, value?: string) => void
  label?: string
}

export interface ColorPickerProps {
  color: string
  opacity?: number
  onColorChange?: (color: string) => void
  onColorChangeEnd?: (color: string) => void
  onOpacityChange?: (opacity: number) => void
  onOpacityChangeEnd?: (opacity: number) => void
  onClose?: () => void
  className?: string
  pageColors?: string[]
  gradientStops?: GradientStopData[]
  onFillTypeChange?: (fillType: FillType) => void
  designSystemColors?: Array<{ tokenName: string; tokenValue: string; resolvedColor: string }>
  initialLibrarySourceId?: string
  selectedLibraryValue?: string
  librarySources?: LibrarySource[]
}

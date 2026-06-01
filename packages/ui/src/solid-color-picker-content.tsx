import * as React from 'react'
import { Pipette } from 'lucide-react'

import { cn } from './cn'
import { ColorGradient } from './color-gradient'
import { ColorSwatches } from './color-swatches'
import { DEFAULT_PAGE_COLORS } from './color-picker.constants'
import type { GradientStopData } from './color-picker.types'
import { HueSlider } from './hue-slider'
import { OpacitySlider } from './opacity-slider'
import { selectChevronStyle } from './select-chevron-style'
import {
  hexToHsl,
  hexToHsv,
  hexToRgb,
  hslToHex,
  hsvToHex,
  rgbToHex,
  type ColorMode,
} from './color-utils'
import { useDraggableNumber } from './use-draggable-number'
import { useEyedropperOptional } from './eyedropper-context'

export interface SolidColorPickerContentProps {
  color: string
  opacity: number
  onColorChange: (color: string) => void
  onColorChangeEnd?: (color: string) => void
  onOpacityChange: (opacity: number) => void
  onOpacityChangeEnd?: (opacity: number) => void
  pageColors?: string[]
  designSystemColors?: Array<{ tokenName: string; tokenValue: string; resolvedColor: string }>
  showSwatches?: boolean
  showSwatchesBorder?: boolean
}

export function SolidColorPickerContent({
  color,
  opacity,
  onColorChange,
  onColorChangeEnd,
  onOpacityChange,
  onOpacityChangeEnd,
  pageColors = [],
  designSystemColors = [],
  showSwatches = true,
  showSwatchesBorder = true,
}: SolidColorPickerContentProps) {
  const eyedropper = useEyedropperOptional()
  const isEyedropperActive = eyedropper?.isEyedropperActive ?? false
  const [colorMode, setColorModeLocal] = React.useState<ColorMode>('hex')
  const [hexInput, setHexInput] = React.useState(color.replace('#', ''))
  const [opacityInput, setOpacityInput] = React.useState(String(opacity))
  const [rgbInputs, setRgbInputs] = React.useState(() => {
    const rgb = hexToRgb(color)
    return { r: String(rgb.r), g: String(rgb.g), b: String(rgb.b) }
  })
  const [hslInputs, setHslInputs] = React.useState(() => {
    const hsl = hexToHsl(color)
    return { h: String(hsl.h), s: String(hsl.s), l: String(hsl.l) }
  })
  const [hue, setHue] = React.useState(() => hexToHsv(color).h)
  const [saturation, setSaturation] = React.useState(() => hexToHsv(color).s)
  const [brightness, setBrightness] = React.useState(() => hexToHsv(color).v)
  const [localOpacity, setLocalOpacity] = React.useState(opacity)
  const prevColorRef = React.useRef(color)
  const prevOpacityRef = React.useRef(opacity)

  const setColorMode = React.useCallback((mode: ColorMode) => {
    setColorModeLocal(mode)
    if (eyedropper?.isEyedropperActive) {
      eyedropper.setColorMode(mode)
    }
  }, [eyedropper])

  React.useEffect(() => {
    if (prevColorRef.current !== color) {
      const newHsv = hexToHsv(color)
      if (newHsv.s > 0) setHue(newHsv.h)
      setSaturation(newHsv.s)
      setBrightness(newHsv.v)
      setHexInput(color.replace('#', ''))
      const rgb = hexToRgb(color)
      setRgbInputs({ r: String(rgb.r), g: String(rgb.g), b: String(rgb.b) })
      const hsl = hexToHsl(color)
      setHslInputs({ h: String(hsl.h), s: String(hsl.s), l: String(hsl.l) })
      prevColorRef.current = color
    }
  }, [color])

  React.useEffect(() => {
    if (prevOpacityRef.current !== opacity) {
      setOpacityInput(String(opacity))
      setLocalOpacity(opacity)
      prevOpacityRef.current = opacity
    }
  }, [opacity])

  const syncInputsFromHex = React.useCallback((hex: string) => {
    setHexInput(hex.replace('#', ''))
    const rgb = hexToRgb(hex)
    setRgbInputs({ r: String(rgb.r), g: String(rgb.g), b: String(rgb.b) })
    const hsl = hexToHsl(hex)
    setHslInputs({ h: String(hsl.h), s: String(hsl.s), l: String(hsl.l) })
  }, [])

  const { handleMouseDown: handleOpacityDragStart } = useDraggableNumber({
    value: opacity,
    min: 0,
    max: 100,
    onChange: (newOpacity) => {
      setOpacityInput(String(newOpacity))
      onOpacityChange(newOpacity)
    },
    onCommit: (newOpacity) => onOpacityChangeEnd?.(newOpacity),
  })

  const handleGradientChange = React.useCallback((nextSaturation: number, nextBrightness: number) => {
    setSaturation(nextSaturation)
    setBrightness(nextBrightness)
    const newColor = hsvToHex(hue, nextSaturation, nextBrightness)
    syncInputsFromHex(newColor)
    onColorChange(newColor)
  }, [hue, onColorChange, syncInputsFromHex])

  const handleGradientChangeEnd = React.useCallback((nextSaturation: number, nextBrightness: number) => {
    onColorChangeEnd?.(hsvToHex(hue, nextSaturation, nextBrightness))
  }, [hue, onColorChangeEnd])

  const handleHueChange = React.useCallback((nextHue: number) => {
    setHue(nextHue)
    const newColor = hsvToHex(nextHue, saturation, brightness)
    syncInputsFromHex(newColor)
    onColorChange(newColor)
  }, [saturation, brightness, onColorChange, syncInputsFromHex])

  const handleHueChangeEnd = React.useCallback((nextHue: number) => {
    onColorChangeEnd?.(hsvToHex(nextHue, saturation, brightness))
  }, [saturation, brightness, onColorChangeEnd])

  const handleSwatchSelect = React.useCallback((swatchColor: string, swatchValue?: string) => {
    const appliedValue = swatchValue || swatchColor
    const newHsv = hexToHsv(swatchColor)
    setHue(newHsv.h)
    setSaturation(newHsv.s)
    setBrightness(newHsv.v)
    syncInputsFromHex(swatchColor)
    onColorChange(appliedValue)
    onColorChangeEnd?.(appliedValue)
  }, [onColorChange, onColorChangeEnd, syncInputsFromHex])

  const handleEyedropperColorPicked = React.useCallback((pickedColor: string) => {
    const newHsv = hexToHsv(pickedColor)
    setHue(newHsv.h)
    setSaturation(newHsv.s)
    setBrightness(newHsv.v)
    syncInputsFromHex(pickedColor)
    onColorChange(pickedColor)
    onColorChangeEnd?.(pickedColor)
  }, [onColorChange, onColorChangeEnd, syncInputsFromHex])

  const colorsToShow = pageColors.length > 0 ? pageColors : DEFAULT_PAGE_COLORS
  const swatchSources = React.useMemo(() => {
    const pageSource = {
      id: 'page',
      label: 'On this page',
      swatches: colorsToShow.map((item) => ({ color: item, value: item, tokenName: undefined })),
    }
    const designSystemSource = {
      id: 'design-system',
      label: 'Design System',
      swatches: designSystemColors.map((entry) => ({
        color: entry.resolvedColor,
        value: entry.tokenValue,
        tokenName: entry.tokenName,
      })),
    }
    return designSystemColors.length > 0 ? [pageSource, designSystemSource] : [pageSource]
  }, [colorsToShow, designSystemColors])

  return (
    <>
      <div className="space-y-3 px-3 pb-3 pt-3">
        <ColorGradient
          hue={hue}
          saturation={saturation}
          brightness={brightness}
          onChange={handleGradientChange}
          onChangeEnd={handleGradientChangeEnd}
        />

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (!eyedropper) return
              if (isEyedropperActive) eyedropper.cancelEyedropper()
              else eyedropper.startEyedropper(handleEyedropperColorPicked, colorMode)
            }}
            className={cn(
              'shrink-0 rounded-md p-1.5 transition-colors',
              isEyedropperActive ? 'bg-[#0D99FF]/10 text-[#0D99FF]' : 'text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-700',
              !eyedropper && 'cursor-not-allowed opacity-50'
            )}
            disabled={!eyedropper}
          >
            <Pipette className="size-4" />
          </button>

          <div className="flex flex-1 flex-col gap-2">
            <HueSlider hue={hue} onChange={handleHueChange} onChangeEnd={handleHueChangeEnd} />
            <OpacitySlider
              opacity={localOpacity}
              color={color}
              onChange={(nextOpacity) => {
                setLocalOpacity(nextOpacity)
                setOpacityInput(String(nextOpacity))
                onOpacityChange(nextOpacity)
              }}
              onChangeEnd={(nextOpacity) => onOpacityChangeEnd?.(nextOpacity)}
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={colorMode}
            onChange={(event) => setColorMode(event.target.value as ColorMode)}
            style={selectChevronStyle}
            className={cn(
              'shrink-0 cursor-pointer appearance-none rounded-md border border-neutral-200 bg-neutral-100 pl-[8px] pr-[17px] py-[5px] text-xs text-neutral-700 focus:outline-none',
              'dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-300'
            )}
          >
            <option value="hex">Hex</option>
            <option value="rgb">RGB</option>
            <option value="hsl">HSL</option>
          </select>

          <div className="flex min-w-0 flex-1 items-center gap-0.5 rounded-md ring-1 ring-transparent transition-colors hover:ring-[#E6E6E6] focus-within:ring-[#0D99FF] dark:hover:ring-neutral-600">
            {colorMode === 'hex' ? (
              <input
                type="text"
                value={hexInput}
                onChange={(event) => setHexInput(event.target.value.toUpperCase())}
                onBlur={() => {
                  const cleanHex = hexInput.trim().toUpperCase()
                  if (/^[0-9A-F]{6}$/.test(cleanHex)) {
                    const newColor = `#${cleanHex}`
                    const newHsv = hexToHsv(newColor)
                    setHue(newHsv.h)
                    setSaturation(newHsv.s)
                    setBrightness(newHsv.v)
                    syncInputsFromHex(newColor)
                    onColorChange(newColor)
                    onColorChangeEnd?.(newColor)
                  } else {
                    setHexInput(color.replace('#', ''))
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                className="min-w-0 flex-1 rounded-l-md bg-neutral-100 px-1.5 py-[5px] font-mono text-xs text-neutral-900 focus:outline-none dark:bg-neutral-800 dark:text-neutral-100"
                placeholder="FFFFFF"
              />
            ) : null}

            {colorMode === 'rgb' ? (
              <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-l-md">
                {(['r', 'g', 'b'] as const).map((channel, index) => (
                  <input
                    key={channel}
                    type="text"
                    value={rgbInputs[channel]}
                    onChange={(event) => setRgbInputs((current) => ({ ...current, [channel]: event.target.value }))}
                    onBlur={() => {
                      const r = Math.max(0, Math.min(255, parseInt(rgbInputs.r) || 0))
                      const g = Math.max(0, Math.min(255, parseInt(rgbInputs.g) || 0))
                      const b = Math.max(0, Math.min(255, parseInt(rgbInputs.b) || 0))
                      setRgbInputs({ r: String(r), g: String(g), b: String(b) })
                      const newColor = rgbToHex(r, g, b)
                      const newHsv = hexToHsv(newColor)
                      setHue(newHsv.h)
                      setSaturation(newHsv.s)
                      setBrightness(newHsv.v)
                      setHexInput(newColor.replace('#', ''))
                      const hsl = hexToHsl(newColor)
                      setHslInputs({ h: String(hsl.h), s: String(hsl.s), l: String(hsl.l) })
                      onColorChange(newColor)
                      onColorChangeEnd?.(newColor)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur()
                    }}
                    className={cn(
                      'w-0 flex-1 bg-neutral-100 px-1 py-[5px] text-center text-xs text-neutral-900 focus:outline-none dark:bg-neutral-800 dark:text-neutral-100',
                      index < 2 && 'border-r border-white/80 dark:border-neutral-900/80'
                    )}
                  />
                ))}
              </div>
            ) : null}

            {colorMode === 'hsl' ? (
              <div className="flex min-w-0 flex-1 items-center overflow-hidden rounded-l-md">
                {(['h', 's', 'l'] as const).map((channel, index) => (
                  <input
                    key={channel}
                    type="text"
                    value={hslInputs[channel]}
                    onChange={(event) => setHslInputs((current) => ({ ...current, [channel]: event.target.value }))}
                    onBlur={() => {
                      const h = Math.max(0, Math.min(360, parseInt(hslInputs.h) || 0))
                      const s = Math.max(0, Math.min(100, parseInt(hslInputs.s) || 0))
                      const l = Math.max(0, Math.min(100, parseInt(hslInputs.l) || 0))
                      setHslInputs({ h: String(h), s: String(s), l: String(l) })
                      const newColor = hslToHex(h, s, l)
                      const newHsv = hexToHsv(newColor)
                      setHue(newHsv.h)
                      setSaturation(newHsv.s)
                      setBrightness(newHsv.v)
                      setHexInput(newColor.replace('#', ''))
                      const rgb = hexToRgb(newColor)
                      setRgbInputs({ r: String(rgb.r), g: String(rgb.g), b: String(rgb.b) })
                      onColorChange(newColor)
                      onColorChangeEnd?.(newColor)
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') event.currentTarget.blur()
                    }}
                    className={cn(
                      'w-0 flex-1 bg-neutral-100 px-1 py-[5px] text-center text-xs text-neutral-900 focus:outline-none dark:bg-neutral-800 dark:text-neutral-100',
                      index < 2 && 'border-r border-white/80 dark:border-neutral-900/80'
                    )}
                  />
                ))}
              </div>
            ) : null}

            <div
              className="flex shrink-0 cursor-ew-resize items-center select-none rounded-r-md bg-neutral-100 px-1.5 py-[5px] dark:bg-neutral-800"
              onMouseDown={handleOpacityDragStart}
            >
              <input
                type="text"
                value={opacityInput}
                onChange={(event) => setOpacityInput(event.target.value)}
                onBlur={() => {
                  let value = parseInt(opacityInput)
                  if (Number.isNaN(value)) value = opacity
                  value = Math.max(0, Math.min(100, value))
                  setOpacityInput(String(value))
                  onOpacityChange(value)
                  onOpacityChangeEnd?.(value)
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                onMouseDown={(event) => event.stopPropagation()}
                className="w-7 cursor-text bg-transparent text-right text-xs text-neutral-900 focus:outline-none dark:text-neutral-100"
              />
              <span className="cursor-ew-resize text-xs text-neutral-400 dark:text-neutral-500">%</span>
            </div>
          </div>
        </div>
      </div>

      {showSwatches ? (
        <div className={cn(showSwatchesBorder && 'border-t border-neutral-200 dark:border-neutral-700')}>
          <div className="px-3 py-3">
            <ColorSwatches
              sources={swatchSources}
              selectedColor={color}
              onSelect={handleSwatchSelect}
            />
          </div>
        </div>
      ) : null}
    </>
  )
}

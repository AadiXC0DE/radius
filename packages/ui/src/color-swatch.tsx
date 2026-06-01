import * as React from 'react'

import { cn } from './cn'

export interface ColorSwatchProps {
  color: string
  opacity?: number
  className?: string
  onClick?: () => void
  isSelected?: boolean
  tooltip?: string
  gradientCss?: string
  imageUrl?: string
  showCheckerboardOnly?: boolean
}

export const ColorSwatch = React.forwardRef<HTMLButtonElement, ColorSwatchProps>(
  ({ color, opacity = 100, className, onClick, isSelected, tooltip, gradientCss, imageUrl, showCheckerboardOnly }, ref) => {
    const hexToRgb = (hex: string): { r: number; g: number; b: number } | null => {
      const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
      if (!result) return null
      return {
        r: parseInt(result[1], 16),
        g: parseInt(result[2], 16),
        b: parseInt(result[3], 16),
      }
    }

    const rgb = hexToRgb(color)
    const colorWithOpacity = rgb ? `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${opacity / 100})` : color

    return (
      <button
        ref={ref}
        type="button"
        onClick={onClick}
        className={cn(
          'relative size-4 cursor-pointer overflow-hidden rounded-sm border border-neutral-300 dark:border-neutral-600',
          isSelected && 'ring-2 ring-[#0D99FF]',
          className
        )}
        data-tooltip={tooltip}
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
        {showCheckerboardOnly ? null : (
          <div
            className="absolute inset-0"
            style={
              imageUrl
                ? { backgroundImage: `url(${imageUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' }
                : gradientCss
                  ? { backgroundImage: gradientCss }
                  : { backgroundColor: colorWithOpacity }
            }
          />
        )}
      </button>
    )
  }
)

ColorSwatch.displayName = 'ColorSwatch'

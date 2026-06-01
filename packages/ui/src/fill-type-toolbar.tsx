import * as React from 'react'
import { Image, SquarePlay } from 'lucide-react'

import { cn } from './cn'
import type { FillType, FillTypeOption } from './color-picker.types'

interface FillTypeToolbarProps {
  selectedType: FillType
  onTypeChange: (type: FillType) => void
  solidOnly?: boolean
}

const SolidIcon = ({ className }: { className?: string }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="3.875" y="3.875" width="16.25" height="16.25" rx="2.125" stroke="currentColor" strokeWidth="1.75" />
    <rect x="6.875" y="6.875" width="10.25" height="10.25" fill="currentColor" fillOpacity="0.5" stroke="currentColor" strokeWidth="1.75" />
  </svg>
)

const GradientIcon = ({ className }: { className?: string }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="3.875" y="4.875" width="15.25" height="15.25" rx="2.125" stroke="currentColor" strokeWidth="1.75" />
    <rect x="6" y="7" width="3" height="3" fill="currentColor" fillOpacity="0.3" />
    <rect x="10" y="9" width="2" height="2" fill="currentColor" fillOpacity="0.5" />
    <rect x="6" y="11" width="3" height="3" fill="currentColor" fillOpacity="0.4" />
    <rect x="13" y="7" width="2" height="3" fill="currentColor" fillOpacity="0.6" />
    <rect x="16" y="10" width="2" height="2" fill="currentColor" fillOpacity="0.7" />
    <rect x="16" y="14" width="2" height="2" fill="currentColor" fillOpacity="0.8" />
    <rect x="13" y="11" width="2" height="3" fill="currentColor" fillOpacity="0.7" />
    <rect x="13" y="15" width="2" height="3" fill="currentColor" fillOpacity="0.9" />
    <rect x="10" y="13" width="2" height="2" fill="currentColor" fillOpacity="0.6" />
    <rect x="10" y="15" width="2" height="2" fill="currentColor" fillOpacity="0.8" />
    <rect x="6" y="15" width="3" height="3" fill="currentColor" fillOpacity="0.5" />
  </svg>
)

const PatternIcon = ({ className }: { className?: string }) => (
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="7" y="10" width="2" height="5" fill="currentColor" />
    <rect x="13" y="10" width="2" height="5" fill="currentColor" />
    <rect x="9" y="5" width="3" height="4" fill="currentColor" fillOpacity="0.5" />
    <rect x="9" y="16" width="3" height="4" fill="currentColor" fillOpacity="0.5" />
    <rect x="3.875" y="4.875" width="15.25" height="15.25" rx="2.125" stroke="currentColor" strokeWidth="1.75" />
    <rect x="4" y="8" width="15" height="2" fill="currentColor" />
    <rect x="4" y="15" width="15" height="2" fill="currentColor" />
  </svg>
)

const fillTypes: FillTypeOption[] = [
  { type: 'solid', icon: <SolidIcon className="size-4" />, tooltip: 'Solid' },
  { type: 'gradient', icon: <GradientIcon className="size-4" />, tooltip: 'Gradient' },
  { type: 'pattern', icon: <PatternIcon className="size-4" />, tooltip: 'Pattern' },
  { type: 'image', icon: <Image className="size-4" strokeWidth={1.5} />, tooltip: 'Image' },
  { type: 'video', icon: <SquarePlay className="size-4" strokeWidth={1.5} />, tooltip: 'Video' },
]

export function FillTypeToolbar({ selectedType, onTypeChange, solidOnly }: FillTypeToolbarProps) {
  return (
    <div className="flex items-center gap-0.5">
      {fillTypes.map(({ type, icon, tooltip }) => {
        const disabled = solidOnly && type !== 'solid'
        return (
          <button
            key={type}
            type="button"
            disabled={!!disabled}
            onClick={() => onTypeChange(type)}
            className={cn(
              'rounded p-1.5 transition-colors',
              disabled
                ? 'cursor-not-allowed text-neutral-300 dark:text-neutral-600'
                : 'text-neutral-500 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-700',
              !disabled && selectedType === type && 'bg-neutral-100 text-neutral-900 dark:bg-neutral-700 dark:text-neutral-100'
            )}
            title={disabled ? `${tooltip} — coming soon` : tooltip}
          >
            {icon}
          </button>
        )
      })}
    </div>
  )
}

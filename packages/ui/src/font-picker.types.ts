import type { FontCategory, FontDefinition } from './font-registry'

export interface FontPickerProps {
  value: string
  onChange: (font: string) => void
  onClose?: () => void
  onPreview?: (font: string | null) => void
  initialPosition?: { x: number; y: number }
  className?: string
}

export type { FontCategory, FontDefinition }

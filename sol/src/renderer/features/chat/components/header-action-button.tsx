import * as React from 'react'

import Tooltip from '@renderer/components/native-tooltip'

interface HeaderActionButtonProps {
  /** Tooltip title (also used as the default `aria-label`). */
  title: string
  /** Lucide icon (or any inline SVG) rendered inside the button. */
  icon: React.ReactNode
  onClick: () => void
  /** Override `aria-label` if it should differ from `title`. */
  ariaLabel?: string
}

/**
 * Small reusable header action button used by the chat side-panel
 * chrome. Mirrors the desktop side-chat header's top-row action sizing
 * (`size-8`, `rounded-md`, theme-token colors, native tooltip) so a
 * stray className edit on one button can't drift away from the other.
 */
export function HeaderActionButton({ title, icon, onClick, ariaLabel }: HeaderActionButtonProps) {
  return (
    <Tooltip title={title}>
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel ?? title}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--theme-fg-muted) transition-colors hover:bg-(--theme-surface-hover) hover:text-(--theme-fg-primary)"
      >
        {icon}
      </button>
    </Tooltip>
  )
}

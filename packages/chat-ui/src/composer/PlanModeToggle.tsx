'use client'

import * as React from 'react'
import { ListTodo, X } from 'lucide-react'

import { Tooltip, cn } from '@inspector/ui'

type PlanModeToggleProps = {
  active?: boolean
  disabled?: boolean
  icon?: React.ReactNode
  label?: string
  className?: string
  onToggle?: () => void
  onFocus?: () => void
}

export function PlanModeToggle({
  active = true,
  disabled = false,
  icon,
  label = 'Plan',
  className,
  onToggle,
  onFocus,
}: PlanModeToggleProps) {
  if (!active) return null

  const planIcon = icon ?? <ListTodo className="size-3.5" />

  return (
    <Tooltip
      title="Create a plan"
      shortcut="Shift + Tab"
      shortcutDescription="to toggle"
      placement="top"
      align="center"
    >
      <button
        type="button"
        disabled={disabled}
        onClick={onToggle}
        onFocus={onFocus}
        aria-label="Toggle plan mode"
        aria-pressed="true"
        className={cn(
          'group inline-flex h-8 max-w-[140px] items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent bg-transparent px-2 text-[13px] font-normal leading-[18px] text-[var(--chat-toolbar-icon-hover)] transition-colors hover:bg-[var(--chat-surface-muted)] hover:text-[var(--chat-toolbar-icon-hover)] focus-visible:bg-[var(--chat-surface-muted)] active:bg-[var(--chat-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span className="relative inline-flex size-3.5 shrink-0 items-center justify-center">
          <span className="absolute inset-0 inline-flex items-center justify-center transition-opacity duration-100 group-hover:opacity-0 group-focus-visible:opacity-0">
            {planIcon}
          </span>
          <span className="absolute inset-0 inline-flex items-center justify-center rounded-full bg-current opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-visible:opacity-100">
            <X className="size-2.5 text-white" strokeWidth={2.6} />
          </span>
        </span>
        <span className="truncate">{label}</span>
      </button>
    </Tooltip>
  )
}

'use client'

import * as React from 'react'
import { Check, ChevronDown } from 'lucide-react'

import { Tooltip } from '@inspector/ui'

import type { ChatInputPermissionOption } from './composerTypes'

type PermissionSelectorProps = {
  value: string
  options: ReadonlyArray<ChatInputPermissionOption>
  disabled?: boolean
  hideText?: boolean
  hideChevron?: boolean
  shortText?: boolean
  openDirection?: 'up' | 'down'
  isActive?: boolean
  onActivate?: () => void
  onChange?: (permissionMode: string) => void
}

function getVisibleOptions(options: ReadonlyArray<ChatInputPermissionOption>) {
  return options.filter((option) => !option.hidden)
}

export function PermissionSelector({
  value,
  options,
  disabled,
  hideText = false,
  hideChevron = false,
  shortText = false,
  openDirection = 'up',
  isActive = false,
  onActivate,
  onChange,
}: PermissionSelectorProps) {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement | null>(null)

  const visibleOptions = React.useMemo(() => getVisibleOptions(options), [options])
  const selectedOption = React.useMemo(
    () => visibleOptions.find((option) => option.id === value) ?? visibleOptions[0],
    [value, visibleOptions],
  )

  React.useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('mousedown', onDocClick)
    document.addEventListener('keydown', onEsc)
    return () => {
      document.removeEventListener('mousedown', onDocClick)
      document.removeEventListener('keydown', onEsc)
    }
  }, [])

  if (!selectedOption) {
    return null
  }

  const selectedLabel = shortText ? (selectedOption.shortLabel ?? selectedOption.label) : selectedOption.label

  return (
    <div ref={ref} className="relative">
      <Tooltip title="Select permissions" placement="top">
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            onActivate?.()
            setOpen((previous) => !previous)
          }}
          onFocus={() => onActivate?.()}
          className={`inline-flex h-8 max-w-[180px] items-center ${hideText && hideChevron ? 'justify-center gap-0 px-1.5' : 'gap-1.5 px-2'} rounded-full border border-transparent bg-transparent text-[13px] font-normal leading-none text-[var(--chat-toolbar-icon)] transition-colors hover:bg-[var(--chat-surface-muted)] hover:text-[var(--chat-toolbar-icon-hover)] active:bg-[var(--chat-surface-muted)] disabled:cursor-not-allowed disabled:opacity-50 ${isActive ? 'bg-[var(--chat-surface-muted)] text-[var(--chat-toolbar-icon-hover)]' : ''} whitespace-nowrap`}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={selectedOption.label}
        >
          {selectedOption.icon}
          {!hideText ? <span className="truncate">{selectedLabel}</span> : null}
          {!hideChevron ? <ChevronDown className="size-3 shrink-0" /> : null}
        </button>
      </Tooltip>

      {open ? (
        <div
          role="menu"
          className={`absolute left-0 z-50 min-w-[178px] rounded-[18px] border border-neutral-200/80 bg-white p-1.5 shadow-lg dark:border-neutral-700/80 dark:bg-neutral-900 ${
            openDirection === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'
          }`}
        >
          <div className="space-y-0.5">
            {visibleOptions.map((option) => {
              const isSelected = option.id === selectedOption.id
              const isDisabled = option.disabled

              return (
                <button
                  key={option.id}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => {
                    if (isDisabled) return
                    onActivate?.()
                    onChange?.(option.id)
                    setOpen(false)
                  }}
                  className={`grid w-full grid-cols-[16px_minmax(0,1fr)_14px] items-center gap-2 rounded-[9px] px-3 py-[5px] text-left text-[13px] leading-[18px] ${
                    isDisabled
                      ? 'cursor-not-allowed text-neutral-400 dark:text-neutral-500'
                      : 'text-neutral-800 hover:bg-[var(--chat-surface-muted)] active:bg-[var(--chat-surface-muted)] dark:text-neutral-100 dark:hover:bg-neutral-800 dark:active:bg-neutral-700'
                  }`}
                >
                  <span className="inline-flex items-center justify-center text-neutral-500 dark:text-neutral-400">
                    {option.icon}
                  </span>
                  <span className="truncate">{option.label}</span>
                  {isSelected && !isDisabled ? (
                    <Check className="size-3.5 text-[var(--chat-toolbar-icon-hover)] dark:text-neutral-400" />
                  ) : null}
                </button>
              )
            })}
          </div>
        </div>
      ) : null}
    </div>
  )
}

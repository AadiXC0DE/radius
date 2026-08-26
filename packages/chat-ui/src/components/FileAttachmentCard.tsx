'use client'

import * as React from 'react'
import { AlertTriangle, ChevronRight, FileText, X } from 'lucide-react'

type FileAttachmentCardProps = {
  title: string
  subtitle?: string
  icon?: React.ReactNode
  elevation?: 'default' | 'sent'
  onRemove?: () => void
  onAction?: () => void
  actionLabel?: string
  warningText?: string
  className?: string
}

export function FileAttachmentCard({
  title,
  subtitle = 'File attachment',
  icon,
  elevation = 'default',
  onRemove,
  onAction,
  actionLabel,
  warningText,
  className = '',
}: FileAttachmentCardProps) {
  const actionText = onAction ? actionLabel ?? subtitle : null
  const elevationClassName = elevation === 'sent'
    ? 'shadow-[0_2px_8px_rgba(15,23,42,0.13)] ring-1 ring-black/[0.03] dark:shadow-[0_2px_8px_rgba(15,23,42,0.13)] dark:ring-white/[0.05]'
    : 'shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]'
  return (
    <div
      className={`group/reference relative flex max-w-[240px] shrink-0 items-center gap-3 rounded-2xl bg-neutral-100 px-3 py-2 text-left dark:bg-neutral-800 ${elevationClassName} ${className}`}
      title={actionText ? undefined : warningText ?? title}
    >
      <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-neutral-500 shadow-sm dark:bg-neutral-900 dark:text-neutral-300">
        {icon ?? <FileText className="h-5 w-5" strokeWidth={1.8} />}
        {warningText ? (
          <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-neutral-600/70">
            <AlertTriangle className="h-4 w-4 text-white" />
          </div>
        ) : null}
      </div>

      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-100" title={title}>
          {title}
        </div>
        <div
          className={`truncate text-sm ${warningText ? 'text-amber-600 dark:text-amber-400' : 'text-neutral-500 dark:text-neutral-400'}`}
          title={actionText ? undefined : warningText ?? subtitle}
        >
          {warningText ?? (
            actionText ? (
              <span
                role="button"
                tabIndex={0}
                className="group/action inline-flex max-w-full cursor-pointer items-center bg-transparent p-0 text-left text-inherit focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
                onClick={(event) => {
                  event.stopPropagation()
                  onAction?.()
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return
                  event.preventDefault()
                  event.stopPropagation()
                  onAction?.()
                }}
              >
                <span className="truncate underline-offset-2 group-hover/action:underline">
                  {actionText}
                </span>
                <ChevronRight className="ml-0.5 size-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
              </span>
            ) : subtitle
          )}
        </div>
      </div>

      {onRemove ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}
          aria-label="Remove attachment"
          className="absolute -right-1 -top-1 inline-flex h-4 w-4 scale-95 items-center justify-center rounded-full bg-neutral-300/95 text-neutral-600 opacity-0 shadow-sm transition-[opacity,transform,color,background-color] group-hover/reference:scale-100 group-hover/reference:opacity-100 group-focus-within/reference:scale-100 group-focus-within/reference:opacity-100 hover:bg-neutral-300 hover:text-neutral-700 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-800/95 dark:text-neutral-200 dark:hover:bg-neutral-700"
        >
          <X className="h-3 w-3" strokeWidth={2.5} />
        </button>
      ) : null}
    </div>
  )
}

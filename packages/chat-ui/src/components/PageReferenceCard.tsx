'use client'

import * as React from 'react'
import { X } from 'lucide-react'

type PageReferenceCardProps = {
  title: string
  subtitle?: string
  icon?: React.ReactNode
  elevation?: 'subtle' | 'none'
  onRemove?: () => void
}

export function PageReferenceCard({
  title,
  subtitle,
  icon,
  elevation = 'subtle',
  onRemove,
}: PageReferenceCardProps) {
  const elevationClassName = elevation === 'none'
    ? 'shadow-none dark:shadow-none'
    : 'shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]'

  return (
    <div className={`group/reference relative flex w-[220px] max-w-full shrink-0 items-center gap-3 rounded-2xl bg-neutral-100 px-3 py-2 text-left dark:bg-neutral-800 ${elevationClassName}`}>
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white shadow-sm dark:bg-neutral-900">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-100" title={title}>
          {title}
        </div>
        {subtitle ? (
          <div className="truncate text-sm text-neutral-500 dark:text-neutral-400" title={subtitle}>
            {subtitle}
          </div>
        ) : null}
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove page reference"
          className="absolute -right-1 -top-1 inline-flex h-4 w-4 scale-95 items-center justify-center rounded-full bg-neutral-300/95 text-neutral-600 opacity-0 shadow-sm transition-[opacity,transform,color,background-color] group-hover/reference:scale-100 group-hover/reference:opacity-100 group-focus-within/reference:scale-100 group-focus-within/reference:opacity-100 hover:bg-neutral-300 hover:text-neutral-700 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-800/95 dark:text-neutral-200 dark:hover:bg-neutral-700"
        >
          <X className="h-3 w-3" strokeWidth={2.5} />
        </button>
      ) : null}
    </div>
  )
}

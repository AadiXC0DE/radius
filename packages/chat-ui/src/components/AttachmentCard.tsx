'use client'

import * as React from 'react'
import { X } from 'lucide-react'

export type AttachmentCardElevation = 'default' | 'subtle' | 'sent'

type AttachmentCardProps = {
  title: string
  subtitle?: React.ReactNode
  leading: React.ReactNode
  elevation?: AttachmentCardElevation
  className?: string
  leadingClassName?: string
  subtitleClassName?: string
  titleAttribute?: string
  subtitleAttribute?: string
  onActivate?: (event: React.MouseEvent<HTMLButtonElement>) => void
  activateLabel?: string
  onRemove?: () => void
  removeLabel?: string
  preventMessageEdit?: boolean
}

function classNames(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ')
}

export function AttachmentCard({
  title,
  subtitle,
  leading,
  elevation = 'default',
  className,
  leadingClassName,
  subtitleClassName,
  titleAttribute = title,
  subtitleAttribute,
  onActivate,
  activateLabel,
  onRemove,
  removeLabel = 'Remove attachment',
  preventMessageEdit = false,
}: AttachmentCardProps) {
  const elevationClassName = elevation === 'sent'
    ? 'shadow-[0_2px_8px_rgba(15,23,42,0.13)] ring-1 ring-black/[0.03] dark:shadow-[0_2px_8px_rgba(15,23,42,0.13)] dark:ring-white/[0.05]'
    : elevation === 'subtle'
      ? 'shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]'
      : 'shadow-none dark:shadow-none'
  const rootClassName = classNames(
    'group/reference relative flex w-[220px] max-w-full shrink-0 items-center gap-3 rounded-2xl bg-[var(--chat-attachment-card-bg,#f5f5f5)] px-3 py-2 text-left',
    elevationClassName,
    onActivate && 'transition-colors hover:bg-neutral-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-neutral-700',
    className,
  )
  const content = (
    <>
      <span
        data-attachment-card-leading="true"
        className={classNames(
          'relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[var(--chat-attachment-icon-bg,#fff)] text-neutral-500 shadow-sm dark:text-neutral-300',
          leadingClassName,
        )}
      >
        {leading}
      </span>

      <span className="min-w-0 flex-1">
        <span
          data-attachment-card-title="true"
          className="block truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-100"
          title={titleAttribute}
        >
          {title}
        </span>
        {subtitle ? (
          <span
            data-attachment-card-subtitle="true"
            className={classNames(
              'block truncate text-sm text-neutral-500 dark:text-neutral-400',
              subtitleClassName,
            )}
            title={subtitleAttribute}
          >
            {subtitle}
          </span>
        ) : null}
      </span>

      {onRemove ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation()
            onRemove()
          }}
          aria-label={removeLabel}
          className="absolute -right-1 -top-1 inline-flex h-4 w-4 scale-95 items-center justify-center rounded-full bg-neutral-300/95 text-neutral-600 opacity-0 shadow-sm transition-[opacity,transform,color,background-color] group-hover/reference:scale-100 group-hover/reference:opacity-100 group-focus-within/reference:scale-100 group-focus-within/reference:opacity-100 hover:bg-neutral-300 hover:text-neutral-700 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-800/95 dark:text-neutral-200 dark:hover:bg-neutral-700"
        >
          <X className="h-3 w-3" strokeWidth={2.5} />
        </button>
      ) : null}
    </>
  )

  if (onActivate) {
    return (
      <button
        type="button"
        data-attachment-card="true"
        data-prevent-edit={preventMessageEdit ? 'true' : undefined}
        className={rootClassName}
        onClick={onActivate}
        aria-label={activateLabel}
      >
        {content}
      </button>
    )
  }

  return (
    <div
      data-attachment-card="true"
      data-prevent-edit={preventMessageEdit ? 'true' : undefined}
      className={rootClassName}
    >
      {content}
    </div>
  )
}

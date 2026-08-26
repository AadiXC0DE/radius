'use client'

import * as React from 'react'
import { LetterText as TextInitial, X } from 'lucide-react'

type QuoteReferenceCardProps = {
  text: string
  onRemove?: () => void
}

const MAX_DISPLAY_TEXT_LENGTH = 20

export function middleTruncateText(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim()
  if (normalized.length <= MAX_DISPLAY_TEXT_LENGTH) return normalized

  const words = normalized.split(' ')
  if (words.length === 1) return `${normalized.slice(0, 8)}…${normalized.slice(-8)}`

  const start = words.slice(0, Math.min(2, words.length - 1)).join(' ')
  return `${start}…${words.at(-1)}`
}

export function QuoteReferenceCard({ text, onRemove }: QuoteReferenceCardProps) {
  const displayText = middleTruncateText(text)

  return (
    <div className="group/quote relative flex h-[52px] w-[192px] shrink-0 items-center gap-2 rounded-[14px] bg-neutral-100 p-1.5 pr-3 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:bg-neutral-800 dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]">
      <div
        aria-hidden="true"
        className="flex h-10 w-8 shrink-0 items-center justify-center rounded-[9px] bg-white text-neutral-400 shadow-sm dark:bg-neutral-900 dark:text-neutral-500"
      >
        <TextInitial className="h-4 w-4" strokeWidth={1.6} />
      </div>
      <div className="min-w-0 flex-1">
        <div
          className="truncate text-[13px] font-medium leading-4 text-neutral-800 dark:text-neutral-200"
          title={text}
        >
          {displayText}
        </div>
        <div className="truncate text-[12px] leading-4 text-neutral-500 dark:text-neutral-400">
          Selected Text
        </div>
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove selected text"
          className="absolute -right-1 -top-1 inline-flex h-[18px] w-[18px] scale-95 items-center justify-center rounded-full bg-neutral-300 text-neutral-600 opacity-0 shadow-sm transition-[opacity,transform,color,background-color] group-hover/quote:scale-100 group-hover/quote:opacity-100 group-focus-within/quote:scale-100 group-focus-within/quote:opacity-100 hover:bg-neutral-400 hover:text-neutral-700 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-600"
        >
          <X className="h-3 w-3" strokeWidth={2.5} />
        </button>
      ) : null}
    </div>
  )
}

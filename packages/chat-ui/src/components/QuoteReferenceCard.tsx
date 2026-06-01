'use client'

import { MessageSquareQuote, X } from 'lucide-react'

type QuoteReferenceCardProps = {
  text: string
  onRemove?: () => void
}

export function QuoteReferenceCard({ text, onRemove }: QuoteReferenceCardProps) {
  const truncated = text.length > 80 ? text.slice(0, 77) + '…' : text

  return (
    <div className="group/quote relative flex w-[260px] shrink-0 items-center gap-2.5 rounded-2xl bg-neutral-100 px-3 py-2 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:bg-neutral-800 dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]">
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white shadow-sm dark:bg-neutral-900">
        <MessageSquareQuote className="h-4 w-4 text-neutral-500 dark:text-neutral-400" />
      </div>
      <div className="min-w-0 flex-1">
        <div
          className="line-clamp-2 text-[13px] leading-snug text-neutral-700 dark:text-neutral-300"
          title={text}
        >
          {truncated}
        </div>
        <div className="text-[11px] font-medium uppercase tracking-wide text-neutral-400 dark:text-neutral-500">
          Quote
        </div>
      </div>
      {onRemove ? (
        <button
          type="button"
          onClick={onRemove}
          aria-label="Remove quote"
          className="absolute -right-1 -top-1 inline-flex h-4 w-4 scale-95 items-center justify-center rounded-full bg-neutral-300/95 text-neutral-600 opacity-0 shadow-sm transition-[opacity,transform,color,background-color] group-hover/quote:scale-100 group-hover/quote:opacity-100 group-focus-within/quote:scale-100 group-focus-within/quote:opacity-100 hover:bg-neutral-300 hover:text-neutral-700 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-800/95 dark:text-neutral-200 dark:hover:bg-neutral-700"
        >
          <X className="h-3 w-3" strokeWidth={2.5} />
        </button>
      ) : null}
    </div>
  )
}

import * as React from 'react'
import { Check, Copy } from 'lucide-react'

import { copyTextToClipboard } from '../helpers/copyTextToClipboard'

export const MARKDOWN_BLOCK_FRAME_CLASS =
  'group/markdown-block relative my-2 overflow-hidden rounded-[14px] bg-neutral-100 px-3 pb-4 pt-2 text-neutral-600 dark:bg-neutral-800/80 dark:text-neutral-300'

export const MARKDOWN_BLOCK_COPY_BUTTON_CLASS =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-black/5 hover:text-neutral-800 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-30 dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-neutral-100'

const MARKDOWN_BLOCK_ACTION_VISIBILITY_CLASS =
  'opacity-0 focus-visible:opacity-100 group-hover/markdown-block:opacity-100'

export function MarkdownBlockActionButton({
  ariaLabel,
  children,
  className = '',
  disabled,
  onClick,
  showOnBlockHover = true,
  title = ariaLabel,
}: {
  ariaLabel: string
  children: React.ReactNode
  className?: string
  disabled?: boolean
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void
  showOnBlockHover?: boolean
  title?: string
}) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      className={`${MARKDOWN_BLOCK_COPY_BUTTON_CLASS} ${showOnBlockHover ? MARKDOWN_BLOCK_ACTION_VISIBILITY_CLASS : 'opacity-100'} ${className}`}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

export function MarkdownBlockCopyButton({
  text,
  ariaLabel = 'Copy code',
  showOnBlockHover = true,
}: {
  text: string
  ariaLabel?: string
  showOnBlockHover?: boolean
}) {
  const [copied, setCopied] = React.useState(false)
  const copyTimeoutRef = React.useRef<number | null>(null)

  React.useEffect(() => () => {
    if (copyTimeoutRef.current) window.clearTimeout(copyTimeoutRef.current)
  }, [])

  const copy = React.useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation()

    void copyTextToClipboard(text).then((didCopy) => {
      if (!didCopy) return
      setCopied(true)
      if (copyTimeoutRef.current) window.clearTimeout(copyTimeoutRef.current)
      copyTimeoutRef.current = window.setTimeout(() => {
        setCopied(false)
        copyTimeoutRef.current = null
      }, 1200)
    }).catch(() => {})
  }, [text])

  return (
    <MarkdownBlockActionButton
      ariaLabel={ariaLabel}
      onClick={copy}
      showOnBlockHover={showOnBlockHover}
    >
      {copied ? <Check className="size-3.5" strokeWidth={1.8} /> : <Copy className="size-3.5" strokeWidth={1.8} />}
    </MarkdownBlockActionButton>
  )
}

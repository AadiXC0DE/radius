import * as React from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ')
}

interface ChatStatusBannerProps {
  show: boolean
  bannerKey: string
  children: React.ReactNode
  onDismiss: () => void
  transitionDuration?: number
  panelClassName?: string
}

export function ChatStatusBanner({
  show,
  bannerKey,
  children,
  onDismiss,
  transitionDuration = 0.16,
  panelClassName,
}: ChatStatusBannerProps) {
  return (
    <AnimatePresence>
      {show ? (
        <motion.div
          key={bannerKey}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 8 }}
          transition={{ duration: transitionDuration }}
          className="pointer-events-auto absolute bottom-[calc(100%+8px)] left-2 right-2 z-30"
        >
          <div
            className={cx(
              'relative overflow-hidden rounded-2xl border border-neutral-200/90 bg-white/95 shadow-[0_1px_2px_rgba(15,23,42,0.06)] backdrop-blur dark:border-neutral-700/90 dark:bg-neutral-900/95 dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]',
              panelClassName,
            )}
          >
            <button
              type="button"
              onClick={onDismiss}
              className="absolute right-3 top-3 z-20 rounded-md p-1 text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:text-neutral-500 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
              aria-label="Dismiss"
            >
              <X className="size-3.5" />
            </button>
            {children}
          </div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

type ChatStatusBannerActionProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary'
}

export function ChatStatusBannerAction({
  children,
  className,
  type = 'button',
  variant = 'primary',
  ...buttonProps
}: ChatStatusBannerActionProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
        variant === 'primary'
          ? 'border border-transparent bg-[var(--chat-input-send-bg)] text-[var(--chat-input-send-fg)] hover:bg-[var(--chat-input-send-bg-hover)]'
          : 'border border-neutral-200 bg-transparent text-neutral-700 hover:border-neutral-300 hover:text-neutral-900 dark:border-neutral-700 dark:text-neutral-200 dark:hover:border-neutral-600 dark:hover:text-neutral-100',
        className,
      )}
      {...buttonProps}
    >
      {children}
    </button>
  )
}

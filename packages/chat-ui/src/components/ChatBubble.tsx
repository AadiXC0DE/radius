import * as React from 'react'

import { cn } from '@inspector/ui'

export type ChatBubbleRole = 'user' | 'assistant' | 'system'

type ChatBubbleProps = React.ComponentProps<'div'> & {
  role: ChatBubbleRole
  label?: string
}

export function ChatBubble({
  role,
  label,
  className,
  children,
  ...props
}: ChatBubbleProps) {
  const roleClasses =
    role === 'user'
      ? 'ml-auto bg-[var(--chat-user-bubble-bg)] text-[var(--chat-user-bubble-text)]'
      : role === 'assistant'
        ? 'bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100'
        : 'bg-neutral-200 text-neutral-800 dark:bg-neutral-700 dark:text-neutral-100'

  return (
    <div
      className={cn(
        'max-w-[80%] rounded-2xl px-4 py-3 text-sm shadow-sm',
        roleClasses,
        className
      )}
      {...props}
    >
      {label ? (
        <div className="mb-1 text-[11px] uppercase tracking-[0.16em] text-current/70">
          {label}
        </div>
      ) : null}
      <div className="whitespace-pre-wrap">{children}</div>
    </div>
  )
}

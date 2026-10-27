/**
 * Shared visual language for compact, in-chat decisions and confirmations.
 * Keep primary actions on the active chat theme instead of hard-coded neutrals.
 */
export const actionCardSurfaceClassName =
  'overflow-hidden rounded-2xl border border-neutral-200 bg-white p-2 text-sm shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-neutral-800 dark:bg-neutral-950'

export const actionCardHeadingClassName =
  'text-sm font-medium leading-5 text-neutral-950 dark:text-neutral-50'

export const actionCardPrimaryButtonClassName =
  'inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--chat-input-send-bg)] px-2.5 text-xs font-medium text-[var(--chat-input-send-fg)] transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-[var(--chat-input-send-bg-hover)] disabled:cursor-not-allowed disabled:opacity-60'

export const actionCardSecondaryButtonClassName =
  'rounded-lg px-2 py-1.5 text-xs text-neutral-500 transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-neutral-100 hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-60 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'

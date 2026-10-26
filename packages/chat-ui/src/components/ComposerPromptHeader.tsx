import * as React from 'react'
import { X } from 'lucide-react'

export function ComposerPromptHeader({
  icon, label, dismissLabel, onDismiss, disabled,
}: {
  icon: React.ReactNode
  label: string
  dismissLabel: string
  onDismiss: () => void
  disabled: boolean
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-2 pb-2 pt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
      <span className="flex items-center gap-2">{icon}{label}</span>
      <button
        type="button"
        onClick={onDismiss}
        disabled={disabled}
        aria-label={dismissLabel}
        className="flex size-6 items-center justify-center rounded-full transition-colors duration-(--interaction-duration) motion-reduce:transition-none hover:bg-black/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 dark:hover:bg-white/5 disabled:opacity-50"
      >
        <X aria-hidden="true" className="size-4" />
      </button>
    </div>
  )
}

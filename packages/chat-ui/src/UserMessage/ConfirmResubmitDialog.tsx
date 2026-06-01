import * as React from 'react'
import { createPortal } from 'react-dom'

export type ResubmitAction = 'cancel' | 'continueWithoutRevert' | 'continueAndRevert'

interface ConfirmResubmitDialogProps {
  open: boolean
  onAction: (action: ResubmitAction) => void
  skipConfirmation: boolean
  onSkipChange: (value: boolean) => void
}

const SKIP_STORAGE_KEY = 'resubmitCheckpoint.skipConfirm'
const DEFAULT_ACTION_STORAGE_KEY = 'resubmitCheckpoint.defaultAction'

export const getResubmitSkipPreference = (): boolean => {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(SKIP_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export const setResubmitSkipPreference = (value: boolean): void => {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(SKIP_STORAGE_KEY, value ? 'true' : 'false')
  } catch {
    // ignore
  }
}

export const getResubmitDefaultAction = (): ResubmitAction => {
  if (typeof window === 'undefined') return 'continueAndRevert'
  try {
    const stored = window.localStorage.getItem(DEFAULT_ACTION_STORAGE_KEY)
    if (stored === 'continueWithoutRevert' || stored === 'continueAndRevert') {
      return stored
    }
    return 'continueAndRevert'
  } catch {
    return 'continueAndRevert'
  }
}

export const setResubmitDefaultAction = (action: ResubmitAction): void => {
  if (typeof window === 'undefined') return
  if (action === 'cancel') return
  try {
    window.localStorage.setItem(DEFAULT_ACTION_STORAGE_KEY, action)
  } catch {
    // ignore
  }
}

export const ConfirmResubmitDialog: React.FC<ConfirmResubmitDialogProps> = ({
  open,
  onAction,
  skipConfirmation,
  onSkipChange,
}) => {
  const continueAndRevertRef = React.useRef<HTMLButtonElement | null>(null)

  React.useEffect(() => {
    if (!open) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        onAction('cancel')
      }
      if (
        event.key === 'Enter' &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        event.preventDefault()
        onAction('continueAndRevert')
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onAction])

  React.useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      continueAndRevertRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  if (!open) {
    return null
  }
  if (typeof document === 'undefined') {
    return null
  }

  return createPortal(
    <div
      className="fixed inset-0 z-10000 flex items-center justify-center overflow-hidden"
      role="dialog"
      aria-modal="true"
    >
      <div
        className="absolute inset-0 bg-black/40 backdrop-blur-sm"
        onClick={() => onAction('cancel')}
      />
      <div className="relative z-10 w-[480px] max-w-[90vw] rounded-md border border-neutral-200 bg-white px-3 py-3 shadow-xl dark:border-neutral-700 dark:bg-neutral-900">
        <div className="mb-2.5">
          <h2 className="text-sm font-medium text-neutral-900 dark:text-neutral-50">
            Submit from a previous message?
          </h2>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Submitting from a previous message will revert file changes to before this message and clear the messages after this one.
          </p>
        </div>

        <label className="mb-3 flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 select-none">
          <input
            type="checkbox"
            className="size-3.5 rounded border-[#D4D4D8] bg-[#F5F5F5] text-neutral-900 focus:ring-neutral-900 accent-neutral-900 dark:border-neutral-600 dark:bg-neutral-800 dark:accent-neutral-100"
            checked={skipConfirmation}
            onChange={(event) => onSkipChange(event.target.checked)}
          />
          Don&apos;t ask again
        </label>

        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            className="shrink-0 whitespace-nowrap rounded px-2 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800 transition-colors"
            onClick={() => onAction('cancel')}
          >
            Cancel (esc)
          </button>
          <button
            type="button"
            className="shrink-0 whitespace-nowrap rounded px-2 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800 transition-colors"
            onClick={() => onAction('continueWithoutRevert')}
          >
            Continue without reverting
          </button>
          <button
            ref={continueAndRevertRef}
            type="button"
            className="shrink-0 whitespace-nowrap rounded bg-neutral-900 px-2 py-1 text-xs font-medium text-white hover:bg-neutral-800 focus:outline-none focus:ring-2 focus:ring-neutral-500 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-200 dark:focus:ring-neutral-400 transition-colors"
            onClick={() => onAction('continueAndRevert')}
          >
            Continue and revert
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

import * as React from 'react'

interface GeneratingIndicatorProps {
  isStreaming: boolean
  onStop?: () => void
  onReview?: () => void
  showReview?: boolean
}

export function GeneratingIndicator({
  isStreaming,
  onStop,
  onReview,
  showReview,
}: GeneratingIndicatorProps) {
  const [dots, setDots] = React.useState('')

  React.useEffect(() => {
    if (!isStreaming) {
      setDots('')
      return
    }

    const interval = setInterval(() => {
      setDots((prev) => (prev.length >= 3 ? '' : prev + '.'))
    }, 400)

    return () => clearInterval(interval)
  }, [isStreaming])

  React.useEffect(() => {
    if (!isStreaming || !onStop) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'c') {
        const selection = window.getSelection()
        if (!selection || selection.toString().length === 0) {
          event.preventDefault()
          onStop()
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isStreaming, onStop])

  if (!isStreaming) return null

  return (
    <div
      className="generating-indicator pointer-events-auto relative z-[1] mx-[13px] -mb-px flex items-center justify-between rounded-t-lg px-3 py-[3px]"
      style={{
        background: 'var(--chat-tab-active-bg)',
        borderTop: '0.5px solid var(--chat-tab-active-border)',
        borderLeft: '0.5px solid var(--chat-tab-active-border)',
        borderRight: '0.5px solid var(--chat-tab-active-border)',
      }}
    >
      <span className="min-w-[90px] text-[13px] font-normal text-neutral-600 dark:text-white/70">
        Generating{dots}
      </span>
      <div className="flex items-center gap-1.5">
        {showReview && onReview ? (
          <button
            onClick={onReview}
            className="min-w-[46px] cursor-pointer rounded-md border-none bg-transparent px-2.5 py-0.5 text-xs font-normal text-neutral-700 transition-colors hover:font-medium hover:text-neutral-900 dark:text-white/90 dark:hover:text-white"
          >
            Review
          </button>
        ) : null}
        {onStop ? (
          <button
            onClick={onStop}
            className="flex min-w-[52px] cursor-pointer items-center justify-center gap-1.5 rounded-md border-none bg-transparent py-0.5 pl-1.5 pr-0 text-xs font-normal text-neutral-500 transition-colors hover:font-medium hover:text-neutral-700 dark:text-white/70 dark:hover:text-white/90"
          >
            Stop
            <span className="text-[11px] opacity-50">^C</span>
          </button>
        ) : null}
      </div>
    </div>
  )
}

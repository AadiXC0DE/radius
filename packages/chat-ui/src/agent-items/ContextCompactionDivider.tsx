import * as React from 'react'

import { FileText } from 'lucide-react'

import { shimmerTextStyles } from '../styles/shimmerStyles'

export interface ContextCompactionDividerProps {
  state: 'active' | 'completed'
}

export function ContextCompactionDivider({ state }: ContextCompactionDividerProps) {
  const isActive = state === 'active'

  return (
    <div
      data-streaming-style-part="context-compaction-divider"
      data-state={state}
      className="flex w-full items-center gap-2 py-2 text-sm leading-5 text-neutral-400 dark:text-neutral-500"
    >
      <div data-streaming-style-part="context-compaction-line" className="h-px min-w-8 flex-1 bg-neutral-200/90 dark:bg-neutral-800/90" />
      <div
        data-streaming-style-part="context-compaction-label"
        className={`inline-flex shrink-0 items-center gap-1.5 ${isActive ? 'shimmer-text' : ''}`}
        style={isActive ? shimmerTextStyles : undefined}
      >
        {!isActive && (
          <FileText
            data-streaming-style-part="context-compaction-icon"
            className="size-3.5 shrink-0 text-current"
            strokeWidth={1.7}
          />
        )}
        <span>{isActive ? 'Automatically compacting context' : 'Context automatically compacted'}</span>
      </div>
      <div data-streaming-style-part="context-compaction-line" className="h-px min-w-8 flex-1 bg-neutral-200/90 dark:bg-neutral-800/90" />
    </div>
  )
}

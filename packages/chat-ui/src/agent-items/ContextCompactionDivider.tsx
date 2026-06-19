import * as React from 'react'

import { Layers } from 'lucide-react'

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
      className="flex w-full items-center gap-3 text-[13px] leading-none text-neutral-500 dark:text-neutral-400"
    >
      <div data-streaming-style-part="context-compaction-line" className="h-px min-w-0 flex-1 bg-neutral-200 dark:bg-neutral-800" />
      <div data-streaming-style-part="context-compaction-label" className="flex shrink-0 items-center gap-1.5">
        <Layers
          data-streaming-style-part="context-compaction-icon"
          className="size-4 shrink-0 text-current"
          strokeWidth={1.75}
          aria-hidden="true"
        />
        <span
          className={isActive ? 'shimmer-text' : undefined}
          style={isActive ? shimmerTextStyles : undefined}
        >
          {isActive ? 'Automatically compacting context.' : 'Context automatically compacted.'}
        </span>
      </div>
      <div data-streaming-style-part="context-compaction-line" className="h-px min-w-0 flex-1 bg-neutral-200 dark:bg-neutral-800" />
    </div>
  )
}

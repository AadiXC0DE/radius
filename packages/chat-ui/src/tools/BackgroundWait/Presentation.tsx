import * as React from 'react'
import { Claude } from '@lobehub/icons'
import { ChevronRight } from 'lucide-react'

export interface BackgroundWaitTaskEntry {
  id: string
  description: string
  activity?: string
}

export interface BackgroundWaitToolPresentationProps {
  label: string
  tasks: BackgroundWaitTaskEntry[]
  hasError?: boolean
}

/**
 * The trailing "Waiting on background task" row a held turn appends after its
 * final text. Unlike the subagent line it never shimmers — the row is a calm
 * plain-text status, not active work — and it expands on click to list the
 * background tasks (description + live activity) the turn is waiting on.
 */
export function BackgroundWaitToolPresentation({
  label,
  tasks,
  hasError,
}: BackgroundWaitToolPresentationProps) {
  const [expanded, setExpanded] = React.useState(false)
  const expandable = tasks.length > 0

  const summary = (
    <>
      <Claude size={14} className="size-3.5 shrink-0 text-current opacity-75" />
      <span className={`min-w-0 max-w-[min(56rem,calc(100vw-10rem))] truncate text-sm leading-5${hasError ? ' text-red-600 dark:text-red-400' : ''}`}>
        {label}
      </span>
      {expandable && (
        <ChevronRight
          className={`size-3.5 shrink-0 text-current opacity-0 transition group-hover/bgwait:opacity-100 ${expanded ? 'rotate-90 opacity-60' : ''}`}
          strokeWidth={1.8}
        />
      )}
    </>
  )

  return (
    <div className="flex w-fit max-w-full flex-col self-start text-neutral-400 dark:text-neutral-500">
      {expandable ? (
        <button
          type="button"
          aria-expanded={expanded}
          className="group/bgwait inline-flex cursor-pointer items-center gap-1 text-left leading-5"
          onClick={() => setExpanded((current) => !current)}
        >
          {summary}
        </button>
      ) : (
        <div className="inline-flex items-center gap-1 text-left leading-5">
          {summary}
        </div>
      )}
      {expanded && expandable && (
        <div className="mt-0.5 flex flex-col gap-0.5 pl-[1.125rem]">
          {tasks.map((task) => (
            <div
              key={task.id}
              className="min-w-0 max-w-[min(56rem,calc(100vw-10rem))] truncate text-sm leading-5"
            >
              {task.activity ?? task.description}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

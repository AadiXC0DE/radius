import * as React from 'react'
import { ChevronRight } from 'lucide-react'

import type { BackgroundTaskStripEntry } from '../helpers/backgroundTasks'

export { collectRunningBackgroundTasks, type BackgroundTaskStripEntry } from '../helpers/backgroundTasks'

/**
 * Session-scoped "N background commands running" strip — the transcript analog
 * of the CLI's dim "· N still running" status line. Background commands never
 * hold the turn open (see the session manager's kind-gated holds), so once the
 * turn ends this strip is the visible home for work the agent left running:
 * dev servers, watchers, long builds.
 *
 * Styling is the retired MemoryCitationsView recipe verbatim, different text:
 * a muted 12px summary chip, and expanded rows that are transparent at rest —
 * no border, no fill, no icons — with only a rounded hover wash and the
 * primary/disabled text hierarchy (task description / "running").
 *
 * State-driven disclosure, not native <details>: the transcript swallows
 * summary activation (verified live — both HTMLElement.click and dispatched
 * MouseEvents leave a details closed), which is why the surviving chat-ui
 * disclosures (WorkedActivityDisclosure, MemoryReadDisclosure) are buttons
 * with React state.
 */

const summaryClassName = [
  'inline-flex cursor-pointer cursor-interaction list-none items-center gap-1.5 rounded-md px-1 py-0.5',
  'marker:hidden hover:bg-[var(--browser-chrome-hover-bg)]',
  '[&::-webkit-details-marker]:hidden',
].join(' ')

// cursor-default: the rows are informational, not selectable text — the
// I-beam reads as an affordance the row doesn't have.
const rowClassName = [
  'block w-full cursor-default rounded-md px-2 py-1.5 text-left',
  'hover:bg-[var(--browser-chrome-hover-bg)]',
].join(' ')

/** The normalizer's row label repeats the state the suffix carries; show the bare description. */
function taskDescription(label: string): string {
  return label.replace(/^Running in background: /, '')
}

export function BackgroundTasksStrip({ tasks }: { tasks: readonly BackgroundTaskStripEntry[] }) {
  const [open, setOpen] = React.useState(false)
  if (tasks.length === 0) return null
  const noun = tasks.every((task) => !task.isSubagent) ? 'command' : 'task'
  const summary = `${tasks.length} background ${noun}${tasks.length === 1 ? '' : 's'} running`

  return (
    <div data-background-tasks-strip="" className="group text-xs text-(--theme-fg-muted)">
      <button
        type="button"
        aria-expanded={open}
        className={summaryClassName}
        onClick={() => setOpen((prev) => !prev)}
      >
        <ChevronRight className={`size-3 shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} />
        <span>{summary}</span>
      </button>
      {open ? (
        <ol className="mt-2 flex flex-col gap-1">
          {tasks.map((task) => (
            <li key={task.key} data-background-tasks-strip-row="">
              <div className={rowClassName}>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="min-w-0 truncate text-(--theme-fg-primary)">
                      {taskDescription(task.label)}
                    </span>
                    <span className="shrink-0 text-(--theme-fg-disabled)">
                      running
                    </span>
                  </span>
                  {task.detail ? (
                    <span className="line-clamp-2 text-(--theme-fg-muted)">
                      {task.detail}
                    </span>
                  ) : null}
                </span>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}

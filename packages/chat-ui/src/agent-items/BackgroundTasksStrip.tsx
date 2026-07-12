import * as React from 'react'
import { ChevronRight, CircleStop, SquareTerminal } from 'lucide-react'
import { Claude } from '@lobehub/icons'

import type { BackgroundTaskStopStatus, BackgroundTaskStripEntry } from '../helpers/backgroundTasks'

export {
  collectRunningBackgroundTasks,
  type BackgroundTaskStopStatus,
  type BackgroundTaskStripEntry,
} from '../helpers/backgroundTasks'

export type BackgroundTaskStopHandler = (
  task: { taskId: string; label: string },
) => Promise<BackgroundTaskStopStatus>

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
 * heading/subheading hierarchy (description + dim state / muted command).
 *
 * The icon slot carries the stop affordance: a terminal glyph (Claude mark
 * for subagents) at rest, swapping to a stop glyph on row hover — a visible,
 * discoverable click target where the earlier suffix-swap was invisible until
 * hovered. Clicking shows "stopping…" and, once the host confirms the
 * registry reached a terminal state, the row stays put with a dim terminal
 * suffix ("stopped" — or "finished"/"failed" when that is what actually
 * landed) and a muted heading, and leaves the running count. 'unreachable'
 * and 'timeout' settle to "couldn't stop" — a task whose session died since
 * launch can't be reached, and a sent-but-unconfirmed stop must not pretend
 * the task is gone.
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
  'group/task-row block w-full cursor-default rounded-md px-2 py-1.5 text-left',
  'hover:bg-[var(--browser-chrome-hover-bg)]',
].join(' ')

/** The normalizer's row label repeats the state the suffix carries; show the bare description. */
function taskDescription(label: string): string {
  return label.replace(/^Running in background: /, '')
}

type RowStopState = 'stopping' | 'stopped' | 'finished' | 'failed' | 'stop-failed'

function isSettledStopState(state: RowStopState | undefined): boolean {
  return state === 'stopped' || state === 'finished' || state === 'failed'
}

const STOP_STATE_SUFFIX: Record<RowStopState, string> = {
  stopping: 'stopping…',
  stopped: 'stopped',
  finished: 'finished',
  failed: 'failed',
  'stop-failed': 'couldn’t stop',
}

function StateSuffix({ state }: { state: RowStopState | undefined }) {
  return (
    <span className="shrink-0 text-(--theme-fg-disabled)">
      {state ? STOP_STATE_SUFFIX[state] : 'running'}
    </span>
  )
}

/**
 * The row's leading glyph: terminal (Claude mark for subagents) at rest; for
 * a stoppable row it is a button whose glyph swaps to a stop mark on row
 * hover.
 */
function TaskIcon({
  task,
  state,
  onStop,
}: {
  task: BackgroundTaskStripEntry
  state: RowStopState | undefined
  onStop?: (task: { taskId: string; label: string }) => void
}) {
  const restGlyph = task.isSubagent
    ? <Claude size={14} className="size-3.5 text-current opacity-75" />
    : <SquareTerminal className="size-3.5 text-current opacity-75" strokeWidth={1.5} />
  const taskId = task.taskId
  const stoppable = !state && taskId && onStop
  if (!stoppable) {
    return <span className="mt-px flex size-3.5 shrink-0 items-center justify-center">{restGlyph}</span>
  }
  return (
    <button
      type="button"
      aria-label={`Stop: ${taskDescription(task.label)}`}
      title="Stop this background command"
      className="mt-px flex size-3.5 shrink-0 cursor-pointer cursor-interaction items-center justify-center text-current hover:text-(--theme-fg-primary) focus-visible:outline-none"
      onClick={() => onStop({ taskId, label: task.label })}
    >
      <span className="group-hover/task-row:hidden">{restGlyph}</span>
      <CircleStop className="hidden size-3.5 group-hover/task-row:block" strokeWidth={1.5} />
    </button>
  )
}

export function BackgroundTasksStrip({
  tasks,
  onStopTask,
}: {
  tasks: readonly BackgroundTaskStripEntry[]
  onStopTask?: BackgroundTaskStopHandler
}) {
  const [open, setOpen] = React.useState(false)
  const [stopStates, setStopStates] = React.useState<Record<string, RowStopState>>({})

  const setStopState = React.useCallback((taskId: string, state: RowStopState) => {
    setStopStates((prev) => ({ ...prev, [taskId]: state }))
  }, [])

  const handleStop = React.useCallback((task: { taskId: string; label: string }) => {
    if (!onStopTask) return
    setStopState(task.taskId, 'stopping')
    void onStopTask(task).then(
      (status) => {
        // Terminal registry truth settles the row in place with what actually
        // happened (including "it finished on its own while the stop was in
        // flight"); unconfirmed outcomes must not read as settled.
        setStopState(
          task.taskId,
          status === 'stopped' ? 'stopped'
            : status === 'completed' ? 'finished'
              : status === 'failed' ? 'failed'
                : 'stop-failed',
        )
      },
      () => setStopState(task.taskId, 'stop-failed'),
    )
  }, [onStopTask, setStopState])

  // Settled rows stay visible as a record but leave the running count. This
  // state is component-local: the transcript's own row only journals its
  // completion when a turn is attached, so until the next hydration this
  // component owns the truth it just learned.
  const stateFor = (task: BackgroundTaskStripEntry): RowStopState | undefined =>
    task.taskId ? stopStates[task.taskId] : undefined
  const runningCount = tasks.filter((task) => !isSettledStopState(stateFor(task))).length
  if (tasks.length === 0) return null
  const noun = tasks.every((task) => !task.isSubagent) ? 'command' : 'task'
  const summary = runningCount > 0
    ? `${runningCount} background ${noun}${runningCount === 1 ? '' : 's'} running`
    : `${tasks.length} background ${noun}${tasks.length === 1 ? '' : 's'} stopped`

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
                <span className="flex min-w-0 items-start gap-1.5">
                  <TaskIcon
                    task={task}
                    state={stateFor(task)}
                    onStop={onStopTask ? handleStop : undefined}
                  />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex min-w-0 items-baseline gap-1.5">
                      <span className={`min-w-0 truncate ${isSettledStopState(stateFor(task)) ? 'text-(--theme-fg-muted)' : 'text-(--theme-fg-primary)'}`}>
                        {taskDescription(task.label)}
                      </span>
                      <StateSuffix state={stateFor(task)} />
                    </span>
                    {task.detail ? (
                      <span className="line-clamp-2 text-(--theme-fg-muted)">
                        {task.detail}
                      </span>
                    ) : null}
                  </span>
                </span>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  )
}

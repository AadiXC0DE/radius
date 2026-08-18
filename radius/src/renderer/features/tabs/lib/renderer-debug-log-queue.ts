type RendererDebugIdleDeadline = {
  didTimeout: boolean
  timeRemaining: () => number
}

type RendererDebugWindow = Window & {
  requestIdleCallback?: (
    callback: (deadline: RendererDebugIdleDeadline) => void,
    options?: { timeout: number },
  ) => number
}

const MAX_TASKS_PER_FLUSH = 4
const pendingTasks: Array<() => void> = []
let flushScheduled = false

function runDebugTask(task: () => void): void {
  try {
    task()
  } catch {
    // Diagnostics must never affect the interaction they are observing.
  }
}

function flushDebugTasks(deadline?: RendererDebugIdleDeadline): void {
  flushScheduled = false
  let completed = 0
  while (pendingTasks.length > 0 && completed < MAX_TASKS_PER_FLUSH) {
    if (
      completed > 0 &&
      deadline &&
      !deadline.didTimeout &&
      deadline.timeRemaining() < 2
    ) {
      break
    }
    const task = pendingTasks.shift()
    if (task) runDebugTask(task)
    completed += 1
  }
  if (pendingTasks.length > 0) scheduleDebugFlush()
}

function scheduleDebugFlush(): void {
  if (flushScheduled || typeof window === 'undefined') return
  flushScheduled = true
  const debugWindow = window as RendererDebugWindow
  if (typeof debugWindow.requestIdleCallback === 'function') {
    debugWindow.requestIdleCallback(flushDebugTasks, { timeout: 500 })
    return
  }
  window.setTimeout(() => flushDebugTasks(), 0)
}

export function enqueueRendererDebugLog(task: () => void): void {
  if (typeof window === 'undefined') {
    runDebugTask(task)
    return
  }
  pendingTasks.push(task)
  scheduleDebugFlush()
}

export function serializeRendererDebugPayload(value: unknown): {
  json: string
  value: unknown
} | null {
  const seen = new WeakSet<object>()
  try {
    const json = JSON.stringify(value, (_key, candidate: unknown) => {
      if (typeof candidate === 'bigint') return candidate.toString()
      if (candidate instanceof Error) {
        return {
          message: candidate.message,
          name: candidate.name,
          stack: candidate.stack,
        }
      }
      if (typeof candidate === 'object' && candidate !== null) {
        if (seen.has(candidate)) return '[Circular]'
        seen.add(candidate)
      }
      return candidate
    })
    if (json === undefined) return null
    return { json, value: JSON.parse(json) }
  } catch {
    return null
  }
}

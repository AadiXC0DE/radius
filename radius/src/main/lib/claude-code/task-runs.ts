import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

/** SDK run ids sort in launch order; a resumed task keeps its task id. */
export class ClaudeTaskRuns {
  private readonly runs = new Map<string, string>()

  accept(message: SDKMessage): { accepted: boolean; restarted: string[] } {
    if (message.type !== 'system') return { accepted: true, restarted: [] }
    const tasks = message.subtype === 'background_tasks_changed' ? message.tasks
      : 'task_id' in message ? [message] : []
    // A stale level snapshot must not remove a newer running task either.
    if (tasks.some(task => {
      const prior = this.runs.get(task.task_id)
      return task.run_id && prior && task.run_id < prior
    })) return { accepted: false, restarted: [] }
    const restarted: string[] = []
    for (const task of tasks) {
      if (!task.run_id) continue
      const prior = this.runs.get(task.task_id)
      if (prior && task.run_id > prior) restarted.push(task.task_id)
      this.runs.set(task.task_id, task.run_id)
    }
    return { accepted: true, restarted }
  }
}

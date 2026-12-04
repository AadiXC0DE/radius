import type { SessionUpdate } from '@agentclientprotocol/sdk'

export class AntigravityBackgroundWork {
  private readonly running = new Set<string>()
  private tail?: { activity(): void; finish(): void }

  update(update: SessionUpdate): void {
    if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
      if (update.status === 'completed' || update.status === 'failed') {
        this.running.delete(update.toolCallId)
      } else if (update.kind === 'execute' || update.title === 'Run schedule' || update.title === 'Running schedule') {
        const raw = update.rawInput
        if (raw && typeof raw === 'object' && 'IsDaemon' in raw && raw.IsDaemon === true) {
          this.running.delete(update.toolCallId)
        } else {
          this.running.add(update.toolCallId)
        }
      }
    }
    this.tail?.activity()
    if (update.sessionUpdate === 'usage_update' && !this.running.size) this.tail?.finish()
  }

  wait(): Promise<void> | undefined {
    if (!this.running.size) return undefined
    return new Promise(resolve => {
      let quiet: NodeJS.Timeout | undefined
      const finish = () => {
        clearTimeout(deferred)
        clearTimeout(quiet)
        this.tail = undefined
        resolve()
      }
      const deferred = setTimeout(finish, 30 * 60_000).unref()
      this.tail = {
        activity: () => {
          clearTimeout(quiet)
          // After the command settles the CLI may still emit its follow-up.
          if (!this.running.size) quiet = setTimeout(finish, 2000).unref()
        },
        finish,
      }
    })
  }

  interrupt(): void {
    this.tail?.finish()
  }
}

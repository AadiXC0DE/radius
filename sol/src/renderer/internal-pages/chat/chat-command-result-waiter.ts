import type { ChatPageCommandResult } from '@shared/internal-pages/contracts/chat'

const DEFAULT_COMMAND_RESULT_TIMEOUT_MS = 30_000

type PendingCommandResult = {
  resolve: (result: ChatPageCommandResult) => void
  timeoutId: ReturnType<typeof setTimeout>
}

export class ChatCommandResultWaiter {
  private readonly pending = new Map<string, PendingCommandResult>()

  constructor(private readonly timeoutMs = DEFAULT_COMMAND_RESULT_TIMEOUT_MS) {}

  wait(clientMessageId: string): Promise<ChatPageCommandResult> {
    if (this.pending.has(clientMessageId)) {
      throw new Error(`Already waiting for chat command ${clientMessageId}`)
    }

    return new Promise((resolve) => {
      const timeoutId = setTimeout(() => {
        this.pending.delete(clientMessageId)
        resolve({
          clientMessageId,
          ok: false,
          error: 'Timed out waiting for the host to accept the edited message.',
        })
      }, this.timeoutMs)
      this.pending.set(clientMessageId, { resolve, timeoutId })
    })
  }

  settle(result: ChatPageCommandResult): boolean {
    const pending = this.pending.get(result.clientMessageId)
    if (!pending) return false
    clearTimeout(pending.timeoutId)
    this.pending.delete(result.clientMessageId)
    pending.resolve(result)
    return true
  }

  dispose(): void {
    for (const [clientMessageId, pending] of this.pending) {
      clearTimeout(pending.timeoutId)
      pending.resolve({
        clientMessageId,
        ok: false,
        error: 'Chat surface closed before the edited message was accepted.',
      })
    }
    this.pending.clear()
  }
}

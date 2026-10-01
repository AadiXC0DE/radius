import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'

import type { ClaudeCodeSdkClientLike } from '../../src/main/lib/claude-code/session-manager.ts'
import type {
  ClaudeCodeUserInputImage,
  ClaudeCodeUserMessagePriority,
} from '../../src/main/lib/claude-code/sdk-client.ts'

/**
 * Shared in-memory stand-in for the Claude Code SDK client: tests push
 * SDKMessages and the session manager consumes them through `start()`.
 * (Not picked up by the `*.test.ts` runner glob.)
 */
export class FakeSdkClient implements ClaudeCodeSdkClientLike {
  sent: Array<{
    text: string
    images: readonly ClaudeCodeUserInputImage[]
    priority?: ClaudeCodeUserMessagePriority
    uuid?: string
  }> = []
  interrupts = 0
  closed = false
  modelChanges: string[] = []
  permissionModeChanges: string[] = []
  flagSettings: Array<Record<string, unknown>> = []
  stoppedTasks: string[] = []
  setModelError: Error | null = null

  private queue: SDKMessage[] = []
  private waiter: ((value: IteratorResult<SDKMessage>) => void) | null = null

  push(message: Record<string, unknown>): void {
    const sdkMessage = message as unknown as SDKMessage
    if (this.waiter) {
      const resolve = this.waiter
      this.waiter = null
      resolve({ value: sdkMessage, done: false })
      return
    }
    this.queue.push(sdkMessage)
  }

  start(): AsyncIterable<SDKMessage> {
    const self = this
    return {
      [Symbol.asyncIterator]() {
        return {
          next(): Promise<IteratorResult<SDKMessage>> {
            if (self.queue.length > 0) {
              return Promise.resolve({ value: self.queue.shift() as SDKMessage, done: false })
            }
            if (self.closed) return Promise.resolve({ value: undefined, done: true })
            return new Promise((resolve) => {
              self.waiter = resolve
            })
          },
        }
      },
    }
  }

  sendUserMessage(
    text: string,
    images: readonly ClaudeCodeUserInputImage[] = [],
    priority?: ClaudeCodeUserMessagePriority,
    uuid?: string,
  ): boolean {
    if (this.closed) return false
    this.sent.push({ text, images, ...(priority ? { priority } : {}), ...(uuid ? { uuid } : {}) })
    return true
  }

  async interrupt(): Promise<void> {
    this.interrupts += 1
  }

  async stopTask(taskId: string): Promise<void> {
    this.stoppedTasks.push(taskId)
  }

  async setModel(model: string): Promise<void> {
    if (this.setModelError) throw this.setModelError
    this.modelChanges.push(model)
  }

  async setPermissionMode(mode: string): Promise<void> {
    this.permissionModeChanges.push(mode)
  }

  async applyFlagSettings(settings: Record<string, unknown>): Promise<void> {
    this.flagSettings.push(settings)
  }

  close(): void {
    this.closed = true
    if (this.waiter) {
      const resolve = this.waiter
      this.waiter = null
      resolve({ value: undefined as never, done: true })
    }
  }
}

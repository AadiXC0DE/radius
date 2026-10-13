const DEFAULT_FLUSH_DELAY_MS = 8
export const DEFAULT_MAX_BATCH_CHARS = 64 * 1024

type CancelScheduledFlush = () => void
type ScheduleFlush = (callback: () => void, delayMs: number) => CancelScheduledFlush

interface TerminalOutputBatcherOptions {
  flushDelayMs?: number
  maxBatchChars?: number
  scheduleFlush?: ScheduleFlush
}

function scheduleTimeoutFlush(callback: () => void, delayMs: number): CancelScheduledFlush {
  const timeout = setTimeout(callback, delayMs)
  timeout.unref?.()
  return () => clearTimeout(timeout)
}

/**
 * Coalesces the small chunks emitted by node-pty into bounded IPC payloads.
 * Explicit flushes are used before replay snapshots and terminal state changes
 * that end a session, preserving output order without fanning out every PTY
 * callback as a separate renderer task.
 */
export class TerminalOutputBatcher {
  private readonly flushDelayMs: number
  private readonly maxBatchChars: number
  private readonly publish: (data: string) => void
  private readonly scheduleFlush: ScheduleFlush
  private chunks: string[] = []
  private charCount = 0
  private cancelScheduledFlush: CancelScheduledFlush | null = null
  private interactiveUntil = 0

  /** Let the next echo through immediately; this is a priority window, not a delay. */
  expectInteractiveOutput(): void {
    this.interactiveUntil = performance.now() + 150
    this.flush()
  }

  constructor(
    publish: (data: string) => void,
    options: TerminalOutputBatcherOptions = {},
  ) {
    this.publish = publish
    this.flushDelayMs = Math.max(0, options.flushDelayMs ?? DEFAULT_FLUSH_DELAY_MS)
    this.maxBatchChars = Math.max(1, options.maxBatchChars ?? DEFAULT_MAX_BATCH_CHARS)
    this.scheduleFlush = options.scheduleFlush ?? scheduleTimeoutFlush
  }

  enqueue(data: string): void {
    if (!data) return

    let offset = 0
    while (offset < data.length) {
      const availableChars = this.maxBatchChars - this.charCount
      const nextOffset = Math.min(data.length, offset + availableChars)
      const chunk = data.slice(offset, nextOffset)
      this.chunks.push(chunk)
      this.charCount += chunk.length
      offset = nextOffset

      if (this.charCount === this.maxBatchChars) this.flush()
    }

    if (this.charCount === 0) return
    if (performance.now() < this.interactiveUntil) {
      this.interactiveUntil = 0
      this.flush()
      return
    }
    if (this.cancelScheduledFlush) return
    this.cancelScheduledFlush = this.scheduleFlush(() => {
      this.cancelScheduledFlush = null
      this.flushQueuedOutput()
    }, this.flushDelayMs)
  }

  flush(): void {
    this.cancelScheduledFlush?.()
    this.cancelScheduledFlush = null
    this.flushQueuedOutput()
  }

  private flushQueuedOutput(): void {
    if (this.charCount === 0) return

    const data = this.chunks.length === 1 ? this.chunks[0] : this.chunks.join('')
    this.chunks = []
    this.charCount = 0
    this.publish(data)
  }
}

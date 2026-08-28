export interface TerminalReplaySnapshot {
  cursor: number
  data: string
}

/** Keeps a bounded terminal tail while preserving an absolute data cursor. */
export class TerminalReplayBuffer {
  private cursor = 0
  private data = ''

  constructor(private readonly maxChars: number) {}

  append(data: string): void {
    if (!data) return
    this.data += data
    this.cursor += data.length
    if (this.data.length > this.maxChars) {
      this.data = this.data.slice(this.data.length - this.maxChars)
    }
  }

  snapshot(): TerminalReplaySnapshot {
    return { cursor: this.cursor, data: this.data }
  }

  dataSince(cursor: number): string {
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor >= this.cursor) return ''
    const retainedStartCursor = this.cursor - this.data.length
    return this.data.slice(Math.max(0, cursor - retainedStartCursor))
  }
}

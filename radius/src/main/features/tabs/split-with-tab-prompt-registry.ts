export type SplitWithTabPromptRecord = {
  hide: () => boolean
  promptId: string
  senderId: number
}

export class SplitWithTabPromptRegistry {
  private readonly records = new Map<string, SplitWithTabPromptRecord>()
  private readonly currentKeyBySenderId = new Map<number, string>()

  replace(record: SplitWithTabPromptRecord): SplitWithTabPromptRecord {
    const priorKey = this.currentKeyBySenderId.get(record.senderId)
    if (priorKey) {
      const prior = this.records.get(priorKey)
      this.records.delete(priorKey)
      prior?.hide()
    }
    const key = this.key(record.senderId, record.promptId)
    this.records.set(key, record)
    this.currentKeyBySenderId.set(record.senderId, key)
    return record
  }

  dismiss(senderId: number, promptId: string): boolean {
    return this.records.get(this.key(senderId, promptId))?.hide() ?? false
  }

  release(record: SplitWithTabPromptRecord): void {
    const key = this.key(record.senderId, record.promptId)
    if (this.records.get(key) === record) this.records.delete(key)
    if (this.currentKeyBySenderId.get(record.senderId) === key) {
      this.currentKeyBySenderId.delete(record.senderId)
    }
  }

  private key(senderId: number, promptId: string): string {
    return `${senderId}:${promptId}`
  }
}

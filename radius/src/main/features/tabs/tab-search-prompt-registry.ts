export type TabSearchPromptRecord = {
  hide: () => boolean
  promptId: string
  senderId: number
}

/** Owns one live tab-search presenter per renderer sender. */
export class TabSearchPromptRegistry {
  private readonly records = new Map<string, TabSearchPromptRecord>()
  private readonly currentKeyBySenderId = new Map<number, string>()

  replace(record: TabSearchPromptRecord): TabSearchPromptRecord {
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

  release(record: TabSearchPromptRecord): void {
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

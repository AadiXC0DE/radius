import type { ChatMessageLike } from '@inspector/contracts'

/**
 * CheckpointRefStore - Manages checkpoint refs keyed by user message ID.
 *
 * This is a dumb keyed map with serialization. It has no awareness of message
 * ordering — callers provide ordered message IDs when they need "latest" or
 * "oldest" lookups.
 *
 * Used by StreamingSession to decouple checkpoint storage from message metadata,
 * eliminating the fire-and-forget mutation race in sendMessageWithPreflight.
 */
export class CheckpointRefStore {
  private refs = new Map<string, string>()
  private _version = 0

  /** Monotonically increasing counter; bumped on every mutation so React hooks can invalidate memos. */
  get version(): number {
    return this._version
  }

  set(messageId: string, ref: string): void {
    this.refs.set(messageId, ref)
    this._version++
  }

  getForMessage(messageId: string): string | undefined {
    return this.refs.get(messageId)
  }

  has(messageId: string): boolean {
    return this.refs.has(messageId)
  }

  /**
   * Return the ref for the last message in the provided ordered list that has one.
   * Caller provides message IDs in message-array order; the store does not know
   * about ordering itself.
   */
  getLatest(messageIds: string[]): string | undefined {
    for (let i = messageIds.length - 1; i >= 0; i--) {
      const ref = this.refs.get(messageIds[i])
      if (ref) return ref
    }
    return undefined
  }

  /**
   * Return the ref for the first message in the provided ordered list that has one.
   */
  getOldest(messageIds: string[]): string | undefined {
    for (const id of messageIds) {
      const ref = this.refs.get(id)
      if (ref) return ref
    }
    return undefined
  }

  serialize(): Record<string, string> {
    return Object.fromEntries(this.refs)
  }

  hydrate(data: Record<string, string>): void {
    this.refs.clear()
    for (const [id, ref] of Object.entries(data)) {
      this.refs.set(id, ref)
    }
    this._version++
  }

  /**
   * One-time migration for sessions persisted before the refactor.
   * Scans messages for metadata.checkpointRef and populates the map
   * for any entries not already present.
   * Safe to remove after all persisted sessions have been migrated.
   */
  migrateFromLegacyMessages<TMessage extends ChatMessageLike>(messages: TMessage[]): void {
    for (const msg of messages) {
      if (msg.role !== 'user') continue
      const ref = (msg.metadata as { checkpointRef?: unknown } | undefined)?.checkpointRef
      if (typeof ref === 'string' && ref.trim() && !this.refs.has(msg.id)) {
        this.refs.set(msg.id, ref.trim())
      }
    }
  }
}

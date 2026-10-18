/**
 * Minimum shape required by ChatScrollableTranscript for a user message entry.
 *
 * Hosts can extend this type with additional fields they want to forward to
 * their own UserMessage renderer; the transcript itself only needs `key`,
 * `turnIndex`, `messageIndex`, and `text`.
 */
export interface ChatTranscriptUserEntry {
  key: string
  turnIndex: number
  /**
   * Authoritative host turn id this entry belongs to, when known. Steer entries
   * carry the id of the turn they were injected into; the transcript groups by
   * this instead of re-deriving turn membership from a message counter.
   */
  turnId?: string
  messageIndex: number
  text: string
  contentAsHTML?: boolean
  delivery?: 'steer'
  /** Structured answers also identify question steers in older, untagged journals. */
  questionReplies?: readonly unknown[]
  /**
   * Optional presentation metadata used by the deterministic virtual-row
   * layout contract. Concrete hosts already carry these arrays; keeping the
   * shared shape structural avoids coupling the transcript to attachment
   * payload implementations.
   */
  attachments?: readonly unknown[]
  imageAttachments?: readonly unknown[]
  quoteAttachments?: readonly unknown[]
  pageReferences?: readonly unknown[]
}

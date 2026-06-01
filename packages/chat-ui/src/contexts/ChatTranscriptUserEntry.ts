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
  messageIndex: number
  text: string
  contentAsHTML?: boolean
  delivery?: 'steer'
}

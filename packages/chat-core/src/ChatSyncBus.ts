/**
 * ChatSyncBus - Cross-instance message synchronization
 *
 * Enables real-time sync of chat state across multiple hook instances
 * that share the same chatId (e.g., comment popup + chat tab).
 *
 * Generic over the message type so non-Inspector hosts can use it with
 * their own message shape.
 */

import { SyncBus } from './sync-bus'
import type {
  StreamingSessionLifecycle,
  StreamingSessionStatus,
  StreamingSessionTtftMetrics,
} from './StreamingSessionService'

export interface ChatSyncPayload<TMessage = unknown> {
  /** Unique ID of the instance that emitted this update */
  originId: string
  /** Updated messages array */
  messages?: TMessage[]
  /** Current streaming state */
  isStreaming?: boolean
  /** Current lifecycle status */
  status?: StreamingSessionStatus
  /** Rich lifecycle metadata */
  lifecycle?: StreamingSessionLifecycle
  /** Error if any */
  error?: Error | null
  /** Time-to-first-token metrics for the active send (E2E / diagnostics) */
  ttftMetrics?: StreamingSessionTtftMetrics | null
}

export type ChatSyncListener<TMessage = unknown> = (payload: ChatSyncPayload<TMessage>) => void

class ChatSyncBusImpl<TMessage = unknown> extends SyncBus<ChatSyncPayload<TMessage>> {}

// Export singleton instance (untyped messages — typed wrappers can be created
// in app code if needed).
export const ChatSyncBus = new ChatSyncBusImpl()

// Also export class for testing / typed wrappers
export { ChatSyncBusImpl }

/**
 * ChatSyncBus - Cross-instance message synchronization
 *
 * Enables real-time sync of chat state across multiple hook instances
 * that share the same chatId (e.g., comment popup + chat tab).
 *
 * Generic over the message type so non-Inspector hosts can use it with
 * their own message shape.
 */
import { SyncBus } from './sync-bus';
class ChatSyncBusImpl extends SyncBus {
}
// Export singleton instance (untyped messages — typed wrappers can be created
// in app code if needed).
export const ChatSyncBus = new ChatSyncBusImpl();
// Also export class for testing / typed wrappers
export { ChatSyncBusImpl };

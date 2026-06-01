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
    refs = new Map();
    _version = 0;
    /** Monotonically increasing counter; bumped on every mutation so React hooks can invalidate memos. */
    get version() {
        return this._version;
    }
    set(messageId, ref) {
        this.refs.set(messageId, ref);
        this._version++;
    }
    getForMessage(messageId) {
        return this.refs.get(messageId);
    }
    has(messageId) {
        return this.refs.has(messageId);
    }
    /**
     * Return the ref for the last message in the provided ordered list that has one.
     * Caller provides message IDs in message-array order; the store does not know
     * about ordering itself.
     */
    getLatest(messageIds) {
        for (let i = messageIds.length - 1; i >= 0; i--) {
            const ref = this.refs.get(messageIds[i]);
            if (ref)
                return ref;
        }
        return undefined;
    }
    /**
     * Return the ref for the first message in the provided ordered list that has one.
     */
    getOldest(messageIds) {
        for (const id of messageIds) {
            const ref = this.refs.get(id);
            if (ref)
                return ref;
        }
        return undefined;
    }
    serialize() {
        return Object.fromEntries(this.refs);
    }
    hydrate(data) {
        this.refs.clear();
        for (const [id, ref] of Object.entries(data)) {
            this.refs.set(id, ref);
        }
        this._version++;
    }
    /**
     * One-time migration for sessions persisted before the refactor.
     * Scans messages for metadata.checkpointRef and populates the map
     * for any entries not already present.
     * Safe to remove after all persisted sessions have been migrated.
     */
    migrateFromLegacyMessages(messages) {
        for (const msg of messages) {
            if (msg.role !== 'user')
                continue;
            const ref = msg.metadata?.checkpointRef;
            if (typeof ref === 'string' && ref.trim() && !this.refs.has(msg.id)) {
                this.refs.set(msg.id, ref.trim());
            }
        }
    }
}

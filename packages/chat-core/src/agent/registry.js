/**
 * Agent Adapter Registry
 *
 * Manages agent adapters for plug-and-play support.
 * Provides auto-detection of adapter type from events.
 */
// ============================================================================
// Registry Implementation
// ============================================================================
/**
 * Adapters are NOT auto-registered. Concrete adapters (cursor, claude-code,
 * codex, opencode) live in `@inspector/chat-agents`; consumers register
 * whatever subset they need at startup. Browser-shell can ship none.
 */
class AgentAdapterRegistryImpl {
    adapters = new Map();
    defaultAdapterId = 'cursor';
    constructor(options) {
        if (options?.defaultAdapterId) {
            this.defaultAdapterId = options.defaultAdapterId;
        }
    }
    /**
     * Register an adapter
     */
    register(adapter) {
        this.adapters.set(adapter.meta.id, adapter);
    }
    /**
     * Unregister an adapter
     */
    unregister(id) {
        return this.adapters.delete(id);
    }
    /**
     * Get an adapter by ID
     */
    get(id) {
        return this.adapters.get(id);
    }
    /**
     * Get the default adapter
     */
    getDefault() {
        const adapter = this.adapters.get(this.defaultAdapterId);
        if (!adapter) {
            throw new Error(`Default adapter '${this.defaultAdapterId}' not found`);
        }
        return adapter;
    }
    /**
     * Set the default adapter
     */
    setDefault(id) {
        if (!this.adapters.has(id)) {
            throw new Error(`Adapter '${id}' not registered`);
        }
        this.defaultAdapterId = id;
    }
    /**
     * Get all registered adapters
     */
    getAll() {
        return Array.from(this.adapters.values());
    }
    /**
     * Get all registered adapter IDs
     */
    getIds() {
        return Array.from(this.adapters.keys());
    }
    /**
     * Auto-detect the appropriate adapter for a raw event
     *
     * Detection priority:
     * 1. Explicit __adapter field (100% reliable)
     * 2. First adapter that returns true from canHandle()
     *
     * This ensures deterministic, repeatable detection regardless
     * of adapter registration order.
     */
    detectAdapter(rawEvent) {
        if (!rawEvent || typeof rawEvent !== 'object') {
            return null;
        }
        const evt = rawEvent;
        // PRIORITY 1: Explicit adapter identifier
        // If the event has __adapter field, use that adapter directly
        if (typeof evt.__adapter === 'string') {
            const explicitAdapter = this.adapters.get(evt.__adapter);
            if (explicitAdapter) {
                return explicitAdapter;
            }
            // If specified adapter not found, fall through to heuristic detection
        }
        // PRIORITY 2: Heuristic detection via canHandle()
        for (const adapter of this.adapters.values()) {
            if (adapter.canHandle(rawEvent)) {
                return adapter;
            }
        }
        return null;
    }
    /**
     * Auto-detect adapter from a list of events
     * Returns the first adapter that can handle any event
     */
    detectAdapterFromEvents(rawEvents) {
        for (const event of rawEvents) {
            const adapter = this.detectAdapter(event);
            if (adapter)
                return adapter;
        }
        return null;
    }
    /**
     * Check if an adapter is registered
     */
    has(id) {
        return this.adapters.has(id);
    }
    /**
     * Clear all registered adapters (useful for testing)
     */
    clear() {
        this.adapters.clear();
    }
}
// Export singleton instance
export const AgentAdapterRegistry = new AgentAdapterRegistryImpl();
// Export class for testing
export { AgentAdapterRegistryImpl };

/**
 * DiffRenderer - Efficient diff-based rendering utilities
 *
 * Implements VSCode-style content diffing to minimize re-renders during streaming.
 * Only items that have actually changed are re-rendered.
 */
// ============================================================================
// Content Comparison Functions
// ============================================================================
/**
 * Check if two items have the same content (no re-render needed)
 */
export function hasSameContent(prev, next) {
    // Different kinds always need re-render
    if (prev.kind !== next.kind)
        return false;
    // Keys must match
    if (prev.key !== next.key)
        return false;
    switch (prev.kind) {
        case 'thinking':
            return hasSameThinkingContent(prev, next);
        case 'assistant':
            return hasSameAssistantContent(prev, next);
        case 'tool':
            return hasSameToolContent(prev, next);
        case 'explore':
            return hasSameExploreContent(prev, next);
        case 'system':
            return hasSameSystemContent(prev, next);
        case 'error':
            return hasSameErrorContent(prev, next);
        case 'log':
            return hasSameLogContent(prev, next);
        default:
            return false;
    }
}
function hasSameThinkingContent(prev, next) {
    return (prev.text === next.text &&
        prev.isComplete === next.isComplete &&
        prev.runId === next.runId);
}
function hasSameAssistantContent(prev, next) {
    return (prev.text === next.text &&
        prev.isFinal === next.isFinal &&
        prev.segmentId === next.segmentId &&
        prev.runId === next.runId);
}
function hasSameToolContent(prev, next) {
    // For tools, we compare status and payload hash
    if (prev.status !== next.status)
        return false;
    if (prev.callId !== next.callId)
        return false;
    if (prev.label !== next.label)
        return false;
    // Deep compare payload only if both exist
    if (prev.payload === next.payload)
        return true;
    if (!prev.payload || !next.payload)
        return false;
    // For streaming output, compare the length (fast check)
    const prevPayload = prev.payload;
    const nextPayload = next.payload;
    if (prevPayload.streamingOutput !== nextPayload.streamingOutput)
        return false;
    // Simple JSON comparison for result (acceptable for small payloads)
    return JSON.stringify(prev.payload) === JSON.stringify(next.payload);
}
function hasSameExploreContent(prev, next) {
    if (prev.items.length !== next.items.length)
        return false;
    if (prev.optimisticActive !== next.optimisticActive)
        return false;
    // Check each item in the explore group
    for (let i = 0; i < prev.items.length; i++) {
        if (!hasSameToolContent(prev.items[i], next.items[i]))
            return false;
    }
    return true;
}
function hasSameSystemContent(prev, next) {
    return prev.message === next.message &&
        prev.level === next.level &&
        prev.display === next.display &&
        prev.presentation === next.presentation &&
        JSON.stringify(prev.details ?? null) === JSON.stringify(next.details ?? null);
}
function hasSameErrorContent(prev, next) {
    return prev.message === next.message &&
        prev.runId === next.runId &&
        prev.source === next.source &&
        JSON.stringify(prev.details ?? null) === JSON.stringify(next.details ?? null);
}
function hasSameLogContent(prev, next) {
    return prev.text === next.text && prev.source === next.source && prev.runId === next.runId;
}
/**
 * Compute the diff between previously rendered items and new items.
 * Returns an array indicating which items need re-rendering.
 *
 * - `item: null` means no change, skip re-render
 * - `item: AgentEventItem` means this item needs (re-)rendering
 */
export function diffItems(renderedItems, incomingItems) {
    const results = [];
    // Build a map of rendered items by key for O(1) lookup
    const renderedByKey = new Map();
    for (const item of renderedItems) {
        renderedByKey.set(item.key, item);
    }
    for (let i = 0; i < incomingItems.length; i++) {
        const incoming = incomingItems[i];
        const existing = renderedByKey.get(incoming.key);
        if (!existing) {
            // New item - needs render
            results.push({
                index: i,
                item: incoming,
                key: incoming.key,
                isNew: true,
            });
        }
        else if (hasSameContent(existing, incoming)) {
            // No change - skip render
            results.push({
                index: i,
                item: null,
                key: incoming.key,
                isNew: false,
            });
        }
        else {
            // Changed - needs re-render
            results.push({
                index: i,
                item: incoming,
                key: incoming.key,
                isNew: false,
            });
        }
    }
    return results;
}
/**
 * Check if any items actually changed between renders.
 * Useful for early-exit optimization.
 */
export function hasChanges(diff) {
    return diff.some((d) => d.item !== null);
}
/**
 * Get only the items that need rendering.
 */
export function getChangedItems(diff) {
    return diff.filter((d) => d.item !== null).map((d) => d.item);
}
/**
 * Create initial render state
 */
export function createRenderState() {
    return {
        renderedItems: [],
        renderedWordCount: 0,
        lastRenderTime: 0,
    };
}
/**
 * Update render state after a successful render
 */
export function updateRenderState(_state, newItems, wordCount) {
    return {
        renderedItems: newItems,
        renderedWordCount: wordCount,
        lastRenderTime: Date.now(),
    };
}

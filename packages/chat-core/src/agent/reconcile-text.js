/**
 * Streaming text reconciliation
 *
 * Single source of truth for merging an `incoming` chunk of streamed text into
 * the `previous` accumulated text. Handles continuation, race conditions, and
 * suppresses duplicate trailing tokens that some agent backends re-emit.
 *
 * Used by `BaseAgentAdapter.reconcileText` and `IncrementalAgentProcessor`.
 */
export function reconcileText(previous, incoming) {
    if (!previous)
        return incoming;
    if (!incoming)
        return previous;
    // If incoming is a continuation (previous prefix of incoming), use it.
    if (incoming.startsWith(previous))
        return incoming;
    // If previous is longer (race condition), keep it.
    if (previous.startsWith(incoming))
        return previous;
    // If previous already ends with incoming, the incoming chunk is a duplicate
    // tail re-emission — skip to avoid token doubling.
    if (previous.endsWith(incoming))
        return previous;
    // Otherwise concatenate — codex delta events carry only the new
    // incremental chunk (not the full text so far), so the IncrementalAgentProcessor
    // relies on this branch to grow `item.text` one delta at a time.
    // The "divergent canonical-final-text" case (model amends its
    // own output between last delta and completion event) is handled
    // explicitly in `applyAssistantEvent` by replacing on `isFinal:true`,
    // so we don't have to detect it heuristically here.
    return previous + incoming;
}

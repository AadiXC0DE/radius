/**
 * collectAgentEvents
 *
 * Pure scan over chat messages that extracts pre-normalized agent events from
 * `data-normalizedAgentEvent` parts. Backends emit events already normalized
 * to the `AgentEvent` schema, so the renderer never needs adapter detection
 * to read them.
 */
export function collectAgentEvents(messages) {
    const events = [];
    for (const message of messages) {
        for (const part of message.parts) {
            if (part.type === 'data-normalizedAgentEvent' && 'data' in part) {
                events.push(part.data);
            }
        }
    }
    return events;
}

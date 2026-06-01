/** Generate a unique instance ID using crypto.randomUUID with fallback. */
export function generateInstanceId() {
    try {
        return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `instance-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    }
    catch {
        return `instance-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
    }
}
/** Generate a composite key from a workspace path and session ID. */
export function getSessionKey(scopeId, sessionId) {
    return `${scopeId}:${sessionId}`;
}

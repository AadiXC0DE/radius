/** Explicit terminal chat reports must survive generic network/extension noise filters. */
export function isChatAgentFailureEvent(event: unknown): boolean {
  if (!event || typeof event !== 'object') return false
  const { tags, fingerprint } = event as { tags?: Record<string, unknown>; fingerprint?: unknown }
  return tags?.component === 'chat'
    && (tags.failureStage === 'stream' || tags.failureStage === 'run')
    && Array.isArray(fingerprint) && fingerprint[0] === 'chat-agent-error'
}

type RendererErrorEvent = {
  exception?: { values?: Array<{ stacktrace?: { frames?: Array<{ filename?: string }> } }> }
}

export function shouldFilterRendererExtensionError(event: RendererErrorEvent): boolean {
  if (isChatAgentFailureEvent(event)) return false
  return event.exception?.values?.[0]?.stacktrace?.frames?.some((frame) =>
    frame.filename?.includes('chrome-extension://') || frame.filename?.includes('moz-extension://'),
  ) ?? false
}

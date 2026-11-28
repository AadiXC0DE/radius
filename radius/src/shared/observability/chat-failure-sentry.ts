import * as agentErrorModule from '@inspector/chat-core/agent-error'

// chat-core is consumed as both CJS and ESM across Radius entrypoints.
const { getAgentErrorDetails } = (Reflect.get(agentErrorModule, 'default') ?? agentErrorModule) as typeof agentErrorModule

interface ChatFailureClient {
  captureException(error: Error, context: {
    level: 'error'
    fingerprint: string[]
    extra: Record<string, unknown>
    tags: Record<string, string>
  }): unknown
}

/** Keep request-specific identifiers from splitting the same underlying failure. */
function failureFingerprint(message: string): string {
  return message
    .replace(/https?:\/\/[^\s"'<>]+/gi, '<url>')
    .replace(/\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/gi, '<id>')
    .replace(/\b(?:req|request|call|turn|thread|resp)[_-][\w-]{8,}\b/gi, '<id>')
    .replace(/(?:[A-Z]:[\\/]|\/(?:Users|home|tmp|private|var|opt|Applications)\/)[^\s"']+/gi, '<path>')
    .replace(/\s+/g, ' ')
    .slice(0, 2_000)
}

/**
 * User-facing configuration refusals that are intentional product policy rather
 * than runtime bugs (e.g., trying to run a local-only Codex config/API key on
 * another Mac). These are surfaced in the chat UI and counted via metrics, not
 * captured as Sentry errors.
 */
function isExpectedChatPolicyError(message: string): boolean {
  if (/^This Codex chat uses (?:the model provider ".+" from the person's own Codex configuration|an API key saved in Radius), which Radius (?:cannot|does not) take to another Mac/i.test(message)) {
    return true
  }
  return false
}

export function captureChatFailure(
  client: ChatFailureClient,
  stage: 'stream' | 'run',
  payload: Record<string, unknown>,
): void {
  const details = getAgentErrorDetails(payload.errorMessage ?? payload.message)
  const code = details.code ?? (typeof payload.errorCode === 'string' ? payload.errorCode : undefined)
  const message = details.message ?? 'The agent stopped without providing an error message.'
  if (isExpectedChatPolicyError(message)) return
  const error = new Error(message)
  error.name = details.type ?? (typeof payload.errorType === 'string' ? payload.errorType : 'AgentError')
  const tags: Record<string, string> = { component: 'chat', failureStage: stage, errorType: error.name }
  if (code) tags.errorCode = code
  for (const key of ['provider', 'model']) {
    if (typeof payload[key] === 'string') tags[key] = payload[key]
  }
  client.captureException(error, {
    level: 'error',
    // Both lifecycle callbacks describe the same cause. Do not group by their
    // fixed titles or the synthetic stack at this capture site.
    fingerprint: ['chat-agent-error', error.name, code ?? '', failureFingerprint(error.message)],
    tags,
    extra: payload,
  })
}

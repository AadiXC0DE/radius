import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'

/**
 * An event as renderers receive it live: without `raw`, the provider's own
 * message that the event was normalized from.
 *
 * Nothing in a renderer reads it, and a turn read back from the journal has
 * never had it. Sending it made every live event carry its source a second
 * time: the whole cumulative turn diff on each Codex diff update, the full
 * command output next to its 32 KB preview, and for Pi the whole message so
 * far on every text delta and each screenshot inline next to its blob ref.
 * Every renderer holding the conversation kept all of it.
 */
export function eventForRenderers(event: CanonicalRadiusAgentEvent): CanonicalRadiusAgentEvent {
  if (event.raw === undefined) return event
  const { raw: _providerMessage, ...rest } = event
  return rest
}

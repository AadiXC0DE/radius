/**
 * collectAgentEvents
 *
 * Pure scan over chat messages that extracts pre-normalized agent events from
 * `data-normalizedAgentEvent` parts. Backends emit events already normalized
 * to the `AgentEvent` schema, so the renderer never needs adapter detection
 * to read them.
 */

import type { ChatMessageLike } from '@inspector/contracts'
import type { AgentEvent } from './types'

export function collectAgentEvents<TMessage extends ChatMessageLike>(
  messages: TMessage[],
): AgentEvent[] {
  const events: AgentEvent[] = []

  for (const message of messages) {
    for (const part of message.parts) {
      if (part.type === 'data-normalizedAgentEvent' && 'data' in part) {
        events.push(part.data as AgentEvent)
      }
    }
  }

  return events
}

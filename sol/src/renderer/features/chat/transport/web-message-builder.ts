import type { ChatMessage, ChatMessageMetadata, MessageBuilder } from '@inspector/contracts'

// Mirrors `inspector/website/src/app/inspector-agent/InspectorAgentClient.tsx`'s
// `webMessageBuilder`. We construct lightweight `ChatMessage` objects directly
// rather than the heavier `InspectorUIMessage` builder used inside the
// Inspector renderer; the website backend only consumes the user-text + role
// fields anyway.
function genId(role: 'user' | 'assistant'): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  return `${role}-${random}`
}

export const webMessageBuilder: MessageBuilder<ChatMessage, ChatMessageMetadata> = {
  createUserMessage(input) {
    return {
      id: genId('user'),
      role: 'user',
      parts: [{ type: 'text', text: input.text }],
      metadata: { ...input.metadata, createdAt: Date.now() },
    }
  },
  createAssistantMessage() {
    return {
      id: genId('assistant'),
      role: 'assistant',
      parts: [],
      metadata: { createdAt: Date.now() },
    }
  },
}
